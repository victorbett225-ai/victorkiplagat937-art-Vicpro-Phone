# Accessibility in VicPro Phone

Accessibility is a core product requirement. VicPro Phone is being built so blind, low-vision, deaf, hard-of-hearing, motor-impaired and other disabled people can use the same communication features.

## Windows screen readers

The Windows desktop client uses Electron and Chromium. Electron documents that it automatically enables accessibility support when it detects assistive technology. This is intended to work with Windows screen readers such as Narrator and NVDA. We must continue to test actual released builds with both tools; automatic platform support does not by itself prove that every screen is accessible.

## Current implementation

- Native HTML buttons, inputs, navigation and main landmarks.
- Programmatic accessible names for search, sign-in, message and call controls.
- Keyboard-visible focus outlines and a Skip to main content link.
- Live announcements for incoming messages, call connection state, microphone and camera state, and errors.
- Message history exposed as a labelled live log.
- Incoming-call and active-call dialogs with focus moved into the dialog, Tab/Shift+Tab focus containment, Escape handling, and focus restoration when the dialog closes.
- Reduced-motion preferences and Windows forced-colors/high-contrast styling.
- Native Windows View menu with keyboard-accessible zoom in, zoom out, reset zoom, and full-screen commands.
- Email and phone inputs use appropriate input types and autocomplete hints.

## Required manual release checks

Before each public release, test on a real Windows 10 and Windows 11 machine:

1. Narrator: navigate the whole app using keyboard and Narrator scan mode. Confirm every control has a useful name, role, and state.
2. NVDA: repeat the full workflow using Tab, Shift+Tab, Enter, Space, arrow keys, and NVDA browse/focus modes.
3. Complete registration, sign in, search for a contact, open a conversation, send and receive messages, answer/decline a call, mute/unmute, turn camera on/off, and end a call without using a mouse.
4. Confirm focus enters and returns from call dialogs correctly and does not escape behind a modal call.
5. Test Windows high contrast, 200% text scaling/zoom, the View menu zoom commands, and the reduced-motion setting.
6. Confirm that screen-reader announcements are useful and are not excessively repetitive.

## Accessibility release gate

Do not describe a build as fully accessible or WCAG-conformant until the relevant flows have been tested with assistive technology, keyboard-only operation, contrast and zoom checks, and an accessibility audit. Fix blockers before public release.