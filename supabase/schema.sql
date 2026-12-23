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
 vicpro_id text unique,
 preferred_language text check (preferred_language is null or preferred_language = any (array['en','sw','fr','es','de','nl','fi']::text[])),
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
returns table(id uuid,display_name text,email text,phone text,vicpro_id text)
language sql stable security definer
set search_path=''
as $$
 select
  p.id,
  p.display_name,
  case when lower(p.email)=lower(btrim(contact_value)) then p.email else null end,
  case when p.phone=btrim(contact_value) then p.phone else null end,
  p.vicpro_id
 from public.profiles p
 where auth.uid() is not null
   and length(btrim(contact_value)) between 3 and 320
   and p.id <> (select auth.uid())
   and (lower(p.email)=lower(btrim(contact_value)) or p.phone=btrim(contact_value) or lower(p.vicpro_id)=lower(btrim(contact_value)))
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
returns table(id uuid,display_name text,email text,phone text,vicpro_id text)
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


-- Human-readable public IDs (for example Victor005), separate from UUIDs.
create sequence if not exists private.vicpro_public_id_seq start with 5;

create or replace function private.assign_vicpro_public_id()
returns trigger
language plpgsql
security definer
set search_path=''
as $$
begin
  if new.vicpro_id is null or btrim(new.vicpro_id) = '' then
    new.vicpro_id := 'Victor' || lpad(nextval('private.vicpro_public_id_seq')::text, 3, '0');
  end if;
  return new;
end;
$$;

update public.profiles
set vicpro_id = 'Victor' || lpad(nextval('private.vicpro_public_id_seq')::text, 3, '0')
where vicpro_id is null;

drop trigger if exists assign_vicpro_public_id_trigger on public.profiles;
create trigger assign_vicpro_public_id_trigger
before insert on public.profiles
for each row execute function private.assign_vicpro_public_id();
revoke all on function private.assign_vicpro_public_id() from public, anon, authenticated;

-- Create a profile automatically when an Auth user is registered.
create or replace function private.create_vicpro_profile_for_auth_user()
returns trigger
language plpgsql
security definer
set search_path=''
as $$
begin
  insert into public.profiles(id,display_name,email,phone)
  values (
    new.id,
    coalesce(nullif(new.raw_user_meta_data->>'display_name',''), split_part(coalesce(new.email,new.phone,'VicPro user'),'@',1)),
    new.email,
    new.phone
  )
  on conflict (id) do nothing;
  return new;
end;
$$;

drop trigger if exists on_auth_user_created_vicpro_profile on auth.users;
create trigger on_auth_user_created_vicpro_profile
after insert on auth.users
for each row execute function private.create_vicpro_profile_for_auth_user();
revoke all on function private.create_vicpro_profile_for_auth_user() from public, anon, authenticated;

-- One private conversation per person for notes and messages to themselves.
create or replace function private.get_or_create_self_conversation()
returns uuid
language plpgsql
security definer
set search_path=''
as $$
declare
  current_user_id uuid;
  found_id uuid;
begin
  current_user_id := auth.uid();
  if current_user_id is null then
    raise exception 'Sign in before opening your personal chat';
  end if;

  select c.id into found_id
  from public.conversations c
  join public.conversation_members m on m.conversation_id=c.id
  where c.created_by=current_user_id
    and c.title='Notes to myself'
    and c.is_group=false
    and m.user_id=current_user_id
    and (select count(*) from public.conversation_members x where x.conversation_id=c.id)=1
  limit 1;

  if found_id is not null then return found_id; end if;

  insert into public.conversations(title,created_by,is_group)
  values('Notes to myself',current_user_id,false)
  returning id into found_id;

  insert into public.conversation_members(conversation_id,user_id)
  values(found_id,current_user_id);

  return found_id;
end;
$$;

create or replace function public.get_or_create_self_conversation()
returns uuid
language sql volatile security invoker
set search_path=''
as $$ select private.get_or_create_self_conversation(); $$;

revoke all on function private.get_or_create_self_conversation() from public, anon;
grant execute on function private.get_or_create_self_conversation() to authenticated;
revoke all on function public.get_or_create_self_conversation() from public, anon;
grant execute on function public.get_or_create_self_conversation() to authenticated;

-- Private attachment metadata; files themselves are held in a private Storage bucket.
create table if not exists public.message_attachments (
  id uuid primary key default gen_random_uuid(),
  message_id uuid not null unique references public.messages(id) on delete cascade,
  conversation_id uuid not null references public.conversations(id) on delete cascade,
  uploaded_by uuid not null references auth.users(id) on delete cascade,
  bucket_id text not null default 'message-attachments',
  object_path text not null unique,
  file_name text not null,
  mime_type text not null,
  file_size bigint not null check (file_size > 0 and file_size <= 52428800),
  created_at timestamptz not null default now()
);
create index if not exists message_attachments_conversation_idx on public.message_attachments(conversation_id,created_at);
create index if not exists message_attachments_uploaded_by_idx on public.message_attachments(uploaded_by);
alter table public.message_attachments enable row level security;

drop policy if exists "members view message attachments" on public.message_attachments;
create policy "members view message attachments" on public.message_attachments
 for select to authenticated using (private.is_conversation_member(conversation_id));
drop policy if exists "members attach files" on public.message_attachments;
create policy "members attach files" on public.message_attachments
 for insert to authenticated with check (
   uploaded_by=(select auth.uid())
   and private.is_conversation_member(conversation_id)
   and exists(select 1 from public.messages m where m.id=message_id and m.conversation_id=message_attachments.conversation_id and m.sender_id=(select auth.uid()))
 );
drop policy if exists "owners remove own message attachments" on public.message_attachments;
create policy "owners remove own message attachments" on public.message_attachments
 for delete to authenticated using (uploaded_by=(select auth.uid()));
grant select,insert,delete on public.message_attachments to authenticated;
revoke all on public.message_attachments from public,anon;

insert into storage.buckets(id,name,public,file_size_limit,allowed_mime_types)
values (
 'message-attachments',
 'message-attachments',
 false,
 52428800,
 array[
 'application/pdf','application/msword','application/vnd.openxmlformats-officedocument.wordprocessingml.document',
 'application/vnd.ms-excel','application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
 'application/vnd.ms-powerpoint','application/vnd.openxmlformats-officedocument.presentationml.presentation',
 'text/plain','text/csv','application/rtf',
 'image/jpeg','image/png','image/gif','image/webp','image/heic',
 'audio/mpeg','audio/wav','audio/ogg','audio/mp4',
 'video/mp4','video/webm','application/zip'
 ]::text[]
)
on conflict(id) do update set public=false,file_size_limit=26214400,allowed_mime_types=excluded.allowed_mime_types;

drop policy if exists "message authors upload their VicPro attachments" on storage.objects;
drop policy if exists "conversation members upload VicPro attachments" on storage.objects;
create policy "message authors upload their VicPro attachments" on storage.objects
 for insert to authenticated
 with check (
  bucket_id='message-attachments'
  and (storage.foldername(name))[1] ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
  and (storage.foldername(name))[2] ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
  and exists (
   select 1 from public.messages m
   where m.id=((storage.foldername(name))[2])::uuid
     and m.conversation_id=((storage.foldername(name))[1])::uuid
     and m.sender_id=(select auth.uid())
  )
 );

drop policy if exists "conversation members read VicPro attachments" on storage.objects;
create policy "conversation members read VicPro attachments" on storage.objects
 for select to authenticated
 using (
  bucket_id='message-attachments'
  and (storage.foldername(name))[1] ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
  and private.is_conversation_member(((storage.foldername(name))[1])::uuid)
 );

drop policy if exists "authors delete their own VicPro attachments" on storage.objects;
drop policy if exists "conversation members delete VicPro attachments" on storage.objects;
create policy "authors delete their own VicPro attachments" on storage.objects
 for delete to authenticated
 using (
  bucket_id='message-attachments'
  and exists (
   select 1 from public.message_attachments a
   where a.object_path=storage.objects.name
     and a.uploaded_by=(select auth.uid())
  )
 );

-- Heartbeat data is writable only by its owner. Availability is queried through a
-- narrow RPC, not by granting the whole presence table to other users.
create table if not exists public.user_presence (
 user_id uuid primary key references auth.users(id) on delete cascade,
 last_seen_at timestamptz not null default now()
);
create index if not exists user_presence_last_seen_idx on public.user_presence(last_seen_at);
alter table public.user_presence enable row level security;

drop policy if exists "users update own presence" on public.user_presence;
create policy "users update own presence" on public.user_presence
 for insert to authenticated with check (user_id=(select auth.uid()));
drop policy if exists "users refresh own presence" on public.user_presence;
create policy "users refresh own presence" on public.user_presence
 for update to authenticated using (user_id=(select auth.uid())) with check (user_id=(select auth.uid()));
grant insert,update on public.user_presence to authenticated;
revoke all on public.user_presence from public,anon;
drop policy if exists "users read own presence" on public.user_presence;
create policy "users read own presence" on public.user_presence
 for select to authenticated using (user_id=(select auth.uid()));
grant select on public.user_presence to authenticated;

create or replace function private.is_user_reachable(target_user_id uuid)
returns boolean
language sql stable security definer
set search_path=''
as $$
 select auth.uid() is not null
    and target_user_id is not null
    and target_user_id <> (select auth.uid())
    and exists (
      select 1 from public.user_presence p
      where p.user_id=target_user_id
        and p.last_seen_at > now() - interval '60 seconds'
    );
$$;

create or replace function public.is_user_reachable(target_user_id uuid)
returns boolean
language sql stable security invoker
set search_path=''
as $$ select private.is_user_reachable(target_user_id); $$;

revoke all on function private.is_user_reachable(uuid) from public,anon;
grant execute on function private.is_user_reachable(uuid) to authenticated;
revoke all on function public.is_user_reachable(uuid) from public,anon;
grant execute on function public.is_user_reachable(uuid) to authenticated;

create index if not exists call_signals_caller_id_idx on public.call_signals(caller_id);
create index if not exists call_signals_conversation_id_idx on public.call_signals(conversation_id);
create index if not exists conversation_members_user_id_idx on public.conversation_members(user_id);
create index if not exists conversations_created_by_idx on public.conversations(created_by);
create index if not exists messages_sender_id_idx on public.messages(sender_id);

do $$
begin
 if not exists(select 1 from pg_publication_tables where pubname='supabase_realtime' and schemaname='public' and tablename='conversation_members') then
  alter publication supabase_realtime add table public.conversation_members;
 end if;
end;
$$;


-- Attachment metadata is replicated so recipients can refresh the message once
-- the private object has finished uploading.
do $$
begin
 if not exists(select 1 from pg_publication_tables where pubname='supabase_realtime' and schemaname='public' and tablename='message_attachments') then
  alter publication supabase_realtime add table public.message_attachments;
 end if;
end;
$$;


-- Message actions and direct-conversation peer lookup.
-- Message forwarding and per-user message deletion.
alter table public.messages
  add column if not exists forwarded_from_message_id uuid
  references public.messages(id) on delete set null;

create table if not exists public.message_user_deletions (
  message_id uuid not null references public.messages(id) on delete cascade,
  conversation_id uuid not null references public.conversations(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  deleted_at timestamptz not null default now(),
  primary key (message_id, user_id)
);

create index if not exists message_user_deletions_user_conversation_idx
  on public.message_user_deletions (user_id, conversation_id, deleted_at desc);

alter table public.message_user_deletions enable row level security;
drop policy if exists "users view their own hidden messages" on public.message_user_deletions;
create policy "users view their own hidden messages"
  on public.message_user_deletions for select to authenticated
  using (user_id = (select auth.uid()) and private.is_conversation_member(conversation_id));
drop policy if exists "users hide messages for themselves" on public.message_user_deletions;
create policy "users hide messages for themselves"
  on public.message_user_deletions for insert to authenticated
  with check (
    user_id = (select auth.uid())
    and private.is_conversation_member(conversation_id)
    and exists (
      select 1 from public.messages m
      where m.id = message_id and m.conversation_id = message_user_deletions.conversation_id
    )
  );
drop policy if exists "users restore their hidden messages" on public.message_user_deletions;
create policy "users restore their hidden messages"
  on public.message_user_deletions for delete to authenticated
  using (user_id = (select auth.uid()) and private.is_conversation_member(conversation_id));
grant select, insert, delete on public.message_user_deletions to authenticated;

-- Return peer details only to members of the requested direct conversations.
create or replace function private.list_conversation_peer_profiles(target_conversation_ids uuid[])
returns table (
  conversation_id uuid,
  id uuid,
  display_name text,
  email text,
  phone text,
  avatar_url text,
  vicpro_id text
)
language sql
stable
security definer
set search_path = ''
as $function$
  select c.id, p.id, p.display_name, p.email, p.phone, p.avatar_url, p.vicpro_id
  from public.conversations c
  join public.conversation_members mine
    on mine.conversation_id = c.id and mine.user_id = (select auth.uid())
  join public.conversation_members peer
    on peer.conversation_id = c.id and peer.user_id <> (select auth.uid())
  join public.profiles p on p.id = peer.user_id
  where (select auth.uid()) is not null
    and c.is_group = false
    and target_conversation_ids is not null
    and cardinality(target_conversation_ids) <= 200
    and c.id = any(target_conversation_ids)
  order by c.id;
$function$;
revoke all on function private.list_conversation_peer_profiles(uuid[]) from public, anon;
grant execute on function private.list_conversation_peer_profiles(uuid[]) to authenticated;

create or replace function public.list_conversation_peer_profiles(target_conversation_ids uuid[])
returns table (
  conversation_id uuid,
  id uuid,
  display_name text,
  email text,
  phone text,
  avatar_url text,
  vicpro_id text
)
language sql
stable
set search_path = ''
as $function$
  select * from private.list_conversation_peer_profiles(target_conversation_ids);
$function$;
revoke all on function public.list_conversation_peer_profiles(uuid[]) from public, anon;
grant execute on function public.list_conversation_peer_profiles(uuid[]) to authenticated;

-- Phone-number consent for saved contacts.
-- Store whether the user explicitly chose to include a contact's phone number.
alter table public.saved_contacts
  add column if not exists include_phone boolean not null default false;

create or replace function private.list_saved_contacts()
returns table (
  id uuid,
  display_name text,
  email text,
  phone text,
  avatar_url text,
  vicpro_id text,
  created_at timestamptz
)
language sql
stable
security definer
set search_path = ''
as $function$
  select
    p.id,
    p.display_name,
    p.email,
    case when s.include_phone then p.phone else null end,
    p.avatar_url,
    p.vicpro_id,
    s.created_at
  from public.saved_contacts s
  join public.profiles p on p.id = s.contact_user_id
  where s.owner_id = (select auth.uid())
    and (select auth.uid()) is not null
  order by lower(p.display_name), s.created_at desc;
$function$;
revoke all on function private.list_saved_contacts() from public, anon;
grant execute on function private.list_saved_contacts() to authenticated;
