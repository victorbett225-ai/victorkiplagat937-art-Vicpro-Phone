create or replace function private.can_view_vicpro_profile_media(target_user_id uuid)
returns boolean language sql stable security definer set search_path=''
as $$
  select auth.uid() is not null and exists (
    select 1 from public.profiles p
    where p.id=target_user_id
      and (
        p.id=(select auth.uid())
        or p.profile_visibility='public'
        or (
          p.profile_visibility='contacts'
          and exists (
            select 1 from public.saved_contacts sc
            where sc.owner_id=p.id
              and sc.contact_user_id=(select auth.uid())
          )
        )
      )
  );
$$;
revoke all on function private.can_view_vicpro_profile_media(uuid) from public, anon;
grant execute on function private.can_view_vicpro_profile_media(uuid) to authenticated;
comment on function private.can_view_vicpro_profile_media(uuid) is
  'Allows the profile owner, the profile owner’s saved contacts, or authenticated users when profile visibility is public to read private avatar media.';
