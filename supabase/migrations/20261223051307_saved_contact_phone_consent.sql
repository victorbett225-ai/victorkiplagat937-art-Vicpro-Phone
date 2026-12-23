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
