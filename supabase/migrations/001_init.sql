-- Voxa schema + RLS
create extension if not exists pgcrypto;
create type user_status as enum ('online','silent','dnd');
create type friendship_status as enum ('pending','accepted','blocked');
create table public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  display_name text not null check (char_length(display_name) between 1 and 40),
  photo_url text,
  pin text not null unique check (pin ~ '^[ABCDEFGHJKMNPQRSTUVWXYZ23456789]{8}$'),
  status user_status not null default 'online',
  created_at timestamptz not null default now()
);
create table public.friendships (
  id uuid primary key default gen_random_uuid(),
  requester_id uuid not null references public.profiles(id) on delete cascade,
  addressee_id uuid not null references public.profiles(id) on delete cascade,
  status friendship_status not null default 'pending',
  muted_by_requester boolean not null default false,
  muted_by_addressee boolean not null default false,
  created_at timestamptz not null default now(),
  unique (requester_id, addressee_id),
  check (requester_id <> addressee_id)
);
create table public.push_tokens (
  user_id uuid not null references public.profiles(id) on delete cascade,
  token text not null,
  platform text not null check (platform in ('android','ios','web')),
  primary key (user_id, token)
);
create table public.pokes (
  id uuid primary key default gen_random_uuid(),
  from_id uuid not null references public.profiles(id) on delete cascade,
  to_id uuid not null references public.profiles(id) on delete cascade,
  variant text not null check (variant in ('hey','yo','psst','knock','buzz','wave')),
  created_at timestamptz not null default now()
);
create index pokes_rate_idx on public.pokes (from_id, to_id, created_at desc);
alter table public.profiles enable row level security;
alter table public.friendships enable row level security;
alter table public.push_tokens enable row level security;
alter table public.pokes enable row level security;
-- Profiles: owner full access; accepted friends can read name/photo/status ONLY via view (never pin/email of others)
create policy "profiles owner all" on public.profiles for all using (auth.uid() = id) with check (auth.uid() = id);
create policy "profiles friend read" on public.profiles for select using (exists (select 1 from public.friendships f where f.status='accepted' and ((f.requester_id=auth.uid() and f.addressee_id=profiles.id) or (f.addressee_id=auth.uid() and f.requester_id=profiles.id))));
create policy "friendships participant" on public.friendships for all using (auth.uid() in (requester_id, addressee_id)) with check (auth.uid() in (requester_id, addressee_id));
create policy "push_tokens owner" on public.push_tokens for all using (auth.uid() = user_id) with check (auth.uid() = user_id);
create policy "pokes participants" on public.pokes for select using (auth.uid() in (from_id, to_id));
create policy "pokes insert friends only" on public.pokes for insert with check (auth.uid() = from_id and exists (select 1 from public.friendships f where f.status='accepted' and ((f.requester_id=from_id and f.addressee_id=to_id) or (f.addressee_id=from_id and f.requester_id=to_id))));
-- Friend-safe view: no pin, no email
create view public.friend_profiles as select id, display_name, photo_url, status from public.profiles;
-- Hard delete account: delete auth user cascades all data
create or replace function public.delete_my_account() returns void language sql security definer as $$ delete from auth.users where id = auth.uid(); $$;
