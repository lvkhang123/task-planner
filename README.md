# Task planner

A task planner with short-term and long-term Eisenhower matrices, milestones, labels,
sync between your devices and deadline reminders. It runs as an installable web app:
add it to your iPhone home screen or install it from Chrome/Edge on your laptop.

- `index.html`, `app.js`, `sw.js`, `manifest.webmanifest`, icons: the app (served by GitHub Pages)
- `config.js`: your Supabase project URL and publishable key
- `schema.sql`: database tables, security rules and the 5-minute reminder check (run once in Supabase)
- `reminders-function.ts`: the Supabase Edge Function that sends reminder notifications

Your tasks are stored in your own Supabase project and protected by row-level security;
nothing personal is in this repository.
