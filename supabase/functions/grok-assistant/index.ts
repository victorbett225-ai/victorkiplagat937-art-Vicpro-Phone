import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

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
    return jsonResponse({ error: "Sign in to VicPro Phone before using the AI assistant." }, 401);
  }

  const supabaseUrl = Deno.env.get("SUPABASE_URL");
  const supabaseKey = Deno.env.get("SUPABASE_ANON_KEY") || Deno.env.get("SUPABASE_PUBLISHABLE_KEY");
  const groqKey = (Deno.env.get("GROQ_API_KEY") || "").trim().replace(/^["\']|["\']$/g, "");
  const model = Deno.env.get("GROQ_MODEL") || "openai/gpt-oss-120b";

  if (!supabaseUrl || !supabaseKey) return jsonResponse({ error: "The assistant service is not configured correctly." }, 500);
  if (!groqKey) {
    return jsonResponse({
      code: "AI_NOT_CONFIGURED",
      error: "The VicPro AI Assistant is not configured yet. Please contact the app administrator.",
    }, 503);
  }

  try {
    const supabase = createClient(supabaseUrl, supabaseKey, {
      global: { headers: { Authorization: authorization } },
      auth: { persistSession: false, autoRefreshToken: false },
    });
    const { data: userData, error: userError } = await supabase.auth.getUser();
    if (userError || !userData.user) return jsonResponse({ error: "Your VicPro sign-in has expired. Sign in again." }, 401);

    const secretKeysRaw = Deno.env.get("SUPABASE_SECRET_KEYS");
    let secretKeys: Record<string, string> = {};
    try { secretKeys = secretKeysRaw ? JSON.parse(secretKeysRaw) : {}; } catch { secretKeys = {}; }
    const serviceRoleKey =
      secretKeys.default ||
      Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
    if (!serviceRoleKey) {
      return jsonResponse({ error: "The assistant usage counter is not configured on the server." }, 500);
    }

    const body = await request.json().catch(() => null);
    if (!body || !Array.isArray(body.messages)) return jsonResponse({ error: "Send a message to the assistant first." }, 400);

    const messages = body.messages
      .filter((item: any) => item && (item.role === "user" || item.role === "assistant") && typeof item.content === "string")
      .slice(-20)
      .map((item: any) => ({
        role: item.role,
        content: item.content.trim().slice(0, 3000),
      }))
      .filter((item: any) => item.content.length > 0);

    if (!messages.length || messages[messages.length - 1].role !== "user") {
      return jsonResponse({ error: "The latest message must be a non-empty user message." }, 400);
    }

    // New Supabase secret keys must be sent in the apikey header only.
    // Legacy service_role JWTs also accept the Authorization bearer header.
    const quotaHeaders: Record<string, string> = {
      "apikey": serviceRoleKey,
      "Content-Type": "application/json",
    };
    if (!serviceRoleKey.startsWith("sb_secret_")) {
      quotaHeaders["Authorization"] = "Bearer " + serviceRoleKey;
    }
    const quotaResponse = await fetch(supabaseUrl + "/rest/v1/rpc/consume_ai_assistant_request", {
      method: "POST",
      headers: quotaHeaders,
      body: JSON.stringify({ p_user_id: userData.user.id }),
      cache: "no-store",
      signal: AbortSignal.timeout(10_000),
    });
    const remaining = await quotaResponse.json().catch(() => null);
    if (!quotaResponse.ok || typeof remaining !== "number") {
      console.error("AI usage quota check failed", quotaResponse.status);
      return jsonResponse({ error: "VicPro could not check the assistant usage limit. Please try again." }, 503);
    }
    if (remaining === -1) {
      return jsonResponse({ code: "DAILY_LIMIT_REACHED", error: "You have reached the current limit of 20 AI assistant requests for today. Please try again tomorrow." }, 429);
    }

    const systemPrompt = [
      "You are VicPro Assistant, the helpful AI assistant inside VicPro Phone.",
      "Detect the language used in the latest user message on every request. Reply in that same language by default, even when the VicPro Phone interface is set to a different language.",
      "If the user explicitly asks for a response in another language, follow that instruction instead of the automatic language match.",
      "For messages that mix languages, reply naturally in the predominant language while respecting any explicit language request. Preserve names, identifiers, code, and quoted material accurately.",
      "Answer clearly and respectfully. Prefer practical steps and accessible instructions.",
      "Do not claim to be a human or to have performed actions in the user's account.",
      "You cannot read VicPro chats, contacts, files, microphone, camera, or call history unless the user includes their contents in the current request.",
      "Do not ask users to paste passwords, API keys, authentication codes, or other secrets.",
      "For medical, legal, financial, or safety-sensitive topics, provide general information and encourage appropriate professional help.",
      "When uncertain, say so. Keep replies focused and easy to understand.",
    ].join(" ");

    const upstream = await fetch("https://api.groq.com/openai/v1/chat/completions", {
      method: "POST",
      headers: {
        "Authorization": "Bearer " + groqKey,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        model,
        messages: [{ role: "system", content: systemPrompt }, ...messages],
        max_completion_tokens: 900,
      }),
      signal: AbortSignal.timeout(45_000),
    });

    const result = await upstream.json().catch(() => null);
    if (!upstream.ok) {
      console.error("Groq request failed", upstream.status, result?.error?.type || result?.error?.code || "upstream error");
      if (upstream.status === 401) {
        console.error("Groq authentication failed (401). Replace GROQ_API_KEY in Supabase function secrets.");
        return jsonResponse({
          code: "GROQ_AUTH_FAILED",
          error: "Groq rejected the saved API key. Replace GROQ_API_KEY in Supabase Function Secrets with an active key from your GroqCloud account, save it, and try again.",
        }, 503);
      }
      const status = upstream.status === 429 ? 429 : 502;
      return jsonResponse({
        error: upstream.status === 429
          ? "The AI service is busy or its account has reached a usage limit. Please try again later."
          : "The VicPro AI Assistant could not complete this request. Please try again shortly.",
      }, status);
    }

    const messageContent = result?.choices?.[0]?.message?.content;
    const reply = typeof messageContent === "string"
      ? messageContent
      : Array.isArray(messageContent)
        ? messageContent.map((part: any) => typeof part?.text === "string" ? part.text : "").join("\n")
        : "";
    if (!reply.trim()) return jsonResponse({ error: "The VicPro AI Assistant returned an empty answer. Please try again." }, 502);

    return jsonResponse({ reply: reply.trim(), remainingToday: remaining });
  } catch (error) {
    console.error("VicPro AI Assistant request failed", error);
    return jsonResponse({ error: "The VicPro AI Assistant could not connect to Groq. Please check your internet connection and try again." }, 502);
  }
});
