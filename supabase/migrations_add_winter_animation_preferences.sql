create table if not exists public.winter_animation_preferences (
  user_id uuid primary key references auth.users (id) on delete cascade,
  enabled boolean not null default true,
  updated_at timestamptz not null default now()
);

alter table public.winter_animation_preferences enable row level security;
drop policy if exists "winter_animation_preferences_own" on public.winter_animation_preferences;
create policy "winter_animation_preferences_own"
  on public.winter_animation_preferences for all
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);
