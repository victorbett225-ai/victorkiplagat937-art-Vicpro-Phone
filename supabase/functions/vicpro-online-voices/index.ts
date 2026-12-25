import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2";
import { generateSpeech, getVoices } from "npm:@bestcodes/edge-tts@3.0.1";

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

let edgeVoiceCache: any[] = [];
let edgeVoiceCacheAt = 0;
let googleVoiceCache: any[] = [];
let googleVoiceCacheAt = 0;

async function loadEdgeVoices() {
  if (edgeVoiceCache.length && Date.now() - edgeVoiceCacheAt < 30 * 60 * 1000) return edgeVoiceCache;
  const result = await getVoices();
  if (!Array.isArray(result) || !result.length) throw new Error("The Microsoft online voice service returned an empty catalogue.");
  edgeVoiceCache = result;
  edgeVoiceCacheAt = Date.now();
  return edgeVoiceCache;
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

    const edgeVoices = await loadEdgeVoices();
    const googleKey = Deno.env.get("GOOGLE_TTS_API_KEY") || "";
    let googleVoices: any[] = [];
    let googleWarning = "";
    if (googleKey) {
      try {
        googleVoices = await loadGoogleVoices(googleKey);
      } catch (error) {
        console.error("VicPro Google voice catalogue unavailable", error);
        googleWarning = "Google Cloud voices could not be loaded at this time.";
      }
    }

    if (action === "voices") {
      const microsoftList = edgeVoices.map((voice: any) => ({
        name: String(voice.FriendlyName || voice.Name || voice.ShortName || "Online voice").slice(0, 180),
        shortName: String(voice.ShortName || "").slice(0, 100),
        gender: String(voice.Gender || "Unknown").slice(0, 20),
        locale: String(voice.Locale || "").slice(0, 20),
        status: String(voice.Status || "").slice(0, 20),
        provider: "microsoft-edge",
      })).filter((voice: any) => voice.shortName && voice.locale);
      const voices = [...microsoftList, ...googleVoices];
      return jsonResponse({
        voices,
        count: voices.length,
        googleConfigured: Boolean(googleKey),
        googleWarning,
      });
    }

    const text = typeof body.text === "string" ? body.text.trim() : "";
    const voiceId = typeof body.voice === "string" ? body.voice.trim() : "";
    const provider = body.provider === "google-cloud" ? "google-cloud" : "microsoft-edge";
    if (!text || text.length > 3000) return jsonResponse({ error: "Enter text between 1 and 3,000 characters for online read-aloud." }, 400);
    if (!voiceId || voiceId.length > 100 || !/^[A-Za-z0-9-]+$/.test(voiceId)) return jsonResponse({ error: "Choose a valid online voice." }, 400);

    if (provider === "google-cloud") {
      if (!googleKey) return jsonResponse({ error: "Google Cloud voices are not enabled for this VicPro project. A project administrator must configure the optional Google TTS API key first." }, 503);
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
        return jsonResponse({ error: "Google Cloud could not generate speech for this text. Try another voice or try again later." }, 502);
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

    if (!edgeVoices.some((voice: any) => voice.ShortName === voiceId)) {
      return jsonResponse({ error: "That Microsoft online voice is no longer available. Refresh the online voice list and choose another." }, 404);
    }
    const audio = await generateSpeech({ text, voice: voiceId });
    return audioResponse(new Uint8Array(audio));
  } catch (error) {
    console.error("VicPro online voice request failed", error);
    return jsonResponse({ error: "The online voice service is temporarily unavailable. Refresh the voice list or try again later." }, 502);
  }
});
