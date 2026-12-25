import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2";
import { EdgeTTS } from "npm:@andresaya/edge-tts@1.9.2";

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

const tts = new EdgeTTS({ timeout: 45000, voicesCacheTtl: 30 * 60 * 1000 });
let voiceCache: any[] = [];
let voiceCacheAt = 0;

async function loadVoices() {
  if (voiceCache.length && Date.now() - voiceCacheAt < 30 * 60 * 1000) return voiceCache;
  const result = await tts.getVoices();
  if (!Array.isArray(result) || !result.length) throw new Error("The Microsoft Edge online voice catalogue is empty.");
  voiceCache = result;
  voiceCacheAt = Date.now();
  return voiceCache;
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

    const voices = await loadVoices();
    if (action === "voices") {
      const safeVoices = voices.map((voice: any) => ({
        name: String(voice.FriendlyName || voice.DisplayName || voice.Name || voice.ShortName || "Online voice").slice(0, 180),
        shortName: String(voice.ShortName || "").slice(0, 100),
        gender: String(voice.Gender || "Unknown").slice(0, 20),
        locale: String(voice.Locale || "").slice(0, 20),
        status: String(voice.VoiceType || voice.Status || "Online").slice(0, 20),
      })).filter((voice: any) => voice.shortName && voice.locale);
      return jsonResponse({ voices: safeVoices, count: safeVoices.length, provider: "Microsoft Edge online neural speech" });
    }

    const text = typeof body.text === "string" ? body.text.trim() : "";
    const voiceId = typeof body.voice === "string" ? body.voice.trim() : "";
    if (!text || text.length > 3000) return jsonResponse({ error: "Enter text between 1 and 3,000 characters for online read-aloud." }, 400);
    if (!voiceId || voiceId.length > 100 || !/^[A-Za-z0-9-]+$/.test(voiceId)) return jsonResponse({ error: "Choose a valid online voice." }, 400);
    if (!voices.some((voice: any) => voice.ShortName === voiceId)) return jsonResponse({ error: "That voice is no longer available. Refresh the voice list and choose another." }, 404);

    const generated = await tts.generate(text, voiceId, { outputFormat: "audio-24khz-96kbitrate-mono-mp3" });
    const bytes = new Uint8Array(generated.audio);
    if (!bytes.byteLength) return jsonResponse({ error: "The online voice service returned empty audio." }, 502);
    return new Response(bytes, {
      status: 200,
      headers: { ...corsHeaders, "Content-Type": "audio/mpeg", "Content-Length": String(bytes.byteLength), "X-Content-Type-Options": "nosniff" },
    });
  } catch (error) {
    console.error("VicPro online Edge voice request failed", error);
    return jsonResponse({ error: "The online Edge voice service is temporarily unavailable. Refresh the voice list or try again later." }, 502);
  }
});
