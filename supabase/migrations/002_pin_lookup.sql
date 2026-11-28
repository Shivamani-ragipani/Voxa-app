-- 002: safe PIN lookup + pending-request profile reads
-- PIN lookup must work for non-friends, but must never expose the directory:
-- the RPC returns at most one row (id, display_name, photo_url) for an exact PIN.
create or replace function public.find_profile_by_pin(p_pin text)
returns table (id uuid, display_name text, photo_url text)
language sql security definer set search_path = public as $$
  select p.id, p.display_name, p.photo_url from public.profiles p where p.pin = upper(p_pin) limit 1;
$$;
revoke all on function public.find_profile_by_pin(text) from public;
grant execute on function public.find_profile_by_pin(text) to authenticated;
-- A user may read the profile of someone with a PENDING request between them
-- (so the Requests screen can show who asked), in addition to accepted friends.
create policy "profiles pending read" on public.profiles for select using (
  exists (select 1 from public.friendships f where f.status='pending'
    and ((f.requester_id=auth.uid() and f.addressee_id=profiles.id)
      or (f.addressee_id=auth.uid() and f.requester_id=profiles.id)))
);
-- Avatars bucket (profile photos)
insert into storage.buckets (id, name, public) values ('avatars','avatars', true) on conflict (id) do nothing;
create policy "avatars public read" on storage.objects for select using (bucket_id='avatars');
create policy "avatars owner write" on storage.objects for insert with check (bucket_id='avatars' and auth.uid()::text = (storage.foldername(name))[1]);
create policy "avatars owner update" on storage.objects for update using (bucket_id='avatars' and auth.uid()::text = (storage.foldername(name))[1]);
