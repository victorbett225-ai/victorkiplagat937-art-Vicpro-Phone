# VicPro Phone password recovery email setup

VicPro Phone's recovery screen uses Supabase Auth's six-digit recovery OTP flow:

1. The app calls `resetPasswordForEmail(email)`.
2. The user enters the six-digit code from the recovery email.
3. The app verifies it with `verifyOtp({ email, token, type: 'recovery' })`.
4. After verification, the user sets a new password with `updateUser({ password })`.
5. VicPro signs out locally and returns the user to the regular sign-in screen.

## Required Supabase email-template setting

The app code cannot change the Supabase dashboard email template through the current project connection. Set this once in the Supabase Dashboard:

1. Open **Authentication → Email Templates → Reset Password**.
2. Set the subject to **Your VicPro Phone password recovery code**.
3. Use a template that contains the OTP variable `{{ .Token }}` and does not contain `{{ .ConfirmationURL }}`, for example:

```html
<h2>Reset your VicPro Phone password</h2>
<p>Enter this six-digit code in VicPro Phone to verify your request:</p>
<p style="font-size: 28px; font-weight: bold; letter-spacing: 6px;">{{ .Token }}</p>
<p>This code expires. Do not share it with anyone.</p>
<p>If you did not request a password reset, you can ignore this email.</p>
```

4. Save the template.

Supabase documents `{{ .Token }}` as the six-digit email OTP. VicPro verifies the recovery OTP with type `recovery`, then accepts a new password only after successful verification.

## Email delivery limitation

Supabase's built-in email sender is intended for testing, is best-effort, and is limited to two messages per hour. It may only deliver to addresses allowed by the project's test-email configuration. To send recovery emails reliably to every VicPro user, configure an SMTP provider in Supabase. No paid provider has been added or configured by this change.

## Test checklist

- Request a password reset for an existing test account.
- Confirm the email contains a six-digit code, not only a link.
- Paste the code into VicPro and verify it.
- Set and confirm a new password.
- Confirm VicPro returns to sign-in with the same email.
- Sign in using the new password.
- Try an incorrect and expired code; neither should allow the password to change.
