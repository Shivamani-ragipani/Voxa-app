-- Voxa v4 (optional but recommended): record WHO blocked whom, so each user's
-- Blocked list only ever shows blocks they made themselves.
-- Safe to run more than once. The app works without it (it falls back to a
-- per-device record), and starts using the column automatically once it exists.
alter table public.friendships add column if not exists blocked_by uuid;
