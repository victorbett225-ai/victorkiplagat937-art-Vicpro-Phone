drop policy if exists "status owners and selected viewers read active statuses" on public.user_statuses;
create policy "status owners and audience read active statuses"
on public.user_statuses for select to authenticated
using (
  owner_id = (select auth.uid())
  or (
    expires_at > now()
    and (
      (
        audience_mode = 'all'
        and exists (
          select 1 from public.saved_contacts sc
          where sc.owner_id = user_statuses.owner_id
            and sc.contact_user_id = (select auth.uid())
        )
      )
      or (
        audience_mode = 'selected'
        and exists (
          select 1 from public.user_status_audience a
          where a.status_id = user_statuses.id
            and a.viewer_id = (select auth.uid())
        )
      )
    )
  )
);

drop policy if exists "authorized viewers read active VicPro status media" on storage.objects;
create policy "authorized viewers read active VicPro status media"
on storage.objects for select to authenticated
using (
  bucket_id = 'status-media'
  and exists (
    select 1
    from public.user_statuses s
    where s.media_path = objects.name
      and s.expires_at > now()
      and (
        s.owner_id = (select auth.uid())
        or (
          s.audience_mode = 'all'
          and exists (
            select 1 from public.saved_contacts sc
            where sc.owner_id = s.owner_id
              and sc.contact_user_id = (select auth.uid())
          )
        )
        or (
          s.audience_mode = 'selected'
          and exists (
            select 1 from public.user_status_audience a
            where a.status_id = s.id
              and a.viewer_id = (select auth.uid())
          )
        )
      )
  )
);
comment on policy "status owners and audience read active statuses" on public.user_statuses is
  'Status owners can read all their own updates. Saved contacts selected by each status can read it only while it is active.';
