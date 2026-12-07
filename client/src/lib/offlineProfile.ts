import { computeFingerprint, type OfflineFriendPayload } from "@voxa/shared";

/**
 * Offline identity (1.8.0) — local only, by design. No email, no
 * password, no Supabase: a display name, a bundled avatar, and a
 * device-generated ID + public key, all stored on this device.
 * The fingerprint (a short hash of the public key) is what the
 * friend code carries so two people can compare it in person.
 */
export interface OfflineProfile { id: string; name: string; avatar: string; pub: string }
export interface OfflineFriend { id: string; name: string; fp: string; addedAt: number }

const PROFILE_KEY = "voxa:offline-profile";
const FRIENDS_KEY = "voxa:offline-friends";

function randHex(bytes: number): string {
  const a = new Uint8Array(bytes);
  crypto.getRandomValues(a);
  return [...a].map((b) => b.toString(16).padStart(2, "0")).join("");
}

export function loadOfflineProfile(): OfflineProfile | null {
  try {
    const raw = localStorage.getItem(PROFILE_KEY);
    if (!raw) return null;
    const p = JSON.parse(raw) as OfflineProfile;
    return p && p.id && p.name ? p : null;
  } catch { return null; }
}

export function createOfflineProfile(name: string, avatar: string): OfflineProfile {
  const p: OfflineProfile = { id: `off-${randHex(8)}`, name: name.trim().slice(0, 40), avatar, pub: `pk-${randHex(16)}` };
  try { localStorage.setItem(PROFILE_KEY, JSON.stringify(p)); } catch { /* storage full/blocked */ }
  return p;
}

export function myFriendPayload(p: OfflineProfile): OfflineFriendPayload {
  return { id: p.id, name: p.name, pub: p.pub };
}
export function myFingerprint(p: OfflineProfile): string { return computeFingerprint(p.pub); }

export function loadOfflineFriends(): OfflineFriend[] {
  try {
    const raw = localStorage.getItem(FRIENDS_KEY);
    const arr = raw ? (JSON.parse(raw) as OfflineFriend[]) : [];
    return Array.isArray(arr) ? arr : [];
  } catch { return []; }
}

export function addOfflineFriend(payload: OfflineFriendPayload): OfflineFriend {
  const friends = loadOfflineFriends();
  const f: OfflineFriend = { id: payload.id, name: payload.name, fp: computeFingerprint(payload.pub), addedAt: Date.now() };
  const next = [...friends.filter((x) => x.id !== f.id), f];
  try { localStorage.setItem(FRIENDS_KEY, JSON.stringify(next)); } catch { /* ignore */ }
  return f;
}

export function removeOfflineFriend(id: string): void {
  try { localStorage.setItem(FRIENDS_KEY, JSON.stringify(loadOfflineFriends().filter((x) => x.id !== id))); } catch { /* ignore */ }
}
