import type { Friendship, UserStatus } from "@voxa/shared";
// In-memory store mirroring the Supabase schema. In production the same
// operations run against Postgres + RLS; the rules are identical (shared lib).
export interface ProfileRec { id: string; displayName: string; pin: string; status: UserStatus; mutedPeers: Set<string>; }
const profiles = new Map<string, ProfileRec>();
const byPin = new Map<string, string>();
const friendships = new Map<string, Friendship>();
const pairKey = (a: string, b: string) => [a, b].sort().join(":");
export const store = {
  reset(){ profiles.clear(); byPin.clear(); friendships.clear(); },
  upsertProfile(p: ProfileRec){ const old = profiles.get(p.id); if (old && old.pin !== p.pin) byPin.delete(old.pin); profiles.set(p.id, p); byPin.set(p.pin, p.id); },
  getProfile(id: string){ return profiles.get(id); },
  findByPin(pin: string){ const id = byPin.get(pin); return id ? profiles.get(id) : undefined; },
  getFriendship(a: string, b: string){ return friendships.get(pairKey(a, b)) ?? null; },
  request(a: string, b: string): Friendship { const k = pairKey(a, b); const ex = friendships.get(k); if (ex) return ex; const f: Friendship = { id: k, requester_id: a, addressee_id: b, status: "pending", muted_by_requester: false, muted_by_addressee: false }; friendships.set(k, f); return f; },
  setStatus(a: string, b: string, status: Friendship["status"]){ const f = friendships.get(pairKey(a, b)); if (f) f.status = status; return f ?? null; },
  friendIdsOf(id: string): string[] { const out: string[] = []; friendships.forEach((f) => { if (f.status !== "accepted") return; if (f.requester_id === id) out.push(f.addressee_id); else if (f.addressee_id === id) out.push(f.requester_id); }); return out; },
};
