import { supabase } from "./supabase";
import { generatePin, type UserStatus } from "@voxa/shared";
export interface DbProfile { id: string; display_name: string; photo_url: string | null; pin: string; status: UserStatus; }
export interface DbFriendship { id: string; requester_id: string; addressee_id: string; status: "pending"|"accepted"|"blocked"; muted_by_requester: boolean; muted_by_addressee: boolean; blocked_by?: string | null; }
const sb = () => { if (!supabase) throw new Error("Supabase not configured"); return supabase; };
export async function authUid(): Promise<string | null> { const { data } = await sb().auth.getUser(); return data.user?.id ?? null; }
export async function bootstrapProfile(uid: string, name: string): Promise<{ profile: DbProfile; created: boolean }> {
  const client = sb();
  const { data } = await client.from("profiles").select("*").eq("id", uid).maybeSingle();
  if (data) return { profile: data as DbProfile, created: false };
  for (let i = 0; i < 6; i++) {
    const pin = generatePin();
    const { data: created, error } = await client.from("profiles").insert({ id: uid, display_name: name || "Friend", pin }).select("*").single();
    if (!error && created) return { profile: created as DbProfile, created: true };
    if (error && !/duplicate|unique/i.test(error.message)) throw error;
  }
  throw new Error("Could not create a unique PIN. Try again.");
}
export async function fetchFriendships(uid: string): Promise<DbFriendship[]> {
  // select("*") on purpose: blocked_by is an optional (v4) column — naming it
  // explicitly would break sync entirely on projects that have not run v4.
  const { data, error } = await sb().from("friendships").select("*").or(`requester_id.eq.${uid},addressee_id.eq.${uid}`);
  if (error) throw error; return (data ?? []) as DbFriendship[];
}
export async function fetchProfiles(ids: string[]): Promise<DbProfile[]> {
  if (!ids.length) return [];
  const { data, error } = await sb().from("profiles").select("id,display_name,photo_url,status").in("id", ids);
  if (error) throw error; return (data ?? []) as unknown as DbProfile[];
}
export async function requestByPin(uid: string, pin: string): Promise<boolean> {
  const client = sb();
  const { data } = await client.rpc("find_profile_by_pin", { p_pin: pin });
  const row = Array.isArray(data) ? data[0] : data;
  if (!row || row.id === uid) return false;
  const { error } = await client.from("friendships").insert({ requester_id: uid, addressee_id: row.id, status: "pending" });
  if (error) throw error;
  return true;
}
async function pairQuery(uid: string, otherId: string){
  const { data } = await sb().from("friendships").select("*").or(`and(requester_id.eq.${uid},addressee_id.eq.${otherId}),and(requester_id.eq.${otherId},addressee_id.eq.${uid})`).order("created_at", { ascending: true }).limit(1);
  return { data: (data && data[0]) || null };
}
export async function acceptFriend(uid: string, otherId: string){ const { data } = await pairQuery(uid, otherId); if (data && data.status === "pending") await sb().from("friendships").update({ status: "accepted" }).eq("id", data.id); }
export async function ignoreFriend(uid: string, otherId: string){ const { data } = await pairQuery(uid, otherId); if (data && data.status === "pending") await sb().from("friendships").delete().eq("id", data.id); }
export async function blockFriend(uid: string, otherId: string){ const { data } = await pairQuery(uid, otherId); if (!data) return;
  const withBy = await sb().from("friendships").update({ status: "blocked", blocked_by: uid }).eq("id", data.id);
  if (withBy.error) await sb().from("friendships").update({ status: "blocked" }).eq("id", data.id); }
export async function unblockFriend(uid: string, otherId: string){ const { data } = await pairQuery(uid, otherId); if (data && data.status === "blocked") await sb().from("friendships").delete().eq("id", data.id); }
export async function setMuted(uid: string, otherId: string, muted: boolean){ const { data } = await pairQuery(uid, otherId); if (!data) return; const col = data.requester_id === uid ? "muted_by_requester" : "muted_by_addressee"; await sb().from("friendships").update({ [col]: muted }).eq("id", data.id); }
export async function setMyStatus(uid: string, status: UserStatus){ await sb().from("profiles").update({ status }).eq("id", uid); }
export async function updateMyProfile(uid: string, patch: { display_name?: string; photo_url?: string | null }){ const { error } = await sb().from("profiles").update(patch).eq("id", uid); if (error) throw error; }
export async function rotateMyPin(uid: string): Promise<string> {
  for (let i = 0; i < 6; i++) { const pin = generatePin(); const { error } = await sb().from("profiles").update({ pin }).eq("id", uid); if (!error) return pin; if (!/duplicate|unique/i.test(error.message)) throw error; }
  throw new Error("Could not rotate PIN. Try again.");
}
export async function deleteMyAccount(){ const { error } = await sb().rpc("delete_my_account"); if (error) throw error; await sb().auth.signOut(); }
export async function savePushToken(uid: string, token: string, platform: string){
  await sb().from("push_tokens").upsert({ user_id: uid, token, platform }, { onConflict: "user_id,token" });
}

export async function changePassword(newPassword: string): Promise<void> {
  const { error } = await sb().auth.updateUser({ password: newPassword });
  if (error) throw error;
}
export async function signOutUser(): Promise<void> { await sb().auth.signOut().catch(() => {}); }
/** Upload a custom profile photo to the avatars bucket; returns its public URL. */
export async function uploadAvatar(uid: string, file: File): Promise<string> {
  const client = sb();
  const ext = (file.name.split(".").pop() || "jpg").toLowerCase().replace(/[^a-z0-9]/g, "") || "jpg";
  const path = `${uid}/${Date.now()}.${ext}`;
  const { error } = await client.storage.from("avatars").upload(path, file, { upsert: true, contentType: file.type || "image/jpeg" });
  if (error) throw error;
  return client.storage.from("avatars").getPublicUrl(path).data.publicUrl;
}
