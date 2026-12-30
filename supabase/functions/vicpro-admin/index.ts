import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Cache-Control": "no-store",
};
const OWNER_EMAILS = new Set(["victorbett225@gmail.com", "vicprophone@outlook.com"]);
const PRIMARY_OWNER_EMAIL = "victorbett225@gmail.com";
const OWNER_ROLE_BY_EMAIL = new Map<string, "primary_owner" | "super_admin">([
  ["victorbett225@gmail.com", "primary_owner"],
  ["vicprophone@outlook.com", "super_admin"],
]);
// Keep paid SMS verification disabled until the owner explicitly approves its release.
const PHONE_OTP_RELEASED = false;
// Keep production payments unavailable until the owner explicitly approves the release.
const LIVE_PAYMENT_RELEASED = false;
const PLAN_DURATIONS: Record<string, number> = { day: 1, week: 7, month: 30, year: 365 };

function jsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { ...corsHeaders, "Content-Type": "application/json" } });
}
function asInteger(value: unknown, fallback: number, minimum = 0, maximum = 100000) {
  const parsed = Number(value);
  if (!Number.isInteger(parsed)) return fallback;
  return Math.max(minimum, Math.min(maximum, parsed));
}

function stripFeedbackContactDetails(value: unknown, maxLength = 2000): string {
  return String(value || "")
    .replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi, "[email address removed]")
    .replace(/\+?\d[\d\s().-]{6,}\d/g, "[phone number removed]")
    .trim()
    .slice(0, maxLength);
}
async function sendModerationEmail(to: string, subject: string, text: string) {
  const apiKey = (Deno.env.get("RESEND_API_KEY") || "").trim();
  const from = (Deno.env.get("RESEND_FROM_EMAIL") || "").trim();
  if (!apiKey || !from || !to) return false;
  try {
    const response = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: { Authorization: "Bearer " + apiKey, "Content-Type": "application/json" },
      body: JSON.stringify({ from, to: [to], subject, text }),
    });
    return response.ok;
  } catch {
    return false;
  }
}

async function findOrCreateSupportConversation(adminClient: any, reporterId: string): Promise<{ conversationId: string; ownerId: string }> {
  const { data: userResult, error: userError } = await adminClient.auth.admin.listUsers({ page: 1, perPage: 1000 });
  if (userError) throw new Error("VicPro could not look up its support account.");
  const allUsers = userResult?.users || [];
  const owner = allUsers.find((candidate: any) =>
    String(candidate.email || "").trim().toLowerCase() === PRIMARY_OWNER_EMAIL && candidate.id !== reporterId
  ) || allUsers.find((candidate: any) =>
    OWNER_EMAILS.has(String(candidate.email || "").trim().toLowerCase()) && candidate.id !== reporterId
  );
  if (!owner?.id) throw new Error("A separate VicPro support account is not available for this acknowledgement.");

  const { data: reporterMemberships, error: reporterMembershipError } = await adminClient
    .from("conversation_members").select("conversation_id").eq("user_id", reporterId);
  if (reporterMembershipError) throw new Error("VicPro could not find the support conversation.");
  const candidateIds = Array.from(new Set((reporterMemberships || []).map((row: any) => row.conversation_id).filter(Boolean)));
  if (candidateIds.length) {
    const { data: directChats, error: directError } = await adminClient
      .from("conversations").select("id").in("id", candidateIds).eq("is_group", false);
    if (directError) throw new Error("VicPro could not check its support conversation.");
    const directIds = (directChats || []).map((row: any) => row.id);
    if (directIds.length) {
      const { data: memberships, error: membershipError } = await adminClient
        .from("conversation_members").select("conversation_id,user_id")
        .in("conversation_id", directIds).in("user_id", [reporterId, owner.id]);
      if (membershipError) throw new Error("VicPro could not check support conversation membership.");
      const memberSets = new Map<string, Set<string>>();
      for (const row of memberships || []) {
        if (!memberSets.has(row.conversation_id)) memberSets.set(row.conversation_id, new Set());
        memberSets.get(row.conversation_id)!.add(row.user_id);
      }
      for (const [conversationId, members] of memberSets) {
        if (members.has(reporterId) && members.has(owner.id)) return { conversationId, ownerId: owner.id };
      }
    }
  }

  const { data: conversation, error: conversationError } = await adminClient
    .from("conversations")
    .insert({ title: "VicPro Support", created_by: owner.id, is_group: false })
    .select("id").single();
  if (conversationError || !conversation?.id) throw new Error("VicPro could not create the private support conversation.");
  const { error: addMembersError } = await adminClient.from("conversation_members").insert([
    { conversation_id: conversation.id, user_id: owner.id },
    { conversation_id: conversation.id, user_id: reporterId },
  ]);
  if (addMembersError) {
    await adminClient.from("conversations").delete().eq("id", conversation.id);
    throw new Error("VicPro could not add the reporter to the private support conversation.");
  }
  return { conversationId: conversation.id, ownerId: owner.id };
}

async function sendSupportInboxMessage(adminClient: any, reporterId: string, body: string) {
  const { conversationId, ownerId } = await findOrCreateSupportConversation(adminClient, reporterId);
  const { data: message, error: messageError } = await adminClient.from("messages").insert({
    conversation_id: conversationId,
    sender_id: ownerId,
    body,
    message_type: "message",
  }).select("id").single();
  if (messageError || !message?.id) throw new Error("VicPro could not deliver the message to the user inbox.");
  const { error: receiptError } = await adminClient.from("message_receipts").insert({
    message_id: message.id,
    conversation_id: conversationId,
    recipient_id: reporterId,
  });
  if (receiptError) console.error("VicPro support message was delivered but its delivery receipt could not be created.");
  await adminClient.from("conversations").update({ updated_at: new Date().toISOString() }).eq("id", conversationId);
  return { conversationId, messageId: message.id };
}

Deno.serve(async (request: Request) => {
  if (request.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (request.method !== "POST") return jsonResponse({ error: "Method not allowed." }, 405);
  const authorization = request.headers.get("Authorization") || "";
  if (!authorization.startsWith("Bearer ")) return jsonResponse({ error: "Sign in to VicPro Phone first." }, 401);

  const url = Deno.env.get("SUPABASE_URL") || "";
  const anonKey = Deno.env.get("SUPABASE_ANON_KEY") || Deno.env.get("SUPABASE_PUBLISHABLE_KEY") || "";
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || "";
  if (!url || !anonKey || !serviceKey) return jsonResponse({ error: "The VicPro management service is not configured." }, 503);

  const userClient = createClient(url, anonKey, {
    global: { headers: { Authorization: authorization } },
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const { data: userData, error: userError } = await userClient.auth.getUser();
  if (userError || !userData.user) return jsonResponse({ error: "Your VicPro sign-in has expired. Sign in again." }, 401);
  const user = userData.user;
  const callerEmail = (user.email || "").trim().toLowerCase();
  const callerAdminRole = OWNER_ROLE_BY_EMAIL.get(callerEmail) || null;
  const isPrimaryOwner = callerEmail === PRIMARY_OWNER_EMAIL && Boolean(user.email_confirmed_at);
  const adminClient = createClient(url, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } });

  const body = await request.json().catch(() => null);
  if (!body || typeof body !== "object" || typeof body.action !== "string") return jsonResponse({ error: "Choose a VicPro management action." }, 400);
  const action = body.action as string;

  // Safe, authenticated client configuration. No credentials or private account data are returned.
  if (action === "public-config") {
    const { data, error } = await adminClient.from("vicpro_platform_settings")
      .select("maintenance_mode,maintenance_message,announcement_enabled,announcement_message,feature_flags,updated_at")
      .eq("id", "global").single();
    if (error || !data) return jsonResponse({ error: "VicPro service settings are temporarily unavailable." }, 503);
    return jsonResponse({
      maintenance_mode: data.maintenance_mode,
      maintenance_message: data.maintenance_message,
      announcement_enabled: data.announcement_enabled,
      announcement_message: data.announcement_message,
      feature_flags: data.feature_flags || {},
      isSuperAdmin: OWNER_EMAILS.has(callerEmail) && Boolean(user.email_confirmed_at),
      adminRole: callerAdminRole,
      isPrimaryOwner,
    });
  }

  // These public, authenticated actions never return private admin configuration.
  if (action === "public-plans") {
    const { data, error } = await adminClient.from("vicpro_subscription_plans")
      .select("id,code,display_name,duration_days,price_kes,assistant_daily_limit,describer_daily_limit,describer_enabled,enabled")
      .order("sort_order");
    if (error) return jsonResponse({ error: "Subscription plans are temporarily unavailable." }, 503);
    return jsonResponse({ plans: data || [] });
  }
  if (action === "my-payment-status") {
    const paymentId = typeof body.payment_id === "string" ? body.payment_id : "";
    if (!paymentId) return jsonResponse({ error: "A payment reference is required." }, 400);
    const { data: payment, error } = await adminClient.from("vicpro_payment_attempts")
      .select("id,status,amount_kes,paid_at,result_description,created_at")
      .eq("id", paymentId).eq("user_id", user.id).maybeSingle();
    if (error) return jsonResponse({ error: "VicPro could not check this payment yet." }, 503);
    if (!payment) return jsonResponse({ error: "This payment reference does not belong to your account." }, 404);
    return jsonResponse({ payment });
  }

  if (action === "my-subscription") {
    const { data, error } = await adminClient.from("vicpro_user_subscriptions")
      .select("id,status,starts_at,expires_at,plan:vicpro_subscription_plans(code,display_name,assistant_daily_limit,describer_daily_limit,describer_enabled)")
      .eq("user_id", user.id).eq("status", "active").gt("expires_at", new Date().toISOString())
      .order("expires_at", { ascending: false }).limit(1).maybeSingle();
    if (error) return jsonResponse({ error: "Your subscription status is temporarily unavailable." }, 503);
    return jsonResponse({ subscription: data || null });
  }
  if (action === "feedback") {
    const rating = body.rating === "good" ? "good" : body.rating === "bad" ? "bad" : "";
    const reason = stripFeedbackContactDetails(body.reason, 2000);
    const suggestion = stripFeedbackContactDetails(body.suggestion, 2000);
    if (!rating) return jsonResponse({ error: "Choose Good or Bad feedback." }, 400);
    if (rating === "bad") {
      if (reason.length < 3) return jsonResponse({ error: "Please explain what was wrong with the AI response." }, 400);
      // The report stays in the private Super Admin inbox. The UUID is private
      // routing data used only for delivering acknowledgement and owner replies.
      const { data: savedReport, error } = await adminClient.from("vicpro_ai_feedback_inbox").insert({
        reason,
        suggestion,
        user_id: user.id,
      }).select("id").single();
      if (error || !savedReport?.id) {
        console.error("VicPro AI feedback could not be saved", error?.message || "No report ID returned.");
        return jsonResponse({ error: "VicPro could not save your AI feedback. Please try again." }, 503);
      }

      let acknowledgementSent = false;
      try {
        await sendSupportInboxMessage(
          adminClient,
          user.id,
          "Thank you for your feedback. VicPro has received your report. We will review the problem and work on addressing it soon. You can reply to this message if you need to add more information."
        );
        acknowledgementSent = true;
      } catch (ackError) {
        console.error("VicPro feedback acknowledgement could not be delivered", String((ackError as Error)?.message || "message delivery failed").slice(0, 180));
      }

      const resendApiKey = Deno.env.get("RESEND_API_KEY") || "";
      const resendFromEmail = Deno.env.get("RESEND_FROM_EMAIL") || "";
      let emailSent = false;
      if (resendApiKey && resendFromEmail) {
        try {
          const emailText = [
            "A new VicPro AI response report was submitted.",
            "",
            "Reason:",
            reason,
            "",
            "Optional suggestion:",
            suggestion || "(No suggestion supplied.)",
            "",
            "This report is also stored in the private VicPro Super Admin AI Feedbacks inbox.",
            "The reporter's identity is not included in this notification.",
          ].join("\\n");
          const emailResponse = await fetch("https://api.resend.com/emails", {
            method: "POST",
            headers: {
              "Authorization": "Bearer " + resendApiKey,
              "Content-Type": "application/json",
            },
            body: JSON.stringify({
              from: resendFromEmail,
              to: Array.from(OWNER_EMAILS),
              subject: "VicPro Phone — New anonymous AI feedback",
              text: emailText,
            }),
          });
          if (emailResponse.ok) {
            emailSent = true;
          } else {
            console.error("VicPro feedback notification email was rejected by the mail provider", emailResponse.status);
          }
        } catch (emailError) {
          console.error("VicPro feedback notification email failed", String((emailError as Error)?.message || "mail provider unavailable").slice(0, 160));
        }
      }

      return jsonResponse({
        saved: true,
        acknowledgementSent,
        emailSent,
        message: acknowledgementSent
          ? "Your report was saved to the private VicPro Super Admin AI Feedbacks inbox, and an acknowledgement was sent to your VicPro message inbox."
          : "Your report was saved to the private VicPro Super Admin AI Feedbacks inbox, but the acknowledgement could not be delivered to your VicPro message inbox yet.",
      });
    }
    const { error } = await adminClient.from("vicpro_ai_response_feedback").insert({
      user_id: user.id, rating, reason: null,
    });
    if (error) return jsonResponse({ error: "VicPro could not save your feedback. Please try again." }, 503);
    return jsonResponse({ saved: true, message: "Thank you. Your feedback has been recorded." });
  }

  const isApprovedOwner = OWNER_EMAILS.has(callerEmail) && Boolean(user.email_confirmed_at);
  if (!isApprovedOwner) return jsonResponse({ error: "This area is available only to verified VicPro owners." }, 403);

  // Bootstrap both allowlisted owner accounts server-side. Roles are stored in app_metadata,
  // which users cannot edit through the normal account profile API.
  const { data: usersResult, error: usersError } = await adminClient.auth.admin.listUsers({ page: 1, perPage: 1000 });
  if (usersError) return jsonResponse({ error: "VicPro could not verify the owner accounts." }, 503);
  const ownerStatuses = [];
  for (const account of (usersResult?.users || [])) {
    const email = (account.email || "").trim().toLowerCase();
    if (!OWNER_EMAILS.has(email)) continue;
    const verified = Boolean(account.email_confirmed_at);
    const expectedRole = OWNER_ROLE_BY_EMAIL.get(email) || "super_admin";
    if (verified && ((account.app_metadata as any)?.role !== expectedRole
      || (account.app_metadata as any)?.vicpro_owner !== (expectedRole === "primary_owner")
      || (account.app_metadata as any)?.vicpro_super_admin !== (expectedRole === "super_admin"))) {
      const metadata = {
        ...(account.app_metadata || {}),
        role: expectedRole,
        vicpro_owner: expectedRole === "primary_owner",
        vicpro_super_admin: expectedRole === "super_admin",
      };
      const update = await adminClient.auth.admin.updateUserById(account.id, { app_metadata: metadata });
      if (update.error) console.error("VicPro approved administrator role bootstrap failed for an allowlisted account.");
    }
    ownerStatuses.push({
      email, registered: true, email_verified: verified,
      role: verified ? expectedRole : "pending_verification",
      is_primary_owner: expectedRole === "primary_owner",
    });
  }
  for (const email of OWNER_EMAILS) {
    if (!ownerStatuses.some((item) => item.email === email)) ownerStatuses.push({ email, registered: false, email_verified: false, role: "not_registered" });
  }

  await adminClient.from("vicpro_admin_audit_log").insert({
    admin_user_id: user.id, action: "owner_dashboard_access",
    details: { action, account: callerEmail },
  });

  if (action === "bootstrap" || action === "status") {
    return jsonResponse({ isSuperAdmin: true, role: callerAdminRole, adminRole: callerAdminRole, isPrimaryOwner, canManageBilling: isApprovedOwner, owners: ownerStatuses });
  }

  if (action === "list-ai-feedbacks") {
    const { data, error } = await adminClient.from("vicpro_ai_feedback_inbox")
      .select("id,reason,suggestion,created_at,read_at,user_id")
      .order("created_at", { ascending: false })
      .limit(200);
    if (error) return jsonResponse({ error: "VicPro could not load the anonymous AI feedback inbox." }, 503);
    // This response intentionally contains no sender identifiers or contact details.
    return jsonResponse({
      feedback: (data || []).map((item: any) => ({
        id: item.id,
        reason: item.reason,
        suggestion: item.suggestion || "",
        created_at: item.created_at,
        read_at: item.read_at,
        can_reply: Boolean(item.user_id),
      })),
      returned: (data || []).length,
    });
  }

  if (action === "mark-ai-feedback-read") {
    const feedbackId = typeof body.feedback_id === "string" ? body.feedback_id : "";
    if (!feedbackId || feedbackId.length > 64) return jsonResponse({ error: "Choose a feedback message to mark as read." }, 400);
    const { data, error } = await adminClient.from("vicpro_ai_feedback_inbox")
      .update({ read_at: new Date().toISOString() })
      .eq("id", feedbackId)
      .is("read_at", null)
      .select("id,read_at")
      .maybeSingle();
    if (error) return jsonResponse({ error: "VicPro could not update this feedback status." }, 503);
    return jsonResponse({ saved: true, feedback: data || null });
  }

  if (action === "reply-ai-feedback") {
    const feedbackId = typeof body.feedback_id === "string" ? body.feedback_id.trim() : "";
    const message = typeof body.message === "string" ? body.message.trim().slice(0, 2000) : "";
    if (!feedbackId || !message) return jsonResponse({ error: "Choose a feedback message and enter a reply." }, 400);
    const { data: report, error: reportError } = await adminClient.from("vicpro_ai_feedback_inbox")
      .select("id,user_id").eq("id", feedbackId).maybeSingle();
    if (reportError) return jsonResponse({ error: "VicPro could not open this feedback message." }, 503);
    if (!report) return jsonResponse({ error: "This feedback message no longer exists." }, 404);
    if (!report.user_id) return jsonResponse({ error: "This older report has no private account route, so VicPro cannot send a reply to its reporter." }, 409);
    try {
      await sendSupportInboxMessage(adminClient, report.user_id, message);
      await adminClient.from("vicpro_ai_feedback_inbox").update({ read_at: new Date().toISOString() }).eq("id", feedbackId).is("read_at", null);
      return jsonResponse({ sent: true });
    } catch (replyError) {
      console.error("VicPro owner reply could not be delivered", String((replyError as Error)?.message || "message delivery failed").slice(0, 180));
      return jsonResponse({ error: "VicPro could not deliver this reply to the user's message inbox." }, 503);
    }
  }

  if (action === "delete-ai-feedback") {
    const feedbackId = typeof body.feedback_id === "string" ? body.feedback_id.trim() : "";
    if (!feedbackId || feedbackId.length > 64) return jsonResponse({ error: "Choose a feedback message to delete." }, 400);
    const { data, error } = await adminClient.from("vicpro_ai_feedback_inbox")
      .delete().eq("id", feedbackId).select("id");
    if (error) return jsonResponse({ error: "VicPro could not delete this feedback message." }, 503);
    return jsonResponse({ deleted: Boolean(data?.length) });
  }

  if (action === "delete-all-ai-feedbacks") {
    const { data, error } = await adminClient.from("vicpro_ai_feedback_inbox")
      .delete().gte("created_at", "1970-01-01T00:00:00.000Z").select("id");
    if (error) return jsonResponse({ error: "VicPro could not delete the AI feedback inbox." }, 503);
    return jsonResponse({ deleted: true, count: (data || []).length });
  }

  if (action === "get-settings") {
    const [{ data: settings, error: settingsError }, { data: plans, error: plansError }, { data: platform, error: platformError }] = await Promise.all([
      adminClient.from("vicpro_ai_access_settings").select("*").eq("id", "global").single(),
      adminClient.from("vicpro_subscription_plans").select("*").order("sort_order"),
      adminClient.from("vicpro_platform_settings").select("*").eq("id", "global").single(),
    ]);
    if (settingsError || plansError || platformError) return jsonResponse({ error: "VicPro could not load the management settings. Apply the VicPro platform and subscription database migrations first." }, 503);
    const mpesaReady = LIVE_PAYMENT_RELEASED && Deno.env.get("MPESA_STK_ENABLED") === "true"
      && Boolean(Deno.env.get("DARAJA_CONSUMER_KEY"))
      && Boolean(Deno.env.get("DARAJA_CONSUMER_SECRET"))
      && Boolean(Deno.env.get("DARAJA_SHORTCODE"))
      && Boolean(Deno.env.get("DARAJA_PASSKEY"))
      && Boolean(Deno.env.get("DARAJA_MODE"))
      && Boolean(Deno.env.get("SUPABASE_URL"));
    const smsReady = PHONE_OTP_RELEASED && Deno.env.get("VICPRO_PHONE_OTP_ENABLED") === "true"
      && Boolean(Deno.env.get("AFRICASTALKING_API_KEY"))
      && Boolean(Deno.env.get("AFRICASTALKING_USERNAME"))
      && (Deno.env.get("VICPRO_OTP_SECRET") || "").length >= 32;
    return jsonResponse({
      isSuperAdmin: true, role: callerAdminRole, adminRole: callerAdminRole, isPrimaryOwner, canManageBilling: isApprovedOwner, settings, plans: plans || [], platform, owners: ownerStatuses,
      integrations: {
        mpesa: { ready: mpesaReady, status: mpesaReady ? "configured" : "not_configured", live_prompts_enabled: mpesaReady },
        phone_verification: { ready: smsReady, status: smsReady ? "configured" : "not_configured" },
        timezone: "Africa/Nairobi",
      },
    });
  }

  if (action === "conversation-delete-preview") {
    const [
      conversationsResult,
      directResult,
      groupResult,
      messagesResult,
      attachmentsResult,
      callHistoryResult,
    ] = await Promise.all([
      adminClient.from("conversations").select("id", { count: "exact", head: true }),
      adminClient.from("conversations").select("id", { count: "exact", head: true }).eq("is_group", false),
      adminClient.from("conversations").select("id", { count: "exact", head: true }).eq("is_group", true),
      adminClient.from("messages").select("id", { count: "exact", head: true }),
      adminClient.from("message_attachments").select("id", { count: "exact", head: true }),
      adminClient.from("call_history").select("call_id", { count: "exact", head: true }),
    ]);
    const countError = conversationsResult.error || directResult.error || groupResult.error
      || messagesResult.error || attachmentsResult.error || callHistoryResult.error;
    if (countError) return jsonResponse({ error: "VicPro could not prepare the global conversation deletion preview." }, 503);
    return jsonResponse({
      counts: {
        conversations: conversationsResult.count || 0,
        direct_conversations: directResult.count || 0,
        group_conversations: groupResult.count || 0,
        messages: messagesResult.count || 0,
        attachments: attachmentsResult.count || 0,
        call_history: callHistoryResult.count || 0,
      },
    });
  }

  if (action === "delete-all-conversations") {
    const confirmationPhrase = "DELETE ALL VICPRO CHATS";
    if (body.confirmation_phrase !== confirmationPhrase) {
      return jsonResponse({ error: "The confirmation phrase did not match. No conversations were deleted." }, 400);
    }

    const previewCounts = await Promise.all([
      adminClient.from("conversations").select("id", { count: "exact", head: true }),
      adminClient.from("messages").select("id", { count: "exact", head: true }),
      adminClient.from("message_attachments").select("id", { count: "exact", head: true }),
    ]);
    const countError = previewCounts.find((result) => result.error)?.error;
    if (countError) return jsonResponse({ error: "VicPro could not verify the conversation totals. Nothing was deleted." }, 503);
    const startingCounts = {
      conversations: previewCounts[0].count || 0,
      messages: previewCounts[1].count || 0,
      attachments: previewCounts[2].count || 0,
    };

    const auditStart = await adminClient.from("vicpro_admin_audit_log").insert({
      admin_user_id: user.id,
      action: "delete_all_conversations_started",
      details: { counts: startingCounts, requested_by: callerEmail },
    });
    if (auditStart.error) return jsonResponse({ error: "VicPro could not record this destructive administrator action. Nothing was deleted." }, 503);

    // Remove every referenced upload through the Storage API, never by deleting storage.objects with SQL.
    // The messages and conversations are not deleted unless all referenced files were processed successfully.
    const pageSize = 500;
    let offset = 0;
    let storageObjectsRemoved = 0;
    while (true) {
      const { data: attachmentRows, error: attachmentError } = await adminClient
        .from("message_attachments")
        .select("bucket_id,object_path")
        .order("created_at", { ascending: true })
        .range(offset, offset + pageSize - 1);
      if (attachmentError) {
        return jsonResponse({
          error: "VicPro could not list every message attachment. Conversation records were kept. Some files from earlier batches may already have been removed; safely retry this action.",
          storage_objects_removed_before_error: storageObjectsRemoved,
        }, 503);
      }
      if (!attachmentRows?.length) break;

      const objectsByBucket = new Map<string, string[]>();
      for (const row of attachmentRows) {
        const bucket = String(row.bucket_id || "");
        const objectPath = String(row.object_path || "");
        if (bucket !== "message-attachments" || !objectPath) {
          return jsonResponse({
            error: "VicPro found an unexpected attachment storage location. No conversation records were deleted; contact the application owner before retrying.",
            storage_objects_removed_before_error: storageObjectsRemoved,
          }, 409);
        }
        if (!objectsByBucket.has(bucket)) objectsByBucket.set(bucket, []);
        objectsByBucket.get(bucket)!.push(objectPath);
      }

      for (const [bucket, paths] of objectsByBucket) {
        for (let index = 0; index < paths.length; index += 1000) {
          const batch = paths.slice(index, index + 1000);
          const { error: storageError } = await adminClient.storage.from(bucket).remove(batch);
          if (storageError) {
            return jsonResponse({
              error: "VicPro could not remove all uploaded message files. Conversation records were kept; some files from earlier batches may already have been removed. Retry after checking Storage.",
              storage_error: storageError.message,
              storage_objects_removed_before_error: storageObjectsRemoved,
            }, 503);
          }
          storageObjectsRemoved += batch.length;
        }
      }

      offset += attachmentRows.length;
      if (attachmentRows.length < pageSize) break;
    }

    const { data: deletedConversationRows, error: deleteError } = await adminClient
      .from("conversations")
      .delete()
      .not("id", "is", null)
      .select("id");
    if (deleteError) {
      return jsonResponse({
        error: "VicPro removed the referenced upload files but could not delete the conversation records. The database deletion failed; contact the application owner before retrying.",
        storage_objects_removed: storageObjectsRemoved,
      }, 503);
    }

    const [remainingConversations, remainingMessages, remainingAttachments] = await Promise.all([
      adminClient.from("conversations").select("id", { count: "exact", head: true }),
      adminClient.from("messages").select("id", { count: "exact", head: true }),
      adminClient.from("message_attachments").select("id", { count: "exact", head: true }),
    ]);
    const remainingError = remainingConversations.error || remainingMessages.error || remainingAttachments.error;
    const remainingCounts = {
      conversations: remainingConversations.count || 0,
      messages: remainingMessages.count || 0,
      attachments: remainingAttachments.count || 0,
    };
    const auditFinish = await adminClient.from("vicpro_admin_audit_log").insert({
      admin_user_id: user.id,
      action: "delete_all_conversations_completed",
      details: {
        requested_by: callerEmail,
        conversations_deleted: (deletedConversationRows || []).length,
        messages_before_deletion: startingCounts.messages,
        attachments_before_deletion: startingCounts.attachments,
        storage_objects_removed: storageObjectsRemoved,
        remaining_counts: remainingCounts,
      },
    });

    if (remainingError || remainingCounts.conversations !== 0 || remainingCounts.messages !== 0 || remainingCounts.attachments !== 0) {
      return jsonResponse({
        deleted: true,
        verified: false,
        error: "The cleanup ran, but VicPro could not verify that every conversation record was removed. Refresh the preview and run the cleanup again if anything remains.",
        deleted_counts: { ...startingCounts, conversations: (deletedConversationRows || []).length },
        remaining_counts: remainingCounts,
        storage_objects_removed: storageObjectsRemoved,
        audit_completed: !auditFinish.error,
      }, 503);
    }

    return jsonResponse({
      deleted: true,
      verified: true,
      message: "All server-stored VicPro direct and group conversations and messages have been deleted for every account.",
      deleted_counts: {
        conversations: (deletedConversationRows || []).length,
        messages: startingCounts.messages,
        attachments: startingCounts.attachments,
      },
      storage_objects_removed: storageObjectsRemoved,
      remaining_counts: remainingCounts,
      audit_completed: !auditFinish.error,
    });
  }

  if (action === "list-moderation-appeals") {
    const { data: appealRows, error: appealError } = await adminClient.from("vicpro_suspension_appeals")
      .select("id,suspension_id,user_id,appeal_text,status,admin_response,reviewed_at,created_at,acknowledgement_email_status")
      .order("created_at", { ascending: false }).limit(300);
    if (appealError) return jsonResponse({ error: "VicPro could not load the Super Admin Messages inbox." }, 503);
    const userIds = Array.from(new Set((appealRows || []).map((item: any) => item.user_id).filter(Boolean)));
    const suspensionIds = Array.from(new Set((appealRows || []).map((item: any) => item.suspension_id).filter(Boolean)));
    const [{ data: profiles, error: profileError }, { data: suspensions, error: suspensionError }] = await Promise.all([
      userIds.length ? adminClient.from("profiles").select("id,display_name,email,phone,vicpro_id").in("id", userIds) : Promise.resolve({ data: [], error: null }),
      suspensionIds.length ? adminClient.from("vicpro_user_suspensions").select("id,source,reason,category,detail,starts_at,expires_at,is_permanent,status").in("id", suspensionIds) : Promise.resolve({ data: [], error: null }),
    ]);
    if (profileError || suspensionError) return jsonResponse({ error: "VicPro could not load appeal account details." }, 503);
    const profileMap = new Map((profiles || []).map((item: any) => [item.id, item]));
    const suspensionMap = new Map((suspensions || []).map((item: any) => [item.id, item]));
    return jsonResponse({
      appeals: (appealRows || []).map((item: any) => ({
        ...item,
        account: profileMap.get(item.user_id) || null,
        suspension: suspensionMap.get(item.suspension_id) || null,
      })),
      total: appealRows?.length || 0,
    });
  }

  if (action === "review-moderation-appeal") {
    const appealId = typeof body.appeal_id === "string" ? body.appeal_id : "";
    const decision = body.decision === "approve" ? "approve" : body.decision === "reject" ? "reject" : "";
    const responseText = typeof body.admin_response === "string" ? body.admin_response.trim().slice(0, 2000) : "";
    if (!appealId || !decision) return jsonResponse({ error: "Choose an appeal and an approval or rejection decision." }, 400);
    const { data: appeal, error: appealError } = await adminClient.from("vicpro_suspension_appeals")
      .select("id,user_id,suspension_id,status").eq("id", appealId).maybeSingle();
    if (appealError || !appeal) return jsonResponse({ error: "That appeal could not be found." }, 404);
    if (appeal.status !== "pending") return jsonResponse({ error: "This appeal has already been reviewed." }, 409);
    const savedResponse = responseText || (decision === "approve"
      ? "Your appeal was approved. Your VicPro account restriction has been removed."
      : "Your appeal was reviewed. The current suspension remains in effect until its scheduled end time.");
    const { data: saved, error: saveError } = await adminClient.from("vicpro_suspension_appeals").update({
      status: decision === "approve" ? "approved" : "rejected",
      admin_response: savedResponse,
      reviewed_by: user.id,
      reviewed_at: new Date().toISOString(),
    }).eq("id", appealId).select("id,status,admin_response,reviewed_at").single();
    if (saveError || !saved) return jsonResponse({ error: "VicPro could not save the appeal decision." }, 503);
    const { data: suspension } = await adminClient.from("vicpro_user_suspensions")
      .select("id,expires_at,is_permanent").eq("id", appeal.suspension_id).maybeSingle();
    if (decision === "approve") {
      await adminClient.from("vicpro_user_suspensions").update({
        status: "cleared", appeal_token_hash: null, updated_at: new Date().toISOString(),
      }).eq("id", appeal.suspension_id);
    } else {
      const stillActive = Boolean(suspension?.is_permanent || (suspension?.expires_at && new Date(suspension.expires_at).getTime() > Date.now()));
      await adminClient.from("vicpro_user_suspensions").update({
        status: stillActive ? "active" : "expired", appeal_token_hash: null, updated_at: new Date().toISOString(),
      }).eq("id", appeal.suspension_id);
    }
    const { data: account } = await adminClient.auth.admin.getUserById(appeal.user_id);
    const targetEmail = String(account?.user?.email || "").trim();
    let decisionEmailSent = false;
    if (targetEmail) decisionEmailSent = await sendModerationEmail(
      targetEmail,
      decision === "approve" ? "VicPro Phone — your appeal was approved" : "VicPro Phone — your appeal was reviewed",
      [
        "Your VicPro Phone suspension appeal has been reviewed.",
        "Decision: " + (decision === "approve" ? "Approved. Your account restriction has been removed." : "Not approved. The current suspension remains in effect until its scheduled end time."),
        "Message from the VicPro Super Admin team: " + savedResponse,
        "",
        "VicPro Phone Support", "victorbett225@gmail.com", "vicprophone@outlook.com",
      ].join("\n"),
    );
    await adminClient.from("vicpro_admin_audit_log").insert({
      admin_user_id: user.id,
      action: decision === "approve" ? "approve_suspension_appeal" : "reject_suspension_appeal",
      details: { appeal_id: appealId, suspension_id: appeal.suspension_id, user_id: appeal.user_id, decision_email_sent: decisionEmailSent },
    });
    return jsonResponse({
      saved: true, appeal: saved, decisionEmailSent,
      message: decision === "approve" ? "Appeal approved. The suspension is cleared." : "Appeal reviewed. The suspension remains in effect until its end time.",
    });
  }

  if (action === "delete-moderation-appeal") {
    const appealId = typeof body.appeal_id === "string" ? body.appeal_id : "";
    if (!appealId) return jsonResponse({ error: "Choose an appeal to delete." }, 400);
    const { data: appeal, error: lookupError } = await adminClient.from("vicpro_suspension_appeals")
      .select("id,suspension_id,user_id").eq("id", appealId).maybeSingle();
    if (lookupError || !appeal) return jsonResponse({ error: "That appeal could not be found." }, 404);
    const { error: deleteError } = await adminClient.from("vicpro_suspension_appeals").delete().eq("id", appealId);
    if (deleteError) return jsonResponse({ error: "VicPro could not delete this appeal." }, 503);
    await adminClient.from("vicpro_user_suspensions").update({
      status: "active", appeal_token_hash: null, updated_at: new Date().toISOString(),
    }).eq("id", appeal.suspension_id).eq("status", "appeal_pending");
    await adminClient.from("vicpro_admin_audit_log").insert({
      admin_user_id: user.id, action: "delete_suspension_appeal",
      details: { appeal_id: appealId, suspension_id: appeal.suspension_id, user_id: appeal.user_id },
    });
    return jsonResponse({ saved: true, message: "Appeal deleted from the separate Super Admin Messages inbox." });
  }

  if (action === "list-users") {
    const query = typeof body.query === "string" ? body.query.trim().toLowerCase().slice(0, 120) : "";
    const { data: usersResult, error: usersError } = await adminClient.auth.admin.listUsers({ page: 1, perPage: 1000 });
    if (usersError) return jsonResponse({ error: "VicPro could not load the account list." }, 503);
    const users = (usersResult?.users || []).slice(0, 1000);
    const ids = users.map((item: any) => item.id);
    const { data: profileRows, error: profileError } = ids.length
      ? await adminClient.from("profiles").select("id,display_name,email,phone,vicpro_id").in("id", ids)
      : { data: [], error: null };
    if (profileError) return jsonResponse({ error: "VicPro could not load account display names and contact details." }, 503);
    const profileMap = new Map((profileRows || []).map((item: any) => [item.id, item]));
    const matched = users.filter((account: any) => {
      const profile: any = profileMap.get(account.id) || {};
      const searchable = [account.email, profile.email, profile.display_name, profile.phone, profile.vicpro_id]
        .map((value) => String(value || "").toLowerCase());
      return !query || searchable.some((value) => value.includes(query));
    });
    const matchedIds = matched.map((account: any) => account.id);
    const { data: suspensions, error: suspensionError } = matchedIds.length
      ? await adminClient.from("vicpro_user_suspensions").select("id,user_id,reason,expires_at,is_permanent,status,source").in("user_id", matchedIds).in("status", ["active","appeal_pending"]).or("is_permanent.eq.true,expires_at.gt." + new Date().toISOString())
      : { data: [], error: null };
    if (suspensionError) return jsonResponse({ error: "VicPro could not load account restriction details." }, 503);
    const suspensionMap = new Map((suspensions || []).map((item: any) => [item.user_id, item]));
    return jsonResponse({
      users: matched.map((account: any) => {
        const profile: any = profileMap.get(account.id) || {};
        const suspension: any = suspensionMap.get(account.id) || null;
        return {
          id: account.id, email: account.email || profile.email || "",
          display_name: profile.display_name || "VicPro user", phone: profile.phone || "",
          vicpro_id: profile.vicpro_id || "", email_verified: Boolean(account.email_confirmed_at),
          created_at: account.created_at, last_sign_in_at: account.last_sign_in_at || null,
          banned_until: account.banned_until || null, suspension_id: suspension?.id || null,
          suspension_reason: suspension?.reason || "", suspension_expires_at: suspension?.expires_at || null,
          is_permanent: suspension?.is_permanent || false, suspension_status: suspension?.status || null,
          is_owner: String(account.email || "").trim().toLowerCase() === PRIMARY_OWNER_EMAIL,
          role: OWNER_ROLE_BY_EMAIL.get(String(account.email || "").trim().toLowerCase()) || String((account.app_metadata as any)?.role || "member"),
        };
      }),
      returned: matched.length, total_matches: matched.length,
    });
  }

  if (action === "set-user-access") {
    const targetId = typeof body.user_id === "string" ? body.user_id : "";
    const operation = body.operation === "suspend" ? "suspend" : body.operation === "ban" ? "ban" : body.operation === "restore" ? "restore" : "";
    const duration = typeof body.duration === "string" ? body.duration : "1d";
    const reason = typeof body.reason === "string" ? body.reason.trim().slice(0, 1000) : "";
    const durations: Record<string, number> = { "3h": 3, "12h": 12, "1d": 24, "2d": 48, "7d": 168, "30d": 720 };
    if (!targetId || !operation) return jsonResponse({ error: "Choose an account and a valid access action." }, 400);
    if (operation !== "restore" && reason.length < 3) return jsonResponse({ error: "Enter a reason for this manual suspension or ban." }, 400);
    if (operation === "suspend" && !Object.prototype.hasOwnProperty.call(durations, duration)) return jsonResponse({ error: "Choose one of the available suspension durations." }, 400);
    const { data: targetResult, error: targetError } = await adminClient.auth.admin.getUserById(targetId);
    const target = targetResult?.user;
    if (targetError || !target) return jsonResponse({ error: "That VicPro account could not be found." }, 404);
    const targetEmail = String(target.email || "").trim().toLowerCase();
    if (OWNER_EMAILS.has(targetEmail) || (target.app_metadata as any)?.role === "super_admin") return jsonResponse({ error: "Approved VicPro Super Admin owner accounts cannot be suspended or restricted from this user manager." }, 403);

    if (operation === "restore") {
      const { error: clearError } = await adminClient.from("vicpro_user_suspensions").update({
        status: "cleared", appeal_token_hash: null, updated_at: new Date().toISOString(),
      }).eq("user_id", targetId).in("status", ["active","appeal_pending"]);
      if (clearError) return jsonResponse({ error: "VicPro could not restore this account." }, 503);
      // Clear legacy Supabase Auth bans created by older VicPro releases.
      const authRestore = await adminClient.auth.admin.updateUserById(targetId, { ban_duration: "none" });
      if (authRestore.error) console.error("VicPro restored its server suspension but could not clear a legacy Auth ban.");
      await adminClient.from("vicpro_admin_audit_log").insert({ admin_user_id: user.id, action: "restore_user_account", details: { target_user_id: targetId, target_email: targetEmail } });
      return jsonResponse({ saved: true, user_id: targetId, operation, message: "This account's VicPro suspension or ban has been removed.", existing_sessions_note: "The user can sign in again. VicPro also checks the restriction before messages are sent." });
    }

    const now = new Date();
    const permanent = operation === "ban";
    const expiresAt = permanent ? null : new Date(now.getTime() + durations[duration] * 60 * 60 * 1000).toISOString();
    const { data: current, error: currentError } = await adminClient.from("vicpro_user_suspensions")
      .select("id").eq("user_id", targetId).in("status", ["active","appeal_pending"]).maybeSingle();
    if (currentError) return jsonResponse({ error: "VicPro could not check this account's current restriction." }, 503);
    const restriction = {
      source: "manual_admin", status: "active", reason,
      category: permanent ? "Manual permanent ban" : "Manual administrator suspension",
      detail: "Applied by " + callerEmail, starts_at: now.toISOString(), expires_at: expiresAt,
      is_permanent: permanent, appeal_token_hash: null, appeal_token_issued_at: null,
      created_by: user.id, updated_at: now.toISOString(),
    };
    const savedRestriction = current?.id
      ? await adminClient.from("vicpro_user_suspensions").update(restriction).eq("id", current.id).select("id,expires_at,is_permanent").single()
      : await adminClient.from("vicpro_user_suspensions").insert({ user_id: targetId, ...restriction }).select("id,expires_at,is_permanent").single();
    if (savedRestriction.error || !savedRestriction.data) return jsonResponse({ error: "VicPro could not save this account restriction." }, 503);
    const clearLegacyAuthBan = await adminClient.auth.admin.updateUserById(targetId, { ban_duration: "none" });
    if (clearLegacyAuthBan.error) console.error("VicPro saved the app restriction but could not clear a legacy Auth ban.");
    await adminClient.from("vicpro_admin_audit_log").insert({
      admin_user_id: user.id, action: permanent ? "permanently_ban_user_account" : "manually_suspend_user_account",
      details: { target_user_id: targetId, target_email: targetEmail, duration: permanent ? "permanent" : duration, reason },
    });
    return jsonResponse({
      saved: true, user_id: targetId, operation, banned_until: expiresAt,
      message: permanent ? "This account has been permanently banned from using VicPro Phone." : "This account has been suspended for " + duration + ".",
      existing_sessions_note: "Open sessions are checked against the server-side restriction and are signed out by VicPro before further messages can be sent.",
    });
  }

  if (action === "save-settings") {
    if (!isApprovedOwner) return jsonResponse({ error: "Only an approved, verified VicPro owner can change global AI allowances." }, 403);
    const limitsEnabled = body.limits_enabled === true;
    const assistantLimit = asInteger(body.free_assistant_daily_limit, 20, 0, 100000);
    const describerLimit = asInteger(body.free_describer_daily_limit, 5, 0, 100000);
    const { data, error } = await adminClient.from("vicpro_ai_access_settings").update({
      limits_enabled: limitsEnabled,
      free_assistant_daily_limit: assistantLimit,
      free_describer_daily_limit: describerLimit,
      reset_timezone: "Africa/Nairobi",
      updated_at: new Date().toISOString(),
      updated_by: user.id,
    }).eq("id", "global").select("*").single();
    if (error) return jsonResponse({ error: "VicPro could not save the AI limits. Please try again." }, 503);
    await adminClient.from("vicpro_admin_audit_log").insert({
      admin_user_id: user.id, action: "save_ai_access_settings",
      details: { limits_enabled: limitsEnabled, free_assistant_daily_limit: assistantLimit, free_describer_daily_limit: describerLimit },
    });
    return jsonResponse({ saved: true, settings: data });
  }

  if (action === "save-platform-settings") {
    const supplied = body.feature_flags && typeof body.feature_flags === "object" ? body.feature_flags : {};
    const featureFlags = {
      ai_assistant: supplied.ai_assistant !== false,
      ai_describer: supplied.ai_describer !== false,
      voice_calls: supplied.voice_calls !== false,
      video_calls: supplied.video_calls !== false,
      attachments: supplied.attachments !== false,
      groups: supplied.groups !== false,
      web_search: supplied.web_search !== false,
      phone_verification: supplied.phone_verification === true,
    };
    const maintenanceMessage = (typeof body.maintenance_message === "string" ? body.maintenance_message : "").trim().slice(0,1000)
      || "VicPro Phone is temporarily undergoing maintenance. Please try again shortly.";
    const announcementMessage = (typeof body.announcement_message === "string" ? body.announcement_message : "").trim().slice(0,1000);
    const maintenanceMode = body.maintenance_mode === true;
    const announcementEnabled = body.announcement_enabled === true && announcementMessage.length > 0;
    const { data, error } = await adminClient.from("vicpro_platform_settings").update({
      maintenance_mode: maintenanceMode,
      maintenance_message: maintenanceMessage,
      announcement_enabled: announcementEnabled,
      announcement_message: announcementMessage,
      feature_flags: featureFlags,
      updated_at: new Date().toISOString(),
      updated_by: user.id,
    }).eq("id","global").select("*").single();
    if (error) return jsonResponse({ error: "VicPro could not save the platform settings." }, 503);
    await adminClient.from("vicpro_admin_audit_log").insert({
      admin_user_id: user.id, action: "save_platform_settings",
      details: { maintenance_mode: maintenanceMode, announcement_enabled: announcementEnabled, feature_flags: featureFlags },
    });
    return jsonResponse({ saved: true, platform: data });
  }

  if (action === "save-plan") {
    if (!isApprovedOwner) return jsonResponse({ error: "Only an approved, verified VicPro owner can set subscription prices and paid allowances." }, 403);
    const code = typeof body.code === "string" ? body.code : "";
    if (!Object.prototype.hasOwnProperty.call(PLAN_DURATIONS, code)) return jsonResponse({ error: "Choose a valid subscription duration." }, 400);
    const price = Number(body.price_kes);
    const assistantLimit = asInteger(body.assistant_daily_limit, 100, -1, 100000);
    const describerLimit = asInteger(body.describer_daily_limit, 25, -1, 100000);
    const enabled = body.enabled === true;
    if (!Number.isInteger(price) || price < 1 || price > 10000000) return jsonResponse({ error: "Enter a valid subscription price in whole Kenyan shillings." }, 400);
    if (enabled && (assistantLimit === 0 || describerLimit === 0) && body.confirm_zero_limits !== true) {
      return jsonResponse({ error: "A paid plan has a zero daily allowance. Confirm the intended limits before enabling it." }, 400);
    }
    const { data, error } = await adminClient.from("vicpro_subscription_plans").update({
      price_kes: price,
      duration_days: PLAN_DURATIONS[code],
      assistant_daily_limit: assistantLimit,
      describer_daily_limit: describerLimit,
      describer_enabled: body.describer_enabled !== false,
      enabled,
      updated_at: new Date().toISOString(),
    }).eq("code", code).select("*").single();
    if (error) return jsonResponse({ error: "VicPro could not save this subscription plan." }, 503);
    await adminClient.from("vicpro_admin_audit_log").insert({
      admin_user_id: user.id, action: "save_subscription_plan",
      details: { code, price_kes: price, assistant_daily_limit: assistantLimit, describer_daily_limit: describerLimit, enabled },
    });
    return jsonResponse({ saved: true, plan: data });
  }

  return jsonResponse({ error: "Unsupported VicPro management action." }, 400);
});
