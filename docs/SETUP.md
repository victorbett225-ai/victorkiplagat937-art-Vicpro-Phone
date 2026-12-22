# VicPro Phone — online service and Windows test setup

## Current backend

The Supabase project `VicPro-Phone-Backend` has been created on the Free plan. Its core database schema, private helper functions, public VicPro IDs, self-chat, online-presence checks, call-signalling tables and private message-attachment storage have been installed.

The Windows app is configured at build time with the project's **public** Supabase URL and publishable key. These are intended to be present in the desktop client; they are not service-role credentials. Never add a service-role key, database password, SMTP password or telecom secret to this repository or installer.

## Installing and reopening the Windows app

The updated Windows installer is an **assisted, current-user installation wizard** (preview version 0.1.3). It uses the current stable electron-builder 26.18.1 NSIS packaging engine. It does not offer an all-users/admin installation choice and installs under the signed-in Windows account. The wizard shows the installation steps and a Finish page. The installer itself opens VicPro Phone after its application files and shortcuts have been installed, rather than relying on the Finish-page checkbox. The installer itself creates the Desktop shortcut and Start Menu shortcut before it tries to launch the app; shortcut creation no longer depends on the app starting successfully. The Windows build test now checks automatic opening after a clean install, verifies both shortcuts, installs again while the app is running, checks that the old app process closes and the updated app opens automatically, and finally checks manual reopening from the Desktop shortcut.

Install once. After setup finishes, open **VicPro Phone** from the Desktop icon or press the Windows key and type **VicPro Phone**. Do not run the setup file again just to reopen the app. A newer installer keeps the same application ID and updates the existing per-user installation. The installer preserves the local app-data folder when uninstalling.

The app's local session and settings are stored in Electron's persistent Windows user-data folder. Closing the app does not remove that data. If the main window cannot load, the app writes a startup diagnostic log in the VicPro Phone user-data folder under `logs/startup.log`.

**Windows SmartScreen notice:** this preview installer is not code-signed. Windows may show “Windows protected your PC” or “Unknown publisher” and require **More info → Run anyway**. This is the result of missing publisher signing/reputation, not a separate VicPro error. A self-signed certificate does not remove the warning. A trusted code-signing service or Microsoft Store distribution is required to improve publisher verification; neither has been purchased or enabled. Only run an installer obtained from the official VicPro release and verify its SHA-256 checksum when one is provided.

## Browser app

The browser build is deployed through the GitHub Pages workflow. First set the repository's **Settings → Pages → Build and deployment → Source** to **GitHub Actions**. Then run the **Deploy VicPro Phone web app** workflow in the repository's Actions tab. After a successful run, open `https://victorbett225-ai.github.io/victorkiplagat937-art-Vicpro-Phone/`. The browser and Windows clients use the same Supabase project and account data. The exact browser redirect address above must be in Supabase Auth's Redirect URLs allow-list. See `docs/WEB_APP.md` for browser permissions and two-account testing.

## First sign-in and one-computer testing

The supported permanent sign-in in this free preview is **email verification**. The app requests a Supabase email OTP and accepts a six-to-eight digit code. For the most reliable code experience, configure both email templates as described below. The email link fallback uses the registered `vicpro://auth/callback` desktop protocol.

The app also supports a temporary guest account for testing. The second test-account window uses its own persistent Electron session and signs in anonymously, then opens a direct conversation with the main account. Anonymous Sign-Ins must be enabled once in Supabase; the app cannot override that project-level Auth setting.

The Windows desktop build registers the `vicpro://auth/callback` protocol for email verification links. The browser build returns to the GitHub Pages website. Add both exact values to **Authentication → URL Configuration → Redirect URLs** in Supabase:

`vicpro://auth/callback`

`https://victorbett225-ai.github.io/victorkiplagat937-art-Vicpro-Phone/`

Without the relevant allow-list entry, Supabase may use the project Site URL fallback (often a local development URL such as localhost), which cannot return a session to the installed Windows app. A confirmation link is single-use; do not click the same email link more than once. For the most reliable experience with email security scanners, the Confirm signup and Magic link email templates can use `{{ .Token }}` to send a one-time code instead of `{{ .ConfirmationURL }}`; VicPro Phone accepts that code in its verification field.

For code-only sign-in, open **Authentication → Email Templates** and edit both **Confirm signup** and **Magic Link**. Use `{{ .Token }}` instead of `{{ .ConfirmationURL }}`. Example body:

```html
<h2>VicPro Phone verification code</h2>
<p>Your six-digit sign-in code is: <strong>{{ .Token }}</strong></p>
<p>Return to VicPro Phone and enter this code.</p>
```

Supabase uses the Confirm signup template for new or unconfirmed email addresses and the Magic Link template for confirmed accounts. The app accepts six-to-eight digit email codes. Keep `vicpro://auth/callback` in Redirect URLs as the fallback for confirmation links. Supabase's default email sender has testing restrictions; public email delivery to arbitrary users requires a custom SMTP provider. Do not configure a paid sender without approval.

Before the second window can create its temporary account, enable **Anonymous Sign-Ins** once in the Supabase Dashboard:

1. Open the VicPro-Phone-Backend project.
2. Open Authentication, then Sign In / Providers (the menu wording may vary).
3. Enable Anonymous Sign-Ins and save.

Anonymous users are authenticated database users with RLS protections; they are not public database access. The app's policies restrict each account to its own profile and conversations it belongs to. Anonymous accounts are temporary test identities and may not be recoverable if their local session is cleared. The second test window and the temporary guest button will show a direct dashboard link if Anonymous Sign-Ins is still disabled.

Phone-number OTP is deliberately disabled in this zero-cost build because Supabase Phone Auth needs an SMS provider. Do not enter a phone number expecting a code until an SMS provider is explicitly selected and its costs approved. Use email verification for now.

Email OTP works for accounts allowed by the configured Supabase email sender. Supabase's default testing sender is not suitable for public registration; broad public email delivery requires a custom SMTP sender. Phone OTP requires an SMS provider and may incur carrier charges, so it is not enabled in this zero-budget release.

## Public VicPro IDs

New profiles receive human-readable public IDs such as `Victor005`. The technical Supabase user ID remains private and is not used as a contact ID. Exact lookup supports VicPro ID, email address, or a fully formatted international phone number.

## Messaging and attachments

The first messaging release includes direct chat, a personal "Notes to myself" conversation, contact cards, emoji selection and a private attachment bucket. File upload is currently limited to 25 MB and an allowlist of common document, image, audio and video formats. Attachment links are signed and time-limited.

## Calling and reachability

The first release is for VicPro-to-VicPro internet calls. Both participants must have a VicPro account and an active internet connection.

The client checks a short-lived online-presence heartbeat before attempting a call and speaks whether the other VicPro account is online/reachable or offline/unreachable. The heartbeat refreshes every 20 seconds; the server considers a user reachable only when the last update is within 60 seconds. Signing out marks the account offline immediately. The app also announces incoming calls, answered/rejected calls, no-answer timeouts and connection failures. A "no VicPro account found" result is not a carrier "number out of service" check.

Call media currently uses a public STUN server. TURN relay is not provisioned, so calls may fail on some restrictive networks. The one-computer second-window test is intended to verify registration, messaging, ringtone, answer/decline flows and basic voice/video devices. The local ringtone simulation is only an alert-control test; it does not connect a second caller.

Ordinary mobile/landline calling, PSTN routing, emergency calling and SMS require a contracted telecom provider and budget; they are not part of this free preview.

## Accessibility

The client uses semantic controls, keyboard navigation, a labelled live region, accessible incoming/active-call dialogs, high-contrast/reduced-motion styling and keyboard shortcut help. Speech feedback prefers an installed English female-sounding Windows voice when available and falls back to an installed system voice. Actual voice options depend on Windows speech voices installed on the device.

Before claiming full accessibility support, test the packaged application with Windows Narrator, NVDA and JAWS where available. Complete keyboard-only registration, contact lookup, attachments, emoji selection, calling, answer/decline, mute/camera and end-call workflows. The current release is not certified as fully accessible. The installed Windows package is now smoke-tested for successful install, Desktop and Start Menu shortcut creation, and first-window launch, but real NVDA/Narrator/JAWS testing remains a separate required check.

## Security and production readiness

Row-level security and security-definer helper functions are configured with restricted grants. This does not replace end-to-end encryption or an independent security review. Chat contents are not yet end-to-end encrypted. The project is a test preview, not a public production messaging or telephony service.

Before a public launch, complete end-to-end encryption design/review, TURN provisioning, account recovery, anti-abuse controls/CAPTCHA, block/report tools, data export/deletion, privacy and terms documentation, monitoring, backups, and real-network QA.
