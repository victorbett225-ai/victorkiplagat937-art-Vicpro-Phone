import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2";

const LIVE_PAYMENT_RELEASED = false;
const RETURN_URL = "https://victorbett225-ai.github.io/victorkiplagat937-art-Vicpro-Phone/";
const FLUTTERWAVE_API = "https://api.flutterwave.com/v3";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type, verif-hash",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Cache-Control": "no-store",
};

function jsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
}

function constantTimeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let result = 0;
  for (let i = 0; i < a.length; i++) result |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return result === 0;
}

function flutterwaveConfig() {
  const mode = (Deno.env.get("FLW_MODE") || "disabled").trim().toLowerCase();
  const secretKey = (Deno.env.get("FLW_SECRET_KEY") || "").trim();
  const secretHash = (Deno.env.get("FLW_SECRET_HASH") || "").trim();
  const testEnabled = Deno.env.get("FLW_TEST_CHECKOUT_ENABLED") === "true";
  const testKey = secretKey.startsWith("FLWSECK_TEST-");
  const testReady = mode === "test" && testEnabled && testKey;
  const liveReady = LIVE_PAYMENT_RELEASED && mode === "live"
    && Deno.env.get("FLW_LIVE_CHECKOUT_ENABLED") === "true"
    && secretKey.length > 0;
  return { mode, secretKey, secretHash, ready: testReady || liveReady, testReady };
}

async function verifyFlutterwaveTransaction(secretKey: string, transactionId: string | number) {
  const response = await fetch(
    FLUTTERWAVE_API + "/transactions/" + encodeURIComponent(String(transactionId)) + "/verify",
    { headers: { Authorization: "Bearer " + secretKey, Accept: "application/json" } },
  );
  const payload = await response.json().catch(() => null);
  if (!response.ok || payload?.status !== "success" || !payload?.data) {
    throw new Error("Flutterwave could not verify the transaction.");
  }
  return payload.data as Record<string, unknown>;
}

async function activateVerifiedPayment(
  service: ReturnType<typeof createClient>,
  secretKey: string,
  payment: Record<string, any>,
  transactionId: string | number,
) {
  const verified = await verifyFlutterwaveTransaction(secretKey, transactionId);
  const status = String(verified.status || "").toLowerCase();
  const verifiedReference = String(verified.tx_ref || "");
  const currency = String(verified.currency || "").toUpperCase();
  const amount = Number(verified.amount);
  const expectedAmount = Number(payment.amount);
  const providerTransactionId = String(verified.id || transactionId);

  if (status !== "successful") {
    if (status === "failed" || status === "cancelled") {
      await service.from("vicpro_payment_attempts").update({
        status: "failed",
        result_code: status,
        result_description: "Flutterwave reports that this payment was not successful.",
      }).eq("id", payment.id).neq("status", "paid");
      return { activated: false, status: "failed" };
    }
    await service.from("vicpro_payment_attempts").update({
      status: "verification_pending",
      result_description: "Flutterwave has not marked this payment successful yet.",
    }).eq("id", payment.id).neq("status", "paid");
    return { activated: false, status: "pending" };
  }

  if (verifiedReference !== payment.provider_reference
    || currency !== payment.currency_code
    || !Number.isFinite(amount)
    || amount < expectedAmount) {
    await service.from("vicpro_payment_attempts").update({
      status: "verification_pending",
      result_code: "verification_mismatch",
      result_description: "The provider response did not match VicPro's expected reference, amount or currency.",
    }).eq("id", payment.id).neq("status", "paid");
    return { activated: false, status: "verification_mismatch" };
  }

  const { data, error } = await service.rpc("activate_vicpro_global_payment", {
    p_payment_id: payment.id,
    p_provider_transaction_id: providerTransactionId,
    p_verified_amount: amount,
    p_verified_currency: currency,
    p_verified_reference: verifiedReference,
  });
  if (error || !data?.activated) {
    console.error("VicPro could not activate a verified Flutterwave payment:", error?.message || "Activation not confirmed");
    throw new Error("The verified payment could not activate the VicPro subscription. Support can investigate using the payment reference.");
  }
  return { activated: true, status: "paid", subscription: data };
}

Deno.serve(async (request: Request) => {
  if (request.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (request.method !== "POST") return jsonResponse({ error: "Method not allowed." }, 405);

  const supabaseUrl = Deno.env.get("SUPABASE_URL") || "";
  const anonKey = Deno.env.get("SUPABASE_ANON_KEY") || Deno.env.get("SUPABASE_PUBLISHABLE_KEY") || "";
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || "";
  if (!supabaseUrl || !serviceKey) return jsonResponse({ error: "The VicPro payment service is not configured." }, 503);
  const service = createClient(supabaseUrl, serviceKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  const webhookHash = request.headers.get("verif-hash");
  const body = await request.json().catch(() => null);
  if (!body || typeof body !== "object") return jsonResponse({ error: "Invalid payment request." }, 400);

  // Flutterwave webhook endpoint. Always verify the configured dashboard hash and
  // independently retrieve the transaction from Flutterwave before activating access.
  if (webhookHash !== null) {
    const config = flutterwaveConfig();
    if (!config.secretHash) return jsonResponse({ error: "Webhook verification is not configured." }, 503);
    if (!constantTimeEqual(webhookHash, config.secretHash)) return jsonResponse({ error: "Invalid webhook signature." }, 401);

    const transactionId = body?.data?.id;
    const txRef = String(body?.data?.tx_ref || "");
    if (!transactionId || !txRef) return jsonResponse({ received: true, ignored: true });
    const { data: payment, error } = await service.from("vicpro_payment_attempts")
      .select("*").eq("provider", "flutterwave").eq("provider_reference", txRef).maybeSingle();
    if (error) return jsonResponse({ error: "Payment lookup is temporarily unavailable." }, 503);
    if (!payment || payment.status === "paid") return jsonResponse({ received: true });
    if (!config.secretKey || !config.ready) {
      await service.from("vicpro_payment_attempts").update({
        status: "verification_pending",
        result_description: "A provider notification arrived while Flutterwave verification is not enabled.",
      }).eq("id", payment.id).neq("status", "paid");
      return jsonResponse({ received: true });
    }
    try {
      await activateVerifiedPayment(service, config.secretKey, payment, transactionId);
      return jsonResponse({ received: true });
    } catch (error) {
      console.error("VicPro Flutterwave webhook verification failed:", error instanceof Error ? error.message : "unknown error");
      await service.from("vicpro_payment_attempts").update({
        status: "verification_pending",
        result_description: "Payment notification received; independent verification is pending.",
      }).eq("id", payment.id).neq("status", "paid");
      return jsonResponse({ received: true });
    }
  }

  const authorization = request.headers.get("Authorization") || "";
  if (!authorization.startsWith("Bearer ") || !anonKey) {
    return jsonResponse({ error: "Sign in to VicPro Phone before managing a payment." }, 401);
  }
  const caller = createClient(supabaseUrl, anonKey, {
    global: { headers: { Authorization: authorization } },
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const { data: userData, error: userError } = await caller.auth.getUser();
  if (userError || !userData.user) return jsonResponse({ error: "Your VicPro sign-in has expired. Sign in again." }, 401);

  const config = flutterwaveConfig();
  const action = String(body.action || "");

  if (action === "checkout-status") {
    return jsonResponse({
      provider: "Flutterwave",
      currency: "KES",
      configured: Boolean(config.ready),
      mode: config.testReady ? "sandbox" : "not_enabled",
      live_payments_enabled: false,
      message: config.ready
        ? "Sandbox checkout is configured. Live payments remain disabled."
        : "Global checkout is prepared, but Flutterwave sandbox credentials have not been configured. No payment request has been sent.",
    });
  }

  if (action === "payment-status") {
    const paymentId = typeof body.payment_id === "string" ? body.payment_id : "";
    const txRef = typeof body.tx_ref === "string" ? body.tx_ref.trim() : "";
    if (!paymentId && !txRef) return jsonResponse({ error: "A payment reference is required." }, 400);
    let paymentQuery = service.from("vicpro_payment_attempts")
      .select("id,status,currency_code,amount,result_description,paid_at,created_at")
      .eq("user_id", userData.user.id).eq("provider", "flutterwave");
    paymentQuery = paymentId ? paymentQuery.eq("id", paymentId) : paymentQuery.eq("provider_reference", txRef);
    const { data: payment, error } = await paymentQuery.maybeSingle();
    if (error) return jsonResponse({ error: "VicPro could not check this payment yet." }, 503);
    if (!payment) return jsonResponse({ error: "This payment reference does not belong to your account." }, 404);
    return jsonResponse({ payment });
  }

  if (action === "verify-checkout") {
    const txRef = typeof body.tx_ref === "string" ? body.tx_ref.trim() : "";
    const transactionId = typeof body.transaction_id === "string" || typeof body.transaction_id === "number"
      ? body.transaction_id : "";
    if (!txRef || !transactionId) return jsonResponse({ error: "The returned payment reference is incomplete." }, 400);
    if (!config.ready || !config.secretKey) return jsonResponse({ error: "Flutterwave sandbox verification is not configured yet." }, 503);
    const { data: payment, error } = await service.from("vicpro_payment_attempts")
      .select("*").eq("provider", "flutterwave").eq("provider_reference", txRef)
      .eq("user_id", userData.user.id).maybeSingle();
    if (error) return jsonResponse({ error: "VicPro could not locate this payment." }, 503);
    if (!payment) return jsonResponse({ error: "This payment reference does not belong to your VicPro account." }, 404);
    if (payment.status === "paid") return jsonResponse({ verified: true, status: "paid" });
    try {
      const result = await activateVerifiedPayment(service, config.secretKey, payment, transactionId);
      return jsonResponse({ verified: result.activated, status: result.status });
    } catch (error) {
      console.error("VicPro customer-return verification failed:", error instanceof Error ? error.message : "unknown error");
      return jsonResponse({ error: "VicPro could not confirm this payment yet. Your subscription will only activate after provider verification." }, 503);
    }
  }

  if (action !== "create-checkout") return jsonResponse({ error: "Unsupported global payment action." }, 400);
  if (!config.ready || !config.secretKey) {
    return jsonResponse({
      code: "FLUTTERWAVE_NOT_CONFIGURED",
      prompt_sent: false,
      error: "Global checkout is prepared, but the Flutterwave sandbox credentials are not configured yet. No payment request has been sent.",
    }, 503);
  }

  const planId = typeof body.plan_id === "string" ? body.plan_id : "";
  if (!planId) return jsonResponse({ error: "Choose a VicPro subscription plan first." }, 400);

  const email = String(userData.user.email || "").trim();
  if (!email) return jsonResponse({ error: "Your VicPro account needs a verified email address before checkout." }, 400);

  const recentCutoff = new Date(Date.now() - 10 * 60 * 1000).toISOString();
  const { count: recentPrompts, error: rateLimitError } = await service.from("vicpro_payment_attempts")
    .select("id", { count: "exact", head: true })
    .eq("user_id", userData.user.id)
    .eq("provider", "flutterwave")
    .in("status", ["created", "checkout_pending", "checkout_open", "verification_pending"])
    .gt("created_at", recentCutoff);
  if (rateLimitError) return jsonResponse({ error: "VicPro could not check recent payment requests. Please try again shortly." }, 503);
  if ((recentPrompts || 0) >= 2) return jsonResponse({ error: "A recent checkout is already awaiting confirmation. Check its status before opening another." }, 429);

  const { data: plan, error: planError } = await service.from("vicpro_subscription_plans")
    .select("id,code,display_name,price_kes,duration_days,enabled")
    .eq("id", planId).eq("enabled", true).not("price_kes", "is", null).single();
  if (planError || !plan || !Number.isInteger(plan.price_kes) || plan.price_kes < 1) {
    return jsonResponse({ error: "That subscription plan is not currently available for purchase." }, 400);
  }

  const paymentReference = "VICPRO-" + crypto.randomUUID();
  const { data: payment, error: insertError } = await service.from("vicpro_payment_attempts").insert({
    user_id: userData.user.id,
    plan_id: plan.id,
    provider: "flutterwave",
    phone_number: null,
    amount_kes: plan.price_kes,
    amount: plan.price_kes,
    currency_code: "KES",
    payment_method: "hosted_checkout",
    provider_reference: paymentReference,
    status: "checkout_pending",
  }).select("id").single();
  if (insertError || !payment) return jsonResponse({ error: "VicPro could not prepare this checkout. Please try again." }, 503);

  try {
    const response = await fetch(FLUTTERWAVE_API + "/payments", {
      method: "POST",
      headers: {
        Authorization: "Bearer " + config.secretKey,
        "Content-Type": "application/json",
        Accept: "application/json",
      },
      body: JSON.stringify({
        tx_ref: paymentReference,
        amount: plan.price_kes,
        currency: "KES",
        redirect_url: RETURN_URL,
        customer: {
          email,
          name: String(userData.user.user_metadata?.display_name || email.split("@")[0]).slice(0, 100),
          phonenumber: userData.user.phone || undefined,
        },
        payment_options: "card, mpesa",
        session_duration: 30,
        max_retry_attempt: 2,
        customizations: {
          title: "VicPro Phone",
          description: plan.display_name + " subscription",
        },
        meta: {
          vicpro_payment_id: payment.id,
          vicpro_plan: plan.code,
          product: "VicPro Phone subscription",
        },
      }),
    });
    const result = await response.json().catch(() => null);
    const checkoutUrl = typeof result?.data?.link === "string" ? result.data.link : "";
    if (!response.ok || result?.status !== "success" || !checkoutUrl.startsWith("https://")) {
      await service.from("vicpro_payment_attempts").update({
        status: "failed",
        result_code: String(result?.code || response.status),
        result_description: "Flutterwave did not create a secure checkout link.",
      }).eq("id", payment.id);
      console.error("VicPro Flutterwave checkout creation failed:", response.status, String(result?.message || "No checkout link returned").slice(0, 180));
      return jsonResponse({ error: "Flutterwave could not prepare a secure checkout. No subscription was activated." }, 502);
    }

    const { error: updateError } = await service.from("vicpro_payment_attempts").update({
      status: "checkout_open",
      result_description: "Secure Flutterwave checkout link created; awaiting provider confirmation.",
    }).eq("id", payment.id);
    if (updateError) {
      return jsonResponse({ error: "The checkout was created but VicPro could not save its status. Contact support before retrying." }, 503);
    }
    return jsonResponse({
      accepted: true,
      payment_id: payment.id,
      tx_ref: paymentReference,
      checkout_url: checkoutUrl,
      amount: plan.price_kes,
      currency: "KES",
      message: "Opening Flutterwave's secure checkout. Complete payment there; VicPro will verify it before activating your subscription.",
    });
  } catch (error) {
    console.error("VicPro Flutterwave checkout request failed:", error instanceof Error ? error.message : "unknown error");
    await service.from("vicpro_payment_attempts").update({
      status: "failed",
      result_code: "checkout_error",
      result_description: "Could not contact Flutterwave to create the checkout.",
    }).eq("id", payment.id);
    return jsonResponse({ error: "VicPro could not contact the payment provider. No subscription was activated." }, 502);
  }
});
