
-- VicPro Phone group administration, posts, reports and per-conversation notification settings.
-- Existing group rows created by the earlier RPC were missing is_group=true and used the
-- historic "Group: ..." title. Correct those rows without touching direct conversations.
update public.conversations c
set is_group = true
where c.is_group = false
  and c.title like 'Group:%'
  and (select count(*) from public.conversation_members m where m.conversation_id = c.id) > 1;

alter table public.messages
  add column if not exists message_type text not null default 'message'
  check (message_type in ('message','post','comment'));

create table if not exists public.conversation_blocked_members (
  conversation_id uuid not null references public.conversations(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  blocked_by uuid not null references auth.users(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (conversation_id,user_id)
);
alter table public.conversation_blocked_members enable row level security;
drop policy if exists "group members can view blocked members" on public.conversation_blocked_members;
create policy "group members can view blocked members"
on public.conversation_blocked_members for select to authenticated
using (private.is_conversation_member(conversation_id));
revoke all on public.conversation_blocked_members from anon, authenticated;
grant select on public.conversation_blocked_members to authenticated;

create table if not exists public.conversation_notification_settings (
  conversation_id uuid not null references public.conversations(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  muted boolean not null default false,
  updated_at timestamptz not null default now(),
  primary key (conversation_id,user_id)
);
alter table public.conversation_notification_settings enable row level security;
drop policy if exists "users read their conversation notification settings" on public.conversation_notification_settings;
create policy "users read their conversation notification settings"
on public.conversation_notification_settings for select to authenticated
using (user_id = (select auth.uid()) and private.is_conversation_member(conversation_id));
drop policy if exists "users create their conversation notification settings" on public.conversation_notification_settings;
create policy "users create their conversation notification settings"
on public.conversation_notification_settings for insert to authenticated
with check (user_id = (select auth.uid()) and private.is_conversation_member(conversation_id));
drop policy if exists "users update their conversation notification settings" on public.conversation_notification_settings;
create policy "users update their conversation notification settings"
on public.conversation_notification_settings for update to authenticated
using (user_id = (select auth.uid()) and private.is_conversation_member(conversation_id))
with check (user_id = (select auth.uid()) and private.is_conversation_member(conversation_id));
grant select, insert, update on public.conversation_notification_settings to authenticated;
revoke all on public.conversation_notification_settings from anon;

create table if not exists public.conversation_reports (
  id uuid primary key default gen_random_uuid(),
  conversation_id uuid not null references public.conversations(id) on delete cascade,
  reporter_id uuid not null references auth.users(id) on delete cascade,
  reported_user_id uuid references auth.users(id) on delete set null,
  reason text not null check (length(btrim(reason)) between 3 and 500),
  created_at timestamptz not null default now(),
  status text not null default 'open' check (status in ('open','reviewing','closed'))
);
create index if not exists conversation_reports_created_at_idx on public.conversation_reports(created_at desc);
alter table public.conversation_reports enable row level security;
drop policy if exists "reporters can view their submitted reports" on public.conversation_reports;
create policy "reporters can view their submitted reports"
on public.conversation_reports for select to authenticated
using (reporter_id = (select auth.uid()));
revoke all on public.conversation_reports from anon, authenticated;
grant select on public.conversation_reports to authenticated;

-- Internal group creation and administration functions use SECURITY DEFINER only in
-- the unexposed private schema. Public RPC wrappers below are SECURITY INVOKER.
create or replace function private.create_group_conversation(participant_ids uuid[], group_title text default null)
returns uuid
language plpgsql
security definer
set search_path = ''
as $function$
declare
  current_user_id uuid := auth.uid();
  clean_participants uuid[];
  new_conversation_id uuid;
  clean_title text := left(btrim(coalesce(group_title,'')),120);
begin
  if current_user_id is null then
    raise exception 'You must sign in to create a group';
  end if;
  if participant_ids is null or cardinality(participant_ids) < 1 or cardinality(participant_ids) > 7 then
    raise exception 'Select between one and seven other contacts';
  end if;
  select array_agg(distinct candidate)
    into clean_participants
  from unnest(participant_ids) as candidate
  where candidate is not null
    and candidate <> current_user_id
    and exists (select 1 from public.profiles p where p.id = candidate);
  if clean_participants is null or cardinality(clean_participants) < 1 then
    raise exception 'Select at least one registered VicPro contact';
  end if;
  if cardinality(clean_participants) > 7 then
    raise exception 'A group can contain up to eight people including you';
  end if;
  insert into public.conversations(title,created_by,is_group)
  values(coalesce(nullif(clean_title,''),'VicPro group'),current_user_id,true)
  returning id into new_conversation_id;
  insert into public.conversation_members(conversation_id,user_id)
  values(new_conversation_id,current_user_id);
  insert into public.conversation_members(conversation_id,user_id)
  select new_conversation_id,member_id from unnest(clean_participants) as member_id;
  return new_conversation_id;
end;
$function$;

create or replace function private.rename_group_conversation(target_conversation_id uuid,new_title text)
returns void
language plpgsql
security definer
set search_path = ''
as $function$
begin
  if auth.uid() is null then raise exception 'Sign in to manage this group'; end if;
  if not exists (
    select 1 from public.conversations c
    where c.id=target_conversation_id and c.is_group=true and c.created_by=auth.uid()
  ) then raise exception 'Only the group administrator can rename this group'; end if;
  if length(btrim(coalesce(new_title,''))) < 1 or length(btrim(new_title)) > 120 then
    raise exception 'Enter a group name between 1 and 120 characters';
  end if;
  update public.conversations set title=btrim(new_title),updated_at=now()
  where id=target_conversation_id and is_group=true;
end;
$function$;

create or replace function private.delete_group_conversation(target_conversation_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $function$
begin
  if auth.uid() is null then raise exception 'Sign in to manage this group'; end if;
  if not exists (
    select 1 from public.conversations c
    where c.id=target_conversation_id and c.is_group=true and c.created_by=auth.uid()
  ) then raise exception 'Only the group administrator can delete this group'; end if;
  delete from public.conversations where id=target_conversation_id and is_group=true;
end;
$function$;

create or replace function private.add_group_members(target_conversation_id uuid,member_ids uuid[])
returns integer
language plpgsql
security definer
set search_path = ''
as $function$
declare
  current_user_id uuid := auth.uid();
  new_ids uuid[];
  existing_count integer;
  inserted_count integer;
begin
  if current_user_id is null then raise exception 'Sign in to manage group members'; end if;
  if not exists (select 1 from public.conversations c where c.id=target_conversation_id and c.is_group=true and c.created_by=current_user_id) then
    raise exception 'Only the group administrator can add members';
  end if;
  if member_ids is null or cardinality(member_ids)=0 then raise exception 'Select at least one contact'; end if;
  select array_agg(distinct candidate) into new_ids
  from unnest(member_ids) as candidate
  where candidate is not null and candidate<>current_user_id
    and exists(select 1 from public.profiles p where p.id=candidate)
    and not exists(select 1 from public.conversation_members m where m.conversation_id=target_conversation_id and m.user_id=candidate)
    and not exists(select 1 from public.conversation_blocked_members b where b.conversation_id=target_conversation_id and b.user_id=candidate);
  if new_ids is null then
    raise exception 'No eligible new contacts were selected. A blocked member cannot be added again.';
  end if;
  select count(*) into existing_count from public.conversation_members where conversation_id=target_conversation_id;
  if existing_count + cardinality(new_ids) > 8 then
    raise exception 'This group can contain up to eight people including the administrator';
  end if;
  insert into public.conversation_members(conversation_id,user_id)
  select target_conversation_id,member_id from unnest(new_ids) as member_id
  on conflict do nothing;
  get diagnostics inserted_count = row_count;
  return inserted_count;
end;
$function$;

create or replace function private.remove_group_members(target_conversation_id uuid,member_ids uuid[] default null,remove_all boolean default false)
returns integer
language plpgsql
security definer
set search_path = ''
as $function$
declare
  current_user_id uuid := auth.uid();
  removed_count integer;
begin
  if current_user_id is null then raise exception 'Sign in to manage group members'; end if;
  if not exists (select 1 from public.conversations c where c.id=target_conversation_id and c.is_group=true and c.created_by=current_user_id) then
    raise exception 'Only the group administrator can remove members';
  end if;
  if not remove_all and (member_ids is null or cardinality(member_ids)=0) then raise exception 'Select members to delete'; end if;
  delete from public.conversation_members m
  where m.conversation_id=target_conversation_id
    and m.user_id<>current_user_id
    and (remove_all or m.user_id=any(member_ids));
  get diagnostics removed_count = row_count;
  return removed_count;
end;
$function$;

create or replace function private.block_group_members(target_conversation_id uuid,member_ids uuid[] default null,block_all boolean default false)
returns integer
language plpgsql
security definer
set search_path = ''
as $function$
declare
  current_user_id uuid := auth.uid();
  blocked_count integer;
begin
  if current_user_id is null then raise exception 'Sign in to manage group members'; end if;
  if not exists (select 1 from public.conversations c where c.id=target_conversation_id and c.is_group=true and c.created_by=current_user_id) then
    raise exception 'Only the group administrator can block group members';
  end if;
  if not block_all and (member_ids is null or cardinality(member_ids)=0) then raise exception 'Select members to block'; end if;
  insert into public.conversation_blocked_members(conversation_id,user_id,blocked_by)
  select m.conversation_id,m.user_id,current_user_id
  from public.conversation_members m
  where m.conversation_id=target_conversation_id and m.user_id<>current_user_id
    and (block_all or m.user_id=any(member_ids))
  on conflict(conversation_id,user_id) do nothing;
  delete from public.conversation_members m
  where m.conversation_id=target_conversation_id and m.user_id<>current_user_id
    and (block_all or m.user_id=any(member_ids));
  get diagnostics blocked_count = row_count;
  return blocked_count;
end;
$function$;

create or replace function private.list_group_member_profiles(target_conversation_id uuid)
returns table(id uuid,display_name text,email text,phone text,avatar_url text,vicpro_id text,is_admin boolean,joined_at timestamptz)
language plpgsql
stable
security definer
set search_path = ''
as $function$
begin
  if auth.uid() is null or not private.is_conversation_member(target_conversation_id) then
    raise exception 'Only current group members can view the member list';
  end if;
  if not exists(select 1 from public.conversations c where c.id=target_conversation_id and c.is_group=true) then
    raise exception 'This conversation is not a group';
  end if;
  return query
  select p.id,p.display_name,p.email,p.phone,p.avatar_url,p.vicpro_id,
         (p.id=c.created_by),m.joined_at
  from public.conversations c
  join public.conversation_members m on m.conversation_id=c.id
  join public.profiles p on p.id=m.user_id
  where c.id=target_conversation_id
  order by (p.id=c.created_by) desc,p.display_name;
end;
$function$;

create or replace function private.report_group_content(target_conversation_id uuid,reported_member_id uuid,report_reason text)
returns uuid
language plpgsql
security definer
set search_path = ''
as $function$
declare report_id uuid;
begin
  if auth.uid() is null or not private.is_conversation_member(target_conversation_id) then
    raise exception 'Only group members can submit a report';
  end if;
  if not exists(select 1 from public.conversations c where c.id=target_conversation_id and c.is_group=true) then
    raise exception 'This conversation is not a group';
  end if;
  if reported_member_id is not null and not exists(
    select 1 from public.conversation_members m where m.conversation_id=target_conversation_id and m.user_id=reported_member_id
  ) then raise exception 'The selected person is not a current group member'; end if;
  if length(btrim(coalesce(report_reason,'')))<3 or length(btrim(report_reason))>500 then
    raise exception 'Enter a report reason between 3 and 500 characters';
  end if;
  insert into public.conversation_reports(conversation_id,reporter_id,reported_user_id,reason)
  values(target_conversation_id,auth.uid(),reported_member_id,btrim(report_reason))
  returning id into report_id;
  return report_id;
end;
$function$;

-- Invoker wrappers expose only the narrowly-scoped operations above.
create or replace function public.create_group_conversation(participant_ids uuid[],group_title text default null)
returns uuid language sql volatile security invoker set search_path=''
as $function$ select private.create_group_conversation(participant_ids,group_title); $function$;
create or replace function public.rename_group_conversation(target_conversation_id uuid,new_title text)
returns void language sql volatile security invoker set search_path=''
as $function$ select private.rename_group_conversation(target_conversation_id,new_title); $function$;
create or replace function public.delete_group_conversation(target_conversation_id uuid)
returns void language sql volatile security invoker set search_path=''
as $function$ select private.delete_group_conversation(target_conversation_id); $function$;
create or replace function public.add_group_members(target_conversation_id uuid,member_ids uuid[])
returns integer language sql volatile security invoker set search_path=''
as $function$ select private.add_group_members(target_conversation_id,member_ids); $function$;
create or replace function public.remove_group_members(target_conversation_id uuid,member_ids uuid[] default null,remove_all boolean default false)
returns integer language sql volatile security invoker set search_path=''
as $function$ select private.remove_group_members(target_conversation_id,member_ids,remove_all); $function$;
create or replace function public.block_group_members(target_conversation_id uuid,member_ids uuid[] default null,block_all boolean default false)
returns integer language sql volatile security invoker set search_path=''
as $function$ select private.block_group_members(target_conversation_id,member_ids,block_all); $function$;
create or replace function public.list_group_member_profiles(target_conversation_id uuid)
returns table(id uuid,display_name text,email text,phone text,avatar_url text,vicpro_id text,is_admin boolean,joined_at timestamptz)
language sql stable security invoker set search_path=''
as $function$ select * from private.list_group_member_profiles(target_conversation_id); $function$;
create or replace function public.report_group_content(target_conversation_id uuid,reported_member_id uuid default null,report_reason text default 'Reported from VicPro Phone')
returns uuid language sql volatile security invoker set search_path=''
as $function$ select private.report_group_content(target_conversation_id,reported_member_id,report_reason); $function$;

grant usage on schema private to authenticated;
revoke all on function private.create_group_conversation(uuid[],text) from public,anon;
revoke all on function private.rename_group_conversation(uuid,text) from public,anon;
revoke all on function private.delete_group_conversation(uuid) from public,anon;
revoke all on function private.add_group_members(uuid,uuid[]) from public,anon;
revoke all on function private.remove_group_members(uuid,uuid[],boolean) from public,anon;
revoke all on function private.block_group_members(uuid,uuid[],boolean) from public,anon;
revoke all on function private.list_group_member_profiles(uuid) from public,anon;
revoke all on function private.report_group_content(uuid,uuid,text) from public,anon;
grant execute on function private.create_group_conversation(uuid[],text) to authenticated;
grant execute on function private.rename_group_conversation(uuid,text) to authenticated;
grant execute on function private.delete_group_conversation(uuid) to authenticated;
grant execute on function private.add_group_members(uuid,uuid[]) to authenticated;
grant execute on function private.remove_group_members(uuid,uuid[],boolean) to authenticated;
grant execute on function private.block_group_members(uuid,uuid[],boolean) to authenticated;
grant execute on function private.list_group_member_profiles(uuid) to authenticated;
grant execute on function private.report_group_content(uuid,uuid,text) to authenticated;

revoke all on function public.create_group_conversation(uuid[],text) from public,anon;
revoke all on function public.rename_group_conversation(uuid,text) from public,anon;
revoke all on function public.delete_group_conversation(uuid) from public,anon;
revoke all on function public.add_group_members(uuid,uuid[]) from public,anon;
revoke all on function public.remove_group_members(uuid,uuid[],boolean) from public,anon;
revoke all on function public.block_group_members(uuid,uuid[],boolean) from public,anon;
revoke all on function public.list_group_member_profiles(uuid) from public,anon;
revoke all on function public.report_group_content(uuid,uuid,text) from public,anon;
grant execute on function public.create_group_conversation(uuid[],text) to authenticated;
grant execute on function public.rename_group_conversation(uuid,text) to authenticated;
grant execute on function public.delete_group_conversation(uuid) to authenticated;
grant execute on function public.add_group_members(uuid,uuid[]) to authenticated;
grant execute on function public.remove_group_members(uuid,uuid[],boolean) to authenticated;
grant execute on function public.block_group_members(uuid,uuid[],boolean) to authenticated;
grant execute on function public.list_group_member_profiles(uuid) to authenticated;
grant execute on function public.report_group_content(uuid,uuid,text) to authenticated;
