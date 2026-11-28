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
