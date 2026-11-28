-- Voxa v5 — consent + privacy hardening. Run ONCE in the Supabase SQL Editor
-- (after v3). Safe to re-run: every statement is idempotent.
-- Written with NO dollar-quoted strings (this project's editor rejects them).
--
-- What this fixes:
--  1) A leftover view (friend_profiles) exposed EVERY user's name, photo and
--     live status to any signed-in account, bypassing the profiles RLS.
--  2) The friendships policy let any signed-in user INSERT an already
--     "accepted" friendship with anyone (no request, no consent) or flip
--     their own pending request to accepted. Consent is now enforced by
--     split policies + a transition-guard trigger.
--  3) PIN lookup (find_profile_by_pin) gets a per-user rate limit
--     (20 lookups/minute) inside the function itself.
--  4) The avatars bucket gets a 5 MB size limit and image-only MIME types.

-- ---------------------------------------------------------------- 1) view
drop view if exists public.friend_profiles;

-- ------------------------------------------------------- 2) friendship RLS
drop policy if exists "friendships participant" on public.friendships;
drop policy if exists "friendships read" on public.friendships;
drop policy if exists "friendships insert pending" on public.friendships;
drop policy if exists "friendships update participant" on public.friendships;
drop policy if exists "friendships delete participant" on public.friendships;

create policy "friendships read" on public.friendships for select
  using (auth.uid() in (requester_id, addressee_id));

create policy "friendships insert pending" on public.friendships for insert
  with check (auth.uid() = requester_id and status = 'pending');

create policy "friendships update participant" on public.friendships for update
  using (auth.uid() in (requester_id, addressee_id))
  with check (auth.uid() in (requester_id, addressee_id));

create policy "friendships delete participant" on public.friendships for delete
  using (auth.uid() in (requester_id, addressee_id));

-- Transition guard: RLS decides WHO may touch a row; this trigger decides
-- WHAT may change. Legal moves only:
--   insert            -> must start as 'pending', requester = caller
--   pending->accepted -> only the addressee (the person who was asked)
--   *->blocked        -> either party
--   mute flags        -> only the party who owns that flag
--   parties           -> immutable
create or replace function public.guard_friendship() returns trigger
language plpgsql set search_path = public
as 'begin
  if tg_op = ''INSERT'' then
    if new.status <> ''pending'' then
      raise exception ''friendships must start as pending'';
    end if;
    if new.requester_id <> auth.uid() then
      raise exception ''requester must be the signed-in user'';
    end if;
    return new;
  end if;
  if tg_op = ''UPDATE'' then
    if new.requester_id <> old.requester_id or new.addressee_id <> old.addressee_id then
      raise exception ''friendship parties cannot change'';
    end if;
    if new.status <> old.status and not (
      (old.status = ''pending'' and new.status = ''accepted'' and auth.uid() = old.addressee_id)
      or (new.status = ''blocked'' and (auth.uid() = old.requester_id or auth.uid() = old.addressee_id))
    ) then
      raise exception ''that friendship change is not allowed'';
    end if;
    if new.muted_by_requester <> old.muted_by_requester and auth.uid() <> old.requester_id then
      raise exception ''only the requester can change their own mute setting'';
    end if;
    if new.muted_by_addressee <> old.muted_by_addressee and auth.uid() <> old.addressee_id then
      raise exception ''only the addressee can change their own mute setting'';
    end if;
    return new;
  end if;
  return new;
end';

drop trigger if exists friendships_guard on public.friendships;
create trigger friendships_guard
  before insert or update on public.friendships
  for each row execute function public.guard_friendship();

-- ------------------------------------------------- 3) PIN lookup throttle
create table if not exists public.pin_lookup_hits (
  user_id uuid not null,
  hit_at timestamptz not null default now()
);
alter table public.pin_lookup_hits enable row level security;
-- No policies on purpose: only the security-definer function below uses it.

create or replace function public.find_profile_by_pin(p_pin text)
returns table (id uuid, display_name text, photo_url text)
language plpgsql security definer set search_path = public
as 'declare hits int;
begin
  delete from public.pin_lookup_hits
    where user_id = auth.uid() and hit_at < now() - interval ''5 minutes'';
  select count(*) into hits from public.pin_lookup_hits
    where user_id = auth.uid() and hit_at > now() - interval ''1 minute'';
  if hits >= 20 then
    return;
  end if;
  insert into public.pin_lookup_hits (user_id) values (auth.uid());
  return query
    select p.id, p.display_name, p.photo_url
    from public.profiles p
    where p.pin = upper(p_pin)
    limit 1;
end';

revoke all on function public.find_profile_by_pin(text) from public;
grant execute on function public.find_profile_by_pin(text) to authenticated;

-- ------------------------------------------------------- 4) bucket limits
update storage.buckets
  set file_size_limit = 5242880,
      allowed_mime_types = array['image/png', 'image/jpeg', 'image/webp', 'image/gif']
  where id = 'avatars';

-- ------------------------------------------- 5) profile field hygiene caps
-- A profile is rendered inside friends' apps: cap the display name and make
-- sure a photo URL can only be a bundled avatar reference or an image in
-- this project's own avatars bucket — never an arbitrary external URL that
-- friends' phones would fetch automatically.
alter table public.profiles
  drop constraint if exists profiles_display_name_len;
alter table public.profiles
  add constraint profiles_display_name_len
  check (char_length(display_name) between 1 and 40);

alter table public.profiles
  drop constraint if exists profiles_photo_url_shape;
alter table public.profiles
  add constraint profiles_photo_url_shape
  check (
    photo_url is null
    or photo_url like 'avatar:%'
    or photo_url like 'https://fptplpkkukpyploqmcdx.supabase.co/storage/v1/object/public/avatars/%'
  );
