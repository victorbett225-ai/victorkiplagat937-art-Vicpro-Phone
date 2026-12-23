
alter table public.conversation_reports add column if not exists conversation_title text;
update public.conversation_reports r
set conversation_title = c.title
from public.conversations c
where c.id = r.conversation_id
  and r.conversation_title is null;
alter table public.conversation_reports
  drop constraint if exists conversation_reports_conversation_id_fkey;

revoke all on public.conversation_notification_settings from anon, authenticated;
grant select, insert, update on public.conversation_notification_settings to authenticated;

create or replace function private.report_group_content(target_conversation_id uuid,reported_member_id uuid,report_reason text)
returns uuid
language plpgsql
security definer
set search_path = ''
as $function$
declare
  report_id uuid;
  group_title text;
begin
  if auth.uid() is null or not private.is_conversation_member(target_conversation_id) then
    raise exception 'Only group members can submit a report';
  end if;
  select c.title into group_title
  from public.conversations c
  where c.id=target_conversation_id and c.is_group=true;
  if group_title is null then
    raise exception 'This conversation is not a group';
  end if;
  if reported_member_id is not null and not exists(
    select 1 from public.conversation_members m
    where m.conversation_id=target_conversation_id and m.user_id=reported_member_id
  ) then
    raise exception 'The selected person is not a current group member';
  end if;
  if length(btrim(coalesce(report_reason,'')))<3 or length(btrim(report_reason))>500 then
    raise exception 'Enter a report reason between 3 and 500 characters';
  end if;
  insert into public.conversation_reports(conversation_id,conversation_title,reporter_id,reported_user_id,reason)
  values(target_conversation_id,group_title,auth.uid(),reported_member_id,btrim(report_reason))
  returning id into report_id;
  return report_id;
end;
$function$;

revoke all on function private.report_group_content(uuid,uuid,text) from public,anon;
grant execute on function private.report_group_content(uuid,uuid,text) to authenticated;
