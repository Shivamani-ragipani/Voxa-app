/**
 * Adaptive jitter-buffer target (1.7.1).
 *
 * The receiver's jitter buffer trades delay for smoothness: too
 * small and network jitter turns into choppy, gapped audio; too
 * large and mouth-to-ear delay grows. A fixed value is wrong on
 * both ends — home Wi-Fi jitter is ~5–10 ms, a congested mobile
 * link can spike past 40 ms.
 *
 * Rule: cover roughly two standard jitter swings plus a small
 * floor for packetisation (one 20 ms Opus frame), clamped to
 * [30, 120] ms. On good Wi-Fi (jitter ≤5 ms) that yields 30 ms —
 * mouth-to-ear ≈ one-way network (~10 ms) + 30 ms buffer + decode
 * ≈ well under the 200 ms target. Under bad jitter it grows
 * before the audio does, instead of after users complain.
 *
 * Pure and unit-tested (the Wi-Fi simulation suite drives a packet
 * stream through exactly this rule).
 */
export function jitterBufferTargetMs(jitterMs: number | undefined): number {
  if (jitterMs === undefined || !Number.isFinite(jitterMs) || jitterMs < 0) return 50;
  return Math.min(120, Math.max(30, Math.round(jitterMs * 2 + 20)));
}
