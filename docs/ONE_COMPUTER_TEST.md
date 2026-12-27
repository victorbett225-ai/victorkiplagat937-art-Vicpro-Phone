# VicPro Phone 0.6.18 — test and setup guide

This guide is for testing the current VicPro Phone preview with **two registered accounts**. Use two separate browser profiles, or two different devices. Do not enable anonymous/guest sign-in for this test.

## 1. Sign in with two accounts

1. Open VicPro Phone in the first browser profile and sign in with a registered account.
2. Open a second browser profile or another device and sign in with a different registered VicPro account.
3. Add each account as a contact on the other account. Use the contact's email address, verified phone number or VicPro ID.
4. Keep both sessions open while testing. This is a real two-account test, not the local incoming-ringtone simulation.

## 2. Check messaging, receipts and attachments

1. Send a short text from account A to account B. Confirm it appears in B's chat.
2. Reply from B. Confirm the reply appears in A's chat.
3. Check the sender's message status: sent, delivered and read. Open the conversation on B to test the read status.
4. Send a document, photo, video and voice note. Confirm each item can be opened or played from the other account.
5. Test message replies, reactions, forwarding and deleting only after the basic send/receive test passes.

## 3. Check one-to-one voice and video calls

1. Keep both accounts signed in and online.
2. From A, open the conversation with B and start a voice call.
3. On B, answer the incoming call and allow microphone permission.
4. Speak from A, then from B. Confirm both people can hear each other.
5. End the call and repeat with a video call. Check that both video previews work.
6. Also test reject, mute/unmute, camera on/off, a missed call and the call history.

The current calling implementation is for **one-to-one calls**. Group calls have not been implemented yet. A successful build does not prove that microphone audio or video works on every device or network.

## 4. Test VicPro AI Voice Mode

1. Open **VicPro AI Assistant** from the home screen.
2. Choose **Start a voice conversation**. This opens a new AI chat and immediately asks the browser or Windows app for microphone permission.
3. Allow microphone access. Speak naturally in your selected language.
4. After your last words, remain quiet for **20 seconds**. VicPro should then submit what it heard and speak its answer.
5. While VicPro is speaking, its microphone listening is paused so the AI's own voice is not treated as your next question. Listening should resume automatically after the answer finishes.
6. To interrupt an answer, activate **Interrupt reply and listen**. VicPro should stop speaking and listen again.
7. Choose **Stop Voice mode** when you are finished.

If the browser does not support its speech-recognition service, Voice Mode will announce that it is unavailable. Use the separate Dictate and Send controls instead. Browser and Android WebView support can differ.

## 5. Test camera, Live Vision and screen sharing

- **Describe camera view** sends a still camera image when requested.
- **Live Vision Conversation** starts an opt-in camera session, describes the first view and checks for meaningful scene changes. Camera comparison is local; still images are sent for AI analysis no more often than once every 20 seconds. This is not continuous video streaming and uses the existing AI Describer allowance and internet data.
- **Share screen** lets you choose a screen or window. VicPro sends a still image when you ask a question or request a description. Stop sharing when finished.
- Confirm that the camera preview and microphone status are announced by your screen reader.

## 6. Groups and contacts

Create a group with two or more registered contacts. Test adding members, renaming and deleting a group as administrator, posts, comments/reactions and notification mute settings. Group calling is not currently available.

## 7. Password recovery code setup

The app now has a six-digit recovery-code entry step. For Supabase to email a code instead of a link, the project's **Reset Password** email template must contain the Supabase template variable:

`{{ .Token }}`

This project was created on 22 December 2026. Supabase's current documentation says that projects created on or after 3 June 2026 cannot edit Auth email templates while using the built-in sender when they are on the Free plan. I could not confirm the project's current billing tier from its project metadata. If it is on the Free plan, an approved custom SMTP provider or Supabase Send Email Hook is required before the six-digit recovery email can be delivered in this format. No SMTP password or email-provider secret has been added by this change. Until the Reset Password template is configured to send the code, use the existing reset link if that is what Supabase emails.

Open the project's [Supabase Email Templates settings](https://supabase.com/dashboard/project/xymfeqnmostkwfhdqufm/auth/templates) and configure the Reset Password template using an approved email sender. Keep the `{{ .Token }}` value in the message. Do not share email or provider passwords in chat.

## 8. Google sign-in and network relay

- Google sign-in is present in VicPro. To use it, Google must be enabled in Supabase Authentication → Sign In / Providers, with the correct Google OAuth client configuration and redirect URLs. Keep provider secrets in Supabase, not in the VicPro app or chat.
- The TURN credentials function expects the Metered app name and API key as Supabase function secrets named `METERED_APP_NAME` and `METERED_TURN_API_KEY`. If these are not configured, calls may only try a direct network path and can fail on restrictive networks. Never paste the Metered key into a public repository.

## 9. Notifications and installation

VicPro can show notifications while the app is running and the relevant account is signed in. Receiving a new message or call when the app is fully closed is not yet confirmed; the push-sending and device-subscription setup still needs to be completed.

The Windows installer and Android APK are test downloads. The Android APK is debug-signed and is not a Play Store production release. Keep the existing website address unchanged.

## 10. Accessibility checks

Use NVDA or another screen reader to verify that:

- Each control has a useful name.
- Voice Mode announces when it starts, submits a question, pauses its microphone during the answer and resumes listening.
- The **Interrupt reply and listen** and **Stop Voice mode** controls are reachable by keyboard.
- Error messages and incoming-call announcements are spoken.
- Escape closes the current child panel without unexpectedly deleting a chat or ending a call.
