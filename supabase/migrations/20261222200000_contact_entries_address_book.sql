create table if not exists public.contact_entries (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users(id) on delete cascade,
  display_name text not null,
  email text,
  phone text,
  source text not null default 'manual' check (source in ('manual','google')),
  google_resource_name text,
  linked_user_id uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint contact_entries_has_detail check (
    (email is not null and length(btrim(email)) > 0)
    or (phone is not null and length(btrim(phone)) > 0)
  )
);
create index if not exists contact_entries_owner_created_idx
  on public.contact_entries(owner_id, created_at desc);
create unique index if not exists contact_entries_owner_google_resource_idx
  on public.contact_entries(owner_id, google_resource_name);
alter table public.contact_entries enable row level security;
drop policy if exists "users manage their own address book contacts" on public.contact_entries;
create policy "users manage their own address book contacts"
  on public.contact_entries
  for all to authenticated
  using (owner_id = (select auth.uid()))
  with check (owner_id = (select auth.uid()));
grant select, insert, update, delete on public.contact_entries to authenticated;
revoke all on public.contact_entries from public, anon;
