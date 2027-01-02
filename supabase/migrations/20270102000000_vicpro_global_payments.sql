-- Provider-neutral payment foundation for VicPro Phone's first global checkout phase.
-- Existing plans and prices stay in KES; customers can use supported international cards.
-- Live payments remain disabled until a separate owner-approved release.

alter table public.vicpro_payment_attempts
  alter column phone_number drop not null;

alter table public.vicpro_payment_attempts
  add column if not exists amount numeric(14,2),
  add column if not exists currency_code text not null default 'KES',
  add column if not exists country_code text,
  add column if not exists payment_method text,
  add column if not exists provider_reference text,
  add column if not exists provider_transaction_id text,
  add column if not exists verified_at timestamptz;

update public.vicpro_payment_attempts
set amount = amount_kes::numeric
where amount is null;

alter table public.vicpro_payment_attempts
  alter column amount set not null;

alter table public.vicpro_payment_attempts
  drop constraint if exists vicpro_payment_attempts_provider_check,
  drop constraint if exists vicpro_payment_attempts_status_check;

alter table public.vicpro_payment_attempts
  add constraint vicpro_payment_attempts_provider_check
    check (provider in ('mpesa','flutterwave','kcb_buni')),
  add constraint vicpro_payment_attempts_status_check
    check (status in ('created','stk_pending','checkout_pending','checkout_open','verification_pending','paid','failed','cancelled')),
  add constraint vicpro_payment_attempts_amount_check
    check (amount > 0),
  add constraint vicpro_payment_attempts_currency_code_check
    check (currency_code ~ '^[A-Z]{3}$'),
  add constraint vicpro_payment_attempts_country_code_check
    check (country_code is null or country_code ~ '^[A-Z]{2}$');

create unique index if not exists vicpro_payment_attempts_provider_reference_uidx
  on public.vicpro_payment_attempts(provider_reference)
  where provider_reference is not null;

create unique index if not exists vicpro_payment_attempts_provider_transaction_uidx
  on public.vicpro_payment_attempts(provider, provider_transaction_id)
  where provider_transaction_id is not null;

create index if not exists vicpro_payment_attempts_provider_status_created_idx
  on public.vicpro_payment_attempts(provider, status, created_at desc);

create or replace function public.activate_vicpro_global_payment(
  p_payment_id uuid,
  p_provider_transaction_id text,
  p_verified_amount numeric,
  p_verified_currency text,
  p_verified_reference text
)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $function$
declare
  v_payment public.vicpro_payment_attempts%rowtype;
  v_plan public.vicpro_subscription_plans%rowtype;
  v_start timestamptz;
  v_subscription_id uuid;
begin
  if nullif(trim(coalesce(p_provider_transaction_id,'')),'') is null then
    raise exception 'A verified provider transaction ID is required';
  end if;

  select * into v_payment
  from public.vicpro_payment_attempts
  where id = p_payment_id
  for update;

  if not found then raise exception 'Payment record not found'; end if;
  if v_payment.status = 'paid' then
    return jsonb_build_object('activated',true,'payment_id',v_payment.id,'already_processed',true);
  end if;
  if v_payment.provider <> 'flutterwave' then raise exception 'Payment provider does not match'; end if;
  if v_payment.status not in ('created','checkout_pending','checkout_open','verification_pending') then
    raise exception 'Payment is not awaiting confirmation';
  end if;
  if upper(coalesce(p_verified_currency,'')) <> v_payment.currency_code then
    raise exception 'Verified payment currency does not match';
  end if;
  if round(coalesce(p_verified_amount,0)::numeric,2) < round(v_payment.amount::numeric,2) then
    raise exception 'Verified payment amount is insufficient';
  end if;
  if p_verified_reference is distinct from v_payment.provider_reference then
    raise exception 'Verified payment reference does not match';
  end if;

  select * into v_plan
  from public.vicpro_subscription_plans
  where id = v_payment.plan_id
  for share;
  if not found then raise exception 'Subscription plan was not found'; end if;

  select greatest(now(),coalesce(max(expires_at),now()))
  into v_start
  from public.vicpro_user_subscriptions
  where user_id = v_payment.user_id and status = 'active' and expires_at > now();

  update public.vicpro_user_subscriptions
  set status = 'replaced'
  where user_id = v_payment.user_id and status = 'active' and expires_at > now();

  insert into public.vicpro_user_subscriptions
    (user_id,plan_id,source_payment_id,status,starts_at,expires_at)
  values
    (v_payment.user_id,v_plan.id,v_payment.id,'active',v_start,v_start + make_interval(days => v_plan.duration_days))
  returning id into v_subscription_id;

  update public.vicpro_payment_attempts
  set status = 'paid',
      provider_transaction_id = p_provider_transaction_id,
      payment_method = coalesce(payment_method,'card_or_provider_checkout'),
      paid_at = now(),
      verified_at = now(),
      result_code = 'successful',
      result_description = 'Flutterwave payment independently verified and subscription activated'
  where id = v_payment.id;

  return jsonb_build_object(
    'activated',true,
    'payment_id',v_payment.id,
    'subscription_id',v_subscription_id,
    'plan_code',v_plan.code,
    'expires_at',v_start + make_interval(days => v_plan.duration_days)
  );
end;
$function$;

revoke all on function public.activate_vicpro_global_payment(uuid,text,numeric,text,text) from public, anon, authenticated;
grant execute on function public.activate_vicpro_global_payment(uuid,text,numeric,text,text) to service_role;
