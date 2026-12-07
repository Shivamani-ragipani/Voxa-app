import { describe, it, expect } from "vitest";
import {
  LocalSignalingHub, LocalSessionRegistry,
  encodeFriendPayload, decodeFriendPayload, computeFingerprint, iceConfigForMode,
  type HubMsg,
} from "@voxa/shared";

/**
 * Offline Mode local signaling (1.8.0): the SAME talk-session
 * message sequence the cloud relay handles, driven through the
 * LocalSignalingHub that runs on the group-owner phone. In-memory
 * endpoints stand in for the local sockets — the message handling
 * is the production code path.
 */
function peer(hub: LocalSignalingHub, id: string) {
  const inbox: HubMsg[] = [];
  hub.attach({ id, deliver: (m) => inbox.push(m) });
  return { inbox, send: (m: HubMsg) => hub.receive(id, m, NOW) };
}
let NOW = 1_000_000;

describe("local hub: talk sessions behave like the cloud relay", () => {
  it("talk-start registers a session and delivers; ping refreshes; end closes", () => {
    NOW = 1_000_000;
    const hub = new LocalSignalingHub();
    const a = peer(hub, "alice"); const b = peer(hub, "bob");
    a.send({ to: "bob", type: "talk-start", sess: "s1" });
    expect(b.inbox.map((m) => m.type)).toContain("talk-start");
    expect(hub.liveFor("bob").map((s) => s.id)).toEqual(["s1"]);
    NOW += 2_000;
    a.send({ to: "bob", type: "talk-ping", sess: "s1" });
    hub.sweep(NOW + 2_500); // 4.5s after start but 2.5s after ping → alive
    expect(hub.liveFor("bob")).toHaveLength(1);
    a.send({ to: "bob", type: "talk-end", sess: "s1" });
    expect(hub.liveFor("bob")).toHaveLength(0);
    expect(b.inbox.map((m) => m.type)).toContain("talk-end");
  });

  it("heartbeat expiry notifies the receiver with talk-expired (no stuck talking)", () => {
    NOW = 2_000_000;
    const hub = new LocalSignalingHub();
    const a = peer(hub, "alice"); const b = peer(hub, "bob");
    a.send({ to: "bob", type: "talk-start", sess: "s9" });
    hub.sweep(NOW + 3_001);
    expect(hub.liveFor("bob")).toHaveLength(0);
    expect(b.inbox.some((m) => m.type === "talk-expired" && m.sess === "s9")).toBe(true);
  });

  it("cut-in: sessions in opposite directions coexist; ending one keeps the other", () => {
    NOW = 3_000_000;
    const hub = new LocalSignalingHub();
    const a = peer(hub, "alice"); const b = peer(hub, "bob");
    a.send({ to: "bob", type: "talk-start", sess: "ab" });
    b.send({ to: "alice", type: "talk-start", sess: "ba" });
    // liveFor = sessions a user sends OR receives (the cloud
    // registry's forUser semantics, used for late-join).
    expect(hub.liveFor("alice").map((s) => s.id).sort()).toEqual(["ab", "ba"]);
    expect(hub.liveFor("bob").map((s) => s.id).sort()).toEqual(["ab", "ba"]);
    a.send({ to: "bob", type: "talk-end", sess: "ab" });
    expect(hub.liveFor("alice").map((s) => s.id)).toEqual(["ba"]);
    expect(hub.liveFor("bob").map((s) => s.id)).toEqual(["ba"]);
  });

  it("a late talk-end for an old session cannot kill the live one", () => {
    const reg = new LocalSessionRegistry();
    reg.start("a", "b", "new", 100);
    expect(reg.end("a", "b", "old")).toBeNull();
    expect(reg.forUser("b").map((s) => s.id)).toEqual(["new"]);
  });

  it("chaos: sender vanishes mid-talk (detach) → receiver gets talk-expired, state idle", () => {
    NOW = 4_000_000;
    const hub = new LocalSignalingHub();
    const a = peer(hub, "alice"); const b = peer(hub, "bob");
    a.send({ to: "bob", type: "talk-start", sess: "sx" });
    hub.detach("alice", NOW + 100); // owner saw the socket die
    expect(hub.liveFor("bob")).toHaveLength(0);
    expect(b.inbox.some((m) => m.type === "talk-expired" && m.sess === "sx")).toBe(true);
  });

  it("chaos: owner leaves — sessions addressed TO the owner survive while senders heartbeat, owned ones drop", () => {
    NOW = 5_000_000;
    const hub = new LocalSignalingHub();
    const a = peer(hub, "alice"); const b = peer(hub, "bob");
    a.send({ to: "bob", type: "talk-start", sess: "a2b" });
    b.send({ to: "alice", type: "talk-start", sess: "b2a" });
    hub.detach("bob", NOW + 50);
    // Bob's OWN talk (b2a) drops at once and Alice is told
    // talk-expired — her screen clears immediately. Alice's talk
    // TO bob (a2b) stays registered until its heartbeat goes stale
    // (the cloud relay's deliberate rule: dropUser drops only
    // sender-owned sessions; a gone receiver's UI is gone with
    // them, and the leftover entry is harmless bookkeeping).
    expect(a.inbox.some((m) => m.type === "talk-expired" && m.sess === "b2a")).toBe(true);
    expect(hub.liveFor("alice").map((s) => s.id)).toEqual(["a2b"]);
    hub.sweep(NOW + 3_100); // alice stopped pinging when her talk ended
    expect(hub.liveFor("alice")).toHaveLength(0); // and then it expires cleanly
  });

  it("non-allow-listed and self-addressed messages are dropped", () => {
    const hub = new LocalSignalingHub();
    const a = peer(hub, "alice"); const b = peer(hub, "bob");
    a.send({ to: "bob", type: "hello" });
    a.send({ to: "alice", type: "offer" });
    a.send({ to: "carol", type: "offer" });
    expect(b.inbox).toHaveLength(0);
  });
});

describe("offline friend payloads (QR codes)", () => {
  it("round-trips id, name (incl. unicode) and pub", () => {
    const p = { id: "dev-abc123", name: "Kabir ✌", pub: "pk-0123456789abcdef" };
    const code = encodeFriendPayload(p);
    expect(code.startsWith("voxa-off:1:")).toBe(true);
    expect(decodeFriendPayload(code)).toEqual(p);
    expect(decodeFriendPayload(`  ${code}  `)).toEqual(p); // pasted with stray spaces
  });
  it("rejects garbage, wrong prefixes and incomplete payloads", () => {
    expect(() => decodeFriendPayload("hello")).toThrow();
    expect(() => decodeFriendPayload("voxa-off:1:not-base64!!")).toThrow();
    expect(() => decodeFriendPayload(encodeFriendPayload({ id: "x", name: "n", pub: "p" }).replace("voxa-off:1:", "voxa-off:2:"))).toThrow();
  });
  it("fingerprint is stable, formatted, and key-sensitive", () => {
    const fp = computeFingerprint("pk-0123456789abcdef");
    expect(fp).toBe(computeFingerprint("pk-0123456789abcdef"));
    expect(fp).toMatch(/^[0-9A-F]{4}(-[0-9A-F]{4}){3}$/);
    expect(fp).not.toBe(computeFingerprint("pk-0123456789abcdeg"));
  });
});

describe("ICE config per mode", () => {
  it("offline = host candidates only (empty iceServers); online = unchanged object", () => {
    const online = { iceServers: [{ urls: "stun:stun.l.google.com:19302" }] };
    expect(iceConfigForMode("offline", online)).toEqual({ iceServers: [] });
    expect(iceConfigForMode("online", online)).toBe(online);
  });
});
