import { useEffect, useMemo, useState } from "react";
import type { SupabaseClient } from "@supabase/supabase-js";
import { CreditCard, ShieldCheck, X, RefreshCw, CheckCircle2, AlertCircle, Globe2 } from "lucide-react";
import "./vicpro-admin.css";

type Plan = {
  id: string; code: "day" | "week" | "month" | "year"; display_name: string;
  duration_days: number; price_kes: number | null; assistant_daily_limit: number;
  describer_daily_limit: number; describer_enabled: boolean; enabled: boolean;
};
type Subscription = { id: string; starts_at: string; expires_at: string; plan?: { code: string; display_name: string } | null };
type Props = { client: SupabaseClient; onClose: () => void };
type CheckoutStatus = { configured?: boolean; message?: string; live_payments_enabled?: boolean };

const APP_RETURN_PATH = "/victorkiplagat937-art-Vicpro-Phone/";

export default function VicProUpgrade({ client, onClose }: Props) {
  const [plans, setPlans] = useState<Plan[]>([]);
  const [selectedId, setSelectedId] = useState("");
  const [subscription, setSubscription] = useState<Subscription | null>(null);
  const [loading, setLoading] = useState(true);
  const [paying, setPaying] = useState(false);
  const [checking, setChecking] = useState(false);
  const [checkoutReady, setCheckoutReady] = useState(false);
  const [pendingReference, setPendingReference] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const selectedPlan = useMemo(() => plans.find(plan => plan.id === selectedId) || null, [plans, selectedId]);

  async function refreshSubscription() {
    const { data, error: invokeError } = await client.functions.invoke("vicpro-admin", {
      body: { action: "my-subscription" },
    });
    if (!invokeError) setSubscription(data?.subscription || null);
    return !invokeError;
  }

  async function load() {
    setLoading(true);
    setError("");
    const [planResult, subscriptionResult, checkoutResult] = await Promise.all([
      client.functions.invoke("vicpro-admin", { body: { action: "public-plans" } }),
      client.functions.invoke("vicpro-admin", { body: { action: "my-subscription" } }),
      client.functions.invoke("vicpro-global-payments", { body: { action: "checkout-status" } }),
    ]);
    if (planResult.error) {
      setError("Subscription options are temporarily unavailable. Please check again later.");
    } else {
      const available = Array.isArray(planResult.data?.plans) ? planResult.data.plans as Plan[] : [];
      setPlans(available);
      setSelectedId(current => available.some(plan => plan.id === current) ? current : (available[0]?.id || ""));
    }
    if (!subscriptionResult.error) setSubscription(subscriptionResult.data?.subscription || null);
    const checkout = checkoutResult.data as CheckoutStatus | null;
    setCheckoutReady(Boolean(checkout?.configured));
    setNotice(checkout?.message || "Global checkout setup is not complete yet.");
    setLoading(false);

    // Flutterwave returns the customer to this page with tx_ref and transaction_id.
    // Those values are only lookup hints; the Edge Function verifies the transaction
    // directly with Flutterwave before an entitlement can be activated.
    const params = new URLSearchParams(window.location.search);
    const txRef = params.get("tx_ref") || "";
    const transactionId = params.get("transaction_id") || "";
    const returnedStatus = (params.get("status") || "").toLowerCase();
    if (txRef && transactionId && returnedStatus === "successful") {
      setNotice("Payment return received. VicPro is independently verifying it with the payment provider.");
      setPendingReference(txRef);
      const { data, error: verifyError } = await client.functions.invoke("vicpro-global-payments", {
        body: { action: "verify-checkout", tx_ref: txRef, transaction_id: transactionId },
      });
      if (!verifyError && data?.status === "paid") {
        setPendingReference("");
        await refreshSubscription();
        setNotice("Payment verified. Your VicPro subscription is now active.");
      } else if (verifyError || data?.status === "pending") {
        setNotice("Payment is not confirmed yet. VicPro will keep checking the provider status. Your subscription activates only after verification.");
      } else if (data?.status === "failed") {
        setPendingReference("");
        setError("The payment was not completed. Your subscription has not been activated.");
      }
    } else if (txRef && ["cancelled", "failed"].includes(returnedStatus)) {
      setPendingReference(txRef);
      setNotice("The checkout did not finish successfully. VicPro is checking the final payment status.");
    }
    if (txRef || transactionId || returnedStatus) {
      window.history.replaceState({}, document.title, window.location.pathname);
    }
  }

  useEffect(() => { void load(); }, []);

  async function startPayment() {
    if (!selectedPlan || !selectedPlan.enabled || selectedPlan.price_kes === null || selectedPlan.price_kes < 1) {
      setError("This subscription is not currently available for purchase.");
      return;
    }
    setPaying(true);
    setError("");
    setNotice("");
    const { data, error: invokeError } = await client.functions.invoke("vicpro-global-payments", {
      body: { action: "create-checkout", plan_id: selectedPlan.id },
    });
    setPaying(false);
    if (invokeError || !data) {
      let detail: any = null;
      try { detail = await (invokeError as any)?.context?.json?.(); } catch {}
      setError(detail?.error || data?.error || "Global checkout is not configured yet. No payment was requested.");
      return;
    }
    if (typeof data.checkout_url === "string" && data.checkout_url.startsWith("https://")) {
      setNotice("Opening the secure payment page. VicPro will verify the result before activating your subscription.");
      window.location.assign(data.checkout_url);
      return;
    }
    setError(data.error || "VicPro could not open a secure payment page.");
  }

  useEffect(() => {
    if (!pendingReference) return;
    let active = true;
    let attempts = 0;
    const timer = window.setInterval(async () => {
      attempts += 1;
      const { data, error: statusError } = await client.functions.invoke("vicpro-global-payments", {
        body: { action: "payment-status", tx_ref: pendingReference },
      });
      if (!active) return;
      if (!statusError && data?.payment?.status === "paid") {
        window.clearInterval(timer);
        setPendingReference("");
        await refreshSubscription();
        if (active) setNotice("Payment verified. Your VicPro subscription is now active.");
      } else if (!statusError && ["failed", "cancelled"].includes(data?.payment?.status)) {
        window.clearInterval(timer);
        setPendingReference("");
        setError(data.payment.result_description || "The payment was not completed. Your subscription has not been activated.");
      } else if (attempts >= 48) {
        window.clearInterval(timer);
        setPendingReference("");
        setNotice("Payment confirmation is still pending. Refresh your subscription status before trying another payment.");
      }
    }, 5000);
    return () => { active = false; window.clearInterval(timer); };
  }, [pendingReference, client]);

  async function handleRefresh() {
    setChecking(true);
    setError("");
    const ok = await refreshSubscription();
    setChecking(false);
    setNotice(ok ? "Your subscription status has been refreshed." : "Could not refresh subscription status. Please try again.");
  }

  const expiry = subscription?.expires_at
    ? new Date(subscription.expires_at).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" })
    : "";

  return <section className="vicpro-upgrade-panel" aria-labelledby="vicpro-upgrade-title">
    <header className="vicpro-upgrade-heading">
      <div>
        <h3 id="vicpro-upgrade-title">Upgrade your VicPro AI access</h3>
        <p>Subscriptions are optional. You can continue using your free daily allowance.</p>
      </div>
      <button type="button" className="secondary-action" onClick={onClose}><X aria-hidden="true" /> Close</button>
    </header>

    {subscription && <div className="vicpro-upgrade-notice success" role="status">
      <b><CheckCircle2 aria-hidden="true" /> Active subscription: {subscription.plan?.display_name || "Paid VicPro plan"}</b>
      <div>Access expires: {expiry}</div>
    </div>}

    <div className="vicpro-admin-note" role="note">
      <b><Globe2 aria-hidden="true" /> Global payment access</b>
      <span>Customers can use payment methods offered by the provider for their country. This first checkout phase uses the published VicPro prices in Kenyan shillings (KES); an international card issuer may convert the charge to the cardholder's currency. Payment availability depends on provider coverage and the customer's bank or card issuer.</span>
    </div>

    <div className="vicpro-admin-section">
      <h4>Choose a subscription duration</h4>
      <div className="vicpro-upgrade-plan-list">
        {plans.length ? plans.map(plan => <button
          type="button"
          key={plan.id}
          className={"vicpro-upgrade-plan " + (selectedId === plan.id ? "selected" : "")}
          aria-pressed={selectedId === plan.id}
          onClick={() => { setSelectedId(plan.id); setError(""); }}>
          <b>{plan.display_name}</b>
          <strong>{plan.price_kes !== null && plan.price_kes > 0 ? "KES " + Number(plan.price_kes).toLocaleString() : "Price not set yet"}</strong>
          <small>{plan.duration_days} day{plan.duration_days === 1 ? "" : "s"} · {plan.assistant_daily_limit < 0 ? "Unlimited" : plan.assistant_daily_limit} AI questions/day</small>
          <small>{plan.describer_enabled ? (plan.describer_daily_limit < 0 ? "Unlimited" : plan.describer_daily_limit) + " AI descriptions/day" : "AI Describer not included"}</small>
          <small>{plan.enabled && plan.price_kes !== null && plan.price_kes > 0 ? "Available for purchase" : "Not available for purchase yet"}</small>
        </button>) : <p className="muted">{loading ? "Loading available subscription plans…" : "Paid subscription prices have not been published by the VicPro owner yet. The free plan remains available."}</p>}
      </div>
    </div>

    {error && <p className="vicpro-upgrade-notice error" role="alert"><AlertCircle aria-hidden="true" /> {error}</p>}
    {notice && <p className={"vicpro-upgrade-notice " + (checkoutReady ? "success" : "")} role="status">{notice}</p>}

    <div className="vicpro-admin-note">
      <b><ShieldCheck aria-hidden="true" /> Secure provider checkout</b>
      <span>VicPro never asks for or stores your card number, security code, wallet PIN or banking password. Payment details are entered only on the payment provider's secure page. A payment notification alone is not enough: VicPro verifies the transaction, amount, currency and reference directly with the provider before activating access.</span>
    </div>

    {!checkoutReady && <div className="vicpro-admin-note">
      <b>Sandbox setup required</b>
      <span>The global checkout is prepared, but the administrator must add Flutterwave test credentials in Supabase before sandbox payments can be tried. No live payments or customer charges are enabled.</span>
    </div>}

    <div className="vicpro-admin-footer">
      <span>{pendingReference ? "Checking payment confirmation…" : "Subscriptions do not renew automatically."}</span>
      <div className="vicpro-upgrade-buttons">
        <button type="button" className="secondary-action" disabled={checking} onClick={() => void handleRefresh()}><RefreshCw aria-hidden="true" /> {checking ? "Checking…" : "Refresh subscription"}</button>
        <button type="button" className="primary" disabled={loading || paying || Boolean(pendingReference) || !checkoutReady || !selectedPlan || !selectedPlan.enabled || selectedPlan.price_kes === null || selectedPlan.price_kes < 1} onClick={() => void startPayment()}><CreditCard aria-hidden="true" /> {paying ? "Opening secure checkout…" : "Continue to secure payment"}</button>
      </div>
    </div>
  </section>;
}
