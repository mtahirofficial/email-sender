-- Run this in the Supabase SQL Editor to enable open and click tracking for sent mail.

create table if not exists public.email_message_tracking (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  account_id uuid references public.connected_accounts (id) on delete set null,
  gmail_message_id text,
  gmail_thread_id text,
  token text not null unique,
  status text not null default 'pending' check (status in ('pending', 'sent', 'failed')),
  open_count integer not null default 0 check (open_count >= 0),
  last_signal_at timestamptz,
  created_at timestamptz not null default now()
);

alter table public.email_message_tracking add column if not exists account_id uuid references public.connected_accounts (id) on delete set null;
alter table public.email_message_tracking add column if not exists gmail_message_id text;
alter table public.email_message_tracking add column if not exists gmail_thread_id text;
create index if not exists email_message_tracking_sent_message_idx
  on public.email_message_tracking (user_id, account_id, gmail_message_id);

alter table public.email_message_tracking enable row level security;
drop policy if exists "email_message_tracking_select_own" on public.email_message_tracking;
create policy "email_message_tracking_select_own"
  on public.email_message_tracking for select using (auth.uid() = user_id);
drop policy if exists "email_message_tracking_insert_own" on public.email_message_tracking;
create policy "email_message_tracking_insert_own"
  on public.email_message_tracking for insert with check (auth.uid() = user_id);
drop policy if exists "email_message_tracking_update_own" on public.email_message_tracking;
create policy "email_message_tracking_update_own"
  on public.email_message_tracking for update using (auth.uid() = user_id) with check (auth.uid() = user_id);
drop policy if exists "email_message_tracking_delete_own" on public.email_message_tracking;
create policy "email_message_tracking_delete_own"
  on public.email_message_tracking for delete using (auth.uid() = user_id);

create table if not exists public.email_tracking_links (
  id uuid primary key default gen_random_uuid(),
  tracking_id uuid not null references public.email_message_tracking (id) on delete cascade,
  token text not null unique,
  destination_url text not null,
  created_at timestamptz not null default now()
);

alter table public.email_tracking_links enable row level security;
drop policy if exists "email_tracking_links_insert_own" on public.email_tracking_links;
create policy "email_tracking_links_insert_own"
  on public.email_tracking_links for insert
  with check (
    exists (
      select 1 from public.email_message_tracking t
      where t.id = email_tracking_links.tracking_id and t.user_id = auth.uid()
    )
  );
create index if not exists email_tracking_links_tracking_id_idx
  on public.email_tracking_links (tracking_id);

alter table public.email_logs
  add column if not exists tracking_id uuid references public.email_message_tracking (id) on delete set null;
create index if not exists email_logs_tracking_id_idx on public.email_logs (tracking_id);

-- Per-user defaults preserve tracking behavior unless the user turns it off.
create table if not exists public.email_tracking_preferences (
  user_id uuid primary key references auth.users (id) on delete cascade,
  track_new_emails boolean not null default true,
  track_replies boolean not null default true,
  track_followups boolean not null default true,
  updated_at timestamptz not null default now()
);
alter table public.email_tracking_preferences
  add column if not exists track_followups boolean not null default true;

alter table public.email_tracking_preferences enable row level security;
drop policy if exists "email_tracking_preferences_own" on public.email_tracking_preferences;
create policy "email_tracking_preferences_own"
  on public.email_tracking_preferences for all
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

-- Merge requests from both image tags and tracked links that belong to the
-- same message within five seconds into one count. Further requests count again.
create or replace function public.record_email_tracking_signal(p_token text)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  changed integer;
begin
  update public.email_message_tracking
  set open_count = open_count + 1,
      last_signal_at = now()
  where token = p_token
    and (last_signal_at is null or last_signal_at < now() - interval '5 seconds');
  get diagnostics changed = row_count;
  return changed = 1;
end;
$$;

revoke all on function public.record_email_tracking_signal(text) from public, anon, authenticated;
grant execute on function public.record_email_tracking_signal(text) to service_role;
