alter table public.profiles
  add column if not exists preferred_language text;

do $$
begin
  if not exists (
    select 1
    from pg_constraint
    where conname = 'profiles_preferred_language_check'
      and conrelid = 'public.profiles'::regclass
  ) then
    alter table public.profiles
      add constraint profiles_preferred_language_check
      check (
        preferred_language is null
        or preferred_language = any (array['en','sw','fr','es','de','nl','fi']::text[])
      );
  end if;
end
$$;

comment on column public.profiles.preferred_language
  is 'Signed-in user preferred VicPro Phone interface language.';
