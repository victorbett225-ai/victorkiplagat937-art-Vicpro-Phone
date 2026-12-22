-- Keep presence upserts working without exposing other users' online records.
drop policy if exists "users read own presence" on public.user_presence;
create policy "users read own presence" on public.user_presence
 for select to authenticated
 using (user_id = (select auth.uid()));
grant select on public.user_presence to authenticated;

-- Match attachment metadata and Storage to the Free plan's 50 MB maximum.
alter table public.message_attachments
 drop constraint if exists message_attachments_file_size_check;
alter table public.message_attachments
 add constraint message_attachments_file_size_check
 check (file_size > 0 and file_size <= 52428800);
update storage.buckets
 set file_size_limit = 52428800
 where id = 'message-attachments';

-- Notify active conversation participants when an upload finishes and its
-- metadata row is created.
do $$
begin
 if not exists (
  select 1 from pg_publication_tables
  where pubname='supabase_realtime'
    and schemaname='public'
    and tablename='message_attachments'
 ) then
  alter publication supabase_realtime add table public.message_attachments;
 end if;
end;
$$;
