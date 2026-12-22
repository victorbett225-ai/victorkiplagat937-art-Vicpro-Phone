# VicPro Phone: one-computer test guide

This guide is for testing the Windows preview on a single computer.

## One-time setup

1. Open the VicPro Phone Supabase project in the Dashboard.
2. Go to **Authentication → Sign In / Providers**.
3. Turn on **Anonymous Sign-Ins** and save. This lets VicPro Phone create a temporary second identity without sending an SMS or email. This is a required one-time dashboard switch; the app cannot switch it on from the installer.
4. Open **Authentication → Email Templates**. Set both **Confirm signup** and **Magic Link** to use `{{ .Token }}` (a six-digit code) instead of `{{ .ConfirmationURL }}`. This avoids email-security scanners consuming one-time links.
5. In **Authentication → URL Configuration → Redirect URLs**, add `vicpro://auth/callback` as the link fallback.
6. Download and install the new one-click VicPro Phone setup once. Open the app from its Desktop icon or Start Menu entry.
7. Start VicPro Phone and choose **Continue with a temporary test account** (or sign in with your email code).

Dashboard shortcut: https://supabase.com/dashboard/project/xymfeqnmostkwfhdqufm/auth/providers

## Open the second account

1. In the main VicPro Phone window, open the left navigation and choose **Open test account window**.
2. A second window should open with its own temporary test account. If it reports `anonymous_provider_disabled`, return to Step 3 under One-time setup and enable Anonymous Sign-Ins.
3. The second window should automatically open the conversation with the main account. The new conversation should also appear in the first window.
4. Use headphones if possible because both windows share your computer's microphone and audio output.

## Test messaging

- In the main window, open the conversation and send a short message.
- Confirm the message appears in the second window.
- Reply from the second window and confirm the reply appears in the main window.
- Choose **Message yourself** to open your personal Notes to myself conversation.
- In a conversation, press Tab from the message field to Attach, choose Documents or Images, select a file in the Windows picker and send it.
- Tab to Emoji, search for an emoji, select it, and continue typing.

## Test calling

1. In the main window, open the conversation with the second account.
2. Press V once or choose the Voice call button.
3. Watch the second window for the incoming-call alert and listen for the ringtone and spoken announcement.
4. In the second window, choose **Answer call**. Allow microphone access if Windows asks.
5. Speak into the microphone and check whether audio is received in the other window.
6. End the call with E or the End call button. Check that the other window stops ringing.
7. Repeat with V twice quickly or the Video call button. Allow camera access.
8. Test Reject, Mute/Unmute and Camera on/Off.
9. To test **online/reachable**, keep both windows signed in and call from one to the other. To test **offline/unreachable**, sign out of the second window, then call it from the main window. The main window should speak that the contact is offline. To test **no answer**, sign back in, start a call and do not answer; after about 30 seconds the caller should speak the no-answer message and the receiving window should stop ringing.

The **Test incoming ringtone** button is a local simulation for checking the alert sound and answer/decline controls. It does not connect the second account.

## What the messages mean

- **Contact offline/unreachable:** the VicPro account has not refreshed its online heartbeat recently. The app refreshes presence every 20 seconds and marks a signed-out account offline immediately.
- **No VicPro account found:** there is no matching registered VicPro profile for the entered email, phone number or public ID.
- **Phone number incomplete:** enter the full international number beginning with + and its country code.
- **Call did not connect:** the other person may not have answered, or the network may be blocking direct WebRTC media.

This free preview only calls another VicPro Phone account over the internet. It does not ring ordinary mobile/landline numbers. Group calling and screen sharing are not available yet. Calls on some networks may fail because a TURN relay has not been provisioned.

## One-time Supabase settings required for the current Windows desktop build

The installed Windows app now sends email confirmation links back through the `vicpro://auth/callback` protocol. Add this exact URL to the Supabase redirect allow list:

1. Open https://supabase.com/dashboard/project/xymfeqnmostkwfhdqufm/auth/url-configuration
2. Find **Redirect URLs** or **Additional Redirect URLs**.
3. Add `vicpro://auth/callback` and save.

Enable temporary test accounts:

1. Open https://supabase.com/dashboard/project/xymfeqnmostkwfhdqufm/auth/providers
2. Find **Anonymous Sign-Ins**.
3. Turn it on and save.

Optional but recommended: Supabase email security scanners can consume single-use confirmation links before a person clicks them. To avoid this, open **Authentication → Emails → Templates** and edit both **Confirm signup** and **Magic link** templates to display `{{ .Token }}` as a one-time code instead of linking to `{{ .ConfirmationURL }}`. VicPro Phone accepts the code in its verification-code field. The Supabase template settings are dashboard-managed and are not changed by the Windows installer.
