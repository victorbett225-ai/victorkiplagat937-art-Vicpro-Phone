# VicPro Phone

VicPro Phone is a Windows desktop communications application for internet-based messaging and app-to-app voice/video calling.

The first release is an early client foundation. A Supabase project is required for authentication, contact discovery, message persistence, and call signaling. See `docs/SETUP.md` and `supabase/schema.sql`.

## Accessibility

Accessibility is a core product requirement. The app includes labelled controls, keyboard navigation, screen-reader announcements and accessible call dialogs. See [`docs/ACCESSIBILITY.md`](docs/ACCESSIBILITY.md) for the implementation and required Narrator/NVDA test plan. The build is not yet certified or fully verified with assistive technology.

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

## Important limitations

Gmail is supported as an email address for verification and login. This does not read a user's Gmail inbox or make arbitrary Gmail users callable; the other person must have a VicPro Phone account.

This is an early MVP foundation, not a production-certified secure messenger. Reliability, encryption review, rate limiting, privacy controls, reporting/blocking, backups, monitoring, assistive-technology testing and security testing are required before a public launch.

## License

Proprietary project. All rights reserved.
