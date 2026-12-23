# VicPro Phone accessibility guide

Accessibility is a core product requirement. The Windows app uses semantic HTML controls, keyboard focus styling, screen-reader live announcements, accessible call dialogs, reduced-motion and high-contrast styling.

## Screen readers

The Electron/Chromium desktop app is intended to work with Windows Narrator, NVDA and JAWS. The source includes:
- Named buttons, form fields, navigation and main landmarks.
- A Skip to main content link and visible keyboard focus.
- Live announcements for incoming messages, call state, errors, microphone/camera state and contact search results.
- Keyboard-focus containment for incoming-call and active-call dialogs, Escape support and focus restoration.
- A spoken call-guidance option. It tries an installed English female-sounding system voice (for example a voice named Zira, Jenny or Aria) and falls back to an installed English/system voice if none matches. Actual voices depend on Windows speech voices installed on the computer.
- A Voice guidance on/off button in the top bar to avoid speech overlap when preferred.

Do not claim full accessibility conformance until the packaged application has been manually tested with the target screen readers.

## Keyboard shortcuts

Single-letter shortcuts are active only while a conversation is open. The conversation workspace uses application keyboard mode so NVDA can pass those shortcuts to VicPro. Outside an open conversation, A, D and other letters remain available to NVDA Browse Mode. Shortcuts pause while typing in an input or message field. Press F1 or Ctrl+/ to open the in-app shortcut guide.

| Shortcut | Action |
|---|---|
| D | Open contact search / dial |
| Enter | Search or activate the focused result/control |
| V once | Start a voice call |
| V twice quickly | Start a video call |
| E | End the active call |
| M | Mute/unmute microphone during a call |
| C | Turn camera off/on during an active video call |
| Shift+M | Open Messages and focus the message field |
| A | Open add-participant information during a call; otherwise open contacts |
| S | Start or stop screen sharing during a video call |
| Escape | Close the current dialog/picker |

The voice shortcut uses a short double-press window: one V starts voice calling, and two quick V presses start video calling. Single-letter shortcuts are ignored while typing and are not active until a conversation is open. Ctrl + Alt alternatives are also available.

## Messages, attachments and emoji

Use the Contacts area to search by exact email address, phone number or VicPro ID. Save a discovered VicPro account to your saved contacts. You can also save a personal contact by name and email address or international phone number before that person joins VicPro. The Find on VicPro action checks whether that address has since registered. An email address by itself is not a phone number or a VicPro account: the other person must join VicPro before VicPro messages and internet calls can work. The optional Google Contacts import requests read-only access to names, email addresses and phone numbers from the Google People API; it does not read Gmail inbox messages.

In a conversation, the message field is followed by Attach, Emoji and Send controls. Tab from the message field moves to Attach; Enter opens the attachment choices. Select Documents, Images, Audio and video, All supported files, or Share a contact card. File choices open the Windows file picker. After selecting a file, focus returns to Attach so Tab can move to Emoji.

The emoji picker includes a searchable set of common emojis. Choose one to insert it into the draft. Pressing Tab from the final emoji returns focus to the message field.

Attachments use a private Storage bucket and signed links. The current preview permits common document/image/audio/video formats up to 25 MB. It is not a full cloud-drive or arbitrary-file-sharing service.

## One-computer call testing

The Windows client can open a second Electron window with a separate persistent authentication session. That window creates a temporary guest account and opens a direct conversation with the primary account.

Enable Anonymous Sign-Ins once in Supabase Auth before using the temporary account window. Both app windows run on the same computer, so use headphones to reduce acoustic feedback and allow microphone/camera access when Windows asks.

The separate test-account window is for real app-to-app signaling and WebRTC testing. The in-app “Test incoming ringtone” button is only a local alert simulation and does not connect another person.

On Windows, closing the app window with X hides it to the notification-area tray while the signed-in connection continues. Use the tray menu to reopen or explicitly quit VicPro Phone. Incoming call and message notifications require Windows notifications to be allowed and the app to remain running. A fully quit app or powered-off computer cannot receive live notifications in this preview.

## Required manual checks

Before a public release, test on Windows 10 and Windows 11 with Narrator, NVDA and JAWS where available:
1. Complete sign-in, temporary guest sign-in and contact search with keyboard only.
2. Confirm each control has a meaningful accessible name, role, state and focus indication.
3. Send and receive text messages, attach a document and an image, share a contact card, search/select an emoji, and send the draft.
4. Open the second test-account window and complete incoming call, ringing, answer, reject, mute, camera and end-call flows.
5. Confirm spoken offline, invalid number, unknown contact and no-connection messages are clear and not excessively repetitive.
6. Test notification permission, incoming ringtone selection, custom audio import, sent/received message sounds, screen sharing and close-to-tray/reopen/quit behavior.
7. Test high contrast, 200% zoom/text scaling, reduced motion and the native View menu zoom commands.
8. Confirm focus moves into and returns from dialogs and pickers correctly.

Do not call the app fully accessible or WCAG-conformant until these checks have been performed on the packaged application and recorded.


## Windows startup and first sign-in

The Windows client displays a short, screen-reader-readable startup message while the local application loads. The sign-in screen then places keyboard focus in the email address or previously verified phone-number field. The account-creation screen focuses the name field. The desktop build uses local system fonts so it does not need to download web fonts before displaying the sign-in screen.

The startup fallback and React error boundary display an understandable message if the application screen cannot be rendered. Electron records main-window startup timing and main-document load failures in its startup log under the app's Windows user-data folder. The installer smoke test verifies that the installed window opens; it does not replace manual NVDA testing of the sign-in form.


## Message context menu

Each message has one compact **Open message context menu** button. Open it to find Reply to message, Copy message, React to message, and attachment actions. Audio and video playback controls, playback speed, and attachment download links are kept inside that menu rather than displayed beneath every message. Press Escape to close the menu and return focus to its button. Arrow keys move between menu actions.


## Message actions and contacts

Open a message's **Message options** menu to Reply, Copy, Forward, React, Download file or media, or Delete for me. Messages you sent also include Delete for everyone. View-once media cannot be downloaded or forwarded. The reaction chooser has eight quick reactions and a ninth **More emojis** choice with a searchable emoji list. The Up and Down Arrow keys move through the list.

When you open a new direct conversation, VicPro Phone offers to add that person to Contacts. The prompt shows their name and email address. You can save without a phone number or add a phone number separately. A phone number is only included in your saved-contact details when you choose the option to include it.

Outgoing message status distinguishes Sent, Delivered, and Read. In group conversations, VicPro reports how many recipients have read or received the message.

## Incoming calls while VicPro is in the background

The Windows desktop app can start when you sign in to Windows and stay connected in the notification area after you close the main window with X. Use the VicPro Phone tray menu to turn automatic startup on or off. The app can receive incoming-call signals while it is hidden in the tray, and its ringtone is allowed to play while the window is hidden. Enable Windows notifications in VicPro Settings if you also want a Windows notification that can reopen the call screen.

The computer must be awake, connected to the internet, signed in to Windows, and the VicPro Phone background process must still be running. Choosing **Quit VicPro Phone**, signing out of Windows, shutting down, sleeping the computer, or losing the internet connection stops live call delivery. Receiving calls after a full quit or while the computer is asleep requires a separate server push-notification service; that service is not configured in this build.


## Account menu, new chat and keyboard shortcuts

The Account menu is the home for group creation, VicPro AI Assistant, notification/sound settings and mute, profile/privacy information, spoken guidance, keyboard help, installation and sign-out.

Start a new chat accepts a saved contact name, email address, international phone number or VicPro ID. Saved names are matched against the signed-in user's local address book. Exact email, phone and VicPro ID lookups are checked against registered VicPro accounts. Selecting Start chat opens the regular conversation composer, which includes text, emoji, attachments, voice notes and one-to-one voice/video call controls.

Plain single-letter shortcuts are not registered. VicPro uses Ctrl+Alt combinations so ordinary letters remain available to NVDA Browse Mode and text entry. F1 or Ctrl+/ opens keyboard help. Escape closes the Account menu, new-chat/profile/settings pages and transient panels. The incoming/active-call dialog retains its own Escape and focus-trap behavior.

Notification mute and spoken-guidance preferences are stored locally on each device/browser and do not currently synchronize across devices. Profile editing changes the signed-in user's own public display name. The privacy panel explains that the current release is not end-to-end encrypted.
