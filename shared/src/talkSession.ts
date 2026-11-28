/**
 * Talk-session state machine — the single source of truth for "is
 * someone actually talking to me right now".
 *
 * Why this exists (the stuck-"Receiving" bug): the receiver used to
 * show "Receiving / X is talking" from the moment a talk-start signal
 * arrived until a talk-end signal arrived. If talk-end was ever lost
 * — sender's app killed, socket dropped, network switched — the
 * state stuck FOREVER, showing "Receiving" with nobody talking.
 *
 * The rule now: a session lives only while it is being fed.
 *  - talk-start opens it (with a unique session id),
 *  - talk-ping heartbeats (sender sends every ~2 s while talking)
 *    and actual inbound audio packets keep it alive,
 *  - talk-end closes it immediately,
 *  - and three independent expiries close it when the feed stops:
 *    no signal for 4 s, no audio at all within 5 s of starting, or
 *    audio that stops flowing for 3 s.
 * Pure and clock-injected so it is fully unit-testable.
 */
export interface TalkSessionState {
  peerId: string;
  sessionId: string;
  startedAt: number;
  lastSignalAt: number;
  lastPacketAt: number;
  packetsSeen: boolean;
}

export const TALK_SIGNAL_TIMEOUT_MS = 4_000;
export const TALK_FIRST_AUDIO_TIMEOUT_MS = 5_000;
export const TALK_AUDIO_STALL_MS = 3_000;

export class TalkSessions {
  private cur: TalkSessionState | null = null;

  current(): TalkSessionState | null { return this.cur; }

  /** A talk-start arrived. A new session replaces any previous one. */
  start(peerId: string, sessionId: string, now: number): TalkSessionState {
    this.cur = { peerId, sessionId, startedAt: now, lastSignalAt: now, lastPacketAt: 0, packetsSeen: false };
    return this.cur;
  }

  /** A heartbeat arrived. Refreshes the session for that peer; a
   *  heartbeat for a peer with no session is ignored (a talk-start
   *  must open a session first, so stray/late pings can't resurrect
   *  a finished talk). Returns true if it refreshed a live session. */
  ping(peerId: string, sessionId: string, now: number): boolean {
    if (!this.cur || this.cur.peerId !== peerId) return false;
    this.cur.lastSignalAt = now;
    if (sessionId) this.cur.sessionId = sessionId;
    return true;
  }

  /** Inbound audio packets were observed arriving for this peer.
   *  Packets refresh the packet clock (the audio-stall expiry), but
   *  they must NOT refresh the signal clock on their own: a muted
   *  WebRTC track keeps sending silence RTP, so packets flow forever
   *  after a talk ends if the talk-end signal is lost. Only a real
   *  signal (talk-start / talk-ping) or a packet burst arriving while
   *  a signal-fresh session exists proves the sender is alive. This
   *  separation is the 1.5.1 fix for the stuck "is talking" banner:
   *  in 1.5.0, packet() refreshed lastSignalAt, so the 4 s signal
   *  expiry could never fire while silence packets flowed. */
  packet(peerId: string, now: number): void {
    if (!this.cur || this.cur.peerId !== peerId) return;
    this.cur.lastPacketAt = now;
    this.cur.packetsSeen = true;
  }

  /** Explicit end (talk-end, peer went offline, PC failed). Clears
   *  only when the peer matches (and the session, when one is given),
   *  so a late end for an old session can't kill a new one. */
  end(peerId: string, sessionId?: string): boolean {
    if (!this.cur || this.cur.peerId !== peerId) return false;
    if (sessionId && this.cur.sessionId && sessionId !== this.cur.sessionId) return false;
    this.cur = null;
    return true;
  }

  clear(): void { this.cur = null; }

  /** THE GATE (1.6.0) — the only predicate UI may use to show
   *  "X is talking / Receiving": a session exists, real audio
   *  packets have been seen for it, and it is not expired. Every
   *  other path that used to set the talking UI directly (notably
   *  pc.ontrack on the receiver, which fires for a warm connection's
   *  muted silence track) bypassed the referee and produced ghost
   *  "is talking" states that nothing could clear. */
  visible(now: number): boolean {
    const s = this.cur;
    return !!s && s.packetsSeen && !this.expired(now);
  }

  /** Should the current session be considered dead at `now`? */
  expired(now: number): boolean {
    const s = this.cur;
    if (!s) return false;
    if (now - s.lastSignalAt > TALK_SIGNAL_TIMEOUT_MS) return true;
    if (!s.packetsSeen && now - s.startedAt > TALK_FIRST_AUDIO_TIMEOUT_MS) return true;
    if (s.packetsSeen && s.lastPacketAt > 0 && now - s.lastPacketAt > TALK_AUDIO_STALL_MS) return true;
    return false;
  }
}
