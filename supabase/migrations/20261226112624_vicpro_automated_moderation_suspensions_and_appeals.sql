-- VicPro automatic message moderation, account suspensions and private appeals.
-- A message must have a fresh server-issued moderation approval before insert.
-- Suspension and appeal records are readable only through trusted service-role functions.

create table if not exists public.vicpro_user_suspensions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  source text not null check (source in ('automatic_moderation','manual_admin')),
  status text not null default 'active' check (status in ('active','appeal_pending','cleared','expired')),
  reason text not null,
  category text,
  detail text,
  message_excerpt text,
  starts_at timestamptz not null default now(),
  expires_at timestamptz,
  is_permanent boolean not null default false,
  appeal_token_hash text,
  appeal_token_issued_at timestamptz,
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check ((is_permanent and expires_at is null) or (not is_permanent and expires_at is not null))
);

create index if not exists vicpro_user_suspensions_user_status_idx
  on public.vicpro_user_suspensions(user_id, status, expires_at desc);
create unique index if not exists vicpro_one_active_suspension_per_user_idx
  on public.vicpro_user_suspensions(user_id)
  where status in ('active','appeal_pending');

create table if not exists public.vicpro_suspension_appeals (
  id uuid primary key default gen_random_uuid(),
  suspension_id uuid not null references public.vicpro_user_suspensions(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  appeal_text text not null check (char_length(btrim(appeal_text)) between 10 and 4000),
  status text not null default 'pending' check (status in ('pending','approved','rejected')),
  admin_response text,
  reviewed_by uuid references auth.users(id) on delete set null,
  reviewed_at timestamptz,
  acknowledgement_email_status text not null default 'not_configured'
    check (acknowledgement_email_status in ('sent','failed','not_configured')),
  created_at timestamptz not null default now(),
  unique (suspension_id)
);
create index if not exists vicpro_suspension_appeals_status_date_idx
  on public.vicpro_suspension_appeals(status, created_at desc);

create table if not exists public.vicpro_message_moderation_checks (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  body_hash text not null,
  expires_at timestamptz not null,
  consumed_at timestamptz,
  created_at timestamptz not null default now()
);
create index if not exists vicpro_message_moderation_checks_lookup_idx
  on public.vicpro_message_moderation_checks(user_id, body_hash, expires_at)
  where consumed_at is null;

alter table public.vicpro_user_suspensions enable row level security;
alter table public.vicpro_suspension_appeals enable row level security;
alter table public.vicpro_message_moderation_checks enable row level security;

revoke all on public.vicpro_user_suspensions from anon, authenticated;
revoke all on public.vicpro_suspension_appeals from anon, authenticated;
revoke all on public.vicpro_message_moderation_checks from anon, authenticated;
grant all on public.vicpro_user_suspensions to service_role;
grant all on public.vicpro_suspension_appeals to service_role;
grant all on public.vicpro_message_moderation_checks to service_role;

create or replace function private.vicpro_user_is_suspended()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.vicpro_user_suspensions s
    where s.user_id = (select auth.uid())
      and s.status in ('active','appeal_pending')
      and (s.is_permanent or s.expires_at > now())
  );
$$;

create or replace function private.vicpro_message_moderation_check_valid(p_body text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.vicpro_message_moderation_checks c
    where c.user_id = (select auth.uid())
      and c.body_hash = encode(extensions.digest(convert_to(coalesce(p_body,''), 'UTF8'), 'sha256'), 'hex')
      and c.consumed_at is null
      and c.expires_at > now()
  );
$$;

create or replace function private.consume_vicpro_message_moderation_check()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  update public.vicpro_message_moderation_checks c
  set consumed_at = now()
  where c.user_id = new.sender_id
    and c.body_hash = encode(extensions.digest(convert_to(coalesce(new.body,''), 'UTF8'), 'sha256'), 'hex')
    and c.consumed_at is null
    and c.expires_at > now();
  return new;
end;
$$;

grant usage on schema private to authenticated;
grant execute on function private.vicpro_user_is_suspended() to authenticated;
grant execute on function private.vicpro_message_moderation_check_valid(text) to authenticated;

drop trigger if exists consume_vicpro_message_moderation_check on public.messages;
create trigger consume_vicpro_message_moderation_check
  after insert on public.messages
  for each row execute function private.consume_vicpro_message_moderation_check();

drop policy if exists "members send messages" on public.messages;
create policy "members send moderated messages"
  on public.messages
  for insert
  to authenticated
  with check (
    sender_id = (select auth.uid())
    and private.is_conversation_member(conversation_id)
    and not private.is_direct_conversation_blocked(conversation_id)
    and private.vicpro_maintenance_allows_user()
    and private.vicpro_group_feature_enabled(conversation_id)
    and not private.vicpro_user_is_suspended()
    and private.vicpro_message_moderation_check_valid(body)
  );
