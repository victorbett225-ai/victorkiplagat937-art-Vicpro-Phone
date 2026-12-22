-- Run this file in Supabase SQL Editor.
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
alter table public.profiles enable row level security;
alter table public.conversations enable row level security;
alter table public.conversation_members enable row level security;
alter table public.messages enable row level security;
create policy "profiles authenticated can search" on public.profiles for select to authenticated using (true);
create policy "users insert own profile" on public.profiles for insert to authenticated with check (id=auth.uid());
create policy "users update own profile" on public.profiles for update to authenticated using (id=auth.uid()) with check (id=auth.uid());
create policy "members view conversations" on public.conversations for select to authenticated using (exists(select 1 from public.conversation_members m where m.conversation_id=id and m.user_id=auth.uid()));
create policy "authenticated create conversations" on public.conversations for insert to authenticated with check (created_by=auth.uid());
create policy "members view membership" on public.conversation_members for select to authenticated using (user_id=auth.uid() or exists(select 1 from public.conversation_members x where x.conversation_id=conversation_id and x.user_id=auth.uid()));
create policy "users join own membership" on public.conversation_members for insert to authenticated with check (user_id=auth.uid());
create policy "members read messages" on public.messages for select to authenticated using (exists(select 1 from public.conversation_members m where m.conversation_id=messages.conversation_id and m.user_id=auth.uid()));
create policy "members send messages" on public.messages for insert to authenticated with check (sender_id=auth.uid() and exists(select 1 from public.conversation_members m where m.conversation_id=messages.conversation_id and m.user_id=auth.uid()));
create or replace function public.get_or_create_direct_conversation(other_user_id uuid)
returns uuid language plpgsql security definer set search_path=public as $$
declare found_id uuid;
begin
 if auth.uid() is null or other_user_id=auth.uid() then raise exception 'Invalid conversation participants'; end if;
 select c.id into found_id from conversations c
 where c.is_group=false
 and exists(select 1 from conversation_members a where a.conversation_id=c.id and a.user_id=auth.uid())
 and exists(select 1 from conversation_members b where b.conversation_id=c.id and b.user_id=other_user_id)
 and (select count(*) from conversation_members z where z.conversation_id=c.id)=2
 limit 1;
 if found_id is not null then return found_id; end if;
 insert into conversations(created_by,is_group) values(auth.uid(),false) returning id into found_id;
 insert into conversation_members(conversation_id,user_id) values(found_id,auth.uid()),(found_id,other_user_id);
 return found_id;
end; $$;
grant execute on function public.get_or_create_direct_conversation(uuid) to authenticated;
alter publication supabase_realtime add table public.messages;
