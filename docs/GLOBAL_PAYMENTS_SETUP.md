# VicPro Phone global checkout — first release

This change replaces the M-Pesa-only customer checkout screen with Flutterwave hosted checkout while retaining the existing M-Pesa Daraja function for future/local compatibility.

## Current release scope
- Existing owner-set subscription prices remain in KES; no foreign-currency prices are guessed.
- Flutterwave Checkout is the first hosted provider. It displays methods supported for the account/currency/customer location. For KES the currently documented methods include cards and M-Pesa.
- Live payments are intentionally blocked in the Edge Function. Only a Flutterwave test secret key plus `FLW_MODE=test` and `FLW_TEST_CHECKOUT_ENABLED=true` can create sandbox checkouts.
- The webhook endpoint validates the `verif-hash` secret and independently verifies transaction ID, reference, amount and currency with Flutterwave before activating a subscription.
- Airtel Money and T-Kash are not represented as supported through Flutterwave's Kenyan collection channel. A separate KCB Buni integration and approved merchant credentials are still required for those methods.
- Global customer eligibility depends on Flutterwave merchant onboarding, card issuer acceptance and supported country/currency coverage.

## Supabase Edge Function Secrets for sandbox
Set these only in Supabase Dashboard → Edge Functions → Secrets:
- `FLW_MODE=test`
- `FLW_SECRET_KEY` = Flutterwave test secret key (never a live key)
- `FLW_SECRET_HASH` = webhook secret hash configured in Flutterwave dashboard
- `FLW_TEST_CHECKOUT_ENABLED=true`

The Edge Function is `vicpro-global-payments`. Configure this webhook URL in Flutterwave:
`https://xymfeqnmostkwfhdqufm.supabase.co/functions/v1/vicpro-global-payments`

## Flutterwave dashboard setup
Enable card and M-Pesa methods as appropriate in the Flutterwave test account. Add the webhook URL and configure exactly the same secret hash in the dashboard and Supabase secret `FLW_SECRET_HASH`. Enable webhook retries. Use sandbox cards/fixtures only.

## Currency and further regional methods
The initial checkout charges the existing published KES plan price. Customers outside Kenya can use an eligible international card and their card issuer may apply a currency conversion. Do not advertise USD, EUR or GBP pricing until the owner sets and tests those amounts. Airtel Money and T-Kash need a separate collection adapter, likely KCB Buni, once merchant onboarding, API docs and fees have been confirmed.
