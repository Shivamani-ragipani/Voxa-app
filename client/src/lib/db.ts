import { supabase } from "./supabase";
import { generatePin, type UserStatus } from "@voxa/shared";
import { netKind, retryTransient, timeoutSignal } from "./net";
import { reportSocialPush } from "./socialPush";
export interface DbProfile { id: string; display_name: string; photo_url: string | null; pin: string; status: UserStatus; last_seen?: string | null; }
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
  // last_seen exists only after the v7 migration; if the column is not
  // there yet, fall back to the old column set so sync never breaks
  // (presence then simply behaves like the pre-v7 app).
  const withPresence = await sb().from("profiles").select("id,display_name,photo_url,status,last_seen").in("id", ids);
  if (!withPresence.error) return (withPresence.data ?? []) as unknown as DbProfile[];
  const { data, error } = await sb().from("profiles").select("id,display_name,photo_url,status").in("id", ids);
  if (error) throw error; return (data ?? []) as unknown as DbProfile[];
}
/** Presence heartbeat: stamp my profile as seen-now. Best-effort — a
 *  missing v7 column or a network blip must never surface as an error. */
export async function touchPresence(uid: string): Promise<void> {
  try { await sb().from("profiles").update({ last_seen: new Date().toISOString() }).eq("id", uid); } catch { /* presence is best-effort */ }
}
/**
 * Make sure the access token is fresh BEFORE a user-initiated action.
 * Right after app launch the stored token can be expired or mid-refresh;
 * the first request then fails with a JWT error. Refreshing up front (and
 * again before a retry) removes that whole class of "first tap fails,
 * second tap works".
 */
export async function ensureFreshSession(): Promise<void> {
  const client = sb();
  const { data } = await client.auth.getSession();
  if (!data.session) throw new Error("Not signed in");
  const expMs = (data.session.expires_at ?? 0) * 1000;
  if (expMs - Date.now() < 60_000) {
    const { error } = await client.auth.refreshSession();
    if (error) throw error;
  }
}

export type PinOutcome =
  | { kind: "sent"; name: string; photo?: string }
  | { kind: "not_found" }
  | { kind: "self" }
  | { kind: "already_friends"; name: string }
  | { kind: "already_sent"; name: string }
  | { kind: "incoming"; name: string }
  | { kind: "blocked" }
  | { kind: "failed"; reason: "offline" | "timeout" | "server" | "auth" | "unknown" };

/**
 * The full add-by-PIN flow, as one idempotent, retried operation:
 * lookup → check the existing pair state → insert only if needed.
 * Every outcome is typed so the UI can say exactly what happened
 * ("PIN not found" vs "already friends" vs "no internet") instead of
 * one generic error — and a retry after a lost response re-checks the
 * pair first, so it can never create a duplicate or lie about success.
 * (The 1.3.2 version swallowed the RPC's error and ignored the
 * not-found result, which produced both false failures and false
 * "Request sent" claims.)
 */
export async function requestByPin(uid: string, pin: string, onRetry?: (attempt: number) => void): Promise<PinOutcome> {
  const client = sb();
  try {
    await ensureFreshSession();
    return await retryTransient(async () => {
      const { signal, cancel } = timeoutSignal(9_000);
      try {
        const { data, error } = await client.rpc("find_profile_by_pin", { p_pin: pin }).abortSignal(signal);
        if (error) throw error;
        const row = (Array.isArray(data) ? data[0] : data) as { id: string; display_name: string; photo_url: string | null } | undefined;
        if (!row) return { kind: "not_found" } as PinOutcome;
        if (row.id === uid) return { kind: "self" } as PinOutcome;
        const { data: pair } = await pairQuery(uid, row.id, signal);
        if (pair) {
          if (pair.status === "accepted") return { kind: "already_friends", name: row.display_name } as PinOutcome;
          if (pair.status === "blocked") return { kind: "blocked" } as PinOutcome;
          if (pair.status === "pending") return (pair.requester_id === uid ? { kind: "already_sent", name: row.display_name } : { kind: "incoming", name: row.display_name }) as PinOutcome;
        }
        const ins = await client.from("friendships").insert({ requester_id: uid, addressee_id: row.id, status: "pending" }).abortSignal(signal);
        if (ins.error) {
          if (/duplicate|unique|23505/i.test(`${ins.error.code ?? ""} ${ins.error.message}`)) return { kind: "already_sent", name: row.display_name } as PinOutcome;
          throw ins.error;
        }
        // If their app is closed, the server pushes the request to
        // them (it re-verifies the pair state before sending).
        void reportSocialPush(row.id, "request");
        return { kind: "sent", name: row.display_name, photo: row.photo_url ?? undefined } as PinOutcome;
      } finally { cancel(); }
    }, { tries: 3, baseMs: 900, onRetry: (a) => onRetry?.(a), beforeRetry: async (kind) => { if (kind === "auth") await ensureFreshSession(); } });
  } catch (e) {
    const kind = netKind(e);
    return { kind: "failed", reason: kind === "fatal" ? "unknown" : kind };
  }
}
async function pairQuery(uid: string, otherId: string, signal?: AbortSignal){
  let q = sb().from("friendships").select("*").or(`and(requester_id.eq.${uid},addressee_id.eq.${otherId}),and(requester_id.eq.${otherId},addressee_id.eq.${uid})`).order("created_at", { ascending: true }).limit(1);
  if (signal) q = q.abortSignal(signal);
  const { data } = await q;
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
