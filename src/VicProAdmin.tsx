import { useEffect, useState } from "react";
import type { SupabaseClient } from "@supabase/supabase-js";
import { ShieldCheck, Bot, CreditCard, Users, Settings, Save, X, RefreshCw, Smartphone, AlertCircle, CheckCircle2, Search, UserRound } from "lucide-react";
import "./vicpro-admin.css";

type Plan = {
  id: string; code: "day" | "week" | "month" | "year"; display_name: string;
  duration_days: number; price_kes: number | null; assistant_daily_limit: number;
  describer_daily_limit: number; describer_enabled: boolean; enabled: boolean;
};
type AdminSettings = {
  limits_enabled: boolean;
  free_assistant_daily_limit: number;
  free_describer_daily_limit: number;
  reset_timezone: "Africa/Nairobi";
};
type Owner = { email: string; registered: boolean; email_verified: boolean; role: string };
type ManagedUser = { id:string; email:string; display_name:string; email_verified:boolean; created_at:string; last_sign_in_at:string|null; banned_until:string|null; is_owner:boolean; role:string };
type Integrations = {
  mpesa: { ready: boolean; status: string; live_prompts_enabled: boolean };
  phone_verification: { ready: boolean; status: string };
  timezone: string;
};
type PlatformSettings = {
  maintenance_mode: boolean; maintenance_message: string;
  announcement_enabled: boolean; announcement_message: string;
  feature_flags: Record<string, boolean>;
};
type Props = { client: SupabaseClient; onClose: () => void };

function errorText(error: any, fallback: string) {
  return error?.message || error?.error || fallback;
}

export default function VicProAdmin({ client, onClose }: Props) {
  const [section, setSection] = useState<"ai" | "platform" | "plans" | "payments" | "users" | "owners">("ai");
  const [settings, setSettings] = useState<AdminSettings | null>(null);
  const [adminRole, setAdminRole] = useState<"primary_owner" | "super_admin" | null>(null);
  const [canManageBilling, setCanManageBilling] = useState(false);
  const [platform, setPlatform] = useState<PlatformSettings | null>(null);
  const [plans, setPlans] = useState<Plan[]>([]);
  const [owners, setOwners] = useState<Owner[]>([]);
  const [managedUsers, setManagedUsers] = useState<ManagedUser[]>([]);
  const [userSearch, setUserSearch] = useState("");
  const [usersLoading, setUsersLoading] = useState(false);
  const [userActionId, setUserActionId] = useState<string | null>(null);
  const [integrations, setIntegrations] = useState<Integrations | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [savingPlan, setSavingPlan] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  async function load() {
    setLoading(true); setError(""); setNotice("");
    const { data, error: invokeError } = await client.functions.invoke("vicpro-admin", { body: { action: "get-settings" } });
    if (invokeError || !data) {
      let detail: any = null;
      try { detail = await (invokeError as any)?.context?.json?.(); } catch {}
      setError(errorText(detail, invokeError?.message || "The Super Admin service is not available yet."));
      setLoading(false); return;
    }
    if (data.isSuperAdmin !== true) {
      setError("This account has not been authorised as a VicPro Super Admin.");
      setLoading(false); return;
    }
    setAdminRole(data.adminRole || data.role || null);
    setCanManageBilling(data.canManageBilling === true);
    setSettings(data.settings);
    setPlatform(data.platform || null);
    setPlans(Array.isArray(data.plans) ? data.plans : []);
    setOwners(Array.isArray(data.owners) ? data.owners : []);
    setIntegrations(data.integrations || null);
    setLoading(false);
  }

  useEffect(() => { void load(); }, []);

  async function saveSettings() {
    if (!settings) return;
    setSaving(true); setError(""); setNotice("");
    const { data, error: invokeError } = await client.functions.invoke("vicpro-admin", {
      body: {
        action: "save-settings",
        limits_enabled: settings.limits_enabled,
        free_assistant_daily_limit: settings.free_assistant_daily_limit,
        free_describer_daily_limit: settings.free_describer_daily_limit,
      },
    });
    setSaving(false);
    if (invokeError || !data?.saved) { setError(errorText(data, invokeError?.message || "Could not save AI limits.")); return; }
    setSettings(data.settings);
    setNotice("AI limits saved. The server will enforce the new limits for all accounts.");
  }

  async function loadUsers(search = userSearch) {
    setUsersLoading(true); setError(""); setNotice("");
    const { data, error: invokeError } = await client.functions.invoke("vicpro-admin", {
      body: { action: "list-users", query: search.trim() },
    });
    setUsersLoading(false);
    if (invokeError || !Array.isArray(data?.users)) {
      setError(errorText(data, invokeError?.message || "Could not load VicPro accounts."));
      return;
    }
    setManagedUsers(data.users);
    setNotice("Loaded " + data.users.length + " matching VicPro accounts.");
  }

  async function setUserAccess(user: ManagedUser, operation: "suspend" | "restore") {
    if (user.is_owner || user.role === "super_admin") {
      setError("Approved owner accounts cannot be restricted from this screen.");
      return;
    }
    const actionLabel = operation === "suspend" ? "suspend" : "restore";
    if (!window.confirm("Are you sure you want to " + actionLabel + " " + (user.email || user.display_name) + "?")) return;
    setUserActionId(user.id); setError(""); setNotice("");
    const { data, error: invokeError } = await client.functions.invoke("vicpro-admin", {
      body: { action: "set-user-access", user_id: user.id, operation },
    });
    setUserActionId(null);
    if (invokeError || !data?.saved) {
      setError(errorText(data, invokeError?.message || "Could not update this account."));
      return;
    }
    setNotice(data.message + " " + data.existing_sessions_note);
    await loadUsers(userSearch);
  }

  async function savePlatform() {
    if (!platform) return;
    setSaving(true); setError(""); setNotice("");
    const { data, error: invokeError } = await client.functions.invoke("vicpro-admin", {
      body: {
        action: "save-platform-settings",
        maintenance_mode: platform.maintenance_mode,
        maintenance_message: platform.maintenance_message,
        announcement_enabled: platform.announcement_enabled,
        announcement_message: platform.announcement_message,
        feature_flags: platform.feature_flags,
      },
    });
    setSaving(false);
    if (invokeError || !data?.saved) { setError(errorText(data, invokeError?.message || "Could not save platform settings.")); return; }
    setPlatform(data.platform);
    setNotice("Platform settings saved. Changes will be applied to signed-in users as they refresh VicPro.");
  }

  function updatePlan(code: Plan["code"], patch: Partial<Plan>) {
    setPlans(current => current.map(plan => plan.code === code ? { ...plan, ...patch } : plan));
  }

  async function savePlan(plan: Plan) {
    setSavingPlan(plan.code); setError(""); setNotice("");
    const { data, error: invokeError } = await client.functions.invoke("vicpro-admin", {
      body: {
        action: "save-plan", code: plan.code, price_kes: plan.price_kes,
        assistant_daily_limit: plan.assistant_daily_limit,
        describer_daily_limit: plan.describer_daily_limit,
        describer_enabled: plan.describer_enabled, enabled: plan.enabled,
      },
    });
    setSavingPlan(null);
    if (invokeError || !data?.saved) { setError(errorText(data, invokeError?.message || "Could not save this plan.")); return; }
    setPlans(current => current.map(item => item.code === plan.code ? data.plan : item));
    setNotice(plan.display_name + " settings saved.");
  }

  const sections = [
    { id: "ai" as const, label: "AI limits", icon: Bot },
    { id: "platform" as const, label: "Platform controls", icon: Settings },
    { id: "plans" as const, label: "Subscription plans", icon: CreditCard },
    { id: "payments" as const, label: "Payments and verification", icon: Settings },
    { id: "users" as const, label: "User management", icon: UserRound },
    { id: "owners" as const, label: "Owner accounts", icon: Users },
  ];

  return <section className="vicpro-admin-panel" aria-labelledby="vicpro-admin-title">
    <header className="vicpro-admin-heading">
      <div className="vicpro-admin-title-row">
        <span className="vicpro-admin-icon"><ShieldCheck aria-hidden="true" /></span>
        <div><h3 id="vicpro-admin-title">{adminRole === "primary_owner" ? "VicPro Primary Owner Dashboard" : "VicPro Super Admin Dashboard"}</h3><p>{adminRole === "primary_owner" ? "Primary Owner account — full control of VicPro settings, AI allowances and subscription prices." : "Super Admin account — service operations and user management. Subscription pricing and global AI allowances remain under the Primary Owner."}</p></div>
      </div>
      <button type="button" className="secondary-action" onClick={onClose}><X aria-hidden="true" /> Close dashboard</button>
    </header>

    <nav className="vicpro-admin-tabs" aria-label="Super Admin sections">
      {sections.map(item => <button key={item.id} type="button" className={section === item.id ? "selected" : ""} aria-current={section === item.id ? "page" : undefined} onClick={() => { setSection(item.id); setError(""); setNotice(""); }}>
        <item.icon aria-hidden="true" /> {item.label}
      </button>)}
    </nav>

    {loading ? <p className="vicpro-admin-status" role="status">Loading secure owner settings…</p> : <>
      {error && <p className="vicpro-admin-alert error" role="alert"><AlertCircle aria-hidden="true" /> {error}</p>}
      {notice && <p className="vicpro-admin-alert success" role="status"><CheckCircle2 aria-hidden="true" /> {notice}</p>}

      {section === "ai" && settings && <div className="vicpro-admin-section">
        <h4>Daily AI allowance controls</h4>
        <p className="muted">These values apply separately to each signed-in account. Limits reset automatically at midnight in Kenya time. Reinstalling or signing in on another device does not reset usage.</p>
        {!canManageBilling && <div className="vicpro-admin-note"><b>Primary Owner control</b><span>Only victorbett225@gmail.com can change global daily AI allowances. You can view the current limits here.</span></div>}
        <label className="vicpro-admin-toggle">
          <span><b>Enforce daily AI limits</b><small>Turn this on to apply free and subscription allowances. Turn it off to temporarily allow unrestricted AI requests.</small></span>
          <input type="checkbox" checked={settings.limits_enabled} disabled={!canManageBilling} onChange={event => setSettings({ ...settings, limits_enabled: event.target.checked })} />
        </label>
        <div className="vicpro-admin-grid">
          <label>Free AI Assistant requests per day
            <input type="number" min="0" max="100000" step="1" disabled={!canManageBilling} value={settings.free_assistant_daily_limit} onChange={event => setSettings({ ...settings, free_assistant_daily_limit: Math.max(0, Number(event.target.value) || 0) })} />
          </label>
          <label>Free AI Describer requests per day
            <input type="number" min="0" max="100000" step="1" disabled={!canManageBilling} value={settings.free_describer_daily_limit} onChange={event => setSettings({ ...settings, free_describer_daily_limit: Math.max(0, Number(event.target.value) || 0) })} />
          </label>
        </div>
        <div className="vicpro-admin-note"><b>Midnight reset</b><span>Daily allowance date: Africa/Nairobi. Reset happens at 00:00 EAT, not according to the user's device clock.</span></div>
        <button type="button" className="primary" disabled={saving || !canManageBilling} onClick={() => void saveSettings()}><Save aria-hidden="true" /> {saving ? "Saving…" : "Save AI limits"}</button>
      </div>}

      {section === "platform" && platform && <div className="vicpro-admin-section">
        <h4>Platform controls</h4>
        <p className="muted">Manage service availability, announcements and feature switches. All switches are enforced through server or application checks; they do not change user accounts or delete data.</p>
        <label className="vicpro-admin-toggle">
          <span><b>Maintenance mode</b><small>When enabled, ordinary members see your maintenance notice and cannot use VicPro. Super Admin owners retain access.</small></span>
          <input type="checkbox" checked={platform.maintenance_mode} onChange={event => setPlatform({ ...platform, maintenance_mode: event.target.checked })} />
        </label>
        <label>Maintenance message
          <textarea rows={3} maxLength={1000} value={platform.maintenance_message} onChange={event => setPlatform({ ...platform, maintenance_message: event.target.value })} />
        </label>
        <label className="vicpro-admin-toggle">
          <span><b>Service announcement</b><small>Show an announcement banner to signed-in members.</small></span>
          <input type="checkbox" checked={platform.announcement_enabled} onChange={event => setPlatform({ ...platform, announcement_enabled: event.target.checked })} />
        </label>
        <label>Announcement message
          <textarea rows={3} maxLength={1000} value={platform.announcement_message} onChange={event => setPlatform({ ...platform, announcement_message: event.target.value })} />
        </label>
        <h4>Feature availability</h4>
        <div className="vicpro-admin-feature-grid">
          {([
            ["ai_assistant","VicPro AI Assistant"],
            ["ai_describer","AI Describer (camera and screen descriptions)"],
            ["voice_calls","Internet voice calls"],
            ["video_calls","Internet video calls"],
            ["attachments","Message attachments"],
            ["groups","Group conversations"],
            ["web_search","AI web search"],
            ["phone_verification","Optional phone verification"],
          ] as [string,string][]).map(([key,label]) => <label className="vicpro-admin-check" key={key}>
            <input type="checkbox" checked={platform.feature_flags?.[key] !== false} onChange={event => setPlatform({
              ...platform, feature_flags: { ...(platform.feature_flags || {}), [key]: event.target.checked }
            })} /> {label}
          </label>)}
        </div>
        <div className="vicpro-admin-note"><b>Safety note</b><span>Phone verification remains separately inactive until its SMS release is approved. M-Pesa prompts remain blocked by their own release lock. Turning on a feature here does not activate an external paid provider.</span></div>
        <button type="button" className="primary" disabled={saving} onClick={() => void savePlatform()}><Save aria-hidden="true" /> {saving ? "Saving…" : "Save platform controls"}</button>
      </div>}

      {section === "plans" && <div className="vicpro-admin-section">
        <h4>Optional subscription durations</h4>
        <p className="muted">Users can remain on the free plan. Paid durations are one day, one week, one month and one year. The Primary Owner sets the KES prices and separate daily AI allowances. Purchases do not renew automatically.</p>
        {!canManageBilling && <div className="vicpro-admin-note"><b>Primary Owner billing control</b><span>You can view the paid plans, but only victorbett225@gmail.com can change their prices, allowances or availability.</span></div>}
        <div className="vicpro-plan-grid">
          {plans.map(plan => <article className="vicpro-plan-admin-card" key={plan.code}>
            <div className="vicpro-plan-admin-head"><h5>{plan.display_name}</h5><span>{plan.duration_days} day{plan.duration_days === 1 ? "" : "s"}</span></div>
            <label>Price (KES)
              <input type="number" min="1" step="1" disabled={!canManageBilling} value={plan.price_kes ?? ""} placeholder="Enter price" onChange={event => updatePlan(plan.code, { price_kes: event.target.value === "" ? null : Math.max(1, Number(event.target.value) || 1) })} />
            </label>
            <label>AI Assistant requests per day
              <input type="number" min="-1" step="1" disabled={!canManageBilling} value={plan.assistant_daily_limit} onChange={event => updatePlan(plan.code, { assistant_daily_limit: Number(event.target.value) })} />
            </label>
            <label>AI Describer requests per day
              <input type="number" min="-1" step="1" disabled={!canManageBilling} value={plan.describer_daily_limit} onChange={event => updatePlan(plan.code, { describer_daily_limit: Number(event.target.value) })} />
            </label>
            <label className="vicpro-admin-check"><input type="checkbox" checked={plan.describer_enabled} disabled={!canManageBilling} onChange={event => updatePlan(plan.code, { describer_enabled: event.target.checked })} /> Include AI Describer</label>
            <label className="vicpro-admin-check"><input type="checkbox" checked={plan.enabled} disabled={!canManageBilling || !plan.price_kes || plan.price_kes < 1} onChange={event => updatePlan(plan.code, { enabled: event.target.checked })} /> Make this plan available to users</label>
            <button type="button" className="secondary-action" disabled={!canManageBilling || savingPlan === plan.code || !plan.price_kes} onClick={() => void savePlan(plan)}><Save aria-hidden="true" /> {savingPlan === plan.code ? "Saving…" : "Save " + plan.code + " plan"}</button>
          </article>)}
        </div>
        <p className="vicpro-admin-note"><b>Limit values:</b><span>Use 0 to block that feature on the plan. Use -1 to allow unlimited daily requests for that feature. Keep both allowances positive unless you intentionally want to block one.</span></p>
      </div>}

      {section === "payments" && <div className="vicpro-admin-section">
        <h4>Payment and phone-verification readiness</h4>
        <article className="vicpro-integration-card">
          <div className="vicpro-integration-title"><CreditCard aria-hidden="true" /><div><b>M-Pesa Express (Daraja STK Push)</b><small>Collect subscription payments through the user's Safaricom payment prompt.</small></div><span className={integrations?.mpesa.ready ? "status-ready" : "status-pending"}>{integrations?.mpesa.ready ? "Configured" : "Not activated"}</span></div>
          <p>Users will enter their Kenyan M-Pesa number, choose a duration and see the plan price. The amount is verified by VicPro's server. Their M-Pesa PIN is entered only in the official Safaricom prompt.</p>
          <div className="vicpro-admin-note"><b>No prompts are sent right now</b><span>Daraja remains disabled until the owner adds the approved Business Till or PayBill, production/sandbox credentials and enables the server-side integration. Payment funds settle to the Safaricom business shortcode/account configured for VicPro.</span></div>
          <h5>Secure Supabase Edge Function secrets required</h5>
          <ul>
            <li>DARAJA_MODE (sandbox or production)</li><li>DARAJA_CONSUMER_KEY</li><li>DARAJA_CONSUMER_SECRET</li><li>DARAJA_SHORTCODE (VicPro Business Till or PayBill)</li><li>DARAJA_PASSKEY</li><li>MPESA_STK_ENABLED (must remain false until testing is approved)</li><li>Optional DARAJA_TRANSACTION_TYPE (CustomerPayBillOnline or CustomerBuyGoodsOnline, according to the registered shortcode)</li>
          </ul>
          <p className="muted">Do not paste these values into the app or a public repository. They belong in Supabase Edge Function Secrets. A live M-Pesa business shortcode must be registered to the owner/business that should receive the money.</p><div className="vicpro-admin-note"><b>Future wallet provider slot</b><span>The payments section is structured so another approved payment or wallet provider can be added later. No VicPro wallet balance, deposit, withdrawal or payout provider is activated in this release because those wallet rules and provider have not yet been selected.</span></div>
        </article>
        <article className="vicpro-integration-card">
          <div className="vicpro-integration-title"><Smartphone aria-hidden="true" /><div><b>Optional phone-number verification</b><small>Verify that a phone number belongs to the account holder.</small></div><span className={integrations?.phone_verification.ready ? "status-ready" : "status-pending"}>{integrations?.phone_verification.ready ? "Configured" : "Not activated"}</span></div>
          <p>Email-first signup remains unchanged. Phone verification is optional and will not block account creation. SMS verification will only send when the selected provider is configured and enabled.</p>
          <div className="vicpro-admin-note"><b>Provider configuration is pending</b><span>Africa's Talking is the proposed Kenyan SMS provider. After the owner approves activation, the secure Supabase Function Secrets will require AFRICASTALKING_API_KEY, AFRICASTALKING_USERNAME, optional AFRICASTALKING_SENDER_ID, AFRICASTALKING_MODE, VICPRO_OTP_SECRET and VICPRO_PHONE_OTP_ENABLED. The verification release gate is currently off, so no SMS is sent. Confirm the sender ID, account balance and per-message charges before enabling it.</span></div>
        </article>
      </div>}

      {section === "users" && <div className="vicpro-admin-section">
        <h4>VicPro user accounts</h4>
        <p className="muted">Search by email address or display name. You can suspend or restore ordinary user sign-in. The two approved Super Admin owners are protected from restriction here.</p>
        <form className="vicpro-user-search" onSubmit={event => { event.preventDefault(); void loadUsers(userSearch); }}>
          <label htmlFor="vicpro-admin-user-search">Search users by name or email</label>
          <div className="vicpro-user-search-row">
            <input id="vicpro-admin-user-search" type="search" value={userSearch} onChange={event => setUserSearch(event.target.value)} placeholder="Enter a name or email address" />
            <button type="submit" className="primary" disabled={usersLoading}><Search aria-hidden="true" /> {usersLoading ? "Searching…" : "Search users"}</button>
          </div>
        </form>
        <button type="button" className="secondary-action" disabled={usersLoading} onClick={() => void loadUsers("")}><RefreshCw aria-hidden="true" /> Load recent users</button>
        {usersLoading && <p role="status">Loading VicPro accounts…</p>}
        {!usersLoading && !managedUsers.length && <p className="muted">No accounts are loaded. Search for a name or email address, or load recent users.</p>}
        <div className="vicpro-user-list">
          {managedUsers.map(user => {
            const suspended = !!user.banned_until && new Date(user.banned_until).getTime() > Date.now();
            return <article className="vicpro-user-row" key={user.id}>
              <UserRound aria-hidden="true" />
              <div className="vicpro-user-details">
                <b>{user.display_name}</b>
                <span>{user.email || "No email address"}</span>
                <small>{user.email_verified ? "Email verified" : "Email not verified"} · Created {new Date(user.created_at).toLocaleDateString("en-KE")}</small>
                <small>{user.last_sign_in_at ? "Last sign-in " + new Date(user.last_sign_in_at).toLocaleString("en-KE") : "Has not signed in yet"}</small>
                {user.is_owner ? <span className="status-ready">Primary Owner — protected</span> : user.role === "super_admin" ? <span className="status-ready">Super Admin — protected</span> : suspended ? <span className="status-pending">Suspended from new sign-ins</span> : <span className="status-ready">Active account</span>}
              </div>
              {!user.is_owner && user.role !== "super_admin" && <button type="button" className={suspended ? "secondary-action" : "danger-action"} disabled={userActionId === user.id} onClick={() => void setUserAccess(user, suspended ? "restore" : "suspend")}>
                {userActionId === user.id ? "Saving…" : suspended ? "Restore sign-in" : "Suspend account"}
              </button>}
            </article>;
          })}
        </div>
        <div className="vicpro-admin-note"><b>Account suspension behaviour</b><span>Suspending prevents new sign-ins and session refreshes. A previously issued access token may continue to work until that token expires. This does not delete the account, messages, contacts or files.</span></div>
      </div>}

      {section === "owners" && <div className="vicpro-admin-section">
        <h4>Approved VicPro owner accounts</h4>
        <p className="muted">Victor Bett’s Gmail account is the Primary Owner. The Outlook account is the secondary Super Admin. Their permissions are stored in server-managed account metadata, not editable profile fields.</p>
        <div className="vicpro-owner-list">
          {owners.map(owner => <article key={owner.email} className="vicpro-owner-row">
            <ShieldCheck aria-hidden="true" />
            <div><b>{owner.email}</b><small>{owner.registered ? (owner.email_verified ? "Account registered and email verified" : "Account exists but email verification is pending") : "Account has not been registered yet"}</small></div>
            <span className={owner.role === "primary_owner" || owner.role === "super_admin" ? "status-ready" : "status-pending"}>{owner.role === "primary_owner" ? "Primary Owner" : owner.role === "super_admin" ? "Super Admin" : owner.role === "not_registered" ? "Not registered" : "Pending"}</span>
          </article>)}
        </div>
        <button type="button" className="secondary-action" onClick={() => void load()}><RefreshCw aria-hidden="true" /> Refresh owner status</button>
      </div>}
    </>}
    <footer className="vicpro-admin-footer"><span>VicPro Phone owner controls</span><button type="button" className="secondary-action" onClick={onClose}><X aria-hidden="true" /> Close dashboard</button></footer>
  </section>;
}
