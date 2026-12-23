-- Read receipts and per-account assistant usage limits.
-- Applied to project xymfeqnmostkwfhdqufm as migration version 20261223105004.

create or replace function public.mark_conversation_read(p_conversation_id uuid)
returns integer
language plpgsql
security invoker
set search_path = ''
as $function$
declare
  current_user_id uuid := (select auth.uid());
  updated_receipts integer := 0;
  read_time timestamptz := now();
begin
  if current_user_id is null then
    raise exception 'Authentication is required';
  end if;

  if p_conversation_id is null or not exists (
    select 1
    from public.conversation_members cm
    where cm.conversation_id = p_conversation_id
      and cm.user_id = current_user_id
  ) then
    raise exception 'You are not a member of this conversation';
  end if;

  update public.message_receipts r
  set delivered_at = coalesce(r.delivered_at, read_time),
      read_at = read_time
  from public.messages m
  where m.id = r.message_id
    and m.conversation_id = p_conversation_id
    and m.sender_id <> current_user_id
    and r.conversation_id = p_conversation_id
    and r.recipient_id = current_user_id
    and r.read_at is null;

  get diagnostics updated_receipts = row_count;

  insert into public.conversation_read_states (conversation_id, user_id, last_read_at)
  values (p_conversation_id, current_user_id, read_time)
  on conflict (conversation_id, user_id)
  do update set last_read_at = greatest(
    public.conversation_read_states.last_read_at,
    excluded.last_read_at
  );

  return updated_receipts;
end;
$function$;

revoke all on function public.mark_conversation_read(uuid) from public, anon;
grant execute on function public.mark_conversation_read(uuid) to authenticated;

create table if not exists public.ai_assistant_usage (
  user_id uuid not null references auth.users(id) on delete cascade,
  usage_date date not null default (now() at time zone 'utc')::date,
  request_count integer not null default 0 check (request_count >= 0),
  primary key (user_id, usage_date)
);

alter table public.ai_assistant_usage enable row level security;
revoke all on public.ai_assistant_usage from anon, authenticated;

create or replace function public.consume_ai_assistant_request()
returns integer
language plpgsql
security definer
set search_path = ''
as $function$
declare
  current_user_id uuid := (select auth.uid());
  new_count integer;
  daily_limit constant integer := 20;
begin
  if current_user_id is null then
    raise exception 'Authentication is required';
  end if;

  insert into public.ai_assistant_usage (user_id, usage_date, request_count)
  values (current_user_id, (now() at time zone 'utc')::date, 1)
  on conflict (user_id, usage_date)
  do update set request_count = public.ai_assistant_usage.request_count + 1
    where public.ai_assistant_usage.request_count < daily_limit
  returning request_count into new_count;

  if new_count is null then
    return -1;
  end if;

  return greatest(0, daily_limit - new_count);
end;
$function$;

revoke all on function public.consume_ai_assistant_request() from public, anon;
grant execute on function public.consume_ai_assistant_request() to authenticated;
