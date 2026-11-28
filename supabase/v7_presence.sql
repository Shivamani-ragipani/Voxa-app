-- ============================================================
-- Voxa v7 — real presence (last_seen heartbeat).
-- Run once in the Supabase SQL Editor (Walkie-Talkie project).
-- Safe to re-run. No dollar-quoted strings.
--
-- Until now, "Online" in the app was only the status a person
-- had CHOSEN (online / silent / dnd) — a friend whose phone was
-- off or who had no network still showed as Online forever.
-- The app now heartbeats last_seen while it is open, and a
-- friend only shows as online while their heartbeat is fresh.
-- ============================================================

alter table public.profiles add column if not exists last_seen timestamptz;
