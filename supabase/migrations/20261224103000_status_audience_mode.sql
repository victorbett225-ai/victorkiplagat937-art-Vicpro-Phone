alter table public.user_statuses
  add column if not exists audience_mode text not null default 'selected';

do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conname='user_statuses_audience_mode_check'
      and conrelid='public.user_statuses'::regclass
  ) then
    alter table public.user_statuses
      add constraint user_statuses_audience_mode_check
      check (audience_mode in ('all','selected'));
  end if;
end $$;