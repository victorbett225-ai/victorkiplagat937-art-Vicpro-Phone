-- Owner-managed platform status, announcements and feature switches.
create table if not exists public.vicpro_platform_settings (
  id text primary key default 'global' check (id = 'global'),
  maintenance_mode boolean not null default false,
  maintenance_message text not null default 'VicPro Phone is temporarily undergoing maintenance. Please try again shortly.',
  announcement_enabled boolean not null default false,
  announcement_message text not null default '',
  feature_flags jsonb not null default '{
    "ai_assistant": true,
    "ai_describer": true,
    "voice_calls": true,
    "video_calls": true,
    "attachments": true,
    "groups": true,
    "web_search": true,
    "phone_verification": false
  }'::jsonb,
  updated_at timestamptz not null default now(),
  updated_by uuid references auth.users(id) on delete set null,
  check (length(maintenance_message) <= 1000),
  check (length(announcement_message) <= 1000)
);

insert into public.vicpro_platform_settings (id)
values ('global')
on conflict (id) do nothing;

alter table public.vicpro_platform_settings enable row level security;
revoke all on public.vicpro_platform_settings from anon, authenticated;
grant all on public.vicpro_platform_settings to service_role;
