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
let fishVoiceCache: any[] = [];
let fishVoiceCacheAt = 0;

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

async function loadFishVoices(apiKey: string) {
  if (fishVoiceCache.length && Date.now() - fishVoiceCacheAt < 30 * 60 * 1000) return fishVoiceCache;
  // Include only public, trained voices Fish Audio marks as licensed by the voice owner.
  const pages = [1, 2];
  const pageResults = await Promise.all(pages.map(async (pageNumber) => {
    const endpoint = "https://api.fish.audio/model?licensed=true&sort_by=score&page_size=100&page_number=" + pageNumber;
    const response = await fetch(endpoint, {
      headers: { "Authorization": "Bearer " + apiKey, "Accept": "application/json" },
    });
    if (!response.ok) throw new Error("Fish Audio voice catalogue returned HTTP " + response.status + ". Check the models:read permission.");
    const result = await response.json();
    if (!Array.isArray(result?.items)) throw new Error("Fish Audio returned an invalid voice catalogue.");
    return result.items;
  }));
  const seen = new Set<string>();
  fishVoiceCache = pageResults.flat().flatMap((voice: any) => {
    const id = typeof voice?._id === "string" ? voice._id : "";
    const title = typeof voice?.title === "string" ? voice.title.trim() : "";
    const languages = Array.isArray(voice?.languages) ? voice.languages : [];
    const tags = Array.isArray(voice?.tags) ? voice.tags.map((tag: any) => String(tag).toLowerCase()) : [];
    if (!/^[A-Za-z0-9_-]{8,80}$/.test(id) || !title || seen.has(id)) return [];
    if (voice?.visibility !== "public" || voice?.state !== "trained" || voice?.dmca_taken_down === true || voice?.licensed !== true) return [];
    seen.add(id);
    const gender = tags.includes("female") ? "Female" : tags.includes("male") ? "Male" : "Voice";
    return languages.flatMap((rawLocale: any) => {
      const locale = typeof rawLocale === "string" ? rawLocale.trim() : "";
      if (!/^[A-Za-z]{2,3}(?:-[A-Za-z0-9]{2,8})*$/.test(locale)) return [];
      return [{ name:title.slice(0,120), shortName:id, gender, locale:locale.slice(0,24), provider:"fish-audio", status:"available" }];
    });
  });
  fishVoiceCacheAt = Date.now();
  return fishVoiceCache;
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
    const fishApiKey = Deno.env.get("FISH_API_KEY") || "";
    const fishPreviewAllowed = (userData.user.email || "").trim().toLowerCase() === "victorbett225@gmail.com";
    const fishAudioConfigured = Boolean(fishApiKey && fishPreviewAllowed);
    const azureKey = Deno.env.get("AZURE_SPEECH_KEY") || "";
    const azureRegion = (Deno.env.get("AZURE_SPEECH_REGION") || "").trim().toLowerCase();
    const azureConfigured = Boolean(azureKey && /^[a-z0-9-]+$/.test(azureRegion));
    let azureVoices: any[] = [];
    let googleVoices: any[] = [];
    let fishVoices: any[] = [];
    let azureWarning = "";
    let googleWarning = "";
    let fishWarning = "";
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
    if (action === "voices" && fishAudioConfigured) {
      try {
        fishVoices = await loadFishVoices(fishApiKey);
        if (!fishVoices.length) fishWarning = "No Fish Audio public, licensed and trained voices were found in the first 200 results.";
      } catch (error) {
        console.error("VicPro Fish Audio voice catalogue unavailable", String((error as Error)?.message || "provider unavailable").slice(0, 180));
        fishWarning = "Fish Audio voices could not be loaded. Check FISH_API_KEY and its models:read permission.";
      }
    }

    if (action === "voices") {
      const voices = [...azureVoices, ...googleVoices, ...fishVoices];
      return jsonResponse({
        voices,
        count: voices.length,
        microsoftAzureConfigured: azureConfigured,
        googleConfigured: Boolean(googleKey),
        fishAudioConfigured,
        fishAudioPreviewRestricted: !fishPreviewAllowed,
        fishAudioVoiceCount: fishVoices.length,
        azureWarning,
        googleWarning,
        fishAudioWarning: fishPreviewAllowed
          ? (fishAudioConfigured ? fishWarning : "Add FISH_API_KEY to Supabase Edge Function Secrets to enable Fish Audio free-model testing.")
          : "Fish Audio S3 Pro Free is currently restricted to the VicPro primary owner account for testing.",
        setupMessage: voices.length ? "" : "To use browser-independent cloud neural voices, configure an available speech provider in VicPro Supabase Edge Function Secrets.",
      });
    }

    const text = typeof body.text === "string" ? body.text.trim() : "";
    const voiceId = typeof body.voice === "string" ? body.voice.trim() : "";
    const requestedProvider = typeof body.provider === "string" ? body.provider : "microsoft-edge";
    const provider = requestedProvider === "google-cloud" ? "google-cloud"
      : requestedProvider === "microsoft-azure" ? "microsoft-azure"
      : requestedProvider === "fish-audio" ? "fish-audio"
      : "microsoft-edge";
    if (!text || text.length > 3000) return jsonResponse({ error: "Enter text between 1 and 3,000 characters for online read-aloud." }, 400);
    if (!voiceId || voiceId.length > 100 || !/^[A-Za-z0-9-]+$/.test(voiceId)) return jsonResponse({ error: "Choose a valid online voice." }, 400);

    if (provider === "fish-audio") {
      if (!fishPreviewAllowed) return jsonResponse({ error: "Fish Audio free-model testing is currently restricted to the VicPro primary owner account." }, 403);
      if (!fishApiKey) return jsonResponse({ error: "Fish Audio is not configured. Add FISH_API_KEY to VicPro Supabase Edge Function Secrets." }, 503);
      let approvedFishVoices: any[] = [];
      try {
        approvedFishVoices = await loadFishVoices(fishApiKey);
      } catch (error) {
        console.error("VicPro Fish Audio catalogue validation failed", String((error as Error)?.message || "provider unavailable").slice(0, 180));
        return jsonResponse({ error: "Fish Audio voice verification failed. Check the API key's models:read permission and refresh the voice catalogue." }, 503);
      }
      const approvedVoice = approvedFishVoices.find((item: any) => item.shortName === voiceId);
      if (!approvedVoice) return jsonResponse({ error: "That Fish Audio voice is not in the approved public and licensed catalogue. Refresh the voice list and choose another." }, 404);
      const requestedLanguage = typeof body.language === "string" && /^[A-Za-z]{2,3}(?:-[A-Za-z0-9]{2,8})*$/.test(body.language)
        ? body.language
        : approvedVoice.locale;
      // Exact model name is server-controlled to prevent any accidental paid-model fallback.
      const FREE_FISH_MODEL = "s3-pro-free";
      const response = await fetch("https://api.fish.audio/v1/tts", {
        method: "POST",
        headers: {
          "Authorization": "Bearer " + fishApiKey,
          "Content-Type": "application/json",
          "model": FREE_FISH_MODEL,
        },
        body: JSON.stringify({ text, reference_id: voiceId, language: requestedLanguage, format: "mp3" }),
      });
      if (!response.ok) {
        console.error("VicPro Fish Audio free TTS failed", response.status);
        if (response.status === 401 || response.status === 403) {
          return jsonResponse({ error: "Fish Audio rejected the API key. Check that it includes tts:write permission." }, 502);
        }
        if (response.status === 429) {
          return jsonResponse({ error: "Fish Audio's free testing allowance or request limit has been reached. No paid model was used." }, 429);
        }
        return jsonResponse({ error: "Fish Audio free speech generation failed (HTTP " + response.status + "). No paid model fallback was attempted." }, 502);
      }
      const audio = new Uint8Array(await response.arrayBuffer());
      if (!audio.byteLength) return jsonResponse({ error: "Fish Audio returned an empty audio file." }, 502);
      if (audio.byteLength > 12 * 1024 * 1024) return jsonResponse({ error: "The generated Fish Audio speech exceeded the allowed size." }, 413);
      return audioResponse(audio);
    }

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
