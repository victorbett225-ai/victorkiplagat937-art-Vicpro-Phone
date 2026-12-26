-- Anonymous owner-facing inbox for reports about bad VicPro AI responses.
-- Do not store the sender's user ID, display name, email, phone number, or VicPro ID.
create table if not exists public.vicpro_ai_feedback_inbox (
  id uuid primary key default gen_random_uuid(),
  reason text not null check (char_length(reason) between 3 and 2000),
  suggestion text not null default '' check (char_length(suggestion) <= 2000),
  created_at timestamptz not null default now(),
  read_at timestamptz null
);

create index if not exists vicpro_ai_feedback_inbox_created_at_idx
  on public.vicpro_ai_feedback_inbox (created_at desc);

alter table public.vicpro_ai_feedback_inbox enable row level security;

-- Feedback is submitted and read only through the authenticated owner-checked
-- Supabase Edge Function. No client role can query the table directly.
revoke all on table public.vicpro_ai_feedback_inbox from public, anon, authenticated;
grant all on table public.vicpro_ai_feedback_inbox to service_role;
