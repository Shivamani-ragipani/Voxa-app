/**
 * Offline Mode primitives (1.8.0) — everything here is pure and
 * clock-injected so it is unit-testable without a phone, a network,
 * or a server. Three pieces:
 *
 * 1. LocalSessionRegistry — the group-owner phone's talk-session
 *    truth, mirroring the cloud server's registry semantics
 *    (server/src/lib/serverTalkSessions.ts): a session opens on
 *    talk-start, is refreshed ONLY by talk-ping heartbeats, closes
 *    on talk-end / owner-observed disconnect / heartbeat older than
 *    3 s, and produces talk-expired notices so receivers clear
 *    their UI immediately. Same rules, local host.
 *
 * 2. LocalSignalingHub — routes signaling messages between
 *    attached endpoints (one per phone in the Wi-Fi Direct group),
 *    applying the registry to talk messages exactly as the cloud
 *    relay does. In production the hub lives in the group-owner
 *    phone's app instance and endpoints are backed by local
 *    sockets; in tests endpoints are in-memory — the message
 *    handling is identical either way.
 *
 * 3. Offline friend payloads — the QR/code a user shows in person
 *    to be added as an offline friend: `voxa-off:1:<base64url>` of
 *    { id, name, pub }. No server, no PIN lookup: possession of
 *    the code, exchanged face-to-face, IS the introduction. The
 *    fingerprint is a short hash of the public key so two people
 *    can compare it aloud if they want to be careful.
 */

export interface LocalTalkSession { id: string; from: string; to: string; startedAt: number; lastBeatAt: number }
export const LOCAL_HEARTBEAT_TIMEOUT_MS = 3_000;

export class LocalSessionRegistry {
  private byPair = new Map<string, LocalTalkSession>();
  private key(from: string, to: string): string { return `${from}→${to}`; }

  start(from: string, to: string, id: string, now: number): LocalTalkSession {
    const s: LocalTalkSession = { id, from, to, startedAt: now, lastBeatAt: now };
    this.byPair.set(this.key(from, to), s);
    return s;
  }

  ping(from: string, to: string, id: string | undefined, now: number): boolean {
    const s = this.byPair.get(this.key(from, to));
    if (!s) return false;
    if (id && s.id && id !== s.id) return false;
    s.lastBeatAt = now;
    return true;
  }

  end(from: string, to: string, id?: string): LocalTalkSession | null {
    const k = this.key(from, to);
    const s = this.byPair.get(k);
    if (!s) return null;
    if (id && s.id && id !== s.id) return null;
    this.byPair.delete(k);
    return s;
  }

  /** Sessions where `userId` is sender or receiver. */
  forUser(userId: string): LocalTalkSession[] {
    return [...this.byPair.values()].filter((s) => s.from === userId || s.to === userId);
  }

  /** Drop every session OWNED (sent) by a disconnected user;
   *  sessions addressed TO them survive while their sender keeps
   *  heartbeating (same rule the cloud relay learned in 1.6.0). */
  dropUser(userId: string): LocalTalkSession[] {
    const dropped: LocalTalkSession[] = [];
    for (const [k, s] of this.byPair) {
      if (s.from === userId) { this.byPair.delete(k); dropped.push(s); }
    }
    return dropped;
  }

  /** Remove sessions whose heartbeat is stale; returns them so the
   *  hub can notify the receivers (talk-expired). */
  expire(now: number): LocalTalkSession[] {
    const dead: LocalTalkSession[] = [];
    for (const [k, s] of this.byPair) {
      if (now - s.lastBeatAt > LOCAL_HEARTBEAT_TIMEOUT_MS) { this.byPair.delete(k); dead.push(s); }
    }
    return dead;
  }
}

/** The signaling message shape the hub routes — structurally the
 *  same as the client's SignalMsg and the cloud relay's messages. */
export interface HubMsg {
  from?: string;
  to?: string;
  type: string;
  sess?: string;
  [k: string]: unknown;
}

export interface HubEndpoint {
  id: string;
  deliver: (m: HubMsg) => void;
}

const HUB_TYPES = new Set(["offer", "answer", "ice", "talk-start", "talk-ping", "talk-end", "poke"]);

export class LocalSignalingHub {
  readonly registry = new LocalSessionRegistry();
  private endpoints = new Map<string, HubEndpoint>();

  attach(ep: HubEndpoint): void { this.endpoints.set(ep.id, ep); }

  /** Detach a phone (socket closed / left the group): its owned
   *  sessions drop and their receivers are told talk-expired —
   *  nobody is left showing a stuck "talking". */
  detach(id: string, now: number): void {
    this.endpoints.delete(id);
    for (const s of this.registry.dropUser(id)) {
      this.endpoints.get(s.to)?.deliver({ type: "talk-expired", from: s.from, to: s.to, sess: s.id, ts: now });
    }
  }

  /** One message arriving from an attached phone. Mirrors the
   *  cloud relay: allow-list, stamp, register talk sessions, then
   *  deliver to the addressed endpoint only. */
  receive(fromId: string, raw: HubMsg, now: number): void {
    if (!raw || typeof raw.type !== "string" || !HUB_TYPES.has(raw.type)) return;
    if (!raw.to || raw.to === fromId) return;
    const target = this.endpoints.get(raw.to);
    if (!target) return;
    const msg: HubMsg = { ...raw, from: fromId, ts: now };
    if (raw.type === "talk-start") this.registry.start(fromId, raw.to, raw.sess ?? "", now);
    else if (raw.type === "talk-ping") this.registry.ping(fromId, raw.to, raw.sess, now);
    else if (raw.type === "talk-end") this.registry.end(fromId, raw.to, raw.sess);
    target.deliver(msg);
  }

  /** Periodic sweep (the owner app runs this every second):
   *  expired sessions notify their receivers. */
  sweep(now: number): void {
    for (const s of this.registry.expire(now)) {
      this.endpoints.get(s.to)?.deliver({ type: "talk-expired", from: s.from, to: s.to, sess: s.id, ts: now });
    }
  }

  /** Sessions currently live for a user (late-join truth). */
  liveFor(userId: string): LocalTalkSession[] { return this.registry.forUser(userId); }
}

/* ---------------- Offline friend payloads ---------------- */

export interface OfflineFriendPayload { id: string; name: string; pub: string }

const PAYLOAD_PREFIX = "voxa-off:1:";

function b64urlEncode(s: string): string {
  const bytes = new TextEncoder().encode(s);
  let bin = "";
  bytes.forEach((b) => { bin += String.fromCharCode(b); });
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}
function b64urlDecode(s: string): string {
  const bin = atob(s.replace(/-/g, "+").replace(/_/g, "/"));
  const bytes = Uint8Array.from(bin, (c) => c.charCodeAt(0));
  return new TextDecoder().decode(bytes);
}

/** Short human-comparable fingerprint of a public key: FNV-1a over
 *  the key, rendered as 4 groups of 4 hex chars. Not a security
 *  proof by itself — a sanity check two people can read aloud. */
export function computeFingerprint(pub: string): string {
  let h1 = 0x811c9dc5; let h2 = 0x01000193;
  for (let i = 0; i < pub.length; i++) {
    const c = pub.charCodeAt(i);
    h1 = Math.imul(h1 ^ c, 0x01000193) >>> 0;
    h2 = Math.imul(h2 ^ (c + i), 0x85ebca6b) >>> 0;
  }
  const hex = (h1.toString(16).padStart(8, "0") + h2.toString(16).padStart(8, "0")).toUpperCase();
  return `${hex.slice(0, 4)}-${hex.slice(4, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}`;
}

export function encodeFriendPayload(p: OfflineFriendPayload): string {
  if (!p.id || !p.name || !p.pub) throw new Error("friend payload needs id, name and pub");
  return PAYLOAD_PREFIX + b64urlEncode(JSON.stringify({ id: p.id, name: p.name.slice(0, 40), pub: p.pub }));
}

export function decodeFriendPayload(s: string): OfflineFriendPayload {
  const t = s.trim();
  if (!t.startsWith(PAYLOAD_PREFIX)) throw new Error("not a Voxa offline friend code");
  let obj: unknown;
  try { obj = JSON.parse(b64urlDecode(t.slice(PAYLOAD_PREFIX.length))); }
  catch { throw new Error("friend code is damaged"); }
  const o = obj as Partial<OfflineFriendPayload>;
  if (!o || typeof o.id !== "string" || !o.id || typeof o.name !== "string" || !o.name || typeof o.pub !== "string" || !o.pub) {
    throw new Error("friend code is incomplete");
  }
  return { id: o.id, name: o.name.slice(0, 40), pub: o.pub };
}

/** ICE config rule (tested): offline sessions use host candidates
 *  only — no STUN, no TURN, they need internet and mean nothing on
 *  one local link. Online sessions keep whatever config they had. */
export function iceConfigForMode<T>(mode: "online" | "offline", onlineConfig: T): T | { iceServers: [] } {
  return mode === "offline" ? { iceServers: [] } : onlineConfig;
}
