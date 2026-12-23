import "jsr:@supabase/functions-js/edge-runtime.d.ts";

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

  // Supabase Edge Function JWT verification is enabled. Keep a bearer token
  // check here as a second guard before contacting the TURN credential service.
  const authorization = request.headers.get("Authorization") || "";
  if (!authorization.startsWith("Bearer ")) {
    return jsonResponse({ error: "Sign in to VicPro Phone before starting a call." }, 401);
  }

  const ident = Deno.env.get("XIRSYS_IDENT");
  const secret = Deno.env.get("XIRSYS_SECRET");
  const channel = Deno.env.get("XIRSYS_CHANNEL");
  if (!ident || !secret || !channel) {
    return jsonResponse({
      code: "TURN_NOT_CONFIGURED",
      error: "The secure call relay has not been configured yet. VicPro can only try a direct network connection.",
    }, 503);
  }
  if (!/^[A-Za-z0-9._-]{1,100}$/.test(channel)) {
    return jsonResponse({ error: "The TURN channel setting is invalid." }, 500);
  }

  try {
    const endpoint = "https://global.xirsys.net/_turn/" + encodeURIComponent(channel) + "?webrtc=1&expire=300";
    const credentials = btoa(ident + ":" + secret);
    const upstream = await fetch(endpoint, {
      method: "PUT",
      headers: {
        "Authorization": "Basic " + credentials,
        "Accept": "application/json",
      },
      cache: "no-store",
    });

    const payload = await upstream.json().catch(() => null);
    const iceServers = payload?.v?.iceServers;
    if (!upstream.ok || payload?.s !== "ok" || !Array.isArray(iceServers) || iceServers.length === 0) {
      console.error("TURN credential request failed", upstream.status, payload?.s || "invalid response");
      return jsonResponse({
        error: "The call relay could not provide network credentials. Check the TURN service settings and try again.",
      }, 502);
    }

    return jsonResponse({
      iceServers,
      expiresAt: new Date(Date.now() + 300_000).toISOString(),
    });
  } catch (error) {
    console.error("TURN credential request failed", error);
    return jsonResponse({ error: "The call relay could not be reached. Please try again." }, 502);
  }
});
