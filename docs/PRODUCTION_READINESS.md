# VicPro Phone production readiness

**Status: early MVP source and unsigned Windows preview installer; not production-ready.**

The repository has a Windows x64 Electron client and a Windows CI build. A successful build only proves that the client compiles and the installer is packaged. It does not prove that the online service is deployed, that real users can register, that calls work across real networks, or that the product is secure.

## Verified in repository / build

- Windows x64 NSIS installer build completed successfully in GitHub Actions (build run 51031075814).
- Client code has email and phone OTP flows, direct messaging UI, WebRTC call UI, screen-reader semantics and keyboard zoom controls.
- Database schema source has profiles, contact lookup RPC, conversation and membership tables, message RLS and per-user call signaling RLS.
- The call signaling implementation was changed to database rows filtered by recipient rather than a shared broadcast channel.

## Not yet provisioned or verified

- No Supabase production project has been connected or deployed for VicPro Phone.
- No production SMTP sender or SMS provider has been configured.
- The published preview installer was built before backend credentials were supplied, so it shows the service-configuration screen and cannot create working accounts.
- TURN relay service is not provisioned. Direct WebRTC may fail on restrictive NATs/firewalls.
- PSTN/mobile/landline calling is not implemented; app-to-app calling requires both participants to have VicPro Phone accounts.
- End-to-end encryption for messages has not been implemented or independently reviewed.
- Narrator and NVDA testing has not been performed on a real Windows install.
- The installer is not code-signed and may trigger Windows SmartScreen warnings.

## Release rule

Do not describe VicPro Phone as safe for public use or as a completed global phone service until the missing service provisioning, provider configuration, TURN, encryption/security work, accessibility testing, abuse controls, privacy/legal documentation and end-to-end QA have passed. See `docs/SETUP.md` and `docs/ACCESSIBILITY.md`.
