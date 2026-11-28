/**
 * Server-side talk-session registry — the server is the single
 * source of truth for "is a talk live right now" (1.5.1).
 *
 * Why: in 1.5.0 the truth lived only on the receiving phone, and a
 * client-side bug (silence RTP from a muted track refreshing the
 * session clock) made a finished talk look alive forever. Now the
 * server opens a session on talk-start, refreshes it ONLY on
 * talk-ping heartbeats from the sender, closes it on talk-end, on
 * the sender's disconnect, or when the heartbeat is older than
 * HEARTBEAT_TIMEOUT_MS — and tells the receiver `talk-expired` so
 * its UI clears immediately instead of trusting local timers.
 *
 * Pure and clock-injected, like the shared client state machine.
 */
export interface ServerTalkSession {
  id: string;
  from: string;
  to: string;
  startedAt: number;
  lastBeatAt: number;
}

export const HEARTBEAT_TIMEOUT_MS = 3_000;

export class ServerTalkSessions {
  private byPair = new Map<string, ServerTalkSession>();
  private key(from: string, to: string): string { return `${from}→${to}`; }

  /** talk-start from `from` to `to`. A new start replaces any old
   *  session for the pair (a re-press is a new talk). */
  start(from: string, to: string, id: string, now: number): ServerTalkSession {
    const s: ServerTalkSession = { id, from, to, startedAt: now, lastBeatAt: now };
    this.byPair.set(this.key(from, to), s);
    return s;
  }

  /** talk-ping heartbeat. Only refreshes when the session id
   *  matches (or the client sent none — older app versions). */
  ping(from: string, to: string, id: string | undefined, now: number): boolean {
    const s = this.byPair.get(this.key(from, to));
    if (!s) return false;
    if (id && s.id && id !== s.id) return false;
    s.lastBeatAt = now;
    return true;
  }

  /** Explicit end. Returns the ended session, or null when the id
   *  doesn't match (a late end for an old talk must not kill a new
   *  one). */
  end(from: string, to: string, id?: string): ServerTalkSession | null {
    const k = this.key(from, to);
    const s = this.byPair.get(k);
    if (!s) return null;
    if (id && s.id && id !== s.id) return null;
    this.byPair.delete(k);
    return s;
  }

  /** Remove and return every session involving `userId` (their
   *  socket dropped). */
  dropUser(userId: string): ServerTalkSession[] {
    // Only sessions the user SENDS die with their socket (the
    // receiver is notified via talk-expired). Sessions ADDRESSED TO
    // the user survive their disconnect: the sender may still be
    // holding to talk, and a receiver who reconnects within the
    // heartbeat window late-joins (server announces talk-live). If
    // the sender also stops pinging, the sweeper expires it.
    const out: ServerTalkSession[] = [];
    for (const [k, s] of this.byPair) {
      if (s.from === userId) { this.byPair.delete(k); out.push(s); }
    }
    return out;
  }

  /** Remove and return sessions whose heartbeat has gone stale. */
  sweepExpired(now: number): ServerTalkSession[] {
    const out: ServerTalkSession[] = [];
    for (const [k, s] of this.byPair) {
      if (now - s.lastBeatAt > HEARTBEAT_TIMEOUT_MS) { this.byPair.delete(k); out.push(s); }
    }
    return out;
  }

  get(from: string, to: string): ServerTalkSession | undefined { return this.byPair.get(this.key(from, to)); }
  /** Live sessions addressed TO a user (late join on reconnect). */
  forUser(userId: string): ServerTalkSession[] {
    const out: ServerTalkSession[] = [];
    for (const s of this.byPair.values()) if (s.to === userId) out.push(s);
    return out;
  }
  size(): number { return this.byPair.size; }
}

/** A talk push is only meaningful while the talk is fresh. FCM can
 *  deliver late; anything older than this is history, not news. */
export const TALK_PUSH_FRESH_MS = 15_000;

/** Validate a talk-push payload (session id + timestamp) on the
 *  receiving client: fresh, and not for an already-ended session. */
export function isTalkPushActionable(p: { sess?: string; ts?: number }, now: number, endedIds: ReadonlySet<string>): boolean {
  if (!p.sess || typeof p.ts !== "number") return false;
  if (now - p.ts > TALK_PUSH_FRESH_MS) return false;
  if (p.ts - now > 5_000) return false; // clock skew guard
  return !endedIds.has(p.sess);
}
