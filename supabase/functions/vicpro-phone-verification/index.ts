import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2";

// Phone verification is optional and independent of signup. Keep SMS sending disabled
// until the owner explicitly approves a release and configures the provider secrets.
const PHONE_OTP_RELEASED = false;
const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Cache-Control": "no-store",
};
function jsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { ...corsHeaders, "Content-Type": "application/json" } });
}
function normalisePhone(value: string) {
  const trimmed = value.trim();
  const digits = trimmed.replace(/\D/g, "");
  if (digits.startsWith("254") && digits.length === 12 && /^254[17]\d{8}$/.test(digits)) return "+" + digits;
  if (digits.startsWith("0") && digits.length === 10 && /^[017]/.test(digits)) return "+254" + digits.slice(1);
  if (digits.length === 9 && /^[17]/.test(digits)) return "+254" + digits;
  if (trimmed.startsWith("+") && digits.length >= 8 && digits.length <= 15 && digits[0] !== "0") return "+" + digits;
  return "";
}
function bytesToHex(bytes: Uint8Array) {
  return Array.from(bytes, value => value.toString(16).padStart(2, "0")).join("");
}
async function hashCode(secret: string, userId: string, phone: string, attemptId: string, code: string) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode([secret,userId,phone,attemptId,code].join(":")));
  return bytesToHex(new Uint8Array(digest));
}
function timingSafeEqual(left: string, right: string) {
  if (left.length !== right.length) return false;
  let diff = 0;
  for (let i = 0; i < left.length; i++) diff |= left.charCodeAt(i) ^ right.charCodeAt(i);
  return diff === 0;
}
function randomCode() {
  const bytes = new Uint32Array(1);
  crypto.getRandomValues(bytes);
  return String(bytes[0] % 1_000_000).padStart(6, "0");
}

Deno.serve(async (request: Request) => {
  if (request.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (request.method !== "POST") return jsonResponse({ error: "Method not allowed." }, 405);

  const authorization = request.headers.get("Authorization") || "";
  if (!authorization.startsWith("Bearer ")) return jsonResponse({ error: "Sign in to VicPro Phone first." }, 401);

  const supabaseUrl = Deno.env.get("SUPABASE_URL") || "";
  const anonKey = Deno.env.get("SUPABASE_ANON_KEY") || Deno.env.get("SUPABASE_PUBLISHABLE_KEY") || "";
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || "";
  if (!supabaseUrl || !anonKey || !serviceKey) return jsonResponse({ error: "The phone verification service is not configured." }, 503);

  const caller = createClient(supabaseUrl, anonKey, {
    global: { headers: { Authorization: authorization } },
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const { data: userData, error: userError } = await caller.auth.getUser();
  if (userError || !userData.user) return jsonResponse({ error: "Your VicPro sign-in has expired. Sign in again." }, 401);
  const userId = userData.user.id;
  const service = createClient(supabaseUrl, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } });
  const body = await request.json().catch(() => null);
  if (!body || typeof body.action !== "string") return jsonResponse({ error: "Choose a phone verification action." }, 400);

  if (body.action === "status") {
    const { data, error } = await service.from("vicpro_verified_phone_numbers")
      .select("phone_number,verified_at").eq("user_id", userId).maybeSingle();
    if (error) return jsonResponse({ error: "VicPro could not load your verified phone status." }, 503);
    return jsonResponse({ verified: Boolean(data), phone_number: data?.phone_number || null, verified_at: data?.verified_at || null });
  }

  if (body.action !== "start" && body.action !== "verify") {
    return jsonResponse({ error: "Unsupported phone verification action." }, 400);
  }

  if (!PHONE_OTP_RELEASED || Deno.env.get("VICPRO_PHONE_OTP_ENABLED") !== "true") {
    return jsonResponse({
      code: "PHONE_OTP_NOT_CONFIGURED",
      sms_sent: false,
      error: "Optional phone verification is not activated for VicPro Phone yet. No SMS has been sent. You can continue using your email and VicPro ID.",
    }, 503);
  }

  const apiKey = Deno.env.get("AFRICASTALKING_API_KEY") || "";
  const username = Deno.env.get("AFRICASTALKING_USERNAME") || "";
  const otpSecret = Deno.env.get("VICPRO_OTP_SECRET") || "";
  const senderId = Deno.env.get("AFRICASTALKING_SENDER_ID") || "";
  const mode = Deno.env.get("AFRICASTALKING_MODE") === "sandbox" ? "sandbox" : "production";
  if (!apiKey || !username || otpSecret.length < 32) {
    return jsonResponse({ code: "PHONE_OTP_NOT_CONFIGURED", sms_sent: false, error: "Phone verification provider credentials are incomplete. No SMS has been sent." }, 503);
  }

  if (body.action === "start") {
    const phone = normalisePhone(typeof body.phone_number === "string" ? body.phone_number : "");
    if (!phone) return jsonResponse({ error: "Enter a valid Kenyan mobile number, for example +254712345678." }, 400);

    const { data: existing } = await service.from("vicpro_verified_phone_numbers")
      .select("phone_number").eq("user_id", userId).maybeSingle();
    if (existing?.phone_number === phone) return jsonResponse({ already_verified: true, verified: true, phone_number: phone });

    const { data: claimed } = await service.from("vicpro_verified_phone_numbers")
      .select("user_id").eq("phone_number", phone).maybeSingle();
    if (claimed && claimed.user_id !== userId) {
      return jsonResponse({ error: "This phone number is already verified by another VicPro account." }, 409);
    }

    const since = new Date(Date.now() - 15 * 60 * 1000).toISOString();
    const [accountRate, phoneRate] = await Promise.all([
      service.from("vicpro_phone_otp_attempts").select("id", { count: "exact", head: true })
        .eq("user_id", userId).eq("phone_number", phone).gt("created_at", since),
      service.from("vicpro_phone_otp_attempts").select("id", { count: "exact", head: true })
        .eq("phone_number", phone).gt("created_at", since),
    ]);
    if (accountRate.error || phoneRate.error) return jsonResponse({ error: "VicPro could not check recent verification requests. Please try again." }, 503);
    if ((accountRate.count || 0) >= 2 || (phoneRate.count || 0) >= 3) {
      return jsonResponse({ error: "Too many verification messages were requested for this account or phone number. Wait 15 minutes before trying again." }, 429);
    }

    const attemptId = crypto.randomUUID();
    const code = randomCode();
    const codeHash = await hashCode(otpSecret,userId,phone,attemptId,code);
    const { error: insertError } = await service.from("vicpro_phone_otp_attempts").insert({
      id: attemptId,user_id:userId,phone_number:phone,code_hash:codeHash,
      status:"pending",attempt_count:0,expires_at:new Date(Date.now()+5*60*1000).toISOString(),
    });
    if (insertError) return jsonResponse({ error: "VicPro could not prepare the verification request. Please try again." }, 503);

    const message = "Your VicPro Phone verification code is " + code + ". It expires in 5 minutes. Do not share this code.";
    const form = new URLSearchParams({ username, to: phone, message });
    if (senderId) form.set("from", senderId);
    const base = mode === "sandbox" ? "https://api.sandbox.africastalking.com" : "https://api.africastalking.com";
    try {
      const response = await fetch(base + "/version1/messaging", {
        method: "POST",
        headers: { apiKey, "Content-Type": "application/x-www-form-urlencoded", Accept: "application/json" },
        body: form.toString(),
        signal: AbortSignal.timeout(15000),
      });
      const result = await response.json().catch(() => null);
      const recipients = result?.SMSMessageData?.Recipients;
      const accepted = response.ok && Array.isArray(recipients) && recipients.some((recipient: any) => recipient.status === "Success");
      if (!accepted) {
        await service.from("vicpro_phone_otp_attempts").update({ status: "failed" }).eq("id", attemptId);
        console.error("Africa's Talking did not accept VicPro phone verification SMS.");
        return jsonResponse({ error: "The SMS provider could not send the verification code. Please try again later." }, 502);
      }
      return jsonResponse({ sent: true, attempt_id: attemptId, expires_in_seconds: 300, message: "A six-digit verification code has been sent. Enter it here within 5 minutes." });
    } catch (error) {
      await service.from("vicpro_phone_otp_attempts").update({ status: "failed" }).eq("id", attemptId);
      console.error("VicPro phone verification SMS request failed:", error instanceof Error ? error.message : "unknown error");
      return jsonResponse({ error: "VicPro could not reach the SMS provider. Please try again later." }, 502);
    }
  }

  const attemptId = typeof body.attempt_id === "string" ? body.attempt_id : "";
  const code = typeof body.code === "string" ? body.code.trim() : "";
  if (!attemptId || !/^\d{6}$/.test(code)) return jsonResponse({ error: "Enter the six-digit verification code." }, 400);

  const { data: attempt, error: attemptError } = await service.from("vicpro_phone_otp_attempts")
    .select("*").eq("id", attemptId).eq("user_id", userId).maybeSingle();
  if (attemptError || !attempt) return jsonResponse({ error: "That verification request could not be found. Request a new code." }, 404);
  if (attempt.status !== "pending" || new Date(attempt.expires_at).getTime() <= Date.now()) {
    if (attempt.status === "pending") await service.from("vicpro_phone_otp_attempts").update({ status: "expired" }).eq("id", attemptId);
    return jsonResponse({ error: "This verification code has expired. Request a new code." }, 400);
  }
  if (attempt.attempt_count >= 5) {
    await service.from("vicpro_phone_otp_attempts").update({ status: "locked" }).eq("id", attemptId);
    return jsonResponse({ error: "Too many incorrect codes. Request a new verification code." }, 429);
  }
  const expected = await hashCode(otpSecret,userId,attempt.phone_number,attemptId,code);
  if (!timingSafeEqual(expected, attempt.code_hash)) {
    const nextCount = Number(attempt.attempt_count || 0) + 1;
    await service.from("vicpro_phone_otp_attempts").update({
      attempt_count: nextCount, status: nextCount >= 5 ? "locked" : "pending",
    }).eq("id", attemptId);
    return jsonResponse({ error: nextCount >= 5 ? "Too many incorrect codes. Request a new code." : "That code is not correct. Check it and try again." }, 400);
  }

  const { data: completed, error: completeError } = await service.rpc("complete_vicpro_phone_verification", {
    p_attempt_id: attemptId,p_user_id: userId,p_phone_number: attempt.phone_number,
  });
  if (completeError || !completed?.verified) {
    const message = completeError?.message || "VicPro could not verify this number.";
    if (/already verified/i.test(message)) return jsonResponse({ error: "This phone number is already verified by another VicPro account." }, 409);
    return jsonResponse({ error: "VicPro could not complete phone verification. Please try again." }, 503);
  }
  return jsonResponse({ verified: true, phone_number: completed.phone_number, message: "Your phone number has been verified." });
});
