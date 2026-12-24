
-- Contact info, privacy-aware last seen, and direct-contact block/report support.

create table if not exists public.user_blocks (
  blocker_id uuid not null references auth.users(id) on delete cascade,
  blocked_user_id uuid not null references auth.users(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (blocker_id, blocked_user_id),
  constraint user_blocks_not_self check (blocker_id <> blocked_user_id)
);
create index if not exists user_blocks_blocked_user_idx on public.user_blocks(blocked_user_id);

alter table public.user_blocks enable row level security;
revoke all on public.user_blocks from public, anon, authenticated;
grant select, insert, delete on public.user_blocks to authenticated;
drop policy if exists "users view their own blocks" on public.user_blocks;
create policy "users view their own blocks"
  on public.user_blocks for select to authenticated
  using (blocker_id = (select auth.uid()));
drop policy if exists "users block direct conversation peers" on public.user_blocks;
create policy "users block direct conversation peers"
  on public.user_blocks for insert to authenticated
  with check (
    blocker_id = (select auth.uid())
    and blocked_user_id <> (select auth.uid())
    and exists (
      select 1
      from public.conversations c
      join public.conversation_members me
        on me.conversation_id = c.id and me.user_id = (select auth.uid())
      join public.conversation_members peer
        on peer.conversation_id = c.id and peer.user_id = blocked_user_id
      where c.is_group = false
    )
  );
drop policy if exists "users unblock their own contacts" on public.user_blocks;
create policy "users unblock their own contacts"
  on public.user_blocks for delete to authenticated
  using (blocker_id = (select auth.uid()));

create table if not exists public.user_reports (
  id uuid primary key default gen_random_uuid(),
  reporter_id uuid not null references auth.users(id) on delete cascade,
  reported_user_id uuid not null references auth.users(id) on delete cascade,
  reason text not null check (length(btrim(reason)) between 3 and 500),
  created_at timestamptz not null default now(),
  constraint user_reports_not_self check (reporter_id <> reported_user_id)
);
create index if not exists user_reports_reporter_created_idx on public.user_reports(reporter_id, created_at desc);
alter table public.user_reports enable row level security;
revoke all on public.user_reports from public, anon, authenticated;
grant select on public.user_reports to authenticated;
drop policy if exists "users view their own contact reports" on public.user_reports;
create policy "users view their own contact reports"
  on public.user_reports for select to authenticated
  using (reporter_id = (select auth.uid()));

create or replace function private.is_direct_conversation_blocked(target_conversation_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $function$
  select exists (
    select 1
    from public.conversations c
    join public.conversation_members mine
      on mine.conversation_id = c.id and mine.user_id = (select auth.uid())
    join public.conversation_members peer
      on peer.conversation_id = c.id and peer.user_id <> (select auth.uid())
    join public.user_blocks b
      on (b.blocker_id = mine.user_id and b.blocked_user_id = peer.user_id)
      or (b.blocker_id = peer.user_id and b.blocked_user_id = mine.user_id)
    where c.id = target_conversation_id
      and c.is_group = false
      and (select auth.uid()) is not null
  );
$function$;
revoke all on function private.is_direct_conversation_blocked(uuid) from public, anon;
grant execute on function private.is_direct_conversation_blocked(uuid) to authenticated;

drop policy if exists "members read messages" on public.messages;
create policy "members read messages"
  on public.messages for select to authenticated
  using (
    private.is_conversation_member(conversation_id)
    and ((expires_at is null) or (expires_at > now()))
    and not private.is_direct_conversation_blocked(conversation_id)
  );

drop policy if exists "members send messages" on public.messages;
create policy "members send messages"
  on public.messages for insert to authenticated
  with check (
    sender_id = (select auth.uid())
    and private.is_conversation_member(conversation_id)
    and not private.is_direct_conversation_blocked(conversation_id)
  );

create or replace function public.get_conversation_contact_info(target_conversation_id uuid)
returns table (
  id uuid,
  display_name text,
  email text,
  phone text,
  avatar_url text,
  vicpro_id text,
  about text,
  profile_visibility text,
  last_seen_at timestamptz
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
    p.phone,
    p.avatar_url,
    p.vicpro_id,
    case
      when coalesce(p.profile_visibility, 'contacts') = 'public'
        or (
          coalesce(p.profile_visibility, 'contacts') = 'contacts'
          and exists (
            select 1 from public.saved_contacts sc
            where sc.owner_id = (select auth.uid())
              and sc.contact_user_id = p.id
          )
        )
      then p.about
      else null
    end,
    coalesce(p.profile_visibility, 'contacts'),
    case
      when coalesce(p.profile_visibility, 'contacts') = 'public'
        or (
          coalesce(p.profile_visibility, 'contacts') = 'contacts'
          and exists (
            select 1 from public.saved_contacts sc
            where sc.owner_id = (select auth.uid())
              and sc.contact_user_id = p.id
          )
        )
      then up.last_seen_at
      else null
    end
  from public.conversations c
  join public.conversation_members mine
    on mine.conversation_id = c.id and mine.user_id = (select auth.uid())
  join public.conversation_members peer
    on peer.conversation_id = c.id and peer.user_id <> (select auth.uid())
  join public.profiles p on p.id = peer.user_id
  left join public.user_presence up on up.user_id = p.id
  where (select auth.uid()) is not null
    and c.id = target_conversation_id
    and c.is_group = false
  limit 1;
$function$;
revoke all on function public.get_conversation_contact_info(uuid) from public, anon;
grant execute on function public.get_conversation_contact_info(uuid) to authenticated;

create or replace function public.report_user(target_user_id uuid, report_reason text)
returns uuid
language plpgsql
security definer
set search_path = ''
as $function$
declare
  report_id uuid;
begin
  if (select auth.uid()) is null then
    raise exception 'You must be signed in to report a contact';
  end if;
  if target_user_id is null or target_user_id = (select auth.uid()) then
    raise exception 'Choose a valid contact to report';
  end if;
  if length(btrim(coalesce(report_reason, ''))) < 3
     or length(btrim(coalesce(report_reason, ''))) > 500 then
    raise exception 'Enter a report reason between 3 and 500 characters';
  end if;
  if not exists (
    select 1
    from public.conversations c
    join public.conversation_members mine
      on mine.conversation_id = c.id and mine.user_id = (select auth.uid())
    join public.conversation_members peer
      on peer.conversation_id = c.id and peer.user_id = target_user_id
    where c.is_group = false
  ) then
    raise exception 'You can report only someone in a direct conversation with you';
  end if;
  insert into public.user_reports(reporter_id, reported_user_id, reason)
  values ((select auth.uid()), target_user_id, btrim(report_reason))
  returning id into report_id;
  return report_id;
end;
$function$;
revoke all on function public.report_user(uuid, text) from public, anon;
grant execute on function public.report_user(uuid, text) to authenticated;
