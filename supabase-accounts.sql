-- Dark Matter Sports: accounts
-- Run once in Supabase → SQL Editor (after supabase-chat.sql). Safe to re-run.

-- 1) Profiles: nickname, teams and alert choices follow the account to any device.
create table if not exists public.sports_profiles (
  id          uuid primary key references auth.users (id) on delete cascade,
  nick        text not null check (char_length(nick) between 1 and 20),
  nhl         text[] not null default '{}',
  alerts      jsonb not null default '{}'::jsonb,
  updated_at  timestamptz not null default now()
);
create unique index if not exists sports_profiles_nick_key on public.sports_profiles (lower(nick));

alter table public.sports_profiles enable row level security;

drop policy if exists "profiles readable" on public.sports_profiles;
create policy "profiles readable" on public.sports_profiles
  for select to anon, authenticated using (true);              -- so sign-up can say "nickname taken"

drop policy if exists "profiles insert own" on public.sports_profiles;
create policy "profiles insert own" on public.sports_profiles
  for insert to authenticated with check (id = auth.uid());

drop policy if exists "profiles update own" on public.sports_profiles;
create policy "profiles update own" on public.sports_profiles
  for update to authenticated using (id = auth.uid()) with check (id = auth.uid());

-- 2) Chat: signed-in members only (replaces the old group-code header rule).
alter table public.sports_chat add column if not exists user_id uuid default auth.uid();

drop policy if exists "sports_chat read with group" on public.sports_chat;
drop policy if exists "sports_chat write with group" on public.sports_chat;

drop policy if exists "sports_chat read signed in" on public.sports_chat;
create policy "sports_chat read signed in" on public.sports_chat
  for select to authenticated using (true);

drop policy if exists "sports_chat write signed in" on public.sports_chat;
create policy "sports_chat write signed in" on public.sports_chat
  for insert to authenticated with check (user_id = auth.uid());
