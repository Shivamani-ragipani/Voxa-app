-- ============================================================
-- Voxa v3 — core schema, RLS, functions.
-- No dollar-quoted strings anywhere (the dashboard editor
-- rejected them). Fresh database: run once, top to bottom.
-- ============================================================

do 'begin create type public.user_status as enum (''online'', ''silent'', ''dnd''); exception when duplicate_object then null; end';
do 'begin create type public.friendship_status as enum (''pending'', ''accepted'', ''blocked''); exception when duplicate_object then null; end';

create table if not exists public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  display_name text not null check (char_length(display_name) between 1 and 40),
  photo_url text,
  pin text not null unique check (pin ~ '^[ABCDEFGHJKMNPQRSTUVWXYZ23456789]{8}$'),
  status public.user_status not null default 'online',
  created_at timestamptz not null default now()
);
create table if not exists public.friendships (
  id uuid primary key default gen_random_uuid(),
  requester_id uuid not null references public.profiles(id) on delete cascade,
  addressee_id uuid not null references public.profiles(id) on delete cascade,
  status public.friendship_status not null default 'pending',
  muted_by_requester boolean not null default false,
  muted_by_addressee boolean not null default false,
  created_at timestamptz not null default now(),
  unique (requester_id, addressee_id),
  check (requester_id <> addressee_id)
);
create table if not exists public.push_tokens (
  user_id uuid not null references public.profiles(id) on delete cascade,
  token text not null,
  platform text not null check (platform in ('android', 'ios', 'web')),
  primary key (user_id, token)
);
create table if not exists public.pokes (
  id uuid primary key default gen_random_uuid(),
  from_id uuid not null references public.profiles(id) on delete cascade,
  to_id uuid not null references public.profiles(id) on delete cascade,
  variant text not null check (variant in ('hey', 'yo', 'psst', 'knock', 'buzz', 'wave')),
  created_at timestamptz not null default now()
);
create index if not exists pokes_rate_idx on public.pokes (from_id, to_id, created_at desc);
create index if not exists friendships_by_user_idx on public.friendships (requester_id, addressee_id, status);

alter table public.profiles enable row level security;
alter table public.friendships enable row level security;
alter table public.push_tokens enable row level security;
alter table public.pokes enable row level security;

drop policy if exists "profiles owner all" on public.profiles;
create policy "profiles owner all" on public.profiles for all
  using (auth.uid() = id) with check (auth.uid() = id);

drop policy if exists "profiles friend read" on public.profiles;
create policy "profiles friend read" on public.profiles for select using (
  exists (select 1 from public.friendships f where f.status = 'accepted'
    and ((f.requester_id = auth.uid() and f.addressee_id = profiles.id)
      or (f.addressee_id = auth.uid() and f.requester_id = profiles.id))));

drop policy if exists "profiles pending read" on public.profiles;
create policy "profiles pending read" on public.profiles for select using (
  exists (select 1 from public.friendships f where f.status = 'pending'
    and ((f.requester_id = auth.uid() and f.addressee_id = profiles.id)
      or (f.addressee_id = auth.uid() and f.requester_id = profiles.id))));

drop policy if exists "friendships participant" on public.friendships;
create policy "friendships participant" on public.friendships for all
  using (auth.uid() in (requester_id, addressee_id))
  with check (auth.uid() in (requester_id, addressee_id));

drop policy if exists "push_tokens owner" on public.push_tokens;
create policy "push_tokens owner" on public.push_tokens for all
  using (auth.uid() = user_id) with check (auth.uid() = user_id);

drop policy if exists "pokes participants" on public.pokes;
create policy "pokes participants" on public.pokes for select
  using (auth.uid() in (from_id, to_id));

drop policy if exists "pokes insert friends only" on public.pokes;
create policy "pokes insert friends only" on public.pokes for insert with check (
  auth.uid() = from_id and exists (select 1 from public.friendships f where f.status = 'accepted'
    and ((f.requester_id = from_id and f.addressee_id = to_id)
      or (f.addressee_id = from_id and f.requester_id = to_id))));

create or replace view public.friend_profiles as
  select id, display_name, photo_url, status from public.profiles;

create or replace function public.find_profile_by_pin(p_pin text)
returns table (id uuid, display_name text, photo_url text)
language sql security definer set search_path = public
as 'select p.id, p.display_name, p.photo_url from public.profiles p where p.pin = upper(p_pin) limit 1';

revoke all on function public.find_profile_by_pin(text) from public;
grant execute on function public.find_profile_by_pin(text) to authenticated;

create or replace function public.delete_my_account() returns void
language sql security definer set search_path = public
as 'delete from auth.users where id = auth.uid()';

revoke all on function public.delete_my_account() from public;
grant execute on function public.delete_my_account() to authenticated;

grant usage on schema public to authenticated, service_role;
grant select, insert, update, delete on public.profiles, public.friendships, public.push_tokens, public.pokes to authenticated;
grant select on public.friend_profiles to authenticated;
grant all on public.profiles, public.friendships, public.push_tokens, public.pokes to service_role;
-- ============================================================
-- Voxa v2 — PART 2: avatars storage bucket + policies
-- Run AFTER part 1. Isolated on purpose: if anything here
-- errors, the core app tables are already live and unaffected.
-- Safe to re-run.
-- ============================================================
insert into storage.buckets (id, name, public)
values ('avatars', 'avatars', true)
on conflict (id) do nothing;

drop policy if exists "avatars public read" on storage.objects;
create policy "avatars public read" on storage.objects for select
  using (bucket_id = 'avatars');

drop policy if exists "avatars owner insert" on storage.objects;
create policy "avatars owner insert" on storage.objects for insert
  with check (bucket_id = 'avatars' and (storage.foldername(name))[1] = auth.uid()::text);

drop policy if exists "avatars owner update" on storage.objects;
create policy "avatars owner update" on storage.objects for update
  using (bucket_id = 'avatars' and (storage.foldername(name))[1] = auth.uid()::text);

drop policy if exists "avatars owner delete" on storage.objects;
create policy "avatars owner delete" on storage.objects for delete
  using (bucket_id = 'avatars' and (storage.foldername(name))[1] = auth.uid()::text);
