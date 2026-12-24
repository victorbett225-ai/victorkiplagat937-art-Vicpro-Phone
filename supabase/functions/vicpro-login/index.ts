import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Cache-Control": "no-store",
};

function json(body: Record<string, unknown>, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
}

Deno.serve(async (request: Request) => {
  if (request.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (request.method !== "POST") return json({ error: "Method not allowed." }, 405);

  const supabaseUrl = Deno.env.get("SUPABASE_URL");
  const anonKey = Deno.env.get("SUPABASE_ANON_KEY") || Deno.env.get("SUPABASE_PUBLISHABLE_KEY");
  const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!supabaseUrl || !anonKey || !serviceRoleKey) {
    return json({ error: "VicPro ID sign-in is not configured. Please use your email address or phone number for now." }, 503);
  }

  try {
    const body = await request.json().catch(() => null);
    const vicproId = typeof body?.vicproId === "string" ? body.vicproId.trim() : "";
    const password = typeof body?.password === "string" ? body.password : "";
    if (!/^[A-Za-z][A-Za-z0-9_-]{2,31}$/.test(vicproId) || password.length < 1 || password.length > 256) {
      return json({ error: "The VicPro ID or password is incorrect." }, 401);
    }

    const admin = createClient(supabaseUrl, serviceRoleKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
    const { data: profile, error: profileError } = await admin
      .from("profiles")
      .select("id")
      .ilike("vicpro_id", vicproId)
      .maybeSingle();

    if (profileError || !profile?.id) {
      return json({ error: "The VicPro ID or password is incorrect." }, 401);
    }

    const { data: account, error: accountError } = await admin.auth.admin.getUserById(profile.id);
    const email = account?.user?.email;
    if (accountError || !email || account.user.is_anonymous) {
      return json({ error: "The VicPro ID or password is incorrect." }, 401);
    }

    // Resolve the public VicPro ID privately, then let Supabase Auth perform the
    // same password verification and rate limiting as ordinary email sign-in.
    const authClient = createClient(supabaseUrl, anonKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
    const { data: signedIn, error: signInError } = await authClient.auth.signInWithPassword({
      email,
      password,
    });

    if (signInError || !signedIn.session) {
      return json({ error: "The VicPro ID or password is incorrect." }, 401);
    }

    return json({
      session: {
        access_token: signedIn.session.access_token,
        refresh_token: signedIn.session.refresh_token,
      },
    });
  } catch (error) {
    console.error("VicPro ID sign-in failed", error);
    return json({ error: "VicPro ID sign-in could not be completed. Try again or use your email address." }, 500);
  }
});
