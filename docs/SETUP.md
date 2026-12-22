# VicPro Phone — online service and Windows test setup

## Current backend

The Supabase project `VicPro-Phone-Backend` has been created on the Free plan. Its core database schema, private helper functions, public VicPro IDs, self-chat, online-presence checks, call-signalling tables and private message-attachment storage have been installed.

The Windows app is configured at build time with the project's **public** Supabase URL and publishable key. These are intended to be present in the desktop client; they are not service-role credentials. Never add a service-role key, database password, SMTP password or telecom secret to this repository or installer.

## Installing and reopening the Windows app

The installer targets the current Windows user (no administrator access is required). It creates a **VicPro Phone** desktop shortcut and a Start Menu entry. The app also repairs/re-creates those shortcuts when it starts, in case Windows or the installer did not create them the first time.

After installation, close the installer and reopen VicPro Phone from the Desktop shortcut or Windows Start menu. You do not need to run the installer each time. Installing a newer build with the same app ID updates the existing app.

The app's local session and settings are stored in Electron's persistent Windows user-data folder. Closing the app does not remove that data. The Windows installer is configured not to erase app data on uninstall, so uninstalling and reinstalling does not intentionally wipe the local profile.

## First sign-in and one-computer testing

The app supports email OTP sign-in and a temporary guest account for testing. The second test-account window uses a separate persistent Electron session and signs in anonymously, then opens a direct conversation with the main account.

The Windows desktop build registers the `vicpro://auth/callback` protocol for email verification links. Add this exact value to **Authentication → URL Configuration → Redirect URLs** in Supabase:

`vicpro://auth/callback`

Without this allow-list entry, Supabase may use the project Site URL fallback (often a local development URL such as localhost), which cannot return a session to the installed Windows app. A confirmation link is single-use; do not click the same email link more than once. For the most reliable experience with email security scanners, the Confirm signup and Magic link email templates can use `{{ .Token }}` to send a one-time code instead of `{{ .ConfirmationURL }}`; VicPro Phone accepts that code in its verification field.

Before the second window can create its temporary account, enable **Anonymous Sign-Ins** once in the Supabase Dashboard:

1. Open the VicPro-Phone-Backend project.
2. Open Authentication, then Sign In / Providers (the menu wording may vary).
3. Enable Anonymous Sign-Ins and save.

Anonymous users are authenticated database users with RLS protections; they are not public database access. The app's policies restrict each account to its own profile and conversations it belongs to. Anonymous accounts are temporary test identities and may not be recoverable if their local session is cleared.

Email OTP works for accounts allowed by the configured Supabase email sender. Supabase's default testing sender is not suitable for public registration; broad public email delivery requires a custom SMTP sender. Phone OTP requires an SMS provider and may incur carrier charges, so it is not enabled in this zero-budget release.

## Public VicPro IDs

New profiles receive human-readable public IDs such as `Victor005`. The technical Supabase user ID remains private and is not used as a contact ID. Exact lookup supports VicPro ID, email address, or a fully formatted international phone number.

## Messaging and attachments

The first messaging release includes direct chat, a personal "Notes to myself" conversation, contact cards, emoji selection and a private attachment bucket. File upload is currently limited to 25 MB and an allowlist of common document, image, audio and video formats. Attachment links are signed and time-limited.

## Calling and reachability

The first release is for VicPro-to-VicPro internet calls. Both participants must have a VicPro account and an active internet connection.

The client checks a short-lived online-presence heartbeat before attempting a call and speaks an offline/unreachable message when the account is not currently reachable. It also validates phone-number format and announces incomplete or unmatched contact details. A "no VicPro account found" result is not a carrier "number out of service" check.

Call media currently uses a public STUN server. TURN relay is not provisioned, so calls may fail on some restrictive networks. The one-computer second-window test is intended to verify registration, messaging, ringtone, answer/decline flows and basic voice/video devices. The local ringtone simulation is only an alert-control test; it does not connect a second caller.

Ordinary mobile/landline calling, PSTN routing, emergency calling and SMS require a contracted telecom provider and budget; they are not part of this free preview.

## Accessibility

The client uses semantic controls, keyboard navigation, a labelled live region, accessible incoming/active-call dialogs, high-contrast/reduced-motion styling and keyboard shortcut help. Speech feedback prefers an installed English female-sounding Windows voice when available and falls back to an installed system voice. Actual voice options depend on Windows speech voices installed on the device.

Before claiming full accessibility support, test the packaged application with Windows Narrator, NVDA and JAWS where available. Complete keyboard-only registration, contact lookup, attachments, emoji selection, calling, answer/decline, mute/camera and end-call workflows. The current release is not certified as fully accessible.

## Security and production readiness

Row-level security and security-definer helper functions are configured with restricted grants. This does not replace end-to-end encryption or an independent security review. Chat contents are not yet end-to-end encrypted. The project is a test preview, not a public production messaging or telephony service.

Before a public launch, complete end-to-end encryption design/review, TURN provisioning, account recovery, anti-abuse controls/CAPTCHA, block/report tools, data export/deletion, privacy and terms documentation, monitoring, backups, and real-network QA.
