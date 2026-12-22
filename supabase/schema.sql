-- VicPro Phone initial database schema.
-- Apply to a new Supabase project before enabling public registrations.
-- All SECURITY DEFINER helpers live in the non-exposed private schema.
create schema if not exists private;
revoke all on schema private from public, anon;
grant usage on schema private to authenticated;

create table if not exists public.profiles (
 id uuid primary key references auth.users(id) on delete cascade,
 display_name text not null default 'VicPro user',
 email text unique,
 phone text unique,
 avatar_url text,
 created_at timestamptz not null default now()
);

create table if not exists public.conversations (
 id uuid primary key default gen_random_uuid(),
 title text,
 created_by uuid not null references auth.users(id),
 is_group boolean not null default false,
 created_at timestamptz not null default now(),
 updated_at timestamptz not null default now()
);

create table if not exists public.conversation_members (
 conversation_id uuid not null references public.conversations(id) on delete cascade,
 user_id uuid not null references auth.users(id) on delete cascade,
 joined_at timestamptz not null default now(),
 primary key(conversation_id,user_id)
);

create table if not exists public.messages (
 id uuid primary key default gen_random_uuid(),
 conversation_id uuid not null references public.conversations(id) on delete cascade,
 sender_id uuid not null references auth.users(id),
 body text not null check(length(body) between 1 and 10000),
 created_at timestamptz not null default now()
);
create index if not exists messages_conversation_created on public.messages(conversation_id,created_at);

create table if not exists public.call_signals (
 id uuid primary key default gen_random_uuid(),
 call_id uuid not null,
 conversation_id uuid not null references public.conversations(id) on delete cascade,
 caller_id uuid not null references auth.users(id) on delete cascade,
 callee_id uuid not null references auth.users(id) on delete cascade,
 signal_type text not null check(signal_type in ('offer','answer','ice','reject','hangup')),
 payload jsonb not null,
 created_at timestamptz not null default now(),
 expires_at timestamptz not null default (now() + interval '1 hour'),
 check(caller_id <> callee_id)
);
create index if not exists call_signals_callee_created on public.call_signals(callee_id,created_at);
create index if not exists call_signals_call on public.call_signals(call_id);

-- Helper: a caller can only ask whether they belong to the specified conversation.
create or replace function private.is_conversation_member(cid uuid)
returns boolean
language sql stable security definer
set search_path=''
as $$
 select auth.uid() is not null
    and exists (
      select 1
      from public.conversation_members m
      where m.conversation_id=cid
        and m.user_id=(select auth.uid())
    );
$$;

-- Private exact-match directory lookup. Only the matching contact identifier
-- is returned; callers cannot list or wildcard-search the profile table.
create or replace function private.find_vicpro_contact(contact_value text)
returns table(id uuid,display_name text,email text,phone text)
language sql stable security definer
set search_path=''
as $$
 select
  p.id,
  p.display_name,
  case when lower(p.email)=lower(btrim(contact_value)) then p.email else null end,
  case when p.phone=btrim(contact_value) then p.phone else null end
 from public.profiles p
 where auth.uid() is not null
   and length(btrim(contact_value)) between 3 and 320
   and p.id <> (select auth.uid())
   and (lower(p.email)=lower(btrim(contact_value)) or p.phone=btrim(contact_value))
 limit 1;
$$;

create or replace function private.get_conversation_peer_profile(target_conversation_id uuid)
returns table(id uuid,display_name text,email text,phone text,avatar_url text)
language sql stable security definer
set search_path=''
as $$
 select p.id,p.display_name,null::text,null::text,p.avatar_url
 from public.profiles p
 join public.conversation_members m on m.user_id=p.id
 where m.conversation_id=target_conversation_id
   and p.id <> (select auth.uid())
   and private.is_conversation_member(target_conversation_id)
 limit 1;
$$;

create or replace function private.get_or_create_direct_conversation(other_user_id uuid)
returns uuid
language plpgsql security definer
set search_path=''
as $$
declare found_id uuid;
begin
 if auth.uid() is null or other_user_id=(select auth.uid()) then
  raise exception 'Invalid conversation participants';
 end if;
 if not exists(select 1 from public.profiles where id=other_user_id) then
  raise exception 'VicPro Phone account not found';
 end if;
 select c.id into found_id from public.conversations c
 where c.is_group=false
 and exists(select 1 from public.conversation_members a where a.conversation_id=c.id and a.user_id=(select auth.uid()))
 and exists(select 1 from public.conversation_members b where b.conversation_id=c.id and b.user_id=other_user_id)
 and (select count(*) from public.conversation_members z where z.conversation_id=c.id)=2
 limit 1;
 if found_id is not null then return found_id; end if;
 insert into public.conversations(created_by,is_group)
 values((select auth.uid()),false) returning id into found_id;
 insert into public.conversation_members(conversation_id,user_id)
 values(found_id,(select auth.uid())),(found_id,other_user_id);
 return found_id;
end;
$$;

-- Public RPC wrappers are SECURITY INVOKER and authenticate at the database boundary.
create or replace function public.find_vicpro_contact(contact_value text)
returns table(id uuid,display_name text,email text,phone text)
language sql stable security invoker
set search_path=''
as $$ select * from private.find_vicpro_contact(contact_value); $$;

create or replace function public.get_conversation_peer_profile(target_conversation_id uuid)
returns table(id uuid,display_name text,email text,phone text,avatar_url text)
language sql stable security invoker
set search_path=''
as $$ select * from private.get_conversation_peer_profile(target_conversation_id); $$;

create or replace function public.get_or_create_direct_conversation(other_user_id uuid)
returns uuid
language sql volatile security invoker
set search_path=''
as $$ select private.get_or_create_direct_conversation(other_user_id); $$;

create or replace function private.cleanup_expired_call_signals()
returns trigger
language plpgsql security definer
set search_path=''
as $$
begin
 delete from public.call_signals where expires_at < now();
 return new;
end;
$$;

revoke all on function private.is_conversation_member(uuid) from public, anon;
revoke all on function private.find_vicpro_contact(text) from public, anon;
revoke all on function private.get_conversation_peer_profile(uuid) from public, anon;
revoke all on function private.get_or_create_direct_conversation(uuid) from public, anon;
revoke all on function private.cleanup_expired_call_signals() from public, anon, authenticated;
grant execute on function private.is_conversation_member(uuid) to authenticated;
grant execute on function private.find_vicpro_contact(text) to authenticated;
grant execute on function private.get_conversation_peer_profile(uuid) to authenticated;
grant execute on function private.get_or_create_direct_conversation(uuid) to authenticated;

revoke all on function public.find_vicpro_contact(text) from public, anon;
revoke all on function public.get_conversation_peer_profile(uuid) from public, anon;
revoke all on function public.get_or_create_direct_conversation(uuid) from public, anon;
grant execute on function public.find_vicpro_contact(text) to authenticated;
grant execute on function public.get_conversation_peer_profile(uuid) to authenticated;
grant execute on function public.get_or_create_direct_conversation(uuid) to authenticated;

drop trigger if exists cleanup_expired_call_signals_trigger on public.call_signals;
create trigger cleanup_expired_call_signals_trigger
 before insert on public.call_signals
 for each row execute function private.cleanup_expired_call_signals();

alter table public.profiles enable row level security;
alter table public.conversations enable row level security;
alter table public.conversation_members enable row level security;
alter table public.messages enable row level security;
alter table public.call_signals enable row level security;

drop policy if exists "profiles authenticated can search" on public.profiles;
drop policy if exists "users read own profile" on public.profiles;
create policy "users read own profile" on public.profiles
 for select to authenticated using (id=(select auth.uid()));
drop policy if exists "users insert own profile" on public.profiles;
create policy "users insert own profile" on public.profiles
 for insert to authenticated with check (id=(select auth.uid()));
drop policy if exists "users update own profile" on public.profiles;
create policy "users update own profile" on public.profiles
 for update to authenticated using (id=(select auth.uid())) with check (id=(select auth.uid()));

drop policy if exists "members view conversations" on public.conversations;
create policy "members view conversations" on public.conversations
 for select to authenticated using (private.is_conversation_member(id));
drop policy if exists "authenticated create conversations" on public.conversations;
create policy "authenticated create conversations" on public.conversations
 for insert to authenticated with check (created_by=(select auth.uid()));

drop policy if exists "members view membership" on public.conversation_members;
create policy "members view membership" on public.conversation_members
 for select to authenticated
 using (user_id=(select auth.uid()) or private.is_conversation_member(conversation_id));
drop policy if exists "users join own membership" on public.conversation_members;
create policy "users join own membership" on public.conversation_members
 for insert to authenticated with check (user_id=(select auth.uid()));

drop policy if exists "members read messages" on public.messages;
create policy "members read messages" on public.messages
 for select to authenticated using (private.is_conversation_member(conversation_id));
drop policy if exists "members send messages" on public.messages;
create policy "members send messages" on public.messages
 for insert to authenticated
 with check (sender_id=(select auth.uid()) and private.is_conversation_member(conversation_id));

drop policy if exists "conversation members receive call signals" on public.call_signals;
create policy "conversation members receive call signals" on public.call_signals
 for select to authenticated
 using (
  (caller_id=(select auth.uid()) or callee_id=(select auth.uid()))
  and private.is_conversation_member(conversation_id)
 );
drop policy if exists "conversation members send call signals" on public.call_signals;
create policy "conversation members send call signals" on public.call_signals
 for insert to authenticated
 with check (
  caller_id=(select auth.uid())
  and private.is_conversation_member(conversation_id)
  and exists (
   select 1 from public.conversation_members m
   where m.conversation_id=call_signals.conversation_id
     and m.user_id=call_signals.callee_id
  )
 );
drop policy if exists "conversation members clear call signals" on public.call_signals;
create policy "conversation members clear call signals" on public.call_signals
 for delete to authenticated
 using (
  (caller_id=(select auth.uid()) or callee_id=(select auth.uid()))
  and private.is_conversation_member(conversation_id)
 );

-- Explicit least-privilege Data API grants; RLS remains the row-level boundary.
grant select,insert,update on public.profiles to authenticated;
grant select,insert on public.conversations to authenticated;
grant select,insert on public.conversation_members to authenticated;
grant select,insert on public.messages to authenticated;
grant select,insert,delete on public.call_signals to authenticated;
revoke all on public.profiles,public.conversations,public.conversation_members,public.messages,public.call_signals from anon;

do $$
begin
 if not exists(select 1 from pg_publication_tables where pubname='supabase_realtime' and schemaname='public' and tablename='messages') then
  alter publication supabase_realtime add table public.messages;
 end if;
 if not exists(select 1 from pg_publication_tables where pubname='supabase_realtime' and schemaname='public' and tablename='call_signals') then
  alter publication supabase_realtime add table public.call_signals;
 end if;
end;
$$;
