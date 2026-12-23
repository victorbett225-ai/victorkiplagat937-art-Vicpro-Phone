# VicPro Phone release readiness

**Current status: connected Windows and browser test preview 0.1.4, not production-ready.**

The VicPro Phone Supabase project is provisioned on the Free plan and the core database schema, RLS policies, public VicPro IDs, self-chat, attachments, online presence and call signalling are installed. The Windows x64 NSIS installer built successfully in GitHub Actions run 51056069437 from source commit 434b5e76426c11c795fa7fc57167c0d87b587ae5.

## Implemented in this preview

- Email/password account creation and sign-in, optional email OTP, password reset request, and Google/Microsoft/Apple OAuth client entry points (OAuth providers still require owner-side Supabase credentials).
- Private saved-contact list with exact-match lookup by VicPro ID, email or international phone number.
- Human-readable public VicPro IDs (for example `Victor005`).
- Exact-match contact lookup by VicPro ID, email address or fully formatted international phone number.
- Direct conversations and a personal “Notes to myself” conversation.
- Text messaging, private file attachments (25 MB maximum, supported MIME allowlist), emoji selection and contact cards.
- One-to-one WebRTC voice/video calls with incoming-call signalling, configurable synthesized/custom ringtone playback, answer, reject, hang-up, microphone/camera controls and video-call screen sharing.
- Separate sent/received message notification sounds, local custom audio uploads and system notifications.
- Windows tray mode: close-to-tray while the process remains running, plus Desktop and Start Menu shortcut self-repair at app startup.
- Online-presence heartbeat and spoken prompts for incomplete contact details, unknown accounts, offline contacts and calls that fail to connect.
- A second Electron window with a separate authentication session for one-computer two-account testing.
- A browser build deployment workflow using GitHub Pages, with the same Supabase project as the Windows desktop client.
- Browser-specific email verification redirects, preserving the `vicpro://auth/callback` desktop return path.
- Keyboard shortcuts, accessible forms/dialogs, live screen-reader announcements and optional speech feedback that prefers an installed female-sounding English Windows voice where available.

## Still requires a one-time setting or real-device test

- Enable **Anonymous Sign-Ins** in the Supabase Dashboard for the temporary guest and second-window test account. The app will show an explanatory error if this is disabled.
- The Supabase default email sender is a testing sender, not public production email delivery. Broad public email OTP delivery needs a custom SMTP provider.
- Phone OTP needs an SMS provider; none is configured because the free release must not incur carrier charges.
- Google, Microsoft and Apple sign-in need OAuth applications and client credentials configured by the owner in Supabase Auth. Apple enrollment may involve an additional fee.
- Email confirmation delivery to the public requires a production SMTP sender; no paid SMTP service has been configured.
- Windows tray notifications continue only while VicPro Phone remains running in the tray. Full quit, Windows shutdown, or closing the browser session stops the live connection; remote push delivery after a full quit is not implemented.
- User-selected sounds and uploaded audio are stored locally per device/browser and do not automatically synchronize to other devices.
- The app has not yet been tested by the owner with actual Narrator, NVDA or JAWS.
- Audio/video calls have not yet been verified on multiple external networks. Metered TURN is integrated through the authenticated Supabase Edge Function, but the owner must add METERED_APP_NAME and METERED_TURN_API_KEY before relay testing can begin.
- Ordinary mobile/landline/PSTN calling is not implemented. A phone number can be used as a VicPro contact identifier when stored on an account, but this client does not place carrier calls or query whether a carrier number is out of service. An ordinary Gmail address is not independently callable; the recipient must have a VicPro Phone account. Google Meet interoperability is not implemented.
- Group calls are not implemented. Screen sharing has been added for video calls but requires owner testing on actual Windows hardware and browser screen-picker permissions.
- The installer is unsigned and may trigger Windows SmartScreen; a trusted signing identity or Microsoft Store distribution is needed to improve publisher verification.
- The Windows release pipeline checks clean installation, automatic first launch after setup, Desktop and Start Menu links, shortcut self-repair after deletion, reinstall while the app is running, shutdown of the old process, automatic reopening after update, and relaunch from the Desktop shortcut. This still needs confirmation on the owner's own computer.
- The GitHub Pages repository setting must be set to **GitHub Actions** before the browser deployment can publish. The browser app still needs real browser, screen-reader, email verification, microphone, camera and multi-network tests.

## Security and reliability limits

The database uses row-level security and restricted private helper functions. The current security advisor check reports no security findings. This does not replace end-to-end encryption or an independent security review.

Messages are not end-to-end encrypted. Direct WebRTC connectivity may fail behind restrictive NATs/firewalls without TURN. The app is a test preview, not a public secure messenger or a completed global telephony service.

## Zero-cost policy

The current Supabase project quote is $0/month on the Free plan. No paid SMTP, SMS, TURN, or telephone-carrier service has been configured. Free-plan quotas and availability limits still apply. Do not add paid providers, upgrade plans or incur charges without the owner's explicit approval.

## Release rule

Do not describe VicPro Phone as production-ready or fully accessible until the remaining auth configuration, TURN/network, end-to-end encryption, abuse-prevention, privacy/legal, backups/monitoring, real-device accessibility and end-to-end QA work has passed.
