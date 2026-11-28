import { describe, it, expect } from "vitest";
import { TalkSessions } from "@voxa/shared";

const A = "peer-a";
const B = "peer-b";

describe("TalkSessions — the anti-stuck-Receiving state machine", () => {
  it("a fresh session is alive, and talk-end clears it", () => {
    const s = new TalkSessions();
    s.start(A, "s1", 1_000);
    expect(s.current()?.peerId).toBe(A);
    expect(s.expired(1_500)).toBe(false);
    expect(s.end(A, "s1")).toBe(true);
    expect(s.current()).toBeNull();
  });

  it("dies when the heartbeat stops for 4s (sender app killed, no talk-end)", () => {
    const s = new TalkSessions();
    s.start(A, "s1", 0);
    s.packet(A, 500); // audio flowed, then everything stops
    expect(s.expired(3_000)).toBe(false);
    expect(s.expired(4_600)).toBe(true); // last signal/packet at 500 → dead by 4.5s
  });

  it("heartbeats keep it alive indefinitely", () => {
    const s = new TalkSessions();
    s.start(A, "s1", 0);
    s.packet(A, 400);
    for (let t = 2_000; t <= 60_000; t += 2_000) {
      expect(s.ping(A, "s1", t)).toBe(true);
      s.packet(A, t + 100);
      expect(s.expired(t + 200)).toBe(false);
    }
  });

  it("dies when no audio ever arrives within 5s of talk-start (sender pressed but never connected)", () => {
    const s = new TalkSessions();
    s.start(A, "s1", 0);
    // Sender keeps pinging (its UI thinks it's talking) but no RTP ever lands.
    s.ping(A, "s1", 2_000);
    s.ping(A, "s1", 4_000);
    expect(s.expired(4_900)).toBe(false);
    expect(s.expired(5_100)).toBe(true);
  });

  it("dies when audio stalls for 3s mid-talk (network drop)", () => {
    const s = new TalkSessions();
    s.start(A, "s1", 0);
    s.packet(A, 1_000);
    s.ping(A, "s1", 2_000); // heartbeats continue (signaling alive) but audio stopped
    expect(s.expired(3_900)).toBe(false);
    expect(s.expired(4_100)).toBe(true);
  });

  it("a late talk-end for an OLD session cannot kill the new one", () => {
    const s = new TalkSessions();
    s.start(A, "s1", 0);
    s.start(A, "s2", 10_000); // same peer, new press
    expect(s.end(A, "s1")).toBe(false);
    expect(s.current()?.sessionId).toBe("s2");
    expect(s.end(A, "s2")).toBe(true);
  });

  it("a stray ping with no session does not resurrect a finished talk", () => {
    const s = new TalkSessions();
    s.start(A, "s1", 0);
    s.end(A, "s1");
    expect(s.ping(A, "s1", 1_000)).toBe(false);
    expect(s.current()).toBeNull();
  });

  it("one peer's session is replaced when another peer starts talking", () => {
    const s = new TalkSessions();
    s.start(A, "s1", 0);
    s.start(B, "s9", 1_000);
    expect(s.current()?.peerId).toBe(B);
    expect(s.end(A)).toBe(false); // A ending must not clear B
    expect(s.current()?.peerId).toBe(B);
  });

  it("end() with no session id clears by peer (peer-offline broadcast)", () => {
    const s = new TalkSessions();
    s.start(A, "s1", 0);
    expect(s.end(A)).toBe(true);
    expect(s.current()).toBeNull();
  });
});
