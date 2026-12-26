-- Optional phone ownership verification. This never blocks email-first registration.
create table if not exists public.vicpro_verified_phone_numbers (
  user_id uuid primary key references auth.users(id) on delete cascade,
  phone_number text not null unique,
  verified_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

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
