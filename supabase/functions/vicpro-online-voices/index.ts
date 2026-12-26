import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Cache-Control": "no-store",
};

function jsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
}

let googleVoiceCache: any[] = [];
let googleVoiceCacheAt = 0;
let azureVoiceCache: any[] = [];
let azureVoiceCacheAt = 0;

async function loadAzureVoices(apiKey: string, region: string) {
  if (azureVoiceCache.length && Date.now() - azureVoiceCacheAt < 30 * 60 * 1000) return azureVoiceCache;
  const endpoint = "https://" + region + ".tts.speech.microsoft.com/cognitiveservices/voices/list";
  const response = await fetch(endpoint, {
    headers: {
      "Ocp-Apim-Subscription-Key": apiKey,
      "User-Agent": "VicPro-Phone/0.6.14",
      "Accept": "application/json",
    },
  });
  if (!response.ok) throw new Error("Microsoft Azure Speech voice catalogue returned HTTP " + response.status + ".");
  const result = await response.json();
  if (!Array.isArray(result)) throw new Error("Microsoft Azure Speech returned an invalid voice catalogue.");
  azureVoiceCache = result.flatMap((voice: any) => {
    const shortName = typeof voice?.ShortName === "string" ? voice.ShortName : "";
    const locale = typeof voice?.Locale === "string" ? voice.Locale : "";
    if (!shortName || !locale) return [];
    return [{
      name: String(voice.DisplayName || voice.FriendlyName || shortName).slice(0, 180),
      shortName: shortName.slice(0, 100),
      gender: String(voice.Gender || "Unknown").slice(0, 20),
      locale: locale.slice(0, 20),
      status: "available",
      provider: "microsoft-azure",
    }];
  });
  azureVoiceCacheAt = Date.now();
  return azureVoiceCache;
}

async function synthesizeAzureSpeech(text: string, voiceId: string, apiKey: string, region: string): Promise<Uint8Array> {
  const voice = azureVoiceCache.find((item: any) => item.shortName === voiceId);
  if (!voice) throw new Error("That Microsoft Azure voice is no longer available. Refresh the voice catalogue and choose another.");
  const safeText = text
    .replace(/[\\u0000-\\u0008\\u000B\\u000C\\u000E-\\u001F]/g, "")
    .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;").replace(/'/g, "&apos;");
  const ssml = '<speak version="1.0" xmlns="http://www.w3.org/2001/10/synthesis" xml:lang="' +
    voice.locale + '"><voice name="' + voiceId + '">' + safeText + "</voice></speak>";
  const endpoint = "https://" + region + ".tts.speech.microsoft.com/cognitiveservices/v1";
  const response = await fetch(endpoint, {
    method: "POST",
    headers: {
      "Ocp-Apim-Subscription-Key": apiKey,
      "Content-Type": "application/ssml+xml",
      "X-Microsoft-OutputFormat": "audio-24khz-96kbitrate-mono-mp3",
      "User-Agent": "VicPro-Phone/0.6.14",
    },
    body: ssml,
  });
  if (!response.ok) {
    console.error("VicPro Microsoft Azure Speech synthesis failed", response.status);
    throw new Error("Microsoft Azure Speech could not generate audio (HTTP " + response.status + "). Check the Azure Speech key, region and quota.");
  }
  const audio = new Uint8Array(await response.arrayBuffer());
  if (!audio.byteLength) throw new Error("Microsoft Azure Speech returned an empty audio file.");
  if (audio.byteLength > 12 * 1024 * 1024) throw new Error("The generated voice audio exceeded the allowed size.");
  return audio;
}

async function loadGoogleVoices(apiKey: string) {
  if (googleVoiceCache.length && Date.now() - googleVoiceCacheAt < 30 * 60 * 1000) return googleVoiceCache;
  const response = await fetch("https://texttospeech.googleapis.com/v1/voices?key=" + encodeURIComponent(apiKey));
  if (!response.ok) throw new Error("Google Cloud Text-to-Speech did not return its voice catalogue.");
  const result = await response.json();
  if (!Array.isArray(result?.voices)) throw new Error("Google Cloud Text-to-Speech returned an invalid voice catalogue.");
  googleVoiceCache = result.voices.flatMap((voice: any) => {
    const name = typeof voice?.name === "string" ? voice.name : "";
    const locale = Array.isArray(voice?.languageCodes) ? String(voice.languageCodes[0] || "") : "";
    if (!name || !locale) return [];
    return [{
      name,
      shortName: name,
      gender: String(voice.ssmlGender || "Unknown"),
      locale,
      provider: "google-cloud",
      status: "available",
    }];
  });
  googleVoiceCacheAt = Date.now();
  return googleVoiceCache;
}

function audioResponse(bytes: Uint8Array) {
  return new Response(bytes, {
    status: 200,
    headers: {
      ...corsHeaders,
      "Content-Type": "audio/mpeg",
      "Content-Length": String(bytes.byteLength),
      "X-Content-Type-Options": "nosniff",
    },
  });
}

Deno.serve(async (request: Request) => {
  if (request.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (request.method !== "POST") return jsonResponse({ error: "Method not allowed." }, 405);

  const authorization = request.headers.get("Authorization") || "";
  if (!authorization.startsWith("Bearer ")) return jsonResponse({ error: "Sign in to VicPro Phone before using online voices." }, 401);
  const supabaseUrl = Deno.env.get("SUPABASE_URL");
  const supabaseKey = Deno.env.get("SUPABASE_ANON_KEY") || Deno.env.get("SUPABASE_PUBLISHABLE_KEY");
  if (!supabaseUrl || !supabaseKey) return jsonResponse({ error: "The online voice service is not configured correctly." }, 500);

  try {
    const supabase = createClient(supabaseUrl, supabaseKey, {
      global: { headers: { Authorization: authorization } },
      auth: { persistSession: false, autoRefreshToken: false },
    });
    const { data: userData, error: userError } = await supabase.auth.getUser();
    if (userError || !userData.user) return jsonResponse({ error: "Your VicPro sign-in has expired. Sign in again." }, 401);

    const body = await request.json().catch(() => null);
    if (!body || typeof body !== "object") return jsonResponse({ error: "Choose an online voice action." }, 400);
    const action = body.action === "synthesize" ? "synthesize" : body.action === "voices" ? "voices" : "";
    if (!action) return jsonResponse({ error: "Unsupported online voice action." }, 400);

    const googleKey = Deno.env.get("GOOGLE_TTS_API_KEY") || "";
    const azureKey = Deno.env.get("AZURE_SPEECH_KEY") || "";
    const azureRegion = (Deno.env.get("AZURE_SPEECH_REGION") || "").trim().toLowerCase();
    const azureConfigured = Boolean(azureKey && /^[a-z0-9-]+$/.test(azureRegion));
    let azureVoices: any[] = [];
    let googleVoices: any[] = [];
    let azureWarning = "";
    let googleWarning = "";
    if (azureConfigured) {
      try {
        azureVoices = await loadAzureVoices(azureKey, azureRegion);
      } catch (error) {
        console.error("VicPro Microsoft Azure Speech catalogue unavailable", String((error as Error)?.message || "provider unavailable").slice(0, 180));
        azureWarning = "Microsoft Azure Speech voices could not be loaded. Check the Speech key and region.";
      }
    }
    if (googleKey) {
      try {
        googleVoices = await loadGoogleVoices(googleKey);
      } catch (error) {
        console.error("VicPro Google voice catalogue unavailable", String((error as Error)?.message || "provider unavailable").slice(0, 180));
        googleWarning = "Google Cloud voices could not be loaded at this time.";
      }
    }

    if (action === "voices") {
      const voices = [...azureVoices, ...googleVoices];
      return jsonResponse({
        voices,
        count: voices.length,
        microsoftAzureConfigured: azureConfigured,
        googleConfigured: Boolean(googleKey),
        azureWarning,
        googleWarning,
        setupMessage: voices.length ? "" : "To use browser-independent cloud neural voices, configure AZURE_SPEECH_KEY and AZURE_SPEECH_REGION or GOOGLE_TTS_API_KEY in the VicPro Supabase Edge Function secrets.",
      });
    }

    const text = typeof body.text === "string" ? body.text.trim() : "";
    const voiceId = typeof body.voice === "string" ? body.voice.trim() : "";
    const requestedProvider = typeof body.provider === "string" ? body.provider : "microsoft-edge";
    const provider = requestedProvider === "google-cloud" ? "google-cloud"
      : requestedProvider === "microsoft-azure" ? "microsoft-azure"
      : "microsoft-edge";
    if (!text || text.length > 3000) return jsonResponse({ error: "Enter text between 1 and 3,000 characters for online read-aloud." }, 400);
    if (!voiceId || voiceId.length > 100 || !/^[A-Za-z0-9-]+$/.test(voiceId)) return jsonResponse({ error: "Choose a valid online voice." }, 400);

    if (provider === "google-cloud") {
      if (!googleKey) return jsonResponse({ error: "Google Cloud voices are not enabled. Configure GOOGLE_TTS_API_KEY in VicPro Supabase Edge Function secrets." }, 503);
      const voice = googleVoices.find((item: any) => item.shortName === voiceId);
      if (!voice) return jsonResponse({ error: "That Google voice is no longer available. Refresh the online voice list and choose another." }, 404);
      const response = await fetch("https://texttospeech.googleapis.com/v1/text:synthesize?key=" + encodeURIComponent(googleKey), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          input: { text },
          voice: { languageCode: voice.locale, name: voice.shortName },
          audioConfig: { audioEncoding: "MP3" },
        }),
      });
      if (!response.ok) {
        console.error("VicPro Google voice synthesis failed", response.status);
        return jsonResponse({ error: "Google Cloud could not generate speech for this text. Check its API key, billing and quota, or try another voice." }, 502);
      }
      const generated = await response.json();
      if (typeof generated?.audioContent !== "string" || !generated.audioContent) {
        return jsonResponse({ error: "Google Cloud returned no audio for this request." }, 502);
      }
      const binary = atob(generated.audioContent);
      const bytes = new Uint8Array(binary.length);
      for (let index = 0; index < binary.length; index++) bytes[index] = binary.charCodeAt(index);
      return audioResponse(bytes);
    }

    // Older installations saved Microsoft's browser/Edge catalogue IDs. Route
    // those legacy IDs through the supported Azure REST provider when configured.
    if (!azureConfigured) {
      return jsonResponse({
        error: "Microsoft Edge's unofficial browser speech endpoint is being throttled and is no longer used by VicPro. Configure an Azure Speech key and region, or choose a Google Cloud voice, to use neural voices consistently across browsers and devices.",
      }, 503);
    }
    const audio = await synthesizeAzureSpeech(text, voiceId, azureKey, azureRegion);
    return audioResponse(audio);
  } catch (error) {
    console.error("VicPro cloud voice request failed", error);
    const detail = String((error as any)?.message || "").slice(0, 220);
    return jsonResponse({
      error: detail
        ? "The online voice service could not generate audio: " + detail
        : "The online voice service is temporarily unavailable. Refresh the voice list or try again later.",
    }, 502);
  }
});
