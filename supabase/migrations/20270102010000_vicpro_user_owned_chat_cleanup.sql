-- Let each authenticated customer remove their own chat memberships only.
-- Shared messages and attachments stay intact for every remaining participant.
-- Group ownership is transferred to the earliest remaining member before a creator leaves.

create or replace function public.clear_vicpro_user_chats(p_user_id uuid)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $function$
declare
  v_chat_count integer := 0;
  v_memberships_removed integer := 0;
  v_groups_transferred integer := 0;
begin
  if p_user_id is null then
    raise exception 'A valid signed-in user is required';
  end if;

  select count(*)::integer
    into v_chat_count
  from public.conversation_members
  where user_id = p_user_id;

  -- The creator is the group's administrator. If that person leaves,
  -- transfer ownership to the longest-standing remaining member.
  with owned_groups as (
    select c.id
    from public.conversations c
    where c.is_group = true
      and c.created_by = p_user_id
      and exists (
        select 1
        from public.conversation_members mine
        where mine.conversation_id = c.id
          and mine.user_id = p_user_id
      )
  ),
  next_admins as (
    select distinct on (cm.conversation_id)
      cm.conversation_id,
      cm.user_id as next_admin_id
    from public.conversation_members cm
    join owned_groups og on og.id = cm.conversation_id
    where cm.user_id <> p_user_id
    order by cm.conversation_id, cm.joined_at asc, cm.user_id asc
  )
  update public.conversations c
  set created_by = next_admins.next_admin_id,
      updated_at = now()
  from next_admins
  where c.id = next_admins.conversation_id;

  get diagnostics v_groups_transferred = row_count;

  -- Remove account-specific chat preferences and personal message visibility state.
  delete from public.conversation_read_states where user_id = p_user_id;
  delete from public.message_user_deletions where user_id = p_user_id;
  delete from public.conversation_notification_settings where user_id = p_user_id;

  -- This removes the chat from this account's inbox. It does not delete any
  -- messages, group posts, reactions, attachments, receipts, or reports that
  -- other conversation members may still need.
  delete from public.conversation_members where user_id = p_user_id;
  get diagnostics v_memberships_removed = row_count;

  return jsonb_build_object(
    'cleared', true,
    'chats_removed', v_chat_count,
    'memberships_removed', v_memberships_removed,
    'group_admins_transferred', v_groups_transferred,
    'shared_message_history_preserved', true
  );
end;
$function$;

revoke all on function public.clear_vicpro_user_chats(uuid) from public, anon, authenticated;
grant execute on function public.clear_vicpro_user_chats(uuid) to service_role;
