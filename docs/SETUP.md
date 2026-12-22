# VicPro Phone: online service and release setup

The Windows client requires a hosted backend. The repository contains the application code and database migration, but **no VicPro Phone production database has been provisioned or connected yet**. The client build produced by GitHub before the backend is connected will show a service-configuration screen and cannot create working accounts.

## Hosted backend

Use a Supabase project owned by the VicPro Phone project owner. The Supabase connection in ChatGPT can be used to provision the database and authentication configuration after the owner connects it.

Run the latest `supabase/schema.sql` in the Supabase SQL editor. It creates:
- Profiles with row-level security (users can read their own profile).
- Exact-match contact lookup through a narrowly scoped RPC.
- Conversations, membership and message tables with membership-based row-level security.
- Per-user call signaling rows with conversation-membership access rules and expiry.

Do not grant anonymous table access. Do not put a Supabase service-role key, database password, SMTP password or telecom-provider secret in the Windows app.

## Authentication and account creation

The client supports email one-time-code login and phone one-time-code login.

Before enabling public registrations:
1. Enable the Email provider in Supabase Auth and configure a production SMTP sender. Do not rely on the provider's default test email sender for a public launch.
2. Enable Phone only after adding an SMS provider supported by Supabase Auth. Confirm service availability, sender rules, SMS costs and coverage for the countries where VicPro Phone will launch (including Kenya).
3. Configure rate limits, CAPTCHA/abuse protections, allowed origins/redirects and email/phone OTP expiry.
4. Test duplicate-account handling, account recovery, changed phone numbers and account deletion.

Gmail addresses can be used as email login identifiers. VicPro Phone does not read a person's Gmail inbox, and a Gmail address alone does not make someone reachable: the recipient must register for a VicPro Phone account.

## Build configuration

The production installer must be built with the project's public Supabase URL and public anon/publishable key injected from the release environment as `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY`. Those values are client-visible identifiers and must be protected by correct row-level security. A service-role key is never safe to embed.

For local development, create a root `.env` file with those two public values. The GitHub Windows workflow builds an x64 NSIS installer and stores it as a workflow artifact.

## Calling scope and reliability

The current design is for VicPro Phone account-to-account voice/video calling. Both participants need a VicPro Phone account and internet access. This is not a gateway to ring an ordinary mobile or landline number.

A production call service needs TURN relay infrastructure for networks where direct peer-to-peer media cannot connect, plus country-by-country connectivity testing. The current source includes STUN fallback but no provisioned TURN credentials. Do not advertise reliable worldwide calling until TURN has been provisioned and tested.

Calling ordinary telephone numbers, inbound PSTN numbers, emergency calling and carrier SMS require a contracted/licensed telecom provider, regulatory review and operating budget. These are separate from app-to-app internet calls.

## Security and privacy release gate

The current MVP is not certified for sensitive communications and does not yet provide end-to-end encryption for stored chat messages. Transport security and database row-level policies do not replace end-to-end encryption or an independent security assessment.

Before inviting the public, complete:
- End-to-end encryption design and independent cryptographic review, or clearly document the exact confidentiality model.
- TURN service secrets delivered only through a trusted backend.
- Call lifecycle, reconnect, busy/decline, device permission and poor-network tests.
- OTP abuse limits, account lockout/recovery and phone number change verification.
- User block/report, spam controls, data export/deletion and retention policies.
- Privacy policy, terms, age/safety policies, incident response, backups and monitoring.
- Penetration testing and vulnerability review.

## Accessibility release gate

Use `docs/ACCESSIBILITY.md` to test the packaged Windows app with Narrator and NVDA, keyboard-only navigation, Windows high contrast and zoom. Do not claim full accessibility certification until those tests are passed and recorded.
