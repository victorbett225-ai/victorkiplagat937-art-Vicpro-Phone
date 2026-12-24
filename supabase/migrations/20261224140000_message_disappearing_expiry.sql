alter table public.messages
  add column if not exists expires_at timestamptz;

do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conname='messages_expires_after_created_check'
      and conrelid='public.messages'::regclass
  ) then
    alter table public.messages
      add constraint messages_expires_after_created_check
      check (expires_at is null or expires_at > created_at);
  end if;
end $$;

create index if not exists messages_expires_at_idx
  on public.messages(expires_at)
  where expires_at is not null;

drop policy if exists "members read messages" on public.messages;
create policy "members read messages"
on public.messages for select to authenticated
using (
  private.is_conversation_member(conversation_id)
  and (expires_at is null or expires_at > now())
);

drop policy if exists "members view message attachments" on public.message_attachments;
create policy "members view message attachments"
on public.message_attachments for select to authenticated
using (
  private.is_conversation_member(conversation_id)
  and exists (
    select 1 from public.messages m
    where m.id=message_attachments.message_id
      and m.conversation_id=message_attachments.conversation_id
      and (m.expires_at is null or m.expires_at > now())
  )
);

drop policy if exists "conversation members read VicPro attachments" on storage.objects;
create policy "conversation members read VicPro attachments"
on storage.objects for select to authenticated
using (
  bucket_id='message-attachments'
  and (storage.foldername(name))[1] ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
  and (storage.foldername(name))[2] ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
  and exists (
    select 1 from public.messages m
    where m.id=((storage.foldername(name))[2])::uuid
      and m.conversation_id=((storage.foldername(name))[1])::uuid
      and private.is_conversation_member(m.conversation_id)
      and (m.expires_at is null or m.expires_at > now())
  )
);

comment on column public.messages.expires_at is
  'Optional expiry time for disappearing messages. Expired messages and their attachments are no longer readable through VicPro message and storage policies.';
