-- Enforce platform maintenance and key feature switches at the database boundary.

create or replace function private.vicpro_feature_enabled(p_feature text)
returns boolean
language plpgsql
stable
security definer
set search_path = ''
as $function$
declare
  v_enabled boolean;
begin
  if p_feature not in ('ai_assistant','ai_describer','voice_calls','video_calls','attachments','groups','web_search','phone_verification') then
    return false;
  end if;
  select coalesce((s.feature_flags ->> p_feature)::boolean, true)
    into v_enabled
  from public.vicpro_platform_settings s
  where s.id='global';
  if not found then return true; end if;
  return coalesce(v_enabled,true);
end;
$function$;

create or replace function private.vicpro_maintenance_allows_user()
returns boolean
language plpgsql
stable
security definer
set search_path = ''
as $function$
declare
  v_maintenance boolean := false;
  v_user uuid := auth.uid();
  v_owner boolean := false;
begin
  if v_user is null then return false; end if;
  select coalesce(s.maintenance_mode,false)
    into v_maintenance
  from public.vicpro_platform_settings s
  where s.id='global';
  if not found or not v_maintenance then return true; end if;

  select exists (
    select 1 from auth.users u
    where u.id=v_user
      and (
        lower(coalesce(u.email,'')) in ('victorbett225@gmail.com','vicprophone@outlook.com')
        or u.raw_app_meta_data->>'role'='super_admin'
        or u.raw_app_meta_data->>'vicpro_owner'='true'
      )
  ) into v_owner;
  return v_owner;
end;
$function$;

create or replace function private.vicpro_group_feature_enabled(p_conversation_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $function$
  select case when coalesce(c.is_group,false)
    then private.vicpro_feature_enabled('groups')
    else true end
  from public.conversations c
  where c.id=p_conversation_id;
$function$;

create or replace function private.vicpro_call_feature_enabled(p_signal_type text,payload jsonb)
returns boolean
language sql
stable
security definer
set search_path = ''
as $function$
  select case
    when p_signal_type <> 'offer' then true
    when lower(coalesce(payload->>'kind','voice'))='video'
      then private.vicpro_feature_enabled('video_calls')
    else private.vicpro_feature_enabled('voice_calls')
  end;
$function$;

revoke all on function private.vicpro_feature_enabled(text) from public,anon;
revoke all on function private.vicpro_maintenance_allows_user() from public,anon;
revoke all on function private.vicpro_group_feature_enabled(uuid) from public,anon;
revoke all on function private.vicpro_call_feature_enabled(text,jsonb) from public,anon;
grant execute on function private.vicpro_feature_enabled(text) to authenticated;
grant execute on function private.vicpro_maintenance_allows_user() to authenticated;
grant execute on function private.vicpro_group_feature_enabled(uuid) to authenticated;
grant execute on function private.vicpro_call_feature_enabled(text,jsonb) to authenticated;

drop policy if exists "authenticated create conversations" on public.conversations;
create policy "authenticated create conversations"
on public.conversations for insert to authenticated
with check (
  created_by=(select auth.uid())
  and private.vicpro_maintenance_allows_user()
  and (not is_group or private.vicpro_feature_enabled('groups'))
);

drop policy if exists "users join own membership" on public.conversation_members;
create policy "users join own membership"
on public.conversation_members for insert to authenticated
with check (
  user_id=(select auth.uid())
  and private.vicpro_maintenance_allows_user()
  and private.vicpro_group_feature_enabled(conversation_id)
);

drop policy if exists "members send messages" on public.messages;
create policy "members send messages"
on public.messages for insert to authenticated
with check (
  sender_id=(select auth.uid())
  and private.is_conversation_member(conversation_id)
  and (not private.is_direct_conversation_blocked(conversation_id))
  and private.vicpro_maintenance_allows_user()
  and private.vicpro_group_feature_enabled(conversation_id)
);

drop policy if exists "conversation members send call signals" on public.call_signals;
create policy "conversation members send call signals"
on public.call_signals for insert to authenticated
with check (
  caller_id=(select auth.uid())
  and private.is_conversation_member(conversation_id)
  and exists (
    select 1 from public.conversation_members m
    where m.conversation_id=call_signals.conversation_id
      and m.user_id=call_signals.callee_id
  )
  and private.vicpro_maintenance_allows_user()
  and private.vicpro_call_feature_enabled(signal_type,payload)
);

drop policy if exists "members attach files" on public.message_attachments;
create policy "members attach files"
on public.message_attachments for insert to authenticated
with check (
  uploaded_by=(select auth.uid())
  and private.is_conversation_member(conversation_id)
  and exists (
    select 1 from public.messages m
    where m.id=message_attachments.message_id
      and m.conversation_id=message_attachments.conversation_id
      and m.sender_id=(select auth.uid())
  )
  and private.vicpro_maintenance_allows_user()
  and private.vicpro_feature_enabled('attachments')
);

drop policy if exists "message authors upload their VicPro attachments" on storage.objects;
create policy "message authors upload their VicPro attachments"
on storage.objects for insert to authenticated
with check (
  bucket_id='message-attachments'
  and (storage.foldername(name))[1] ~* '^[0-9a-f-]{36}$'
  and (storage.foldername(name))[2] ~* '^[0-9a-f-]{4}-[0-9a-f-]{4}-[0-9a-f-]{4}-[0-9a-f-]{4}-[0-9a-f-]{12}$'
  and exists (
    select 1 from public.messages m
    where m.id=((storage.foldername(name))[2])::uuid
      and m.conversation_id=((storage.foldername(name))[1])::uuid
      and m.sender_id=(select auth.uid())
  )
  and private.vicpro_maintenance_allows_user()
  and private.vicpro_feature_enabled('attachments')
);
