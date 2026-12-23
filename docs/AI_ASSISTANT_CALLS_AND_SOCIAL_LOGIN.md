# VicPro Phone — calling, AI assistant, and social sign-in setup

This guide covers the remaining owner-only settings for the new call relay, the Grok assistant, and Google, Microsoft, and Apple login. Do not put passwords, OAuth client secrets, Apple private keys, or API keys in GitHub, the app source, an installer, a chat message, or a public environment file.

## 1. Activate reliable voice/video calling (Metered TURN relay)

The calling code asks the authenticated Supabase Edge Function named `turn-credentials` for the ICE server list. The function contacts Metered from the server, so the Metered credential-scoped API key is not included in the website or Windows installer. The app tries a direct STUN connection if Metered is not yet configured; some networks will still fail until TURN is active.

1. Create a Metered account at https://dashboard.metered.ca/. Choose the free TURN plan for initial testing. The current free allowance is 500 MB of TURN traffic per month (ingress plus egress), with global TURN access and no credit card required. This is a small test allowance, not unlimited calling. Check the live pricing page before inviting more users: https://www.metered.ca/pricing.
2. In the Metered dashboard, open **TURN Server & SFU → Credentials**.
3. Choose **Create Credential**. Give it the label `VicPro-Phone`. If a region choice is offered, leave the default/global option for initial testing.
4. After creating it, open **Get credential** for that row and choose **Show API Key**. Copy the credential's API key. Do not copy the Metered account-wide Secret Key from Developers.
5. Open **Developers** in Metered and copy the app domain. For example, if the domain is `myapp.metered.live`, the app name is only `myapp`.
6. Open the Supabase project **VicPro-Phone-Backend** → **Edge Functions** → **Secrets**:
   https://supabase.com/dashboard/project/xymfeqnmostkwfhdqufm/functions/secrets
7. Add these two secrets as separate entries:

   | Key | Value |
   | --- | --- |
   | `METERED_APP_NAME` | Your Metered subdomain only, without `.metered.live` |
   | `METERED_TURN_API_KEY` | The API key from that TURN credential's **Get credential → Show API Key** panel |

8. Save the secrets. You do not need to build or reinstall VicPro just to add secrets; Supabase makes saved Edge Function secrets available to deployed functions.
9. Wait up to two minutes after creating a new Metered credential for it to propagate. Then sign in to VicPro Phone on two separate devices/networks. Test a voice call first, then a video call.

The Edge Function requests the full ICE server array from Metered using the credential-scoped API key and returns it to signed-in VicPro clients. It does not expose the key to the browser. Do not paste the key into chat, GitHub, or app source code. Metered documents the API key as scoped to one TURN credential; this is different from its account-wide Developers Secret Key. If the service rejects the key, re-open that credential's **Get credential** panel and copy its API key again. The app name is shown in the workspace switcher; verify the full Metered domain under Developers and use its exact subdomain.

TURN gives WebRTC another route when a direct peer-to-peer path is blocked or unreliable. It improves the chance of connecting, but cannot guarantee every carrier, firewall, device or network will work. Test from two different internet connections. Review Metered usage and plan limits before wider rollout.

## 2. Activate VicPro Assistant (Grok)

The AI Assistant page is now part of the Home navigation. The assistant calls xAI's Responses API from a Supabase Edge Function. The xAI API key is never included in the website or Windows installer.

1. Open the xAI Console at https://console.x.ai/.
2. Sign in to your xAI developer account and choose the correct team.
3. Open API Keys and create a new key. Copy it once and keep it private.
4. In Supabase, open Edge Functions → Secrets.
5. Add:
   - Key: XAI_API_KEY
   - Value: the new xAI API key
6. Optionally add XAI_MODEL with value grok-4.7. That is already the function's default, so this optional setting is not required.
7. Save. The deployed grok-assistant Edge Function reads the key immediately; a new Windows build is not required just to add the secret.

The current assistant has a limit of 20 requests per signed-in VicPro account per UTC day. It keeps the last 40 assistant messages on that device so a user can return to the local conversation; the user can clear it from the assistant screen. Prompts are sent to xAI to generate answers. The request asks the Responses API not to store the conversation. API use may consume xAI credits or incur charges, so check the team's billing and usage controls in the xAI Console before enabling it for other users.

The assistant is currently a private text helper: it answers questions and helps draft or explain text. It cannot automatically read a user's VicPro chats, contacts, files, calls, microphone, or camera, and it cannot send messages or place calls on the user's behalf. Do not paste passwords, one-time codes, private keys, or highly sensitive information into an AI prompt.

A link to the regular Grok chat website is not an API key. VicPro needs an API key created in the xAI developer Console. The key belongs only in Supabase Edge Function Secrets, never in the React client.

## 3. Configure the Supabase redirect destinations once

Open Supabase Auth URL Configuration at:
https://supabase.com/dashboard/project/xymfeqnmostkwfhdqufm/auth/url-configuration

Set Site URL to the live VicPro website:

    https://victorbett225-ai.github.io/victorkiplagat937-art-Vicpro-Phone/

Under Redirect URLs, add both exact entries:

    https://victorbett225-ai.github.io/victorkiplagat937-art-Vicpro-Phone/
    vicpro://auth/callback

The first is the web app return address; the second reopens the installed Windows app after provider sign-in. These are different from the provider callback address. The provider callback address for all three social providers is:

    https://xymfeqnmostkwfhdqufm.supabase.co/auth/v1/callback

Do not use the GitHub Pages address as the Google/Microsoft/Apple provider callback. Each provider must send its OAuth response back to Supabase first.

## 4. Configure Continue with Google

1. Open Google Cloud Console at https://console.cloud.google.com/. Create or select a project.
2. Complete the OAuth consent screen / Google Auth Platform app information. While testing an External app in Testing mode, add the Google accounts that will test sign-in as test users.
3. Open Google Auth Platform → Clients (or APIs & Services → Credentials, depending on the console view).
4. Create an OAuth client ID and choose Web application.
5. Under Authorized JavaScript origins, add:

       https://victorbett225-ai.github.io

6. Under Authorized redirect URIs, add:

       https://xymfeqnmostkwfhdqufm.supabase.co/auth/v1/callback

7. Create the client and copy its Client ID and Client Secret.
8. Open Supabase Auth Providers at https://supabase.com/dashboard/project/xymfeqnmostkwfhdqufm/auth/providers, choose Google, enable it, and paste the Client ID and Client Secret into the Google provider fields. Save.
9. Test Continue with Google from the VicPro web app. The account should return to VicPro after Google authentication.

If Google keeps the consent screen in Testing mode, only the test-user accounts can sign in. Publish/verify the Google app as required before opening it to general public users.

## 5. Configure Continue with Microsoft

1. Open Microsoft Entra admin center at https://entra.microsoft.com/ or Azure portal at https://portal.azure.com/.
2. Open Microsoft Entra ID → App registrations → New registration.
3. Give the app a name such as VicPro Phone.
4. For public consumer access, choose the supported account type that includes accounts in any organizational directory and personal Microsoft accounts. Choose a narrower option only if you intentionally want to restrict who can sign in.
5. Under Redirect URI, choose Web and enter:

       https://xymfeqnmostkwfhdqufm.supabase.co/auth/v1/callback

6. Select Register. Copy the Application (client) ID.
7. Open Certificates & secrets → Client secrets → New client secret. Create a secret and immediately copy its Value. Do not copy the Secret ID; the Value is what Supabase needs. Record its expiry and replace it before it expires.
8. Return to Supabase Authentication → Sign In / Providers → Azure (the provider is called Azure in Supabase). Enable it and paste the Application (client) ID and client-secret Value. Keep the requested email scope; VicPro already requests it. Save.
9. Test Continue with Microsoft from VicPro.

If you deliberately registered a single-tenant Microsoft app, configure the matching tenant URL in Supabase. For a broader app that accepts personal Microsoft accounts and multiple organisations, use the common tenant default.

## 6. Configure Continue with Apple

Apple web sign-in requires Apple Developer configuration and is more involved than Google or Microsoft.

1. Open Apple Developer at https://developer.apple.com/account/.
2. Under Certificates, Identifiers & Profiles, create or select an App ID and enable Sign in with Apple.
3. Create a Services ID for the web sign-in client, for example com.example.vicpro.web. Use the real identifier that you register; do not copy the example.
4. Configure the Services ID for Sign in with Apple. Add the Supabase domain:

       xymfeqnmostkwfhdqufm.supabase.co

   Add this exact Return URL:

       https://xymfeqnmostkwfhdqufm.supabase.co/auth/v1/callback

5. In Apple Developer Keys, create a key with Sign in with Apple enabled. Save the downloaded .p8 private key securely. Record the Key ID and your Apple Team ID.
6. In Supabase Authentication → Sign In / Providers → Apple, enable Apple and enter the Services ID as the web Client ID. Enter the required Team ID and Key ID, and generate/provide the Apple client-secret JWT using the private key and Supabase's current Apple setup instructions.
7. When Supabase accepts multiple Apple Client IDs, put the web Services ID first. Save the provider.
8. Test Continue with Apple from the VicPro website. Apple web authentication opens in the browser and then returns to VicPro through Supabase.

Apple's client-secret JWT expires and must be renewed periodically (the current Supabase Apple guide describes a six-month lifetime). Set a reminder before expiry. Store the .p8 file and values in a secure password manager; never upload the private key to GitHub or paste it into the app. Apple web OAuth is used here; Apple sign-in is not a native Android sign-in button.

## 7. Test the three sign-in buttons

After each provider is saved:

1. Open VicPro Phone in a private/incognito browser window or on another device.
2. Choose Continue with Google, Continue with Microsoft, or Continue with Apple.
3. Complete the provider's sign-in and consent steps.
4. Confirm that the browser returns to the VicPro Home screen and shows the signed-in user's VicPro ID.
5. Sign out, then test the next provider separately.

The first sign-in with a provider may create a new Supabase user. If that person already has an email/password VicPro account, do not enable account linking or merge identities casually; use a deliberate identity-linking process to avoid linking the wrong person's accounts.

## What has already been deployed

- mark_conversation_read database function: updates read receipts when a recipient opens a conversation. It runs with invoker privileges and the existing conversation RLS policies.
- turn-credentials Edge Function: authenticated Metered TURN relay lookup. Requires METERED_APP_NAME and METERED_TURN_API_KEY in Supabase Edge Function Secrets.
- grok-assistant Edge Function: authenticated Grok Responses API proxy. It requires XAI_API_KEY and enforces the current per-account daily request limit.
- The app has the Home screen, Settings Escape/Back to Home controls, stoppable sound previews, and the AI Assistant screen.

The functions are deployed, but external provider credentials are not entered by the app developer on your behalf. Complete the secret/provider steps above before announcing that social login, relay calling, or Grok responses are fully enabled.
