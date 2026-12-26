-- Optional phone ownership verification. This never blocks email-first registration.
create table if not exists public.vicpro_verified_phone_numbers (
  user_id uuid primary key references auth.users(id) on delete cascade,
  phone_number text not null unique,
  verified_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- Preserve numbers that Supabase Auth had already confirmed before this optional flow.
insert into public.vicpro_verified_phone_numbers (user_id, phone_number, verified_at, updated_at)
select p.id, p.phone, coalesce(u.phone_confirmed_at, now()), now()
from public.profiles p
join auth.users u on u.id = p.id
where nullif(trim(p.phone), '') is not null
  and u.phone_confirmed_at is not null
  and u.phone = p.phone
on conflict (user_id) do nothing;

create table if not exists public.vicpro_phone_otp_attempts (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  phone_number text not null,
  code_hash text not null,
  status text not null default 'pending'
    check (status in ('pending','verified','expired','locked','failed')),
  attempt_count integer not null default 0 check (attempt_count between 0 and 5),
  created_at timestamptz not null default now(),
  expires_at timestamptz not null,
  verified_at timestamptz
);

create index if not exists vicpro_phone_otp_attempts_user_recent_idx
  on public.vicpro_phone_otp_attempts (user_id, phone_number, created_at desc);

alter table public.vicpro_verified_phone_numbers enable row level security;
alter table public.vicpro_phone_otp_attempts enable row level security;
revoke all on public.vicpro_verified_phone_numbers, public.vicpro_phone_otp_attempts from anon, authenticated;
grant all on public.vicpro_verified_phone_numbers, public.vicpro_phone_otp_attempts to service_role;

-- Phone-number discovery uses only numbers that completed optional OTP verification.
-- Email and VicPro ID discovery continue to work as before.
create or replace function private.find_vicpro_contact(contact_value text)
returns table(id uuid, display_name text, email text, phone text, vicpro_id text)
language sql
stable
security definer
set search_path = ''
as $function$
 select
  p.id,
  p.display_name,
  case when lower(p.email)=lower(btrim(contact_value)) then p.email else null end,
  case
    when exists (
      select 1 from public.vicpro_verified_phone_numbers verified
      where verified.user_id = p.id
        and verified.phone_number = btrim(contact_value)
    ) then p.phone
    else null
  end,
  p.vicpro_id
 from public.profiles p
 where auth.uid() is not null
   and length(btrim(contact_value)) between 3 and 320
   and p.id <> (select auth.uid())
   and (
      lower(p.email)=lower(btrim(contact_value))
      or lower(p.vicpro_id)=lower(btrim(contact_value))
      or exists (
        select 1 from public.vicpro_verified_phone_numbers verified
        where verified.user_id = p.id
          and verified.phone_number = btrim(contact_value)
      )
   )
 limit 1;
$function$;

revoke all on function private.find_vicpro_contact(text) from public, anon;
grant execute on function private.find_vicpro_contact(text) to authenticated;

create or replace function public.complete_vicpro_phone_verification(
  p_attempt_id uuid,
  p_user_id uuid,
  p_phone_number text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_attempt public.vicpro_phone_otp_attempts%rowtype;
  v_existing_user uuid;
begin
  select * into v_attempt
  from public.vicpro_phone_otp_attempts
  where id = p_attempt_id and user_id = p_user_id
  for update;

  if not found or v_attempt.status <> 'pending' or v_attempt.expires_at <= now() then
    raise exception 'Verification request has expired or is no longer valid';
  end if;
  if v_attempt.phone_number <> p_phone_number then
    raise exception 'The phone number does not match this verification request';
  end if;
  if v_attempt.attempt_count >= 5 then
    raise exception 'Too many incorrect verification codes';
  end if;

  select user_id into v_existing_user
  from public.vicpro_verified_phone_numbers
  where phone_number = p_phone_number
  for update;
  if found and v_existing_user <> p_user_id then
    raise exception 'This phone number is already verified by another VicPro account';
  end if;

  update public.profiles
  set phone = p_phone_number
  where id = p_user_id;
  if not found then raise exception 'Your VicPro profile could not be found'; end if;

  insert into public.vicpro_verified_phone_numbers(user_id, phone_number, verified_at, updated_at)
  values (p_user_id, p_phone_number, now(), now())
  on conflict (user_id) do update
    set phone_number = excluded.phone_number,
        verified_at = now(),
        updated_at = now();

  update public.vicpro_phone_otp_attempts
  set status = 'verified', verified_at = now()
  where id = p_attempt_id;

  return jsonb_build_object('verified', true, 'phone_number', p_phone_number, 'verified_at', now());
end;
$function$;

revoke all on function public.complete_vicpro_phone_verification(uuid,uuid,text) from public, anon, authenticated;
grant execute on function public.complete_vicpro_phone_verification(uuid,uuid,text) to service_role;
