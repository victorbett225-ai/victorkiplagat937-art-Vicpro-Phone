# VicPro Phone in a web browser

VicPro Phone is being built for two ways of opening the same React client:

- Windows desktop app: installed on the computer, with Desktop and Start Menu shortcuts.
- Browser app: opened through an HTTPS website in Edge, Chrome, Firefox or another supported browser.

The browser app uses the same Supabase project and account data as the Windows app. It does not need a second database.

## Free web hosting

The repository includes a GitHub Pages deployment workflow. The browser build is generated from the same `.env.production` public Supabase URL and publishable key used by the desktop build. The publishable key is intended to be included in browser and desktop clients; never use a Supabase secret or service-role key here.

One repository setting is required before the first deployment:

1. Open the VicPro Phone repository on GitHub.
2. Open **Settings**.
3. Under **Code and automation**, open **Pages**.
4. Under **Build and deployment**, set **Source** to **GitHub Actions**.
5. Save if GitHub shows a Save button.

Then open the repository's **Actions** tab and select **Deploy VicPro Phone web app**. When the latest run completes successfully, open:

`https://victorbett225-ai.github.io/victorkiplagat937-art-Vicpro-Phone/`

The deployment workflow publishes future changes to that address when relevant files are updated on the `main` branch. GitHub Pages is used so there is no separate paid hosting service configured.

## Supabase email verification redirect

The desktop and browser versions use different return addresses after a user clicks an email sign-in link or completes OAuth. Keep the existing desktop URL and add the web URL:

- Desktop: `vicpro://auth/callback`
- Browser: `https://victorbett225-ai.github.io/victorkiplagat937-art-Vicpro-Phone/`

To add them, open **Supabase Dashboard → Authentication → URL Configuration → Redirect URLs** and add both exact values. The app supports email/password, optional six-to-eight digit email codes, and Google/Microsoft/Apple OAuth when those providers are configured in Supabase. The desktop deep-link handler exchanges the PKCE authorization code for a session; the website client handles the browser return.

If Supabase reports that a redirect is not allowed, VicPro Phone announces the exact URL that must be added.

## Browser permissions and two-account testing

- Use the HTTPS browser address for voice/video calls; browsers require a secure context and your permission to use the microphone and camera.
- Allow microphone or camera access when the browser asks. Check the browser's site-permission settings if access was previously blocked.
- For a two-person test on one computer, open the web app in a separate private/incognito window or a separate browser profile and sign in with the second account. Keep the primary account in the normal browser window. The Windows desktop app's dedicated second-test-account window remains a desktop-only convenience.
- A private window may need its own email verification. Temporary guest sign-in is available only when Anonymous Sign-Ins are enabled in Supabase.

The browser version supports screen sharing during one-to-one video calls where the browser grants display-capture permission. It still shares the preview's limitations: calls only reach registered VicPro users, no ordinary mobile/landline calling, no group voice/video calling, and no end-to-end encryption. Short-lived TURN relay credentials are integrated through Xirsys, but the owner must add XIRSYS_IDENT, XIRSYS_SECRET, and XIRSYS_CHANNEL in Supabase Edge Function Secrets before the relay is active; otherwise calls fall back to STUN and some networks may fail. Browser notifications require the website session to remain open; web push after the browser is fully closed has not been implemented. Screen-reader and real-device testing is still required before claiming full accessibility.


## Calls and file attachments

Each signed-in browser sends an online-presence heartbeat. Both people must remain signed in with the VicPro page open to receive calls. The call connection also needs to finish connecting before a call can start.

Private message attachments support the common document, image, audio and video types allowed by the bucket, up to 50 MB per file on the Supabase Free plan. Files larger than 6 MB use resumable uploads and announce progress. Recipients refresh the conversation when the attachment metadata arrives. Files larger than 50 MB must be compressed or require a different storage plan.

The Home screen includes navigation to Messages, Contacts, Call history, Settings, and the Grok-powered VicPro Assistant. Press Escape while Settings is open to return Home. Sound previews have a Stop sound preview control.
