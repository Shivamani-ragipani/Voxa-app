import { useEffect, useRef, useState, useCallback } from "react";
import {
  startTxPool, ensurePoolPeer, setPoolFocus, getPeerInfo, onPoolChange, onPoolLevel,
  startTalk as poolStartTalk, stopTalk as poolStopTalk, poolTalkingId, poolMicDenied,
  retryPoolMic, recreatePoolPeer, type RingState,
} from "../lib/txPool";

export { tuneOpusSdp } from "../lib/sdp";
export type ConnState = "idle" | "connecting" | "live" | "reconnecting" | "ended" | "denied" | "error";
export type Quality = "good" | "fair" | "poor";

/**
 * Talk-screen adapter over the warm transmit pool (lib/txPool).
 *
 * Until 1.3.7 this hook owned a per-screen peer connection: negotiate
 * on open, trust one offer, patch with watchdogs. The pool now keeps
 * connections to online friends ready from sign-in, so this hook is
 * only a view: it focuses the pool on the friend whose screen is open
 * and maps pool state to the screen's vocabulary. A press is the
 * pool's startTalk — unmute + talk-start over a live connection.
 */
export function useVoice(myId: string | undefined): { state: ConnState; level: number; quality: Quality; failReason: "offline" | "ice" | "signaling" | null; wakeStatus: string | null; ringState: RingState; talkingTo: string | null; prepare: (id: string) => Promise<void>; start: (id: string) => Promise<void>; stop: () => void; setState: (s: ConnState) => void } {
  const [peerId, setPeerId] = useState<string | null>(null);
  const [level, setLevel] = useState(0);
  const [denied, setDenied] = useState(false);
  const [, setTick] = useState(0);
  const peerIdRef = useRef<string | null>(null);
  peerIdRef.current = peerId;

  // Pool state changes re-render the screen (connection went live,
  // error surfaced, quality shifted). Level streams separately.
  useEffect(() => onPoolChange(() => setTick((t) => t + 1)), []);
  useEffect(() => onPoolLevel((v) => { if (poolTalkingId() === peerIdRef.current) setLevel(v); else if (v === 0) setLevel(0); }), []);

  const prepare = useCallback(async (id: string) => {
    if (!myId) return;
    startTxPool(myId);
    setPeerId(id);
    setPoolFocus(id);
    if (poolMicDenied()) {
      // The mic may have been granted since (primer / system settings):
      // retry, and rebuild this peer's connection with a real track.
      const ok = await retryPoolMic();
      setDenied(!ok);
      if (ok) { await recreatePoolPeer(id); return; }
    }
    await ensurePoolPeer(id);
    setDenied(poolMicDenied());
  }, [myId]);

  const start = useCallback(async (id: string) => {
    if (!myId) return;
    startTxPool(myId);
    if (poolMicDenied()) {
      const ok = await retryPoolMic();
      setDenied(!ok);
      if (ok) await recreatePoolPeer(id);
    }
    await poolStartTalk(id);
  }, [myId]);

  const stop = useCallback(() => { poolStopTalk(); }, []);

  // Leaving the screen only defocuses: the warm connection stays up
  // (that's the point of the pool), so coming back is instant.
  useEffect(() => () => { setPoolFocus(null); }, []);

  const info = peerId ? getPeerInfo(peerId) : undefined;
  const talking = peerId !== null && poolTalkingId() === peerId;
  let state: ConnState = "idle";
  if (denied && peerId) state = "denied";
  else if (info?.state === "live") state = "live";
  else if (info?.state === "error") state = "error";
  else if (info) state = "connecting";
  if (talking && info?.state !== "live" && info?.state !== "error") state = "connecting";

  return { state, level, quality: info?.quality ?? "good", failReason: info?.failReason ?? null, wakeStatus: info?.wakeStatus ?? null, ringState: info?.ringState ?? null, talkingTo: poolTalkingId(), prepare, start, stop, setState: (_s: ConnState) => { /* state is pool-derived now */ } };
}
