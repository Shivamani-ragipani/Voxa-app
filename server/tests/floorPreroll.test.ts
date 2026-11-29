import { describe, it, expect } from "vitest";
import { incomingGain, canTransmit, shouldYieldFloor, DUCK_GAIN, PreRollBuffer, PROTOCOL_VERSION } from "@voxa/shared";

/**
 * Bug 1 reproduction (1.7.0): talk-back.
 *
 * On real phones: Vani holds to talk (her phone is TRANSMITTING to
 * me). I press to talk back. My audio reaches her phone — but her
 * rxEngine set the incoming audio element's volume to 0 whenever
 * poolTalkingId() was set (the 1.6.0 "mute outright" half-duplex
 * rule). While she holds, I am literally muted on her phone. She
 * only hears me if she happens to release first.
 *
 * The floor rules pinned here:
 *  - Receiving NEVER gates transmitting (canTransmit is always true).
 *  - While I transmit, incoming audio is DUCKED, never zeroed — the
 *    other person must remain audible (that's what talk-back means).
 *  - If my talk is LOCKED (hands-free, could hold the floor forever)
 *    and the same friend cuts in with real audio, I YIELD the floor:
 *    my transmission stops so they play at full volume.
 */
describe("floor rules — talk-back", () => {
  it("receiving never blocks transmitting", () => {
    expect(canTransmit(true)).toBe(true);
    expect(canTransmit(false)).toBe(true);
  });
  it("incoming audio while I transmit is ducked, NEVER muted to zero", () => {
    const g = incomingGain(true);
    expect(g).toBeGreaterThan(0);
    expect(g).toBe(DUCK_GAIN);
    expect(incomingGain(false)).toBe(1);
  });
  it("locked transmission yields to a cut-in from the same peer with real audio", () => {
    expect(shouldYieldFloor({ iAmTransmittingToPeer: true, myTalkLocked: true, incomingFromSamePeer: true, incomingHasAudio: true })).toBe(true);
  });
  it("no yield: hold-to-talk (not locked), different peer, or no audio yet", () => {
    expect(shouldYieldFloor({ iAmTransmittingToPeer: true, myTalkLocked: false, incomingFromSamePeer: true, incomingHasAudio: true })).toBe(false);
    expect(shouldYieldFloor({ iAmTransmittingToPeer: true, myTalkLocked: true, incomingFromSamePeer: false, incomingHasAudio: true })).toBe(false);
    expect(shouldYieldFloor({ iAmTransmittingToPeer: true, myTalkLocked: true, incomingFromSamePeer: true, incomingHasAudio: false })).toBe(false);
    expect(shouldYieldFloor({ iAmTransmittingToPeer: false, myTalkLocked: true, incomingFromSamePeer: true, incomingHasAudio: true })).toBe(false);
  });
});

describe("pre-roll buffer — the sender's first seconds, memory only", () => {
  it("extracts exactly the window between press and connect", () => {
    const b = new PreRollBuffer(10, 3); // 10 samples/s, 3 s capacity
    b.write(new Float32Array([0, 1, 2, 3, 4, 5, 6, 7, 8, 9]));
    const pressAt = 4;
    b.write(new Float32Array([10, 11, 12]));
    const out = b.extract(pressAt, b.head());
    expect(Array.from(out)).toEqual([4, 5, 6, 7, 8, 9, 10, 11, 12]);
  });
  it("caps extraction at the buffer length and survives wrap-around", () => {
    const b = new PreRollBuffer(10, 1); // capacity 10 samples
    for (let i = 0; i < 35; i++) b.write(new Float32Array([i]));
    const out = b.extract(0, b.head());
    expect(out.length).toBe(10);
    expect(out[0]).toBe(25);
    expect(out[9]).toBe(34);
  });
  it("empty/invalid windows extract nothing", () => {
    const b = new PreRollBuffer(48000, 3);
    expect(b.extract(5, 5).length).toBe(0);
    expect(b.extract(9, 3).length).toBe(0);
  });
});

describe("protocol version is shared by app and server", () => {
  it("is a positive integer both sides import", () => {
    expect(Number.isInteger(PROTOCOL_VERSION)).toBe(true);
    expect(PROTOCOL_VERSION).toBeGreaterThan(0);
  });
});
