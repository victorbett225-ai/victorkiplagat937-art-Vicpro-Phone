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

Deno.serve(async (request: Request) => {
  if (request.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (request.method !== "POST") return jsonResponse({ error: "Method not allowed." }, 405);

  const authorization = request.headers.get("Authorization") || "";
  if (!authorization.startsWith("Bearer ")) {
    return jsonResponse({ error: "Sign in to VicPro Phone before using dictation." }, 401);
  }

  const supabaseUrl = Deno.env.get("SUPABASE_URL");
  const supabaseKey = Deno.env.get("SUPABASE_ANON_KEY") || Deno.env.get("SUPABASE_PUBLISHABLE_KEY");
  const groqKey = (Deno.env.get("GROQ_API_KEY") || "").trim().replace(/^["']|["']$/g, "");
  if (!supabaseUrl || !supabaseKey) return jsonResponse({ error: "The dictation service is not configured correctly." }, 500);
  if (!groqKey) return jsonResponse({ error: "Cloud dictation is not configured. Contact VicPro support." }, 503);

  try {
    const supabase = createClient(supabaseUrl, supabaseKey, {
      global: { headers: { Authorization: authorization } },
      auth: { persistSession: false, autoRefreshToken: false },
    });
    const { data: userData, error: userError } = await supabase.auth.getUser();
    if (userError || !userData.user) return jsonResponse({ error: "Your VicPro sign-in has expired. Sign in again." }, 401);

    const incoming = await request.formData();
    const audio = incoming.get("audio");
    if (!(audio instanceof File) || !audio.size) return jsonResponse({ error: "No microphone recording was received." }, 400);
    // Keep the upload within Groq's documented 25 MB free-tier file limit.
    if (audio.size > 25 * 1024 * 1024) return jsonResponse({ error: "This recording is too large. Stop sooner and try again (maximum 25 MB)." }, 413);

    const upload = new FormData();
    upload.append("file", audio, audio.name || (audio.type.includes("mp4") ? "dictation.mp4" : "dictation.webm"));
    upload.append("model", "whisper-large-v3-turbo");
    upload.append("response_format", "json");
    const language = String(incoming.get("language") || "").toLowerCase().slice(0, 2);
    if (/^[a-z]{2}$/.test(language)) upload.append("language", language);

    const upstream = await fetch("https://api.groq.com/openai/v1/audio/transcriptions", {
      method: "POST",
      headers: { Authorization: "Bearer " + groqKey },
      body: upload,
      signal: AbortSignal.timeout(90_000),
    });
    const result = await upstream.json().catch(() => null);
    if (!upstream.ok) {
      console.error("Groq dictation request failed", upstream.status, String(result?.error?.message || "Unknown transcription error").slice(0, 220));
      if (upstream.status === 429) return jsonResponse({ error: "The speech service is busy or has reached its usage limit. Try again later." }, 429);
      return jsonResponse({ error: "The recording could not be transcribed. Check the Groq account and try again." }, 502);
    }

    const transcript = typeof result?.text === "string" ? result.text.trim() : "";
    if (!transcript) return jsonResponse({ error: "No speech was recognised. Try speaking more clearly and record again." }, 422);
    return jsonResponse({ text: transcript });
  } catch (error) {
    console.error("VicPro cloud dictation failed", error);
    return jsonResponse({ error: "Cloud dictation could not connect. Check your internet connection and try again." }, 502);
  }
});
