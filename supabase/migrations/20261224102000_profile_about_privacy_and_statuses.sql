alter table public.profiles
  add column if not exists about text,
  add column if not exists profile_visibility text not null default 'contacts';

do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conname='profiles_profile_visibility_check'
      and conrelid='public.profiles'::regclass
  ) then
    alter table public.profiles
      add constraint profiles_profile_visibility_check
      check (profile_visibility in ('public','contacts','private'));
  end if;
end $$;

create table if not exists public.user_statuses (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users(id) on delete cascade,
  status_type text not null check (status_type in ('text','image','video')),
  text_content text,
  media_path text,
  media_mime_type text,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null,
  constraint user_statuses_content_check check (
    (status_type='text' and nullif(btrim(text_content),'') is not null and media_path is null)
    or (status_type in ('image','video') and media_path is not null)
  ),
  constraint user_statuses_expiry_check check (expires_at > created_at)
);
create index if not exists user_statuses_owner_recent_idx on public.user_statuses(owner_id, created_at desc);
create index if not exists user_statuses_expiry_idx on public.user_statuses(expires_at);

create table if not exists public.user_status_audience (
  status_id uuid not null references public.user_statuses(id) on delete cascade,
  owner_id uuid not null references auth.users(id) on delete cascade,
  viewer_id uuid not null references auth.users(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key(status_id, viewer_id),
  constraint user_status_audience_not_self check (owner_id <> viewer_id)
);
create index if not exists user_status_audience_viewer_idx on public.user_status_audience(viewer_id, status_id);

alter table public.user_statuses enable row level security;
alter table public.user_status_audience enable row level security;

drop policy if exists "status owners and selected viewers read active statuses" on public.user_statuses;
create policy "status owners and selected viewers read active statuses"
on public.user_statuses for select to authenticated
using (owner_id = (select auth.uid()) or (expires_at > now() and exists (
  select 1 from public.user_status_audience a
  where a.status_id = user_statuses.id and a.viewer_id = (select auth.uid())
)));

drop policy if exists "users publish their own statuses" on public.user_statuses;
create policy "users publish their own statuses"
on public.user_statuses for insert to authenticated
with check (owner_id = (select auth.uid()));

drop policy if exists "users update their own statuses" on public.user_statuses;
create policy "users update their own statuses"
on public.user_statuses for update to authenticated
using (owner_id = (select auth.uid())) with check (owner_id = (select auth.uid()));

drop policy if exists "users delete their own statuses" on public.user_statuses;
create policy "users delete their own statuses"
on public.user_statuses for delete to authenticated
using (owner_id = (select auth.uid()));

drop policy if exists "status owners and viewers read audience rows" on public.user_status_audience;
create policy "status owners and viewers read audience rows"
on public.user_status_audience for select to authenticated
using (owner_id = (select auth.uid()) or viewer_id = (select auth.uid()));

drop policy if exists "status owners manage audience rows" on public.user_status_audience;
create policy "status owners manage audience rows"
on public.user_status_audience for all to authenticated
using (owner_id = (select auth.uid()))
with check (owner_id = (select auth.uid()) and exists (
  select 1 from public.user_statuses s
  where s.id = status_id and s.owner_id = (select auth.uid())
));

create or replace function private.can_view_vicpro_profile_media(target_user_id uuid)
returns boolean language sql stable security definer set search_path=''
as $$
  select auth.uid() is not null and exists (
    select 1 from public.profiles p
    where p.id=target_user_id
      and (p.id=(select auth.uid()) or p.profile_visibility='public'
        or (p.profile_visibility='contacts' and exists (
          select 1 from public.saved_contacts sc
          where sc.owner_id=(select auth.uid()) and sc.contact_user_id=p.id
        )))
  );
$$;
revoke all on function private.can_view_vicpro_profile_media(uuid) from public, anon;
grant execute on function private.can_view_vicpro_profile_media(uuid) to authenticated;

insert into storage.buckets (id,name,public,file_size_limit,allowed_mime_types)
values
 ('profile-avatars','profile-avatars',false,5242880,array['image/jpeg','image/png','image/webp','image/gif']),
 ('status-media','status-media',false,52428800,array['image/jpeg','image/png','image/webp','image/gif','video/mp4','video/webm','video/quicktime'])
on conflict (id) do update set public=false,file_size_limit=excluded.file_size_limit,allowed_mime_types=excluded.allowed_mime_types;

drop policy if exists "users upload own VicPro avatars" on storage.objects;
create policy "users upload own VicPro avatars" on storage.objects for insert to authenticated
with check (bucket_id='profile-avatars' and (storage.foldername(name))[1]=(select auth.uid())::text);

drop policy if exists "users update own VicPro avatars" on storage.objects;
create policy "users update own VicPro avatars" on storage.objects for update to authenticated
using (bucket_id='profile-avatars' and (storage.foldername(name))[1]=(select auth.uid())::text)
with check (bucket_id='profile-avatars' and (storage.foldername(name))[1]=(select auth.uid())::text);

drop policy if exists "authorized viewers read VicPro avatars" on storage.objects;
create policy "authorized viewers read VicPro avatars" on storage.objects for select to authenticated
using (bucket_id='profile-avatars' and (storage.foldername(name))[1] ~* '^[0-9a-f-]{36}$'
  and private.can_view_vicpro_profile_media(((storage.foldername(name))[1])::uuid));

drop policy if exists "users delete own VicPro avatars" on storage.objects;
create policy "users delete own VicPro avatars" on storage.objects for delete to authenticated
using (bucket_id='profile-avatars' and (storage.foldername(name))[1]=(select auth.uid())::text);

drop policy if exists "users upload own VicPro statuses" on storage.objects;
create policy "users upload own VicPro statuses" on storage.objects for insert to authenticated
with check (bucket_id='status-media' and (storage.foldername(name))[1]=(select auth.uid())::text);

drop policy if exists "authorized viewers read active VicPro status media" on storage.objects;
create policy "authorized viewers read active VicPro status media" on storage.objects for select to authenticated
using (bucket_id='status-media' and exists (
  select 1 from public.user_statuses s
  where s.media_path=objects.name and s.expires_at>now()
    and (s.owner_id=(select auth.uid()) or exists (
      select 1 from public.user_status_audience a
      where a.status_id=s.id and a.viewer_id=(select auth.uid())
    ))
));

drop policy if exists "users delete own VicPro status media" on storage.objects;
create policy "users delete own VicPro status media" on storage.objects for delete to authenticated
using (bucket_id='status-media' and (storage.foldername(name))[1]=(select auth.uid())::text);

create or replace function public.prepare_vicpro_account_deletion(target_user_id uuid)
returns void language plpgsql security definer set search_path=''
as $$
begin
  if target_user_id is null then raise exception 'A user id is required'; end if;
  delete from public.messages where sender_id=target_user_id;
  update public.conversations c set created_by=(
    select m.user_id from public.conversation_members m
    where m.conversation_id=c.id and m.user_id<>target_user_id
    order by m.joined_at,m.user_id limit 1
  )
  where c.created_by=target_user_id and exists (
    select 1 from public.conversation_members m
    where m.conversation_id=c.id and m.user_id<>target_user_id
  );
  delete from public.conversations c where c.created_by=target_user_id;
end;
$$;
revoke all on function public.prepare_vicpro_account_deletion(uuid) from public, anon, authenticated;
grant execute on function public.prepare_vicpro_account_deletion(uuid) to service_role;

comment on table public.user_statuses is 'Private, expiring user status updates. Audience membership is stored separately per update.';
comment on table public.user_status_audience is 'Snapshot of the saved contacts allowed to view each status update.';
