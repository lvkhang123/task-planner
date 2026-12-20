-- Task planner: database setup. Run once in the Supabase SQL editor.
-- Replace __PROJECT_REF__ (in the last statement) with your project's reference id.

create extension if not exists pg_cron;
create extension if not exists pg_net with schema extensions;

-- Push keys live here; the private schema is not reachable through the API.
create schema if not exists private;
create table if not exists private.vapid (
  id int primary key,
  public_key text not null,
  private_jwk jsonb not null
);

create table if not exists public.tasks (
  id uuid primary key,
  user_id uuid not null default auth.uid() references auth.users on delete cascade,
  data jsonb not null,
  updated_at timestamptz not null default now()
);
create table if not exists public.settings (
  user_id uuid primary key default auth.uid() references auth.users on delete cascade,
  data jsonb not null,
  updated_at timestamptz not null default now()
);
create table if not exists public.push_subs (
  id bigint generated always as identity primary key,
  user_id uuid not null default auth.uid() references auth.users on delete cascade,
  endpoint text not null unique,
  subscription jsonb not null,
  created_at timestamptz not null default now()
);
create table if not exists public.reminders (
  id bigint generated always as identity primary key,
  user_id uuid not null default auth.uid() references auth.users on delete cascade,
  task_id uuid not null,
  fire_at timestamptz not null,
  title text not null,
  body text not null,
  sent_at timestamptz
);
create index if not exists reminders_due on public.reminders (fire_at) where sent_at is null;
create index if not exists reminders_task on public.reminders (task_id);

-- Each signed-in person sees and changes only their own rows.
alter table public.tasks enable row level security;
alter table public.settings enable row level security;
alter table public.push_subs enable row level security;
alter table public.reminders enable row level security;
create policy "own tasks" on public.tasks for all to authenticated using (user_id = auth.uid()) with check (user_id = auth.uid());
create policy "own settings" on public.settings for all to authenticated using (user_id = auth.uid()) with check (user_id = auth.uid());
create policy "own push subs" on public.push_subs for all to authenticated using (user_id = auth.uid()) with check (user_id = auth.uid());
create policy "own reminders" on public.reminders for all to authenticated using (user_id = auth.uid()) with check (user_id = auth.uid());
grant select, insert, update, delete on public.tasks, public.settings, public.push_subs, public.reminders to authenticated;

-- Live sync between devices.
alter publication supabase_realtime add table public.tasks, public.settings;

-- Check for due reminders every 5 minutes.
select cron.schedule('task-reminders', '*/5 * * * *', $$
  select net.http_post(
    url := 'https://__PROJECT_REF__.supabase.co/functions/v1/reminders',
    body := '{}'::jsonb,
    headers := '{"Content-Type": "application/json"}'::jsonb
  );
$$);
