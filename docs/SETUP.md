# Connect VicPro Phone to its online service

The repository contains the Windows desktop client. For real accounts and cross-device messaging/calling, connect it to a Supabase project. This setup is required before the app can be used by multiple people.

## 1. Create the service project
1. Create a project at https://supabase.com/.
2. In the project dashboard, open **SQL Editor** and run all of `supabase/schema.sql`.
3. In **Project Settings → API**, copy the Project URL and the public anon/publishable key.

## 2. Configure authentication
1. In **Authentication → Providers**, enable Email.
2. Enable Phone only after configuring an SMS provider supported by Supabase Auth. SMS provider charges and country coverage (including Kenya) depend on your provider.
3. Configure email OTP delivery and phone OTP templates/rate limits.
4. For production, configure allowed redirect URLs and abuse protection.

## 3. Configure the desktop build
Create a file named `.env` in the project root:

```env
VITE_SUPABASE_URL=https://YOUR-PROJECT.supabase.co
VITE_SUPABASE_ANON_KEY=YOUR_PUBLIC_ANON_KEY
```

Never put a Supabase service-role key or other private server secret in the desktop app. A desktop client is not a trusted secret store.

## 4. Build the Windows installer
Install Node.js 20+ and Git on a Windows PC, open PowerShell in the project folder, then run:

```powershell
npm install
npm run dist:win
```

Find the installer in `release/VicPro-Phone-Setup-0.1.0.exe`.

## What works in this first client foundation
- Email OTP sign-in and phone OTP sign-in when the selected provider is configured.
- Profile/contact lookup by exact email or phone.
- Direct text conversations with realtime message updates.
- Voice/video calls between online VicPro Phone users using WebRTC.

## Important limitations before public launch
- Gmail is supported as an email address for verification and login. This does not read a user's Gmail inbox or make arbitrary Gmail users callable; the other person must have a VicPro Phone account.
- Calls to ordinary mobile/landline numbers, external SMS, and emergency calling need a licensed/contracted telephony provider and regulatory review. They are not included.
- WebRTC needs TURN relay infrastructure for reliable calls across restrictive networks. The demo client currently uses a public STUN server only; configure a private TURN service before real-world launch.
- This is an early MVP foundation, not a production-certified secure messenger. Add robust call state, encryption review, rate limiting, privacy controls, reporting/blocking, backups, monitoring and penetration testing before inviting the public.
