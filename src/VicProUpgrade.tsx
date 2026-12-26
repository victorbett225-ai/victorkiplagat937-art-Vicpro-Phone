import { useEffect, useMemo, useState } from "react";
import type { SupabaseClient } from "@supabase/supabase-js";
import { CreditCard, Smartphone, ShieldCheck, X, RefreshCw, CheckCircle2, AlertCircle } from "lucide-react";
import "./vicpro-admin.css";

type Plan = {
  id: string; code: "day" | "week" | "month" | "year"; display_name: string;
  duration_days: number; price_kes: number | null; assistant_daily_limit: number;
  describer_daily_limit: number; describer_enabled: boolean; enabled: boolean;
};
type Subscription = { id: string; starts_at: string; expires_at: string; plan?: { code: string; display_name: string } | null };
type Props = { client: SupabaseClient; onClose: () => void };

export default function VicProUpgrade({ client, onClose }: Props) {
  const [plans, setPlans] = useState<Plan[]>([]);
  const [selectedId, setSelectedId] = useState("");
  const [phone, setPhone] = useState("");
  const [subscription, setSubscription] = useState<Subscription | null>(null);
  const [loading, setLoading] = useState(true);
  const [paying, setPaying] = useState(false);
  const [checking, setChecking] = useState(false);
  const [paymentPending, setPaymentPending] = useState(false);
  const [pendingPaymentId, setPendingPaymentId] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const selectedPlan = useMemo(() => plans.find(plan => plan.id === selectedId) || null, [plans, selectedId]);

  async function load() {
    setLoading(true); setError("");
    const [planResult, subscriptionResult] = await Promise.all([
      client.functions.invoke("vicpro-admin", { body: { action: "public-plans" } }),
      client.functions.invoke("vicpro-admin", { body: { action: "my-subscription" } }),
    ]);
    if (planResult.error) {
      setError("Subscription options are being prepared. Please check again after the VicPro subscription service is deployed.");
    } else {
      const available = Array.isArray(planResult.data?.plans) ? planResult.data.plans as Plan[] : [];
      setPlans(available);
      setSelectedId(current => available.some(plan => plan.id === current) ? current : (available[0]?.id || ""));
    }
    if (!subscriptionResult.error) setSubscription(subscriptionResult.data?.subscription || null);
    setLoading(false);
  }

  useEffect(() => { void load(); }, []);

  async function startPayment() {
    if (!selectedPlan || !selectedPlan.enabled || selectedPlan.price_kes === null || selectedPlan.price_kes < 1 || !phone.trim()) {
      setError("This subscription duration is visible, but the VicPro owner has not set its price and enabled checkout yet.");
      return;
    }
    setPaying(true); setError(""); setNotice("");
    const { data, error: invokeError } = await client.functions.invoke("vicpro-payments", {
      body: { action: "create-stk-push", plan_id: selectedPlan.id, phone_number: phone.trim() },
    });
    setPaying(false);
    if (invokeError || !data) {
      let detail: any = null;
      try { detail = await (invokeError as any)?.context?.json?.(); } catch {}
      setError(detail?.error || data?.error || "M-Pesa payments are not activated yet. No payment prompt has been sent.");
      return;
    }
    if (data.prompt_sent === true) {
      setPaymentPending(true);
      setPendingPaymentId(data.payment_id || "");
      setNotice(data.message || "The M-Pesa prompt was sent. Complete approval on your phone; VicPro is checking for Safaricom confirmation.");
      return;
    }
    setError(data.error || "No payment prompt was sent.");
  }

  useEffect(() => {
    if (!pendingPaymentId) return;
    let active = true;
    let attempts = 0;
    const timer = window.setInterval(async () => {
      attempts += 1;
      const { data, error: statusError } = await client.functions.invoke("vicpro-admin", {
        body: { action: "my-payment-status", payment_id: pendingPaymentId },
      });
      if (!active || statusError || !data?.payment) {
        if (attempts >= 48 && active) {
          setPendingPaymentId("");
          setNotice("Payment confirmation is taking longer than expected. Check your M-Pesa message, then refresh subscription status.");
        }
        return;
      }
      const status = data.payment.status;
      if (status === "paid") {
        setPendingPaymentId("");
        setPaymentPending(false);
        const { data: subscriptionData } = await client.functions.invoke("vicpro-admin", { body: { action: "my-subscription" } });
        if (!active) return;
        setSubscription(subscriptionData?.subscription || null);
        setNotice("Payment confirmed by Safaricom. Your VicPro subscription is now active.");
      } else if (status === "failed" || status === "cancelled") {
        setPendingPaymentId("");
        setPaymentPending(false);
        setError(data.payment.result_description || "The M-Pesa payment was not completed. Your subscription has not been activated.");
      } else if (attempts >= 48) {
        setPendingPaymentId("");
        setPaymentPending(false);
        setNotice("Payment is still awaiting Safaricom confirmation. Check your M-Pesa message and refresh subscription status before trying again.");
      }
    }, 5000);
    return () => { active = false; window.clearInterval(timer); };
  }, [pendingPaymentId, client]);

  async function refreshSubscription() {
    setChecking(true); setError("");
    const { data, error: invokeError } = await client.functions.invoke("vicpro-admin", { body: { action: "my-subscription" } });
    setChecking(false);
    if (invokeError) { setError("Could not refresh subscription status. Try again."); return; }
    setSubscription(data?.subscription || null);
    setNotice(data?.subscription ? "Your subscription status has been refreshed." : "No active paid subscription is recorded yet.");
  }

  const expiry = subscription?.expires_at ? new Date(subscription.expires_at).toLocaleString("en-KE", { dateStyle: "medium", timeStyle: "short", timeZone: "Africa/Nairobi" }) : "";

  return <section className="vicpro-upgrade-panel" aria-labelledby="vicpro-upgrade-title">
    <header className="vicpro-upgrade-heading">
      <div><h3 id="vicpro-upgrade-title">Upgrade your VicPro AI access</h3><p>Subscriptions are optional. You can continue using your free daily allowance.</p></div>
      <button type="button" className="secondary-action" onClick={onClose}><X aria-hidden="true" /> Close</button>
    </header>

    {subscription && <div className="vicpro-upgrade-notice success" role="status">
      <b><CheckCircle2 aria-hidden="true" /> Active subscription: {subscription.plan?.display_name || "Paid VicPro plan"}</b>
      <div>Access expires: {expiry}</div>
    </div>}

    <div className="vicpro-admin-section">
      <h4>Choose a subscription duration</h4>
      <div className="vicpro-upgrade-plan-list">
        {plans.length ? plans.map(plan => <button type="button" key={plan.id} className={"vicpro-upgrade-plan " + (selectedId === plan.id ? "selected" : "")} aria-pressed={selectedId === plan.id} onClick={() => { setSelectedId(plan.id); setError(""); setNotice(""); }}>
          <b>{plan.display_name}</b>
          <strong>{plan.price_kes !== null && plan.price_kes > 0 ? "KSh " + Number(plan.price_kes).toLocaleString("en-KE") : "Price not set yet"}</strong>
          <small>{plan.duration_days} day{plan.duration_days === 1 ? "" : "s"} · {plan.assistant_daily_limit < 0 ? "Unlimited" : plan.assistant_daily_limit} AI questions/day</small>
          <small>{plan.describer_enabled ? (plan.describer_daily_limit < 0 ? "Unlimited" : plan.describer_daily_limit) + " AI descriptions/day" : "AI Describer not included"}</small>
          <small>{plan.enabled && plan.price_kes !== null && plan.price_kes > 0 ? "Available for purchase" : "Awaiting owner setup — checkout not open"}</small>
        </button>) : <p className="muted">{loading ? "Loading available subscription plans…" : "Paid subscription durations and prices have not been published by the VicPro owner yet. The free plan remains available."}</p>}
      </div>
      {plans.length > 0 && !plans.some(plan => plan.enabled && plan.price_kes !== null && plan.price_kes > 0) && <div className="vicpro-admin-note"><b>These subscription durations are now listed</b><span>The VicPro owner still needs to set the price and publish each plan in the Super Admin Dashboard. Until that is done, users can view the one-day, one-week, one-month and one-year options, but cannot start an M-Pesa payment.</span></div>}
    </div>

    <div className="vicpro-upgrade-fields">
      <label htmlFor="vicpro-mpesa-phone">M-Pesa phone number
        <input id="vicpro-mpesa-phone" type="tel" inputMode="tel" autoComplete="tel" placeholder="+254 7XX XXX XXX" value={phone} onChange={event => setPhone(event.target.value)} />
      </label>
      <label htmlFor="vicpro-payment-amount">Amount to pay (KES)
        <input id="vicpro-payment-amount" type="text" readOnly aria-readonly="true" value={selectedPlan?.price_kes !== null && selectedPlan?.price_kes !== undefined ? Number(selectedPlan.price_kes).toLocaleString("en-KE") : ""} placeholder={selectedPlan ? "The owner has not set this plan's price yet" : "Choose a subscription first"} />
      </label>
    </div>

    {error && <p className="vicpro-upgrade-notice error" role="alert"><AlertCircle aria-hidden="true" /> {error}</p>}
    {notice && <p className="vicpro-upgrade-notice success" role="status"><CheckCircle2 aria-hidden="true" /> {notice}</p>}

    <div className="vicpro-admin-note"><b>Secure M-Pesa payment</b><span>When the integration is activated, pressing Pay will send an official Safaricom STK Push to this number. Enter your M-Pesa PIN only in the prompt from Safaricom. VicPro never asks for or stores your PIN. The amount is determined by the selected plan, and payment must be confirmed before access changes.</span></div>
    <div className="vicpro-admin-note"><b>Not activated yet</b><span>Until the VicPro owner configures and enables the Daraja service, pressing the payment button will return a notice and will not send any prompt or collect money.</span></div>

    <div className="vicpro-admin-footer">
      <span>{paymentPending ? "Waiting for Safaricom payment confirmation…" : "Subscriptions do not renew automatically."}</span>
      <div className="vicpro-upgrade-buttons">
        <button type="button" className="secondary-action" disabled={checking} onClick={() => void refreshSubscription()}><RefreshCw aria-hidden="true" /> {checking ? "Checking…" : "Refresh subscription"}</button>
        <button type="button" className="primary" disabled={loading || paying || paymentPending || !selectedPlan || !selectedPlan.enabled || selectedPlan.price_kes === null || selectedPlan.price_kes < 1 || !phone.trim()} onClick={() => void startPayment()}><Smartphone aria-hidden="true" /> {paying ? "Checking payment service…" : paymentPending ? "Waiting for payment…" : "Send M-Pesa prompt"}</button>
      </div>
    </div>
  </section>;
}
