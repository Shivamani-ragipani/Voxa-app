/**
 * PreRollBuffer — the sender's safety net for a waking phone (1.7.0).
 *
 * While a friend's phone wakes (push → service → app → connection),
 * the first seconds of a talk would be lost. The sender's mic is
 * therefore recorded into this in-memory ring buffer (never saved,
 * never sent anywhere except as described): when a press starts
 * before the connection is live, the samples from the press moment
 * are replayed into the connection at 1.25× the moment it connects,
 * then live audio takes over.
 *
 * Pure sample math, unit-tested; the Web Audio plumbing lives in
 * the client's txPool.
 */
export class PreRollBuffer {
  private buf: Float32Array;
  private written = 0; // total samples ever written (the timeline head)

  constructor(sampleRate: number, seconds: number) {
    this.buf = new Float32Array(Math.max(1, Math.floor(sampleRate * seconds)));
  }

  get capacity(): number { return this.buf.length; }
  /** Absolute sample index of the next write (the timeline "now"). */
  head(): number { return this.written; }

  write(chunk: Float32Array): void {
    const cap = this.buf.length;
    for (let i = 0; i < chunk.length; i++) {
      this.buf[(this.written + i) % cap] = chunk[i];
    }
    this.written += chunk.length;
  }

  /** Samples in [from, to), clamped to what the ring still holds. */
  extract(from: number, to: number): Float32Array {
    if (to <= from) return new Float32Array(0);
    const cap = this.buf.length;
    const earliest = Math.max(from, this.written - cap, to - cap);
    const start = Math.max(earliest, from);
    const n = Math.min(to - start, cap);
    if (n <= 0) return new Float32Array(0);
    const out = new Float32Array(n);
    for (let i = 0; i < n; i++) out[i] = this.buf[(start + i) % cap];
    return out;
  }

  clear(): void { this.buf.fill(0); this.written = 0; }
}
