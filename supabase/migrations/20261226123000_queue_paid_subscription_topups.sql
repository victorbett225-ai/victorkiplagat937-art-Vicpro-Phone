-- Queue new paid periods after the current active period without cancelling current access.
create or replace function public.activate_vicpro_payment(
  p_payment_id uuid,p_mpesa_receipt text,p_verified_amount integer,p_verified_phone text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_payment public.vicpro_payment_attempts%rowtype;
  v_plan public.vicpro_subscription_plans%rowtype;
  v_start timestamptz;
  v_subscription_id uuid;
  v_expiry timestamptz;
begin
  select * into v_payment
  from public.vicpro_payment_attempts
  where id=p_payment_id for update;

  if not found then raise exception 'Payment record not found'; end if;
  if v_payment.status='paid' then
    return jsonb_build_object('activated',true,'payment_id',v_payment.id,'already_processed',true);
  end if;
  if v_payment.status not in ('created','stk_pending') then raise exception 'Payment is not awaiting confirmation'; end if;
  if p_verified_amount is distinct from v_payment.amount_kes then raise exception 'Verified payment amount does not match'; end if;
  if p_verified_phone is distinct from v_payment.phone_number then raise exception 'Verified payer number does not match'; end if;
  if nullif(trim(p_mpesa_receipt),'') is null then raise exception 'A valid M-Pesa receipt is required'; end if;

  -- Honour pending payment attempts even if the plan is paused after STK Push.
  select * into v_plan
  from public.vicpro_subscription_plans
  where id=v_payment.plan_id
  for share;
  if not found then raise exception 'Subscription plan was not found'; end if;

  -- If the user already has paid time left, queue this purchase after the latest paid expiry.
  select greatest(now(),coalesce(max(expires_at),now()))
    into v_start
  from public.vicpro_user_subscriptions
  where user_id=v_payment.user_id
    and status='active'
    and expires_at>now();

  v_expiry := v_start + make_interval(days=>v_plan.duration_days);

  -- Do not mark the current subscription as replaced: it remains active until its expiry.
  insert into public.vicpro_user_subscriptions
    (user_id,plan_id,source_payment_id,status,starts_at,expires_at)
  values
    (v_payment.user_id,v_plan.id,v_payment.id,'active',v_start,v_expiry)
  returning id into v_subscription_id;

  update public.vicpro_payment_attempts
  set status='paid',mpesa_receipt=p_mpesa_receipt,paid_at=now(),
      result_code='0',result_description='Payment verified and subscription activated or queued'
  where id=v_payment.id;

  return jsonb_build_object('activated',true,'payment_id',v_payment.id,
    'subscription_id',v_subscription_id,'plan_code',v_plan.code,
    'starts_at',v_start,'expires_at',v_expiry);
end;
$function$;

revoke all on function public.activate_vicpro_payment(uuid,text,integer,text) from public,anon,authenticated;
grant execute on function public.activate_vicpro_payment(uuid,text,integer,text) to service_role;
