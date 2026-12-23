drop function if exists public.consume_ai_assistant_request();

create or replace function public.consume_ai_assistant_request(p_user_id uuid)
returns integer
language plpgsql
security definer
set search_path = ''
as $function$
declare
  new_count integer;
  daily_limit constant integer := 20;
begin
  if p_user_id is null then
    raise exception 'A verified user ID is required';
  end if;

  insert into public.ai_assistant_usage (user_id, usage_date, request_count)
  values (p_user_id, (now() at time zone 'utc')::date, 1)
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

revoke all on function public.consume_ai_assistant_request(uuid) from public, anon, authenticated;
grant execute on function public.consume_ai_assistant_request(uuid) to service_role;
