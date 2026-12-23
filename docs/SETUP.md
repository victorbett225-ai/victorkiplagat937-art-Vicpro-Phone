# VicPro Phone — online service and Windows test setup

## Current backend

The Supabase project `VicPro-Phone-Backend` has been created on the Free plan. Its core database schema, private helper functions, public VicPro IDs, self-chat, online-presence checks, call-signalling tables and private message-attachment storage have been installed.

The Windows app is configured at build time with the project's **public** Supabase URL and publishable key. These are intended to be present in the desktop client; they are not service-role credentials. Never add a service-role key, database password, SMTP password or telecom secret to this repository or installer.

## Installing and reopening the Windows app

The updated Windows installer is an **assisted, current-user installation wizard** (preview version 0.1.6). It uses the current stable electron-builder 26.18.1 NSIS packaging engine. It does not offer an all-users/admin installation choice and installs under the signed-in Windows account. The wizard shows the installation steps and a Finish page. The installer itself opens VicPro Phone after its application files and shortcuts have been installed, rather than relying on the Finish-page checkbox. The installer itself creates the Desktop shortcut and Start Menu shortcut before it tries to launch the app; shortcut creation no longer depends on the app starting successfully. The Windows build test now checks automatic opening after a clean install, verifies both shortcuts, installs again while the app is running, checks that the old app process closes and the updated app opens automatically, and finally checks manual reopening from the Desktop shortcut.

Install once. After setup finishes, open **VicPro Phone** from the Desktop icon or press the Windows key and type **VicPro Phone**. Do not run the setup file again just to reopen the app. A newer installer keeps the same application ID and updates the existing per-user installation. The installer preserves the local app-data folder when uninstalling.

The app's local session and settings are stored in Electron's persistent Windows user-data folder. Closing the app does not remove that data. If the main window cannot load, the app writes a startup diagnostic log in the VicPro Phone user-data folder under `logs/startup.log`.

**Windows SmartScreen notice:** this preview installer is not code-signed. Windows may show “Windows protected your PC” or “Unknown publisher” and require **More info → Run anyway**. This is the result of missing publisher signing/reputation, not a separate VicPro error. A self-signed certificate does not remove the warning. A trusted code-signing service or Microsoft Store distribution is required to improve publisher verification; neither has been purchased or enabled. Only run an installer obtained from the official VicPro release and verify its SHA-256 checksum when one is provided.

## Browser app

The browser build is deployed through the GitHub Pages workflow. First set the repository's **Settings → Pages → Build and deployment → Source** to **GitHub Actions**. Then run the **Deploy VicPro Phone web app** workflow in the repository's Actions tab. After a successful run, open `https://victorbett225-ai.github.io/victorkiplagat937-art-Vicpro-Phone/`. The browser and Windows clients use the same Supabase project and account data. The exact browser redirect address above must be in Supabase Auth's Redirect URLs allow-list. See `docs/WEB_APP.md` for browser permissions and two-account testing.

## First sign-in and one-computer testing

The app supports **email address and password** account creation and sign-in. New accounts may still require email confirmation, depending on the Supabase Auth setting. The optional **Email code** tab accepts a six-to-eight digit one-time code.

Google, Microsoft and Apple sign-in buttons are included. Each provider must first be configured in Supabase Auth; the buttons do not bypass provider credentials. In the Supabase Dashboard, open **Authentication → Sign In / Providers** and configure only providers you intend to offer:

- **Google:** create a Google OAuth web client. Add the Supabase callback URL below as an authorized redirect URI, then paste the Google Client ID and Client Secret into Supabase's Google provider settings.
- **Microsoft:** register an app in Microsoft Entra ID. Add the same Supabase callback URL as a Web redirect URI, then copy the Application (client) ID and client-secret *Value* into Supabase's Azure provider settings. VicPro requests the `email` scope. Use account types that match your intended users and follow Microsoft's verified-email guidance.
- **Apple:** create an Apple Sign in with Apple service ID and configure its domain, return URL and key in Apple's developer console, then enter the resulting credentials in Supabase. Apple developer enrollment may have a fee; do not purchase it unless you choose to support Apple sign-in.

### Google Contacts import

The Contacts screen can save an address manually without requiring the other person to have a VicPro account yet. To import saved Google Contacts, configure the Google provider above, enable **Manual Identity Linking** in Supabase Authentication settings, and enable the **People API** in the same Google Cloud project as the OAuth client. The app requests only `https://www.googleapis.com/auth/contacts.readonly`. The user must approve the Google consent screen. VicPro imports contact names, email addresses and phone numbers into the signed-in user's private `contact_entries` address book. It does not request Gmail mail-reading permissions and does not read inbox messages. Public Google OAuth applications may require consent-screen verification before the contacts scope can be used broadly; for testing, add the test Google account to the OAuth consent screen's test users.

The OAuth provider callback URI to register at Google, Microsoft and Apple is:

`https://xymfeqnmostkwfhdqufm.supabase.co/auth/v1/callback`

Provider Client Secrets belong only in **Supabase Authentication provider settings**. Never put them in GitHub, `.env.production`, a browser bundle, the Windows installer or ChatGPT. The user's final return address is separate from the provider callback and is registered below.

The Windows desktop app uses the `vicpro://auth/callback` deep link. Its callback exchanges Supabase's PKCE authorization code for a session. The browser app returns to the GitHub Pages website. Add both exact addresses to **Authentication → URL Configuration → Redirect URLs** in Supabase:

`vicpro://auth/callback`

`https://victorbett225-ai.github.io/victorkiplagat937-art-Vicpro-Phone/`

Set the Supabase **Site URL** to the deployed website address, not localhost. If the desktop deep link or browser URL is not on the Redirect URLs allow-list, Supabase can fall back to a localhost address, which cannot reopen the installed desktop app. After changing the allow-list, request a fresh confirmation email; old confirmation links may still point to the wrong address.

For email/password sign-up, keep **Confirm signup** using `{{ .ConfirmationURL }}` so the user receives a clickable confirmation link that returns through `vicpro://auth/callback` on Windows or the GitHub Pages URL in a browser. For users who prefer a one-time code, open **Authentication → Email Templates** and edit **Magic Link** to use `{{ .Token }}` instead of `{{ .ConfirmationURL }}`. The Email code option uses that Magic Link template. Example code-email body:

```html
<h2>VicPro Phone verification code</h2>
<p>Your six-digit sign-in code is: <strong>{{ .Token }}</strong></p>
<p>Return to VicPro Phone and enter this code.</p>
```

Supabase's default email sender has testing restrictions; public email delivery to arbitrary users requires a custom SMTP provider. Do not configure a paid sender without approval.

Before the second window can create its temporary account, enable **Anonymous Sign-Ins** once in the Supabase Dashboard:

1. Open the VicPro-Phone-Backend project.
2. Open Authentication, then Sign In / Providers (the menu wording may vary).
3. Enable Anonymous Sign-Ins and save.

Anonymous users are authenticated database users with RLS protections; they are not public database access. The app's policies restrict each account to its own profile and conversations it belongs to. Anonymous accounts are temporary test identities and may not be recoverable if their local session is cleared. The second test window and the temporary guest button will show a direct dashboard link if Anonymous Sign-Ins is still disabled.

Phone-number OTP is deliberately disabled because Supabase Phone Auth needs an SMS provider. Do not enter a phone number expecting a code until an SMS provider is explicitly selected and its costs approved. Use email/password, email code or a configured social provider for now.

Email confirmation and email codes work only to the extent that the configured Supabase email sender permits delivery. Broad public registration may require custom SMTP. Phone OTP requires an SMS provider and may incur carrier charges, so it is not enabled in this zero-budget release.

## Public VicPro IDs

New profiles receive human-readable public IDs such as `Victor005`. The technical Supabase user ID remains private and is not used as a contact ID. Exact lookup supports VicPro ID, email address, or a fully formatted international phone number. Users can save discovered VicPro accounts to their private saved-contacts list. An email address must belong to an existing VicPro account before that person can be messaged or called.

## Messaging and attachments

The first messaging release includes direct chat, a personal "Notes to myself" conversation, contact cards, emoji selection and a private attachment bucket. File upload is currently limited to 25 MB and an allowlist of common document, image, audio and video formats. Attachment links are signed and time-limited.

## Calling and reachability

The first release is for VicPro-to-VicPro internet calls. Both participants must have a VicPro account and an active internet connection.

The client checks a short-lived online-presence heartbeat before attempting a call and speaks whether the other VicPro account is online/reachable or offline/unreachable. The heartbeat refreshes every 20 seconds; the server considers a user reachable only when the last update is within 60 seconds. Signing out marks the account offline immediately. The app also announces incoming calls, answered/rejected calls, no-answer timeouts and connection failures. A "no VicPro account found" result is not a carrier "number out of service" check.

Call media now requests TURN ICE servers from the deployed turn-credentials Edge Function. Add METERED_APP_NAME and METERED_TURN_API_KEY under Supabase Dashboard → Edge Functions → Secrets to activate Metered TURN. Until those secrets are set, the app falls back to public STUN and some networks can still fail. See docs/AI_ASSISTANT_CALLS_AND_SOCIAL_LOGIN.md for setup. The one-computer second-window test is intended to verify registration, messaging, ringtone, answer/decline flows and basic voice/video devices. The local ringtone simulation is only an alert-control test; it does not connect a second caller.

Screen sharing is available during a one-to-one video call, using the device/browser screen picker. The S shortcut toggles sharing. Ordinary mobile/landline calling, PSTN routing, emergency calling and SMS require a contracted telecom provider and budget; they are not part of this free preview.

## Accessibility

The client uses semantic controls, keyboard navigation, a labelled live region, accessible incoming/active-call dialogs, high-contrast/reduced-motion styling and keyboard shortcut help. Speech feedback prefers an installed English female-sounding Windows voice when available and falls back to an installed system voice. Actual voice options depend on Windows speech voices installed on the device.

Before claiming full accessibility support, test the packaged application with Windows Narrator, NVDA and JAWS where available. Complete keyboard-only registration, password sign-in, social sign-in, contact saving/search, attachments, emoji selection, calling, answer/decline, screen sharing, mute/camera and end-call workflows. The current release is not certified as fully accessible. The Windows app repairs its Desktop and Start Menu shortcuts when it starts, and the main window can be hidden to the system tray so its live connection remains running. Settings offers separate synthesized call/sent/received message sounds, optional custom audio uploads (stored locally), and Windows/browser notifications. Closing the Windows window with X hides it to the tray; choose Quit VicPro Phone from the tray menu to exit completely. The main app must remain running for incoming calls and messages; no push delivery is promised after a full quit or when the computer is off. Real NVDA/Narrator/JAWS testing remains a separate required check.

## Security and production readiness

Row-level security and security-definer helper functions are configured with restricted grants. This does not replace end-to-end encryption or an independent security review. Chat contents are not yet end-to-end encrypted. The project is a test preview, not a public production messaging or telephony service.

Before a public launch, complete end-to-end encryption design/review, TURN provisioning, account recovery, anti-abuse controls/CAPTCHA, block/report tools, data export/deletion, privacy and terms documentation, monitoring, backups, and real-network QA.


## External services and social sign-in

Google, Microsoft and Apple sign-in buttons are already connected to Supabase Auth in the client. Their external OAuth applications and client credentials must still be configured. Follow the exact callback URLs, provider registration steps, Metered TURN setup, and Grok API key setup in docs/AI_ASSISTANT_CALLS_AND_SOCIAL_LOGIN.md.


## Account menu, new chat and accessibility

The Account menu contains Start a new chat, Create a new group, VicPro AI Assistant, notification and sound settings, mute/unmute notifications, Profile and privacy, spoken-guidance controls, keyboard help, installation (web only) and sign out.

Start a new chat matches saved contact names locally and can look up an exact email address, international phone number or VicPro ID against registered VicPro accounts. Choosing a person opens the standard conversation workspace, which contains text messages, emoji, file attachments, voice notes and one-to-one voice/video call controls.

VicPro uses modifier-based Ctrl+Alt shortcuts only. Plain letter keys are not intercepted so they remain available to NVDA Browse Mode and text entry. The shortcut guide lists only active combinations. Notification mute and spoken-guidance preferences are saved on this device; they do not yet synchronize across devices.

Profile and privacy currently lets the signed-in user change their display name, view their email and VicPro ID, and read clear information about the current privacy limitations. It does not claim end-to-end encryption; messages are stored by the Supabase backend and protected with account/conversation permissions.
