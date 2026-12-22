# VicPro Phone

VicPro Phone is a Windows desktop communications application for internet-based messaging and app-to-app voice/video calling.

The first release is a client foundation. A Supabase project is required for authentication, contact discovery, message persistence, and call signaling. See `docs/SETUP.md` and `supabase/schema.sql`.

## Windows build

Use Node.js 20 or newer:

```bash
npm install
npm run build
npm run dist:win
```

The Windows NSIS installer is written to `release/`.

## Current scope

- Email one-time-code sign-in (including Gmail addresses).
- Phone one-time-code sign-in (requires an SMS provider configured in Supabase).
- Direct messages between VicPro Phone accounts.
- App-to-app WebRTC voice and video calling.

Calling ordinary telephone numbers (PSTN), SMS outside the app, and guaranteed global call connectivity require external telecom/TURN services and are not part of this initial client build.

## License

Proprietary project. All rights reserved.
