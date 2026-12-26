-- VicPro Phone owner controls, AI feature quotas and subscription/payment foundations.
-- All privileged writes are server-side through Supabase Edge Functions using service_role.
-- Free usage resets by the Africa/Nairobi calendar date (midnight EAT).

create table if not exists public.vicpro_ai_access_settings (
  id text primary key default 'global' check (id = 'global'),
  limits_enabled boolean not null default true,
  free_assistant_daily_limit integer not null default 20 check (free_assistant_daily_limit >= 0),
  free_describer_daily_limit integer not null default 5 check (free_describer_daily_limit >= 0),
  reset_timezone text not null default 'Africa/Nairobi' check (reset_timezone = 'Africa/Nairobi'),
  updated_at timestamptz not null default now(),
  updated_by uuid references auth.users(id) on delete set null
);

insert into public.vicpro_ai_access_settings (id)
values ('global')
on conflict (id) do nothing;

create table if not exists public.vicpro_subscription_plans (
  id uuid primary key default gen_random_uuid(),
  code text not null unique check (code in ('day','week','month','year')),
  display_name text not null,
  duration_days integer not null check (duration_days in (1,7,30,365)),
  price_kes integer check (price_kes is null or price_kes > 0),
  assistant_daily_limit integer not null default 100 check (assistant_daily_limit >= -1),
  describer_daily_limit integer not null default 25 check (describer_daily_limit >= -1),
  describer_enabled boolean not null default true,
  enabled boolean not null default false,
  sort_order integer not null default 0,
  updated_at timestamptz not null default now()
);

insert into public.vicpro_subscription_plans
  (code, display_name, duration_days, price_kes, assistant_daily_limit, describer_daily_limit, describer_enabled, enabled, sort_order)
values
  ('day', '1-day access', 1, null, 100, 25, true, false, 1),
  ('week', '7-day access', 7, null, 100, 25, true, false, 2),
  ('month', '30-day access', 30, null, 150, 40, true, false, 3),
  ('year', 'Annual access', 365, null, 200, 60, true, false, 4)
on conflict (code) do nothing;

create table if not exists public.vicpro_user_subscriptions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  plan_id uuid not null references public.vicpro_subscription_plans(id),
  source_payment_id uuid,
  status text not null default 'active' check (status in ('active','expired','cancelled','replaced')),
  starts_at timestamptz not null default now(),
  expires_at timestamptz not null,
  created_at timestamptz not null default now()
);

create index if not exists vicpro_user_subscriptions_user_active_idx
  on public.vicpro_user_subscriptions (user_id, status, expires_at desc);

create table if not exists public.vicpro_payment_attempts (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  plan_id uuid not null references public.vicpro_subscription_plans(id),
  provider text not null default 'mpesa' check (provider in ('mpesa')),
  phone_number text not null,
  amount_kes integer not null check (amount_kes > 0),
  status text not null default 'created' check (status in ('created','stk_pending','paid','failed','cancelled')),
  merchant_request_id text,
  checkout_request_id text unique,
  mpesa_receipt text unique,
  result_code text,
  result_description text,
  created_at timestamptz not null default now(),
  paid_at timestamptz
);

create index if not exists vicpro_payment_attempts_user_created_idx
  on public.vicpro_payment_attempts (user_id, created_at desc);

create table if not exists public.vicpro_ai_daily_usage (
  user_id uuid not null references auth.users(id) on delete cascade,
  usage_date date not null,
  feature text not null check (feature in ('assistant','describer')),
  request_count integer not null default 0 check (request_count >= 0),
  updated_at timestamptz not null default now(),
  primary key (user_id, usage_date, feature)
);

create table if not exists public.vicpro_ai_response_feedback (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  rating text not null check (rating in ('good','bad')),
  reason text,
  created_at timestamptz not null default now(),
  check ((rating = 'good' and coalesce(length(trim(reason)),0) = 0) or (rating = 'bad' and length(trim(coalesce(reason,''))) between 3 and 2000))
);

create index if not exists vicpro_ai_response_feedback_user_created_idx
  on public.vicpro_ai_response_feedback (user_id, created_at desc);

create table if not exists public.vicpro_admin_audit_log (
  id bigint generated always as identity primary key,
  admin_user_id uuid references auth.users(id) on delete set null,
  action text not null,
  details jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

alter table public.vicpro_ai_access_settings enable row level security;
alter table public.vicpro_subscription_plans enable row level security;
alter table public.vicpro_user_subscriptions enable row level security;
alter table public.vicpro_payment_attempts enable row level security;
alter table public.vicpro_ai_daily_usage enable row level security;
alter table public.vicpro_ai_response_feedback enable row level security;
alter table public.vicpro_admin_audit_log enable row level security;

revoke all on public.vicpro_ai_access_settings, public.vicpro_subscription_plans,
  public.vicpro_user_subscriptions, public.vicpro_payment_attempts,
  public.vicpro_ai_daily_usage, public.vicpro_ai_response_feedback,
  public.vicpro_admin_audit_log from anon, authenticated;

grant all on public.vicpro_ai_access_settings, public.vicpro_subscription_plans,
  public.vicpro_user_subscriptions, public.vicpro_payment_attempts,
  public.vicpro_ai_daily_usage, public.vicpro_ai_response_feedback,
  public.vicpro_admin_audit_log to service_role;
grant usage, select on sequence public.vicpro_admin_audit_log_id_seq to service_role;

create or replace function public.reserve_vicpro_ai_request(p_user_id uuid, p_feature text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_usage_date date := (now() at time zone 'Africa/Nairobi')::date;
  v_limit integer;
  v_count integer;
  v_new_count integer;
  v_limits_enabled boolean := true;
  v_subscribed boolean := false;
  v_plan_code text := 'free';
  v_reset_at timestamptz;
begin
  if p_user_id is null then
    raise exception 'A verified account is required';
  end if;
  if p_feature not in ('assistant','describer') then
    raise exception 'Unsupported AI feature';
  end if;

  select s.limits_enabled,
         case when p_feature = 'assistant' then s.free_assistant_daily_limit else s.free_describer_daily_limit end
    into v_limits_enabled, v_limit
  from public.vicpro_ai_access_settings s
  where s.id = 'global';

  if not found then
    v_limits_enabled := true;
    v_limit := case when p_feature = 'assistant' then 20 else 5 end;
  end if;

  select p.code,
         case when p_feature = 'assistant' then p.assistant_daily_limit else
           case when p.describer_enabled then p.describer_daily_limit else 0 end end
    into v_plan_code, v_limit
  from public.vicpro_user_subscriptions sub
  join public.vicpro_subscription_plans p on p.id = sub.plan_id
  where sub.user_id = p_user_id
    and sub.status = 'active'
    and sub.starts_at <= now()
    and sub.expires_at > now()
    and p.enabled = true
  order by sub.expires_at desc
  limit 1;

  if found then
    v_subscribed := true;
  else
    v_plan_code := 'free';
    select case when p_feature = 'assistant' then s.free_assistant_daily_limit else s.free_describer_daily_limit end
      into v_limit
    from public.vicpro_ai_access_settings s where s.id = 'global';
    if not found then v_limit := case when p_feature = 'assistant' then 20 else 5 end; end if;
  end if;

  v_reset_at := ((v_usage_date + 1)::timestamp at time zone 'Africa/Nairobi');

  if v_limits_enabled and v_limit = 0 then
    select coalesce(u.request_count,0) into v_count
    from public.vicpro_ai_daily_usage u
    where u.user_id = p_user_id and u.usage_date = v_usage_date and u.feature = p_feature;
    return jsonb_build_object('allowed',false,'code','AI_DAILY_LIMIT_REACHED',
      'feature',p_feature,'used',coalesce(v_count,0),'daily_limit',0,'remaining',0,
      'subscribed',v_subscribed,'plan_code',v_plan_code,'usage_date',v_usage_date,'reset_at',v_reset_at);
  end if;

  if v_limits_enabled and v_limit > 0 then
    insert into public.vicpro_ai_daily_usage (user_id, usage_date, feature, request_count)
    values (p_user_id, v_usage_date, p_feature, 1)
    on conflict (user_id, usage_date, feature)
    do update set request_count = public.vicpro_ai_daily_usage.request_count + 1,
                  updated_at = now()
      where public.vicpro_ai_daily_usage.request_count < v_limit
    returning request_count into v_new_count;
  else
    insert into public.vicpro_ai_daily_usage (user_id, usage_date, feature, request_count)
    values (p_user_id, v_usage_date, p_feature, 1)
    on conflict (user_id, usage_date, feature)
    do update set request_count = public.vicpro_ai_daily_usage.request_count + 1,
                  updated_at = now()
    returning request_count into v_new_count;
  end if;

  if v_new_count is null then
    select coalesce(u.request_count,0) into v_count
    from public.vicpro_ai_daily_usage u
    where u.user_id = p_user_id and u.usage_date = v_usage_date and u.feature = p_feature;
    return jsonb_build_object('allowed',false,'code','AI_DAILY_LIMIT_REACHED',
      'feature',p_feature,'used',coalesce(v_count,0),'daily_limit',v_limit,
      'remaining',0,'subscribed',v_subscribed,'plan_code',v_plan_code,
      'usage_date',v_usage_date,'reset_at',v_reset_at);
  end if;

  return jsonb_build_object('allowed',true,'feature',p_feature,'used',v_new_count,
    'daily_limit',case when v_limits_enabled then v_limit else -1 end,
    'remaining',case when not v_limits_enabled or v_limit < 0 then -1 else greatest(0,v_limit-v_new_count) end,
    'subscribed',v_subscribed,'plan_code',v_plan_code,
    'usage_date',v_usage_date,'reset_at',v_reset_at);
end;
$function$;

revoke all on function public.reserve_vicpro_ai_request(uuid,text) from public, anon, authenticated;
grant execute on function public.reserve_vicpro_ai_request(uuid,text) to service_role;

create or replace function public.release_vicpro_ai_request(p_user_id uuid, p_feature text, p_usage_date date)
returns void
language sql
security definer
set search_path = ''
as $function$
  update public.vicpro_ai_daily_usage
  set request_count = greatest(0, request_count - 1), updated_at = now()
  where user_id = p_user_id
    and feature = p_feature
    and usage_date = p_usage_date
    and request_count > 0;
$function$;

revoke all on function public.release_vicpro_ai_request(uuid,text,date) from public, anon, authenticated;
grant execute on function public.release_vicpro_ai_request(uuid,text,date) to service_role;

create or replace function public.activate_vicpro_payment(
  p_payment_id uuid,
  p_mpesa_receipt text,
  p_verified_amount integer,
  p_verified_phone text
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
begin
  select * into v_payment
  from public.vicpro_payment_attempts
  where id = p_payment_id
  for update;

  if not found then raise exception 'Payment record not found'; end if;
  if v_payment.status = 'paid' then
    return jsonb_build_object('activated',true,'payment_id',v_payment.id,'already_processed',true);
  end if;
  if v_payment.status not in ('created','stk_pending') then
    raise exception 'Payment is not awaiting confirmation';
  end if;
  if p_verified_amount is distinct from v_payment.amount_kes then
    raise exception 'Verified payment amount does not match';
  end if;
  if p_verified_phone is distinct from v_payment.phone_number then
    raise exception 'Verified payer number does not match';
  end if;
  if nullif(trim(p_mpesa_receipt),'') is null then
    raise exception 'A valid M-Pesa receipt is required';
  end if;

  select * into v_plan
  from public.vicpro_subscription_plans
  where id = v_payment.plan_id and enabled = true
  for share;
  if not found then raise exception 'Subscription plan is no longer available'; end if;

  select greatest(now(), coalesce(max(expires_at),now()))
    into v_start
  from public.vicpro_user_subscriptions
  where user_id = v_payment.user_id
    and status = 'active'
    and expires_at > now();

  update public.vicpro_user_subscriptions
  set status = 'replaced'
  where user_id = v_payment.user_id
    and status = 'active'
    and expires_at > now();

  insert into public.vicpro_user_subscriptions
    (user_id, plan_id, source_payment_id, status, starts_at, expires_at)
  values
    (v_payment.user_id, v_plan.id, v_payment.id, 'active', v_start,
     v_start + make_interval(days => v_plan.duration_days))
  returning id into v_subscription_id;

  update public.vicpro_payment_attempts
  set status = 'paid', mpesa_receipt = p_mpesa_receipt, paid_at = now(),
      result_code = '0', result_description = 'Payment verified and subscription activated'
  where id = v_payment.id;

  return jsonb_build_object('activated',true,'payment_id',v_payment.id,
    'subscription_id',v_subscription_id,'plan_code',v_plan.code,
    'expires_at',v_start + make_interval(days => v_plan.duration_days));
end;
$function$;

revoke all on function public.activate_vicpro_payment(uuid,text,integer,text) from public, anon, authenticated;
grant execute on function public.activate_vicpro_payment(uuid,text,integer,text) to service_role;
