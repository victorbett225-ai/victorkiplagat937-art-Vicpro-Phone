import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Content-Type": "application/json",
};

function json(body: Record<string, unknown>, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: corsHeaders });
}

Deno.serve(async (request: Request) => {
  if (request.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (request.method !== "POST") return json({ error: "Use POST to request account deletion." }, 405);

  const authorization = request.headers.get("Authorization");
  if (!authorization?.startsWith("Bearer ")) return json({ error: "Sign in again before deleting your account." }, 401);

  const supabaseUrl = Deno.env.get("SUPABASE_URL");
  const anonKey = Deno.env.get("SUPABASE_ANON_KEY");
  const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!supabaseUrl || !anonKey || !serviceRoleKey) {
    return json({ error: "Account deletion is not configured on the server. No account data was changed." }, 500);
  }

  const userClient = createClient(supabaseUrl, anonKey, {
    global: { headers: { Authorization: authorization } },
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const { data: userData, error: userError } = await userClient.auth.getUser();
  if (userError || !userData.user) return json({ error: "Your sign-in session could not be verified. Sign in again." }, 401);

  const admin = createClient(supabaseUrl, serviceRoleKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const userId = userData.user.id;

  try {
    const [profileResult, statusResult, attachmentResult] = await Promise.all([
      admin.from("profiles").select("avatar_url").eq("id", userId).maybeSingle(),
      admin.from("user_statuses").select("media_path").eq("owner_id", userId),
      admin.from("message_attachments").select("object_path").eq("uploaded_by", userId),
    ]);
    if (profileResult.error) throw profileResult.error;
    if (statusResult.error) throw statusResult.error;
    if (attachmentResult.error) throw attachmentResult.error;

    const avatarPath = profileResult.data?.avatar_url;
    if (typeof avatarPath === "string" && avatarPath && !/^https?:\/\//i.test(avatarPath)) {
      const { error } = await admin.storage.from("profile-avatars").remove([avatarPath]);
      if (error) throw new Error("Could not remove the profile photo: " + error.message);
    }
    const statusPaths = (statusResult.data || []).map((row) => row.media_path).filter((path): path is string => typeof path === "string" && !!path);
    for (let index = 0; index < statusPaths.length; index += 100) {
      const { error } = await admin.storage.from("status-media").remove(statusPaths.slice(index, index + 100));
      if (error) throw new Error("Could not remove status media: " + error.message);
    }
    const attachmentPaths = (attachmentResult.data || []).map((row) => row.object_path).filter((path): path is string => typeof path === "string" && !!path);
    for (let index = 0; index < attachmentPaths.length; index += 100) {
      const { error } = await admin.storage.from("message-attachments").remove(attachmentPaths.slice(index, index + 100));
      if (error) throw new Error("Could not remove message attachments: " + error.message);
    }

    const { error: cleanupError } = await admin.rpc("prepare_vicpro_account_deletion", { target_user_id: userId });
    if (cleanupError) throw new Error("Account data could not be prepared for deletion: " + cleanupError.message);

    const { error: deleteError } = await admin.auth.admin.deleteUser(userId);
    if (deleteError) throw new Error("Supabase could not finish deleting the account: " + deleteError.message);

    return json({ success: true, message: "Your VicPro account and its account-owned data have been deleted." });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Account deletion could not be completed.";
    return json({ error: message }, 500);
  }
});
