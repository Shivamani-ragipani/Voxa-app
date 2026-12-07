import { randomBytes } from "./random.js";
export const PIN_ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789"; // no 0/O/1/I/L
export function generatePin(length = 8): string {
  const bytes = randomBytes(length);
  let out = "";
  for (let i = 0; i < length; i++) out += PIN_ALPHABET[bytes[i] % PIN_ALPHABET.length];
  return out;
}
export function isValidPin(pin: string): boolean {
  return pin.length === 8 && [...pin].every((c) => PIN_ALPHABET.includes(c));
}
export type UserStatus = "online" | "silent" | "dnd";
export type FriendshipStatus = "pending" | "accepted" | "blocked";
export interface Friendship { id: string; requester_id: string; addressee_id: string; status: FriendshipStatus; muted_by_requester: boolean; muted_by_addressee: boolean; }
export function areAcceptedFriends(f: Friendship | null | undefined): boolean { return !!f && f.status === "accepted"; }
export function isBlockedBetween(f: Friendship | null | undefined): boolean { return !!f && f.status === "blocked"; }
export function canTalk(opts: { friendship: Friendship | null | undefined; targetStatus: UserStatus; muted: boolean }): { ok: boolean; reason?: string } {
  if (!opts.friendship) return { ok: false, reason: "not_friends" };
  if (opts.friendship.status === "blocked") return { ok: false, reason: "blocked" };
  if (opts.friendship.status !== "accepted") return { ok: false, reason: "not_friends" };
  if (opts.muted) return { ok: false, reason: "muted" };
  if (opts.targetStatus === "dnd") return { ok: false, reason: "dnd" };
  return { ok: true };
}
export function canPoke(opts: { friendship: Friendship | null | undefined; targetStatus: UserStatus }): { ok: boolean; reason?: string } {
  const t = canTalk({ ...opts, muted: false });
  if (!t.ok && t.reason !== "dnd") return t;
  if (opts.targetStatus === "dnd") return { ok: false, reason: "dnd" };
  return { ok: true };
}
export const POKE_VARIANTS = ["hey", "yo", "psst", "knock", "buzz", "wave"] as const;
export type PokeVariant = (typeof POKE_VARIANTS)[number];
export const POKE_LABELS: Record<PokeVariant, string> = { hey: "Hey — I'm here", yo: "Yo!", psst: "Psst…", knock: "Knock knock", buzz: "Buzz buzz", wave: "Waving at you" };

export * from "./talkSession.js";
export * from "./floor.js";
export * from "./preroll.js";
export * from "./jitter.js";
export * from "./offline.js";

/**
 * Signaling protocol version (1.7.0): bumped whenever the wire gains
 * semantics an older side would mishandle. History: 1 = talk
 * sessions (1.4), 2 = server-owned sessions + talk-expired +
 * peer-online + generation IDs (1.5.1/1.6.0), 3 = version handshake
 * (hello/welcome), talk-wake receipts, data-only wake pushes
 * (1.7.0). App and server both announce it in the handshake; a
 * mismatch is logged and shown in the debug panel, never fatal —
 * every generation of messages stays backward compatible.
 */
export const PROTOCOL_VERSION = 3;
