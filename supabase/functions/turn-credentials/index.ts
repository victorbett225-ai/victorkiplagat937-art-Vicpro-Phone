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

  // Supabase Edge Function JWT verification is enabled. Keep an explicit
  // bearer-token check as a second guard before requesting relay details.
  const authorization = request.headers.get("Authorization") || "";
  if (!authorization.startsWith("Bearer ")) {
    return jsonResponse({ error: "Sign in to VicPro Phone before starting a call." }, 401);
  }

  const appName = Deno.env.get("METERED_APP_NAME")?.trim();
  const apiKey = Deno.env.get("METERED_TURN_API_KEY")?.trim();
  if (!appName || !apiKey) {
    return jsonResponse({
      code: "TURN_NOT_CONFIGURED",
      error: "Metered TURN has not been configured yet. VicPro can only try a direct network connection.",
    }, 503);
  }

  // The app name is the subdomain only, without .metered.live.
  if (!/^[a-z0-9](?:[a-z0-9_-]{0,61}[a-z0-9])?$/.test(appName)) {
    return jsonResponse({ error: "The Metered app name setting is invalid." }, 500);
  }

  try {
    const endpoint = new URL(`https://${appName}.metered.live/api/v1/turn/credentials`);
    endpoint.searchParams.set("apiKey", apiKey);
    endpoint.searchParams.set("region", "global");

    const upstream = await fetch(endpoint, {
      method: "GET",
      headers: { "Accept": "application/json" },
      cache: "no-store",
      signal: AbortSignal.timeout(12_000),
    });

    const payload = await upstream.json().catch(() => null);
    const iceServers = Array.isArray(payload) ? payload : null;
    const hasTurnRelay = iceServers?.some((server: any) => {
      const urls = Array.isArray(server?.urls) ? server.urls : [server?.urls];
      return urls.some((url: unknown) => typeof url === "string" && /^turns?:/i.test(url)) &&
        typeof server?.username === "string" &&
        typeof server?.credential === "string";
    });

    if (!upstream.ok || !iceServers?.length || !hasTurnRelay) {
      // Do not log the request URL or response body: the request contains a
      // credential-scoped API key, and provider error bodies are not needed.
      console.error("Metered TURN credential request failed", upstream.status);
      return jsonResponse({
        error: upstream.status === 401
          ? "Metered rejected the TURN API key. Check the Metered credential key in Supabase."
          : "Metered could not provide usable TURN credentials. Check the Metered settings and try again.",
      }, upstream.status === 401 ? 502 : 502);
    }

    return jsonResponse({ iceServers, provider: "metered" });
  } catch {
    console.error("Metered TURN service could not be reached.");
    return jsonResponse({ error: "The Metered call relay could not be reached. Please try again." }, 502);
  }
});
