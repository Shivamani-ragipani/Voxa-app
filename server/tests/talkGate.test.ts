import { describe, it, expect } from "vitest";
import { TalkSessions } from "@voxa/shared";

/**
 * Bug A reproduction + gate tests (1.6.0).
 *
 * The ghost banner's last hiding place: rxEngine called beginTalk()
 * from pc.ontrack — a warm connection's track (muted, sending silence
 * RTP) "arriving" set the UI talking state with NO session at all,
 * and nothing ever cleared it. The fix makes the UI a pure function
 * of the session machine: visible(now) === a session exists AND real
 * audio packets were seen AND it is not expired. These tests pin
 * that contract, including a fuzz run over mangled event streams.
 */

type Ev =
  | { k: "start"; peer: string; sess: string }
  | { k: "ping"; peer: string; sess: string }
  | { k: "packet"; peer: string }
  | { k: "end"; peer: string; sess?: string }
  | { k: "offline"; peer: string }
  | { k: "expired-notice"; peer: string; sess?: string };

function apply(s: TalkSessions, e: Ev, t: number): void {
  switch (e.k) {
    case "start": s.start(e.peer, e.sess, t); break;
    case "ping": s.ping(e.peer, e.sess, t); break;
    case "packet": s.packet(e.peer, t); break;
    case "end": s.end(e.peer, e.sess); break;
    case "offline": s.end(e.peer); break;
    case "expired-notice": if (s.current()?.peerId === e.peer && (!e.sess || s.current()?.sessionId === e.sess)) s.clear(); break;
  }
}

describe("the gate: visible() is the ONLY way the UI may show talking", () => {
  it("packets with no session (the ontrack ghost) never show talking", () => {
    const s = new TalkSessions();
    for (let t = 0; t <= 10_000; t += 500) s.packet("vani", t); // silence RTP from a warm, muted track
    expect(s.visible(10_000)).toBe(false);
    expect(s.visible(60_000)).toBe(false);
  });

  it("a talk-start alone (no audio yet) does not show talking", () => {
    const s = new TalkSessions();
    s.start("vani", "s1", 0);
    expect(s.visible(100)).toBe(false);
  });

  it("start + real audio shows talking; end hides it at once", () => {
    const s = new TalkSessions();
    s.start("vani", "s1", 0);
    s.packet("vani", 200);
    expect(s.visible(300)).toBe(true);
    s.end("vani", "s1");
    expect(s.visible(400)).toBe(false);
  });

  it("heartbeats without audio never show talking (signaling-only ghost)", () => {
    const s = new TalkSessions();
    s.start("vani", "s1", 0);
    for (let t = 2_000; t <= 20_000; t += 2_000) s.ping("vani", "s1", t);
    expect(s.visible(20_000)).toBe(false);
  });
});

/** Deterministic PRNG so the fuzz is reproducible. */
function mulberry32(seed: number) {
  return () => {
    seed |= 0; seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

describe("fuzz: mangled event streams always settle to idle", () => {
  it("300 random streams of lost/duplicated/reordered/delayed events", () => {
    const rnd = mulberry32(20261128);
    const peers = ["vani", "tech"];
    for (let run = 0; run < 300; run++) {
      const s = new TalkSessions();
      let t = 0;
      let sessN = 0;
      const n = 5 + Math.floor(rnd() * 40);
      for (let i = 0; i < n; i++) {
        t += Math.floor(rnd() * 1_500);
        const peer = peers[Math.floor(rnd() * peers.length)];
        const r = rnd();
        const sess = `s${Math.max(0, sessN - (rnd() < 0.3 ? 1 : 0))}`; // sometimes a stale id
        if (r < 0.22) { sessN++; apply(s, { k: "start", peer, sess: `s${sessN}` }, t); }
        else if (r < 0.45) apply(s, { k: "ping", peer, sess }, t);
        else if (r < 0.65) apply(s, { k: "packet", peer }, t);
        else if (r < 0.8) apply(s, { k: "end", peer, sess: rnd() < 0.5 ? sess : undefined }, t);
        else if (r < 0.9) apply(s, { k: "offline", peer }, t);
        else apply(s, { k: "expired-notice", peer, sess }, t);
        // Invariant at every step: visible ⇒ a session exists, audio
        // was seen for it, and its signal is fresh at this instant.
        if (s.visible(t)) {
          const c = s.current();
          expect(c, `run ${run}`).not.toBeNull();
          expect(c!.packetsSeen, `run ${run}`).toBe(true);
          expect(t - c!.lastSignalAt, `run ${run}`).toBeLessThanOrEqual(4_000);
        }
      }
      // After the stream ends, silence for 4 s must settle to idle —
      // no matter what was lost, duplicated or reordered.
      expect(s.visible(t + 4_001), `run ${run} settle`).toBe(false);
      expect(s.expired(t + 4_001) || s.current() === null, `run ${run} expired`).toBe(true);
    }
  });
});
