import { describe, it, expect } from "vitest";
import { TalkSessions } from "@voxa/shared";
import { ServerTalkSessions, isTalkPushActionable, HEARTBEAT_TIMEOUT_MS } from "../src/lib/serverTalkSessions.js";

/**
 * 1.5.1 regression suite — the stuck "Vani is talking…" bug.
 *
 * Root cause being pinned down here: a muted WebRTC track keeps
 * sending silence RTP (DTX is off), so on the receiver, packets flow
 * forever after a talk ends. In 1.5.0 the shared state machine let
 * those packets refresh the SIGNAL clock, and the receiver adopted a
 * "media" session unconditionally — so once a talk-end was lost, the
 * "is talking" state could never expire. These tests lock the fixed
 * rules: only signals (or a server declaration) keep/extend a
 * session's signal life; packets only feed the audio clocks; the
 * server expires sessions on heartbeat loss and disconnect; stale or
 * ended-session pushes are not actionable.
 */

const A = "alice"; const B = "bob";

describe("client session machine — the regression itself", () => {
  it("silence packets after a lost talk-end can NOT keep a session alive", () => {
    const s = new TalkSessions();
    s.start(B, "s1", 0);
    s.packet(B, 500); // real audio at the start
    // talk-end is LOST. Sender's track is now muted but the warm
    // connection keeps sending silence RTP — packets keep arriving:
    for (let t = 1_000; t <= 30_000; t += 1_000) s.packet(B, t);
    // The signal clock was never refreshed by packets → expired.
    expect(s.expired(4_500)).toBe(true);
    expect(s.expired(30_000)).toBe(true);
  });

  it("normal talk: heartbeats + packets keep it alive, end clears it", () => {
    const s = new TalkSessions();
    s.start(B, "s1", 0);
    s.ping(B, "s1", 2_000); s.packet(B, 2_100);
    s.ping(B, "s1", 4_000); s.packet(B, 4_100);
    expect(s.expired(5_000)).toBe(false);
    expect(s.end(B, "s1")).toBe(true);
    expect(s.current()).toBeNull();
  });

  it("release before connected: start then immediate end leaves nothing", () => {
    const s = new TalkSessions();
    s.start(B, "s1", 0);
    expect(s.end(B, "s1")).toBe(true);
    expect(s.current()).toBeNull();
    expect(s.expired(60_000)).toBe(false); // nothing to expire — state is simply clear
  });

  it("heartbeat lost (no packets either): expires by the signal timeout", () => {
    const s = new TalkSessions();
    s.start(B, "s1", 0);
    s.ping(B, "s1", 2_000);
    expect(s.expired(2_000 + 4_001)).toBe(true);
  });

  it("late talk-end for an OLD session does not kill the new one", () => {
    const s = new TalkSessions();
    s.start(B, "s1", 0);
    s.start(B, "s2", 10_000); // re-press: new session replaces
    expect(s.end(B, "s1")).toBe(false);
    expect(s.current()?.sessionId).toBe("s2");
  });

  it("duplicate/late ping for a finished session does not resurrect it", () => {
    const s = new TalkSessions();
    s.start(B, "s1", 0);
    s.end(B, "s1");
    expect(s.ping(B, "s1", 1_000)).toBe(false);
    expect(s.current()).toBeNull();
  });

  it("two simultaneous talkers: sessions are per current peer; a second start replaces cleanly", () => {
    const s = new TalkSessions();
    s.start(A, "sa", 0);
    s.start(B, "sb", 100);
    expect(s.current()?.peerId).toBe(B);
    expect(s.end(A, "sa")).toBe(false); // A's end can't clear B's session
    expect(s.current()?.peerId).toBe(B);
  });

  it("audio stall: packets stop while pings continue → stall expiry still applies", () => {
    const s = new TalkSessions();
    s.start(B, "s1", 0);
    s.packet(B, 500);
    s.ping(B, "s1", 2_000); s.ping(B, "s1", 4_000); s.ping(B, "s1", 6_000);
    expect(s.expired(500 + 3_001)).toBe(true);
  });
});

describe("server sessions — single source of truth", () => {
  it("start → ping keeps alive → sweep after heartbeat timeout expires it", () => {
    const srv = new ServerTalkSessions();
    srv.start(A, B, "s1", 0);
    srv.ping(A, B, "s1", 2_000);
    expect(srv.sweepExpired(2_000 + HEARTBEAT_TIMEOUT_MS)).toHaveLength(0);
    const dead = srv.sweepExpired(2_000 + HEARTBEAT_TIMEOUT_MS + 1);
    expect(dead.map((d) => d.id)).toEqual(["s1"]);
    expect(srv.size()).toBe(0);
  });

  it("sender going offline drops the session and reports it for talk-expired", () => {
    const srv = new ServerTalkSessions();
    srv.start(A, B, "s1", 0);
    const dropped = srv.dropUser(A);
    expect(dropped.map((d) => d.id)).toEqual(["s1"]);
    expect(srv.size()).toBe(0);
  });

  it("RECEIVER going offline keeps the session (sender still talking) so a quick reconnect can late-join", () => {
    const srv = new ServerTalkSessions();
    srv.start(A, B, "s1", 0);
    expect(srv.dropUser(B)).toHaveLength(0); // receiver B dropped nothing
    expect(srv.forUser(B).map((s) => s.id)).toEqual(["s1"]); // still there for the late join
    srv.ping(A, B, "s1", 2_000); // sender keeps holding
    expect(srv.sweepExpired(2_000 + HEARTBEAT_TIMEOUT_MS)).toHaveLength(0);
    // …but if the sender ALSO stops, the sweeper still kills it:
    expect(srv.sweepExpired(2_000 + HEARTBEAT_TIMEOUT_MS + 1)).toHaveLength(1);
  });

  it("a ping with the wrong session id does not refresh", () => {
    const srv = new ServerTalkSessions();
    srv.start(A, B, "s1", 0);
    expect(srv.ping(A, B, "someone-else", 2_500)).toBe(false);
    expect(srv.sweepExpired(3_001)).toHaveLength(1);
  });

  it("app resume re-check: a session the server already expired is simply gone", () => {
    const srv = new ServerTalkSessions();
    srv.start(A, B, "s1", 0);
    srv.sweepExpired(10_000);
    expect(srv.get(A, B)).toBeUndefined();
  });
});

describe("talk pushes — freshness and ended-session rules", () => {
  const ended = new Set(["old-session"]);
  it("a fresh push for a live session is actionable", () => {
    expect(isTalkPushActionable({ sess: "s9", ts: 100_000 }, 105_000, ended)).toBe(true);
  });
  it("a late push (>15 s) is ignored", () => {
    expect(isTalkPushActionable({ sess: "s9", ts: 100_000 }, 120_000, ended)).toBe(false);
  });
  it("a push for an already-ended session is ignored", () => {
    expect(isTalkPushActionable({ sess: "old-session", ts: 100_000 }, 101_000, ended)).toBe(false);
  });
  it("a duplicate push is harmless: same decision, no state created", () => {
    const p = { sess: "s9", ts: 100_000 };
    expect(isTalkPushActionable(p, 102_000, ended)).toBe(isTalkPushActionable(p, 102_000, ended));
  });
  it("a push with no session id or timestamp is ignored", () => {
    expect(isTalkPushActionable({}, 100_000, ended)).toBe(false);
    expect(isTalkPushActionable({ sess: "s9" }, 100_000, ended)).toBe(false);
  });
});
