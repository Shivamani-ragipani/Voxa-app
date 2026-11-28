-- Voxa v6 — turn on Supabase Realtime for friendships and profiles.
-- Run once in the Supabase SQL Editor (Project: Walkie-Talkie).
-- Safe to re-run: each statement ignores "already a member" errors.
-- No dollar-quoted strings anywhere (this project's editor rejects them).
--
-- Why: the app subscribes to live changes on these two tables so a
-- friend request appears on the other phone within a second or two,
-- an accept updates the sender's circle immediately, and presence
-- (online / silent / do not disturb) stays fresh — without restarting
-- or refocusing the app. Realtime only streams a table's changes if
-- the table is a member of the supabase_realtime publication, which
-- is what the two statements below arrange.

do 'begin execute ''alter publication supabase_realtime add table public.friendships''; exception when duplicate_object then null; end';

do 'begin execute ''alter publication supabase_realtime add table public.profiles''; exception when duplicate_object then null; end';
