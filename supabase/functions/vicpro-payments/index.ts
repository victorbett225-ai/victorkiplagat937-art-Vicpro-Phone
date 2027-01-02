import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2";

// Deliberate release gate: no customer prompt can be sent until an explicitly approved release changes this to true.
const LIVE_PAYMENT_RELEASED = false;

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Cache-Control": "no-store",
};
function jsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { ...corsHeaders, "Content-Type": "application/json" } });
}
function normaliseKenyanPhone(value: string) {
  const digits = value.replace(/\D/g, "");
  let normalized = digits;
  if (normalized.startsWith("0") && normalized.length === 10) normalized = "254" + normalized.slice(1);
  if (normalized.startsWith("7") && normalized.length === 9) normalized = "254" + normalized;
  if (normalized.startsWith("1") && normalized.length === 9) normalized = "254" + normalized;
  return /^254[17]\d{8}$/.test(normalized) ? normalized : "";
}
function timestampEAT() {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Africa/Nairobi", year: "numeric", month: "2-digit", day: "2-digit",
    hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23",
  }).formatToParts(new Date());
  const part = (type: string) => parts.find((item) => item.type === type)?.value || "";
  return part("year") + part("month") + part("day") + part("hour") + part("minute") + part("second");
}
function mpesaConfig() {
  const mode = Deno.env.get("DARAJA_MODE") === "production" ? "production" : Deno.env.get("DARAJA_MODE") === "sandbox" ? "sandbox" : "";
  return {
    mode,
    base: mode === "production" ? "https://api.safaricom.co.ke" : "https://sandbox.safaricom.co.ke",
    consumerKey: Deno.env.get("DARAJA_CONSUMER_KEY") || "",
    consumerSecret: Deno.env.get("DARAJA_CONSUMER_SECRET") || "",
    shortcode: Deno.env.get("DARAJA_SHORTCODE") || "",
    passkey: Deno.env.get("DARAJA_PASSKEY") || "",
    transactionType: Deno.env.get("DARAJA_TRANSACTION_TYPE") === "CustomerBuyGoodsOnline" ? "CustomerBuyGoodsOnline" : "CustomerPayBillOnline",
    enabled: Deno.env.get("MPESA_STK_ENABLED") === "true",
  };
}
function isConfigured(config: ReturnType<typeof mpesaConfig>) {
  return LIVE_PAYMENT_RELEASED && config.enabled && Boolean(config.mode && config.consumerKey && config.consumerSecret && config.shortcode && config.passkey);
}
async function getAccessToken(config: ReturnType<typeof mpesaConfig>) {
  const basic = btoa(config.consumerKey + ":" + config.consumerSecret);
  const response = await fetch(config.base + "/oauth/v1/generate?grant_type=client_credentials", {
    headers: { Authorization: "Basic " + basic },
  });
  const data = await response.json().catch(() => null);
  if (!response.ok || typeof data?.access_token !== "string") throw new Error("Daraja could not authenticate this payment request.");
  return data.access_token as string;
}
function stkPassword(config: ReturnType<typeof mpesaConfig>, timestamp: string) {
  return btoa(config.shortcode + config.passkey + timestamp);
}
async function queryStkPayment(config: ReturnType<typeof mpesaConfig>, token: string, checkoutRequestId: string) {
  const timestamp = timestampEAT();
  const response = await fetch(config.base + "/mpesa/stkpushquery/v1/query", {
    method: "POST",
    headers: { Authorization: "Bearer " + token, "Content-Type": "application/json" },
    body: JSON.stringify({
      BusinessShortCode: config.shortcode,
      Password: stkPassword(config, timestamp),
      Timestamp: timestamp,
      CheckoutRequestID: checkoutRequestId,
    }),
  });
  const data = await response.json().catch(() => null);
  if (!response.ok || !data) throw new Error("Safaricom could not confirm the payment status.");
  return data;
}

Deno.serve(async (request: Request) => {
  if (request.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (request.method !== "POST") return jsonResponse({ error: "Method not allowed." }, 405);

  const supabaseUrl = Deno.env.get("SUPABASE_URL") || "";
  const anonKey = Deno.env.get("SUPABASE_ANON_KEY") || Deno.env.get("SUPABASE_PUBLISHABLE_KEY") || "";
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || "";
  if (!supabaseUrl || !serviceKey) return jsonResponse({ error: "The VicPro payment service is not configured." }, 503);
  const service = createClient(supabaseUrl, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } });

  const body = await request.json().catch(() => null);
  if (!body || typeof body !== "object") return jsonResponse({ error: "Invalid payment request." }, 400);

  // Safaricom callbacks arrive without a VicPro user JWT. Verify them independently
  // with the Daraja STK Push Query API before activating a subscription.
  if (body?.Body?.stkCallback) {
    const callback = body.Body.stkCallback;
    const checkoutId = String(callback.CheckoutRequestID || "");
    const resultCode = String(callback.ResultCode ?? "");
    if (!checkoutId) return jsonResponse({ ResultCode: 0, ResultDesc: "Callback received." });

    const { data: payment } = await service.from("vicpro_payment_attempts")
      .select("*").eq("checkout_request_id", checkoutId).maybeSingle();
    if (!payment) return jsonResponse({ ResultCode: 0, ResultDesc: "No matching pending VicPro payment." });
    if (payment.status === "paid") return jsonResponse({ ResultCode: 0, ResultDesc: "Payment was already processed." });

    if (resultCode !== "0") {
      await service.from("vicpro_payment_attempts").update({
        status: "failed", result_code: resultCode,
        result_description: String(callback.ResultDesc || "Customer did not complete the M-Pesa prompt.").slice(0, 240),
      }).eq("id", payment.id);
      return jsonResponse({ ResultCode: 0, ResultDesc: "Payment failure recorded." });
    }

    try {
      const config = mpesaConfig();
      if (!isConfigured(config)) throw new Error("Payment integration is not enabled.");
      const token = await getAccessToken(config);
      const verified = await queryStkPayment(config, token, checkoutId);
      if (String(verified?.ResponseCode ?? "") !== "0" || String(verified?.ResultCode ?? "") !== "0") {
        throw new Error("Safaricom has not confirmed a completed transaction yet.");
      }

      const items = callback.CallbackMetadata?.Item;
      const getItem = (name: string) => Array.isArray(items) ? items.find((item: any) => item.Name === name)?.Value : null;
      const amount = Number(getItem("Amount"));
      const receipt = String(getItem("MpesaReceiptNumber") || "");
      const phone = normaliseKenyanPhone(String(getItem("PhoneNumber") || ""));
      if (!Number.isInteger(amount) || !receipt || !phone) throw new Error("The payment callback did not contain the required receipt details.");

      const { data: activated, error: activationError } = await service.rpc("activate_vicpro_payment", {
        p_payment_id: payment.id,
        p_mpesa_receipt: receipt,
        p_verified_amount: amount,
        p_verified_phone: phone,
      });
      if (activationError || !activated?.activated) throw new Error("The verified payment could not activate the subscription.");
      return jsonResponse({ ResultCode: 0, ResultDesc: "VicPro subscription activated." });
    } catch (error) {
      console.error("VicPro M-Pesa callback verification failed:", error instanceof Error ? error.message : "unknown error");
      await service.from("vicpro_payment_attempts").update({
        result_code: "verification_pending",
        result_description: "Safaricom callback received; independent confirmation is pending.",
      }).eq("id", payment.id);
      return jsonResponse({ ResultCode: 0, ResultDesc: "Callback received for verification." });
    }
  }

  const authorization = request.headers.get("Authorization") || "";
  if (!authorization.startsWith("Bearer ") || !anonKey) return jsonResponse({ error: "Sign in to VicPro Phone before paying." }, 401);
  const caller = createClient(supabaseUrl, anonKey, {
    global: { headers: { Authorization: authorization } },
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const { data: userData, error: userError } = await caller.auth.getUser();
  if (userError || !userData.user) return jsonResponse({ error: "Your VicPro sign-in has expired. Sign in again." }, 401);

  if (body.action !== "create-stk-push") return jsonResponse({ error: "Unsupported payment action." }, 400);
  const config = mpesaConfig();
  if (!isConfigured(config)) {
    return jsonResponse({
      code: "MPESA_NOT_CONFIGURED",
      prompt_sent: false,
      error: "M-Pesa payments are not activated for VicPro Phone yet. No payment prompt has been sent. Please try again after the administrator completes the secure Daraja setup.",
    }, 503);
  }

  const planId = typeof body.plan_id === "string" ? body.plan_id : "";
  const phone = normaliseKenyanPhone(typeof body.phone_number === "string" ? body.phone_number : "");
  if (!planId || !phone) return jsonResponse({ error: "Choose a subscription and enter a valid Kenyan M-Pesa phone number." }, 400);

  // Keep repeated taps or scripted requests from flooding a customer's phone.
  const recentCutoff = new Date(Date.now() - 10 * 60 * 1000).toISOString();
  const { count: recentPrompts, error: rateLimitError } = await service.from("vicpro_payment_attempts")
    .select("id", { count: "exact", head: true })
    .eq("user_id", userData.user.id)
    .in("status", ["created", "stk_pending"])
    .gt("created_at", recentCutoff);
  if (rateLimitError) return jsonResponse({ error: "VicPro could not check recent payment requests. Please try again shortly." }, 503);
  if ((recentPrompts || 0) >= 2) {
    return jsonResponse({ error: "A payment prompt was recently requested. Check your phone and wait before requesting another prompt." }, 429);
  }

  const { data: plan, error: planError } = await service.from("vicpro_subscription_plans")
    .select("id,code,display_name,price_kes,duration_days,enabled")
    .eq("id", planId).eq("enabled", true).not("price_kes", "is", null).single();
  if (planError || !plan || !Number.isInteger(plan.price_kes) || plan.price_kes < 1) {
    return jsonResponse({ error: "That subscription is not available for purchase. Please choose another plan." }, 400);
  }

  const { data: payment, error: insertError } = await service.from("vicpro_payment_attempts").insert({
    user_id: userData.user.id, plan_id: plan.id, provider: "mpesa",
    phone_number: phone, amount_kes: plan.price_kes, amount: plan.price_kes,
    currency_code: "KES", country_code: "KE", payment_method: "mpesa_stk",
    status: "created",
  }).select("id").single();
  if (insertError || !payment) return jsonResponse({ error: "VicPro could not prepare the payment. Please try again." }, 503);

  try {
    const token = await getAccessToken(config);
    const timestamp = timestampEAT();
    const callbackUrl = supabaseUrl.replace(/\/$/, "") + "/functions/v1/vicpro-payments";
    const accountReference = ("VICPRO" + payment.id.replace(/-/g, "").slice(0, 7)).slice(0, 12);
    const stkResponse = await fetch(config.base + "/mpesa/stkpush/v1/processrequest", {
      method: "POST",
      headers: { Authorization: "Bearer " + token, "Content-Type": "application/json" },
      body: JSON.stringify({
        BusinessShortCode: config.shortcode,
        Password: stkPassword(config, timestamp),
        Timestamp: timestamp,
        TransactionType: config.transactionType,
        Amount: plan.price_kes,
        PartyA: phone,
        PartyB: config.shortcode,
        PhoneNumber: phone,
        CallBackURL: callbackUrl,
        AccountReference: accountReference,
        TransactionDesc: "VicPro " + plan.code,
      }),
    });
    const result = await stkResponse.json().catch(() => null);
    if (!stkResponse.ok || String(result?.ResponseCode ?? "") !== "0" || !result?.CheckoutRequestID) {
      await service.from("vicpro_payment_attempts").update({
        status: "failed", result_code: String(result?.errorCode || result?.ResponseCode || stkResponse.status),
        result_description: String(result?.errorMessage || result?.ResponseDescription || "Safaricom did not accept the payment request.").slice(0, 240),
      }).eq("id", payment.id);
      return jsonResponse({ error: "Safaricom could not send the M-Pesa prompt. No subscription was activated. Please check the number and try again." }, 502);
    }
    await service.from("vicpro_payment_attempts").update({
      status: "stk_pending",
      merchant_request_id: String(result.MerchantRequestID || ""),
      checkout_request_id: String(result.CheckoutRequestID),
      result_description: "M-Pesa prompt accepted by Safaricom; awaiting customer PIN approval.",
    }).eq("id", payment.id);
    return jsonResponse({
      accepted: true, prompt_sent: true, payment_id: payment.id,
      message: "M-Pesa has sent a payment approval prompt to " + phone + ". Enter your PIN only in the official Safaricom prompt.",
    });
  } catch (error) {
    console.error("VicPro STK Push request failed:", error instanceof Error ? error.message : "unknown error");
    await service.from("vicpro_payment_attempts").update({
      status: "failed", result_code: "request_error",
      result_description: "Could not contact the M-Pesa payment service.",
    }).eq("id", payment.id);
    return jsonResponse({ error: "VicPro could not contact Safaricom. No subscription was activated." }, 502);
  }
});
