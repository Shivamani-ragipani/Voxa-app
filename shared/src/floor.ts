/**
 * Floor rules — who is heard when both friends talk (1.7.0).
 *
 * Voxa is half-duplex by physics but must never be half-duplex by
 * LOCKOUT. The rules, kept pure and unit-tested because two
 * regressions hid here:
 *
 *  1. Receiving NEVER gates transmitting. Pressing the orb always
 *     starts a transmission, whatever the screen says.
 *  2. While I transmit, the incoming audio on MY phone is DUCKED to
 *     DUCK_GAIN — never muted to zero. (1.6.0 muted it outright to
 *     fight echo; the side effect was that a friend who kept holding
 *     could never hear a talk-back: the cutter's voice arrived at
 *     volume 0. Echo is the platform AEC's job; the duck only lowers
 *     loop gain.)
 *  3. A LOCKED (hands-free) transmission holds the floor forever if
 *     nobody takes it — so when the same friend cuts in with real
 *     audio, the locked side YIELDS: its transmission stops and the
 *     cutter plays at full volume. A hold-to-talk side needs no
 *     yield rule: the human releases the orb.
 */

/** Incoming playback gain while I am transmitting. Never 0. */
export const DUCK_GAIN = 0.35;

export function incomingGain(iAmTransmitting: boolean): number {
  return iAmTransmitting ? DUCK_GAIN : 1;
}

/** Transmitting is never blocked by receiving. Exists as a named
 *  rule so the invariant is testable, not tribal knowledge. */
export function canTransmit(_receiving: boolean): boolean {
  return true;
}

export interface YieldOpts {
  iAmTransmittingToPeer: boolean;
  myTalkLocked: boolean;
  incomingFromSamePeer: boolean;
  incomingHasAudio: boolean;
}

export function shouldYieldFloor(o: YieldOpts): boolean {
  return o.iAmTransmittingToPeer && o.myTalkLocked && o.incomingFromSamePeer && o.incomingHasAudio;
}
