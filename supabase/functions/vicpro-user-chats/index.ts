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
    return jsonResponse({ error: "Sign in to VicPro Phone before clearing your chats." }, 401);
  }

  const supabaseUrl = Deno.env.get("SUPABASE_URL") || "";
  const anonKey = Deno.env.get("SUPABASE_ANON_KEY") || Deno.env.get("SUPABASE_PUBLISHABLE_KEY") || "";
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || "";
  if (!supabaseUrl || !anonKey || !serviceKey) {
    return jsonResponse({ error: "The VicPro chat settings service is not configured." }, 503);
  }

  const caller = createClient(supabaseUrl, anonKey, {
    global: { headers: { Authorization: authorization } },
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const { data: userData, error: userError } = await caller.auth.getUser();
  if (userError || !userData.user) {
    return jsonResponse({ error: "Your VicPro sign-in has expired. Sign in again." }, 401);
  }

  const body = await request.json().catch(() => null);
  if (!body || body.action !== "clear-all-my-chats") {
    return jsonResponse({ error: "Unsupported chat settings action." }, 400);
  }

  // The caller identity comes only from the verified access token. A user ID
  // supplied in the request body is deliberately ignored.
  const service = createClient(supabaseUrl, serviceKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const { data, error } = await service.rpc("clear_vicpro_user_chats", {
    p_user_id: userData.user.id,
  });

  if (error || data?.cleared !== true) {
    console.error("VicPro could not clear the signed-in user's chat memberships:", error?.message || "No success result returned.");
    return jsonResponse({
      cleared: false,
      error: "VicPro could not clear your chat list completely. Your messages have not been deleted for other participants. Please try again or contact support.",
    }, 503);
  }

  return jsonResponse({
    ...data,
    message: data.chats_removed > 0
      ? "Your direct and group chats have been removed from your VicPro account. Messages and attachments are still available to other participants."
      : "There were no chats in your VicPro account to remove.",
  });
});
