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
