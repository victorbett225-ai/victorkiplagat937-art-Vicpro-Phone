alter table public.vicpro_ai_feedback_inbox
  add column if not exists user_id uuid null references auth.users(id) on delete set null;

create index if not exists vicpro_ai_feedback_inbox_user_id_idx
  on public.vicpro_ai_feedback_inbox(user_id);
