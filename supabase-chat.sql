-- Dark Matter Sports: friends chat
-- Run once in Supabase → SQL Editor. Safe to re-run.
-- Messages are readable/writable only with the group code's fingerprint (sent as a header by the app).

create table if not exists public.sports_chat (
  id          bigserial primary key,
  grp         text        not null,               -- fingerprint of the group code (not the code itself)
  room        text        not null,               -- 'general' or 'game-<id>'
  device      text        not null,
  nick        text        not null check (char_length(nick) between 1 and 24),
  body        text        not null check (char_length(body) between 1 and 500),
  kind        text        not null default 'msg' check (kind in ('msg', 'react')),
  created_at  timestamptz not null default now()
);
create index if not exists sports_chat_room_idx on public.sports_chat (grp, room, created_at desc);

alter table public.sports_chat enable row level security;

drop policy if exists "sports_chat read with group" on public.sports_chat;
create policy "sports_chat read with group" on public.sports_chat
  for select to anon
  using (grp = coalesce(current_setting('request.headers', true)::json ->> 'x-grp', ''));

drop policy if exists "sports_chat write with group" on public.sports_chat;
create policy "sports_chat write with group" on public.sports_chat
  for insert to anon
  with check (grp = coalesce(current_setting('request.headers', true)::json ->> 'x-grp', ''));

-- tidy-up helper: keep 90 days of chat (run manually or schedule with pg_cron if you like)
-- delete from public.sports_chat where created_at < now() - interval '90 days';
