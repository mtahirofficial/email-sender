-- Link app tracking rows to the exact Gmail message and connected account.
alter table public.email_message_tracking
  add column if not exists account_id uuid references public.connected_accounts (id) on delete set null,
  add column if not exists gmail_message_id text,
  add column if not exists gmail_thread_id text;

create index if not exists email_message_tracking_sent_message_idx
  on public.email_message_tracking (user_id, account_id, gmail_message_id);
