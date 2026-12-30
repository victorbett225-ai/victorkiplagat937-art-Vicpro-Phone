import { useEffect, useState } from "react";
import type { SupabaseClient } from "@supabase/supabase-js";
import { ShieldCheck, Bot, CreditCard, Users, Settings, Save, X, RefreshCw, Smartphone, AlertCircle, CheckCircle2, Search, UserRound, Home, MessageSquare, Ban, Trash2 } from "lucide-react";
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
type ManagedUser = { id:string; email:string; display_name:string; phone:string; vicpro_id:string; email_verified:boolean; created_at:string; last_sign_in_at:string|null; banned_until:string|null; suspension_id:string|null; suspension_reason:string; suspension_expires_at:string|null; is_permanent:boolean; suspension_status:string|null; is_owner:boolean; role:string };
type ModerationAppeal = { id:string; suspension_id:string; user_id:string; appeal_text:string; status:"pending"|"approved"|"rejected"; admin_response:string|null; reviewed_at:string|null; created_at:string; acknowledgement_email_status:string; account:{display_name:string;email:string;phone:string;vicpro_id:string}|null; suspension:{source:string;reason:string;category:string;detail:string;starts_at:string;expires_at:string|null;is_permanent:boolean;status:string}|null };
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
type ConversationCounts = { conversations: number; direct_conversations: number; group_conversations: number; messages: number; attachments: number; call_history: number };
type Props = { client: SupabaseClient; onClose: () => void };

function errorText(error: any, fallback: string) {
  return error?.message || error?.error || fallback;
}

export default function VicProAdmin({ client, onClose }: Props) {
  const [section, setSection] = useState<"home" | "ai" | "platform" | "plans" | "payments" | "users" | "moderation" | "owners" | "data">("home");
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
  const [manualDuration, setManualDuration] = useState("1d");
  const [manualReason, setManualReason] = useState("");
  const [moderationAppeals, setModerationAppeals] = useState<ModerationAppeal[]>([]);
  const [appealsLoading, setAppealsLoading] = useState(false);
  const [appealActionId, setAppealActionId] = useState<string | null>(null);
  const [appealReplies, setAppealReplies] = useState<Record<string,string>>({});
  const [integrations, setIntegrations] = useState<Integrations | null>(null);
  const [conversationCounts, setConversationCounts] = useState<ConversationCounts | null>(null);
  const [conversationCountsLoading, setConversationCountsLoading] = useState(false);
  const [globalDeleteConfirmation, setGlobalDeleteConfirmation] = useState("");
  const [deletingAllConversations, setDeletingAllConversations] = useState(false);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [savingPlan, setSavingPlan] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  async function load() {
    setLoading(true); setError(""); setNotice("");
    try {
      const { data, error: invokeError } = await client.functions.invoke("vicpro-admin", { body: { action: "get-settings" } });
      if (invokeError || !data) {
        let detail: any = null;
        try { detail = await (invokeError as any)?.context?.json?.(); } catch {}
        setError(errorText(detail, invokeError?.message || "The Super Admin service is not available yet."));
        return;
      }
      if (data.isSuperAdmin !== true) {
        setError("This account has not been authorised as a VicPro Super Admin.");
        return;
      }
      setAdminRole(data.adminRole || data.role || null);
      setCanManageBilling(data.canManageBilling === true);
      setSettings(data.settings || null);
      setPlatform(data.platform || null);
      setPlans(Array.isArray(data.plans) ? data.plans : []);
      setOwners(Array.isArray(data.owners) ? data.owners : []);
      setIntegrations(data.integrations || null);
      const missing: string[] = [];
      if (!data.settings) missing.push("AI limits");
      if (!data.platform) missing.push("platform controls");
      if (!Array.isArray(data.plans) || data.plans.length === 0) missing.push("subscription plans");
      if (!data.integrations) missing.push("payment and verification status");
      if (missing.length) setError("Some dashboard data could not be loaded: " + missing.join(", ") + ". Open the affected section for details, or retry loading the dashboard.");
    } catch (loadError: any) {
      setError(errorText(loadError, "VicPro could not load the owner dashboard. Check your connection and retry."));
    } finally {
      setLoading(false);
    }
  }

  async function loadConversationCounts() {
    setConversationCountsLoading(true);
    try {
      const { data, error: invokeError } = await client.functions.invoke("vicpro-admin", { body: { action: "conversation-delete-preview" } });
      if (invokeError || !data?.counts) {
        setConversationCounts(null);
        setError(errorText(data, invokeError?.message || "VicPro could not count the conversations yet."));
        return;
      }
      setConversationCounts(data.counts);
    } catch (previewError: any) {
      setConversationCounts(null);
      setError(errorText(previewError, "VicPro could not prepare the global deletion preview."));
    } finally {
      setConversationCountsLoading(false);
    }
  }

  async function deleteAllConversations() {
    const phrase = "DELETE ALL VICPRO CHATS";
    if (globalDeleteConfirmation.trim() !== phrase || deletingAllConversations) return;
    const confirmed = window.confirm(
      "PERMANENTLY DELETE EVERY VICPRO CHAT? This removes all users' direct and group conversations, messages, message attachments, related call history and conversation records. User accounts, profiles, VicPro IDs, plans, subscriptions and AI settings remain. This cannot be undone."
    );
    if (!confirmed) return;
    setDeletingAllConversations(true); setError(""); setNotice("");
    try {
      const { data, error: invokeError } = await client.functions.invoke("vicpro-admin", {
        body: { action: "delete-all-conversations", confirmation_phrase: phrase },
      });
      if (invokeError || data?.deleted !== true || data?.verified !== true) {
        setError(errorText(data, invokeError?.message || "VicPro could not confirm that all conversations were deleted."));
        if (data?.remaining_counts) setConversationCounts({
          conversations: data.remaining_counts.conversations || 0,
          direct_conversations: 0, group_conversations: 0,
          messages: data.remaining_counts.messages || 0,
          attachments: data.remaining_counts.attachments || 0, call_history: 0,
        });
        return;
      }
      setGlobalDeleteConfirmation("");
      setConversationCounts({
        conversations: 0, direct_conversations: 0, group_conversations: 0,
        messages: 0, attachments: 0, call_history: 0,
      });
      setNotice(data.message + " " + (data.audit_completed
        ? "The action was recorded in the administrator audit log."
        : "Warning: the completion audit entry could not be saved."));
    } catch (deleteError: any) {
      setError(errorText(deleteError, "VicPro could not complete the global conversation cleanup."));
    } finally {
      setDeletingAllConversations(false);
    }
  }

  useEffect(() => { void load(); }, []);
  useEffect(() => { if (section === "users") void loadUsers(""); }, [section]);
  useEffect(() => { if (section === "moderation") void loadModerationAppeals(); }, [section]);
  useEffect(() => { if (section === "data") void loadConversationCounts(); }, [section]);

  async function saveSettings(): Promise<boolean> {
    if (!settings) return false;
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
    if (invokeError || !data?.saved) { setError(errorText(data, invokeError?.message || "Could not save AI limits.")); return false; }
    setSettings(data.settings); setNotice("AI limits saved. The server will enforce the new limits for all accounts."); return true;
  }
  async function saveSettingsAndClose() { if (await saveSettings()) setSection("home"); }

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

  async function setUserAccess(user: ManagedUser, operation: "suspend" | "ban" | "restore") {
    if (user.is_owner || user.role === "super_admin") { setError("Approved owner accounts cannot be restricted from this screen."); return; }
    if (operation !== "restore" && manualReason.trim().length < 3) { setError("Enter a reason for the suspension or permanent ban first."); return; }
    const actionLabel = operation === "ban" ? "permanently ban" : operation === "suspend" ? "suspend" : "restore";
    if (!window.confirm("Are you sure you want to " + actionLabel + " " + (user.email || user.display_name) + (operation === "suspend" ? " for " + manualDuration : "") + "?")) return;
    setUserActionId(user.id); setError(""); setNotice("");
    const { data, error: invokeError } = await client.functions.invoke("vicpro-admin", {
      body: { action: "set-user-access", user_id: user.id, operation, duration: manualDuration, reason: manualReason.trim() },
    });
    setUserActionId(null);
    if (invokeError || !data?.saved) { setError(errorText(data, invokeError?.message || "Could not update this account.")); return; }
    setNotice(data.message + " " + data.existing_sessions_note);
    await loadUsers(userSearch);
  }
  async function loadModerationAppeals() {
    setAppealsLoading(true); setError(""); setNotice("");
    const { data, error: invokeError } = await client.functions.invoke("vicpro-admin", { body: { action: "list-moderation-appeals" } });
    setAppealsLoading(false);
    if (invokeError || !Array.isArray(data?.appeals)) { setError(errorText(data, invokeError?.message || "Could not load Super Admin Messages.")); return; }
    setModerationAppeals(data.appeals);
    setNotice("Loaded " + data.appeals.length + " Super Admin message" + (data.appeals.length === 1 ? "" : "s") + ".");
  }
  async function reviewModerationAppeal(appeal: ModerationAppeal, decision: "approve" | "reject") {
    if (appealActionId) return;
    const label = decision === "approve" ? "approve and restore this account" : "reject this appeal";
    if (!window.confirm("Are you sure you want to " + label + "?")) return;
    setAppealActionId(appeal.id); setError(""); setNotice("");
    const { data, error: invokeError } = await client.functions.invoke("vicpro-admin", {
      body: { action: "review-moderation-appeal", appeal_id: appeal.id, decision, admin_response: appealReplies[appeal.id] || "" },
    });
    setAppealActionId(null);
    if (invokeError || !data?.saved) { setError(errorText(data, invokeError?.message || "Could not save the appeal decision.")); return; }
    setNotice(data.message || "Appeal decision saved."); await loadModerationAppeals();
    if (decision === "approve") await loadUsers("");
  }
  async function deleteModerationAppeal(appeal: ModerationAppeal) {
    if (appealActionId || !window.confirm("Delete this appeal from Super Admin Messages? The account restriction will remain in place.")) return;
    setAppealActionId(appeal.id); setError(""); setNotice("");
    const { data, error: invokeError } = await client.functions.invoke("vicpro-admin", { body: { action: "delete-moderation-appeal", appeal_id: appeal.id } });
    setAppealActionId(null);
    if (invokeError || !data?.saved) { setError(errorText(data, invokeError?.message || "Could not delete this appeal.")); return; }
    setModerationAppeals(current => current.filter(item => item.id !== appeal.id)); setNotice(data.message || "Appeal deleted.");
  }

  async function savePlatform(): Promise<boolean> {
    if (!platform) return false;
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
    if (invokeError || !data?.saved) { setError(errorText(data, invokeError?.message || "Could not save platform settings.")); return false; }
    setPlatform(data.platform); setNotice("Platform settings saved. Changes will be applied to signed-in users as they refresh VicPro."); return true;
  }
  async function savePlatformAndClose() { if (await savePlatform()) setSection("home"); }

  function updatePlan(code: Plan["code"], patch: Partial<Plan>) {
    setPlans(current => current.map(plan => plan.code === code ? { ...plan, ...patch } : plan));
  }

  async function savePlan(plan: Plan): Promise<boolean> {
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
    if (invokeError || !data?.saved) { setError(errorText(data, invokeError?.message || "Could not save this plan.")); return false; }
    setPlans(current => current.map(item => item.code === plan.code ? data.plan : item)); setNotice(plan.display_name + " settings saved."); return true;
  }
  async function saveAllPlansAndClose() {
    if (!canManageBilling) { setError("Only the Primary Owner can save subscription prices and paid allowances."); return; }
    const invalidPlan = plans.find(plan => !Number.isInteger(plan.price_kes) || Number(plan.price_kes) < 1);
    if (!plans.length || invalidPlan) { setError("Enter a whole Kenyan-shilling price for every subscription tier, or save completed tiers separately."); return; }
    for (const plan of plans) { const saved = await savePlan(plan); if (!saved) return; }
    setSection("home"); setNotice("All subscription prices, daily AI allowances and plan availability settings have been saved.");
  }
  function closeSection() { setSection("home"); setError(""); setNotice(""); }

  const sections = [
    { id: "home" as const, label: "Dashboard overview", icon: Home },
    { id: "ai" as const, label: "AI limits", icon: Bot },
    { id: "platform" as const, label: "Platform controls", icon: Settings },
    { id: "plans" as const, label: "Subscription plans", icon: CreditCard },
    { id: "payments" as const, label: "Payments and verification", icon: Settings },
    { id: "users" as const, label: "User management", icon: UserRound },
    { id: "moderation" as const, label: "Super Admin Messages", icon: MessageSquare },
    { id: "owners" as const, label: "Owner accounts", icon: Users },
    { id: "data" as const, label: "Global data management", icon: Trash2 },
  ];

  return <section className="vicpro-admin-panel" aria-labelledby="vicpro-admin-title">
    <header className="vicpro-admin-heading">
      <div className="vicpro-admin-title-row">
        <span className="vicpro-admin-icon"><ShieldCheck aria-hidden="true" /></span>
        <div><h3 id="vicpro-admin-title">{adminRole === "primary_owner" ? "VicPro Primary Owner Dashboard" : "VicPro Super Admin Dashboard"}</h3><p>{adminRole === "primary_owner" ? "Primary Owner account — full control of VicPro settings, AI allowances, subscription prices and platform operations." : "Super Admin account — full access to VicPro owner controls, including AI allowances, subscription prices, user management and platform operations."}</p></div>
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

      {section === "home" && <div className="vicpro-admin-section vicpro-admin-home">
        <h4>Dashboard overview</h4>
        <p className="muted">Choose a dashboard area below. Closing an individual area returns here. The separate Close dashboard button exits the entire owner dashboard.</p>
        {!canManageBilling && <div className="vicpro-admin-note"><b>Billing controls are not enabled for this account</b><span>Sign in using one of the verified, approved VicPro owner accounts to edit global AI limits and subscription plans.</span></div>}
        <div className="vicpro-admin-home-grid">
          {sections.filter(item => item.id !== "home").map(item => { const SectionIcon = item.icon; const description = item.id === "ai" ? "Set free daily AI Assistant and AI Describer request limits." : item.id === "platform" ? "Manage maintenance mode, announcements and feature switches." : item.id === "plans" ? "Set KES prices and subscription AI allowances." : item.id === "payments" ? "Check payment and phone-verification readiness." : item.id === "users" ? "Browse every account and search by name, email, phone or VicPro ID." : item.id === "moderation" ? "Review suspension appeals in a private inbox separate from other chats." : item.id === "data" ? "Review totals and permanently delete all users direct and group chat history." : "Check the approved Primary Owner and Super Admin accounts."; return <button key={item.id} type="button" className="vicpro-admin-home-card" onClick={() => { setSection(item.id); setError(""); setNotice(""); }}><SectionIcon aria-hidden="true" /><span><b>{item.label}</b><small>{description}</small></span></button>; })}
        </div>
      </div>}

      {section === "ai" && settings && <div className="vicpro-admin-section">
        <h4>Daily AI allowance controls</h4>
        <p className="muted">These values apply separately to each signed-in account. Both approved VicPro owner accounts can manage these global limits. Limits reset automatically at midnight in Kenya time. Reinstalling or signing in on another device does not reset usage.</p>
        {!canManageBilling && <div className="vicpro-admin-note"><b>Owner permission required</b><span>This account can view the current limits but cannot change them.</span></div>}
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
        <div className="vicpro-admin-section-actions"><button type="button" className="primary" disabled={saving || !canManageBilling} onClick={() => void saveSettings()}><Save aria-hidden="true" /> {saving ? "Saving…" : "Save AI limits"}</button><button type="button" className="primary" disabled={saving || !canManageBilling} onClick={() => void saveSettingsAndClose()}><Save aria-hidden="true" /> Save and Close</button><button type="button" className="secondary-action" onClick={closeSection}><X aria-hidden="true" /> Close section</button></div>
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
        <div className="vicpro-admin-section-actions"><button type="button" className="primary" disabled={saving} onClick={() => void savePlatform()}><Save aria-hidden="true" /> {saving ? "Saving…" : "Save platform controls"}</button><button type="button" className="primary" disabled={saving} onClick={() => void savePlatformAndClose()}><Save aria-hidden="true" /> Save and Close</button><button type="button" className="secondary-action" onClick={closeSection}><X aria-hidden="true" /> Close section</button></div>
      </div>}

      {section === "plans" && plans.length > 0 && <div className="vicpro-admin-section">
        <h4>Optional subscription durations</h4>
        <p className="muted">Users can remain on the free plan. Paid durations are one day, one week, one month and one year. Approved VicPro owner accounts can set the KES prices and separate daily AI allowances. Purchases do not renew automatically.</p>
        {!canManageBilling && <div className="vicpro-admin-note"><b>Primary Owner billing control</b><span>You can view the paid plans, but this account does not have permission to change their prices, allowances or availability.</span></div>}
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
        <div className="vicpro-admin-section-actions"><button type="button" className="primary" disabled={!canManageBilling || savingPlan !== null} onClick={() => void saveAllPlansAndClose()}><Save aria-hidden="true" /> Save all plans and Close</button><button type="button" className="secondary-action" onClick={closeSection}><X aria-hidden="true" /> Close section</button></div>
      </div>}

      {section === "payments" && integrations && <div className="vicpro-admin-section">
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
        <div className="vicpro-admin-section-actions"><button type="button" className="secondary-action" onClick={closeSection}><X aria-hidden="true" /> Close section</button></div>
      </div>}

      {section === "moderation" && <div className="vicpro-admin-section vicpro-admin-messages">
        <h4>Super Admin Messages — suspension appeals</h4>
        <p className="muted">This private moderation inbox is separate from ordinary VicPro chats and group conversations. Appeals and account details are visible only to the two approved owner accounts.</p>
        <div className="vicpro-admin-toolbar"><span>{moderationAppeals.length} appeal message{moderationAppeals.length === 1 ? "" : "s"}</span><button type="button" className="secondary-action" disabled={appealsLoading} onClick={() => void loadModerationAppeals()}><RefreshCw aria-hidden="true" /> {appealsLoading ? "Refreshing…" : "Refresh messages"}</button></div>
        {appealsLoading && <p role="status">Loading Super Admin Messages…</p>}
        {!appealsLoading && !moderationAppeals.length && <p className="muted">There are no suspension appeals yet.</p>}
        <div className="vicpro-appeal-list">{moderationAppeals.map(appeal => <article className="vicpro-appeal-card" key={appeal.id}>
          <div className="vicpro-appeal-heading"><div><b>{appeal.account?.display_name || "VicPro user"}</b><small>{appeal.account?.email || "No email address"}</small><small>{appeal.account?.phone ? "Phone: " + appeal.account.phone : "No phone number"} · {appeal.account?.vicpro_id || "No VicPro ID"}</small></div><span className={appeal.status === "pending" ? "status-pending" : appeal.status === "approved" ? "status-ready" : "status-pending"}>{appeal.status === "pending" ? "Awaiting review" : appeal.status === "approved" ? "Approved" : "Rejected"}</span></div>
          <div className="vicpro-admin-note"><b>Suspension reason</b><span>{appeal.suspension?.reason || "Account suspension"}</span>{appeal.suspension?.category && <span>Category: {appeal.suspension.category}</span>}{appeal.suspension?.expires_at && <span>Scheduled end: {new Date(appeal.suspension.expires_at).toLocaleString("en-KE",{timeZone:"Africa/Nairobi"})} (Kenya time)</span>}{appeal.suspension?.is_permanent && <span>Permanent ban</span>}</div>
          <h5>User appeal</h5><p className="vicpro-appeal-text">{appeal.appeal_text}</p>
          <div className="vicpro-appeal-meta"><span>Submitted {new Date(appeal.created_at).toLocaleString("en-KE",{timeZone:"Africa/Nairobi"})}</span><span>Email acknowledgement: {appeal.acknowledgement_email_status === "sent" ? "Sent" : appeal.acknowledgement_email_status === "failed" ? "Failed" : "Email sender not configured"}</span></div>
          {appeal.admin_response && <div className="vicpro-admin-note"><b>Previous Admin response</b><span>{appeal.admin_response}</span></div>}
          {appeal.status === "pending" && <><label>Reply / decision note for this user<textarea rows={3} maxLength={2000} value={appealReplies[appeal.id] || ""} onChange={event => setAppealReplies(current => ({...current,[appeal.id]:event.target.value}))} placeholder="Explain the decision or provide guidance. This reply will be emailed when the mail sender is configured." /></label><div className="vicpro-admin-section-actions"><button type="button" className="primary" disabled={appealActionId === appeal.id} onClick={() => void reviewModerationAppeal(appeal,"approve")}><CheckCircle2 aria-hidden="true" /> Approve appeal and restore</button><button type="button" className="secondary-action" disabled={appealActionId === appeal.id} onClick={() => void reviewModerationAppeal(appeal,"reject")}><AlertCircle aria-hidden="true" /> Reject appeal</button><button type="button" className="danger-action" disabled={appealActionId === appeal.id} onClick={() => void deleteModerationAppeal(appeal)}>Delete appeal</button></div></>}
          {appeal.status !== "pending" && <button type="button" className="secondary-action" disabled={appealActionId === appeal.id} onClick={() => void deleteModerationAppeal(appeal)}>Delete appeal</button>}
        </article>)}</div>
        <div className="vicpro-admin-note"><b>Email delivery</b><span>Appeals are saved in this inbox even when email is unavailable. To send automatic acknowledgement and decision emails, configure RESEND_API_KEY and RESEND_FROM_EMAIL in Supabase Edge Function Secrets using a verified sending domain.</span></div>
        <div className="vicpro-admin-section-actions"><button type="button" className="secondary-action" onClick={closeSection}><X aria-hidden="true" /> Close section</button></div>
      </div>}

      {section === "data" && <div className="vicpro-admin-section vicpro-admin-data-section">
        <h4>Global conversation and message cleanup</h4>
        <p className="muted">This control permanently clears ordinary VicPro direct chats and group conversations for every user. It is a platform-wide reset, not a per-user “delete for me” action.</p>
        <div className="vicpro-admin-note">
          <b>What will be deleted</b>
          <span>All direct and group conversations, their messages (including group posts and comments), uploaded message attachments, reactions, delivery/read receipts, conversation membership and notification state, related call history, and reports stored against those conversations.</span>
        </div>
        <div className="vicpro-admin-note">
          <b>What will remain</b>
          <span>User accounts, profiles, VicPro IDs, contact records, account restrictions, AI daily limits, subscriptions, subscription plans, payment records and administrator audit history will remain. VicPro AI Assistant chat history is stored locally in each user's browser/device, so this server-wide control cannot erase AI history from other people's devices.</span>
        </div>
        <div className="vicpro-delete-preview">
          <div className="vicpro-admin-toolbar">
            <b>Current deletion preview</b>
            <button type="button" className="secondary-action" disabled={conversationCountsLoading} onClick={() => void loadConversationCounts()}><RefreshCw aria-hidden="true" /> {conversationCountsLoading ? "Refreshing totals…" : "Refresh totals"}</button>
          </div>
          {conversationCountsLoading && <p role="status">Counting conversations and messages…</p>}
          {conversationCounts && <div className="vicpro-delete-preview-grid" aria-live="polite">
            <div><b>{conversationCounts.direct_conversations.toLocaleString("en-KE")}</b><span>Direct conversations</span></div>
            <div><b>{conversationCounts.group_conversations.toLocaleString("en-KE")}</b><span>Group conversations</span></div>
            <div><b>{conversationCounts.messages.toLocaleString("en-KE")}</b><span>Messages and group posts</span></div>
            <div><b>{conversationCounts.attachments.toLocaleString("en-KE")}</b><span>Uploaded attachments</span></div>
            <div><b>{conversationCounts.call_history.toLocaleString("en-KE")}</b><span>Call history entries</span></div>
            <div><b>{conversationCounts.conversations.toLocaleString("en-KE")}</b><span>Total conversations</span></div>
          </div>}
          {!conversationCountsLoading && !conversationCounts && <p className="muted">The preview is not available yet. Use Refresh totals to try again. The delete action will not run without a fresh server-side check.</p>}
        </div>
        <div className="vicpro-admin-danger-card">
          <h5>Permanent action — delete every user's conversations</h5>
          <p>To unlock the delete button, type the exact phrase below. VicPro will ask for a second confirmation and the server will verify the phrase again before removing anything.</p>
          <label htmlFor="vicpro-global-delete-confirmation">Type DELETE ALL VICPRO CHATS to confirm</label>
          <input id="vicpro-global-delete-confirmation" type="text" autoComplete="off" spellCheck={false} maxLength={64} value={globalDeleteConfirmation} onChange={event => setGlobalDeleteConfirmation(event.target.value)} placeholder="DELETE ALL VICPRO CHATS" />
          <div className="vicpro-admin-section-actions">
            <button type="button" className="danger-action" disabled={deletingAllConversations || globalDeleteConfirmation.trim() !== "DELETE ALL VICPRO CHATS"} onClick={() => void deleteAllConversations()}>
              <Trash2 aria-hidden="true" /> {deletingAllConversations ? "Deleting every user's chats…" : "Delete all users' conversations and messages"}
            </button>
            <button type="button" className="secondary-action" onClick={() => setGlobalDeleteConfirmation("")}>Clear confirmation text</button>
          </div>
        </div>
        <div className="vicpro-admin-section-actions"><button type="button" className="secondary-action" onClick={closeSection}><X aria-hidden="true" /> Close section</button></div>
      </div>}

      {section === "users" && <div className="vicpro-admin-section">
        <h4>VicPro user accounts</h4>
        <p className="muted">All user accounts are loaded automatically. Search by any part of a name, email address, phone number or VicPro ID. You can apply a timed suspension or permanent ban; the two approved owner accounts are protected.</p>
        <form className="vicpro-user-search" onSubmit={event => { event.preventDefault(); void loadUsers(userSearch); }}>
          <label htmlFor="vicpro-admin-user-search">Search by name, email address, phone number or VicPro ID</label>
          <div className="vicpro-user-search-row">
            <input id="vicpro-admin-user-search" type="search" value={userSearch} onChange={event => setUserSearch(event.target.value)} placeholder="Enter any part of a name, email, phone or VicPro ID" />
            <button type="submit" className="primary" disabled={usersLoading}><Search aria-hidden="true" /> {usersLoading ? "Searching…" : "Search users"}</button>
          </div>
        </form>
        <div className="vicpro-admin-note"><b>Manual account restriction</b><span>Choose a duration and enter a reason below, then use Suspend for a timed restriction or Permanent ban on the account row. A suspended user is blocked from the app and is shown the recorded reason and appeal option.</span></div>
        <div className="vicpro-manual-suspension-controls"><label>Manual suspension duration<select value={manualDuration} onChange={event => setManualDuration(event.target.value)}><option value="3h">3 hours</option><option value="12h">12 hours</option><option value="1d">1 day</option><option value="2d">2 days</option><option value="7d">7 days</option><option value="30d">30 days</option></select></label><label>Reason for suspension or ban<input type="text" maxLength={1000} value={manualReason} onChange={event => setManualReason(event.target.value)} placeholder="Explain why this account is being restricted" /></label></div>
        {usersLoading && <p role="status">Loading VicPro accounts…</p>}
        {!usersLoading && !managedUsers.length && <p className="muted">No accounts match this search. Clear the search field and search again to show all accounts.</p>}
        <div className="vicpro-user-list">
          {managedUsers.map(user => {
            const suspended = !!user.banned_until && new Date(user.banned_until).getTime() > Date.now();
            return <article className="vicpro-user-row" key={user.id}>
              <UserRound aria-hidden="true" />
              <div className="vicpro-user-details">
                <b>{user.display_name}</b>
                <span>{user.email || "No email address"}</span>
                <small>{user.phone ? "Phone: " + user.phone : "No phone number on profile"} · {user.vicpro_id || "No VicPro ID"}</small>
                <small>{user.email_verified ? "Email verified" : "Email not verified"} · Created {new Date(user.created_at).toLocaleDateString("en-KE")}</small>
                <small>{user.last_sign_in_at ? "Last sign-in " + new Date(user.last_sign_in_at).toLocaleString("en-KE") : "Has not signed in yet"}</small>
                {user.is_owner ? <span className="status-ready">Primary Owner — protected</span> : user.role === "super_admin" ? <span className="status-ready">Super Admin — protected</span> : user.suspension_id ? <span className="status-pending">{user.is_permanent ? "Permanently banned" : "Suspended" + (user.suspension_expires_at ? " until " + new Date(user.suspension_expires_at).toLocaleString("en-KE",{timeZone:"Africa/Nairobi"}) : "")}</span> : suspended ? <span className="status-pending">Auth suspension active</span> : <span className="status-ready">Active account</span>}
                {user.suspension_reason && <small>Restriction reason: {user.suspension_reason}</small>}
              </div>
              {!user.is_owner && user.role !== "super_admin" && <div className="vicpro-user-restriction-actions">
                {user.suspension_id || suspended ? <button type="button" className="secondary-action" disabled={userActionId === user.id} onClick={() => void setUserAccess(user,"restore")}>{userActionId === user.id ? "Saving…" : "Restore account"}</button> : <>
                  <button type="button" className="danger-action" disabled={userActionId === user.id || manualReason.trim().length < 3} onClick={() => void setUserAccess(user,"suspend")}>{userActionId === user.id ? "Saving…" : "Suspend for " + manualDuration}</button>
                  <button type="button" className="danger-action" disabled={userActionId === user.id || manualReason.trim().length < 3} onClick={() => void setUserAccess(user,"ban")}><Ban aria-hidden="true" /> Permanent ban</button>
                </>}
              </div>}
            </article>;
          })}
        </div>
        <div className="vicpro-admin-note"><b>Account suspension behaviour</b><span>A restriction is stored on the VicPro server and checked when an account signs in and before a message is sent. Automatic abusive-language moderation applies a one-day suspension. Manual timed suspensions and permanent bans are recorded separately. Restoring an account clears the active restriction without deleting messages or files.</span></div>
        <div className="vicpro-admin-section-actions"><button type="button" className="secondary-action" onClick={closeSection}><X aria-hidden="true" /> Close section</button></div>
      </div>}

      {section === "ai" && !settings && <div className="vicpro-admin-section">
        <h4>AI limits could not be opened</h4>
        <p className="muted">The AI settings were not returned by the management service, so VicPro has not displayed empty or fake editing controls.</p>
        <button type="button" className="secondary-action" disabled={loading} onClick={() => void load()}><RefreshCw aria-hidden="true" /> Retry loading dashboard settings</button>
        <button type="button" className="secondary-action" onClick={closeSection}><X aria-hidden="true" /> Close section</button>
      </div>}
      {section === "platform" && !platform && <div className="vicpro-admin-section">
        <h4>Platform controls could not be opened</h4>
        <p className="muted">VicPro has not received the platform settings. Retry loading the dashboard instead of showing inactive controls.</p>
        <button type="button" className="secondary-action" disabled={loading} onClick={() => void load()}><RefreshCw aria-hidden="true" /> Retry loading dashboard settings</button>
        <button type="button" className="secondary-action" onClick={closeSection}><X aria-hidden="true" /> Close section</button>
      </div>}
      {section === "plans" && plans.length === 0 && <div className="vicpro-admin-section">
        <h4>Subscription plans could not be opened</h4>
        <p className="muted">VicPro has not received any plan rows. Nothing can be edited until the real plan records load successfully.</p>
        <button type="button" className="secondary-action" disabled={loading} onClick={() => void load()}><RefreshCw aria-hidden="true" /> Retry loading dashboard settings</button>
        <button type="button" className="secondary-action" onClick={closeSection}><X aria-hidden="true" /> Close section</button>
      </div>}
      {section === "payments" && !integrations && <div className="vicpro-admin-section">
        <h4>Payment status could not be opened</h4>
        <p className="muted">VicPro has not received the integration readiness status. Retry loading the dashboard settings.</p>
        <button type="button" className="secondary-action" disabled={loading} onClick={() => void load()}><RefreshCw aria-hidden="true" /> Retry loading dashboard settings</button>
        <button type="button" className="secondary-action" onClick={closeSection}><X aria-hidden="true" /> Close section</button>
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
        <div className="vicpro-admin-section-actions"><button type="button" className="secondary-action" onClick={closeSection}><X aria-hidden="true" /> Close section</button></div>
      </div>}
    </>}
    <footer className="vicpro-admin-footer"><span>VicPro Phone owner controls</span><button type="button" className="secondary-action" onClick={onClose}><X aria-hidden="true" /> Close dashboard</button></footer>
  </section>;
}
