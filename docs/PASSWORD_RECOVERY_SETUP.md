# VicPro Phone password recovery email setup

VicPro Phone uses Supabase Auth's six-digit recovery OTP flow:

1. The user selects **Forgot password?** and enters the account email address.
2. VicPro calls `resetPasswordForEmail(email)`.
3. Supabase sends the recovery email. The user enters the six-digit code from that email in VicPro.
4. VicPro verifies it with `verifyOtp({ email, token, type: 'recovery' })`.
5. The user enters and confirms a new password. VicPro saves it with `updateUser({ password })`.
6. VicPro keeps the verified recovery session active and opens the account automatically. The user can later sign out and sign in with the new password.

## Required Supabase email-template setting

The app code cannot change the hosted Supabase dashboard email template through the current project connection. The Reset Password template must be changed once in the Supabase Dashboard:

1. Open **Authentication → Email Templates → Reset Password**.
2. Set the subject to **Your VicPro Phone password recovery code**.
3. Replace the link-oriented body with a template that contains `{{ .Token }}` and does not contain `{{ .ConfirmationURL }}`, for example:

```html
<h2>Reset your VicPro Phone password</h2>
<p>Enter this six-digit code in VicPro Phone to verify your request:</p>
<p style="font-size: 28px; font-weight: bold; letter-spacing: 6px;">{{ .Token }}</p>
<p>This code expires. Do not share it with anyone.</p>
<p>If you did not request a password reset, you can ignore this email.</p>
```

4. Save the template.

The app already verifies recovery codes with type `recovery`; this dashboard template setting changes the email from a link to the numeric code expected by the app.

## Email delivery limitation

Supabase's built-in email sender is best-effort and intended for testing. It has strict rate limits and may only deliver to addresses allowed by the project's test-email configuration. To send recovery emails reliably to every VicPro user, configure an SMTP provider in Supabase. No paid provider has been added or configured by this change.

## Test checklist

- Request a password reset for an existing test account.
- Confirm the email contains a six-digit code, not only a link.
- Paste the code into VicPro and verify it.
- Set and confirm a new password.
- Confirm VicPro automatically opens the account after the password is saved.
- Sign out and sign in using the new password.
- Try an incorrect and expired code; neither should allow the password to change.
