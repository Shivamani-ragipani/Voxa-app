import { describe, it, expect } from "vitest";
import { jitterBufferTargetMs } from "@voxa/shared";

/**
 * Simulated Wi-Fi voice test (1.7.1).
 *
 * A model of the real receive path, not a mock of it: Opus packets
 * every 20 ms cross a network with a given one-way delay, jitter
 * (half-normal, as queueing delay only adds) and loss; the receiver
 * plays them against a jitter-buffer deadline computed by the SAME
 * rule the app uses (shared jitterBufferTargetMs, fed with the
 * stream's jitter). A packet arriving after its playout time is a
 * glitch (choppy audio); an isolated lost packet is concealed by
 * Opus in-band FEC (enabled in our SDP), a burst loss is a glitch.
 *
 * Deterministic (seeded PRNG) so the numbers are reproducible.
 */
function mulberry32(seed: number) {
  let a = seed >>> 0;
  return () => {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
function gaussian(rnd: () => number): number {
  const u = Math.max(rnd(), 1e-9); const v = rnd();
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
}

interface SimResult { mouthToEarMs: number; glitchRate: number; lateRate: number; bufferMs: number }

function simulate(opts: { oneWayMs: number; jitterStdMs: number; lossRate: number; seconds: number; fixedBufferMs?: number; seed: number }): SimResult {
  const rnd = mulberry32(opts.seed);
  const n = Math.floor(opts.seconds * 50); // one packet every 20 ms
  const bufferMs = opts.fixedBufferMs ?? jitterBufferTargetMs(opts.jitterStdMs);
  let firstArrival = -1; let firstIndex = 0;
  let glitches = 0; let late = 0; let prevLost = false;
  for (let i = 0; i < n; i++) {
    if (rnd() < opts.lossRate) {
      if (prevLost) glitches++; // FEC hides isolated losses, not bursts
      prevLost = true;
      continue;
    }
    prevLost = false;
    const arrival = i * 20 + opts.oneWayMs + Math.abs(gaussian(rnd)) * opts.jitterStdMs;
    if (firstArrival < 0) { firstArrival = arrival; firstIndex = i; }
    const playoutAt = firstArrival + bufferMs + (i - firstIndex) * 20;
    if (arrival > playoutAt) { late++; glitches++; }
  }
  return { mouthToEarMs: opts.oneWayMs + bufferMs + 10, glitchRate: glitches / n, lateRate: late / n, bufferMs };
}

describe("jitter buffer rule", () => {
  it("clamps to [30, 120] and defaults to 50 without a measurement", () => {
    expect(jitterBufferTargetMs(undefined)).toBe(50);
    expect(jitterBufferTargetMs(0)).toBe(30);
    expect(jitterBufferTargetMs(5)).toBe(30);
    expect(jitterBufferTargetMs(20)).toBe(60);
    expect(jitterBufferTargetMs(100)).toBe(120);
  });
});

describe("simulated Wi-Fi voice", () => {
  it("good Wi-Fi (12 ms one-way, 4 ms jitter, 0.5% loss): smooth and well under 200 ms mouth-to-ear", () => {
    const r = simulate({ oneWayMs: 12, jitterStdMs: 4, lossRate: 0.005, seconds: 60, seed: 20261129 });
    console.log(`[wifi-sim good] buffer=${r.bufferMs}ms mouthToEar=${r.mouthToEarMs}ms late=${(r.lateRate * 100).toFixed(2)}% glitch=${(r.glitchRate * 100).toFixed(2)}%`);
    expect(r.mouthToEarMs).toBeLessThan(200);
    expect(r.lateRate).toBeLessThan(0.02);
    expect(r.glitchRate).toBeLessThan(0.02);
  });
  it("congested Wi-Fi (25 ms one-way, 35 ms jitter, 2% loss): adaptive buffer beats a fixed 30 ms buffer", () => {
    const adaptive = simulate({ oneWayMs: 25, jitterStdMs: 35, lossRate: 0.02, seconds: 60, seed: 777 });
    const fixed = simulate({ oneWayMs: 25, jitterStdMs: 35, lossRate: 0.02, seconds: 60, fixedBufferMs: 30, seed: 777 });
    console.log(`[wifi-sim congested] adaptive buffer=${adaptive.bufferMs}ms late=${(adaptive.lateRate * 100).toFixed(2)}% vs fixed30 late=${(fixed.lateRate * 100).toFixed(2)}%`);
    expect(adaptive.bufferMs).toBeGreaterThan(30);
    expect(adaptive.lateRate).toBeLessThan(fixed.lateRate * 0.5);
    expect(adaptive.mouthToEarMs).toBeLessThan(200);
  });
  it("lossy link (5% loss): FEC keeps audible glitches far below the raw loss rate", () => {
    const r = simulate({ oneWayMs: 45, jitterStdMs: 15, lossRate: 0.05, seconds: 60, seed: 4242 });
    console.log(`[wifi-sim lossy] buffer=${r.bufferMs}ms glitch=${(r.glitchRate * 100).toFixed(2)}% (raw loss 5%)`);
    expect(r.glitchRate).toBeLessThan(0.03);
  });
});
