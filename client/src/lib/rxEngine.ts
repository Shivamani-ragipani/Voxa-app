import { onSignal, sendSignal, ensureSocket, type SignalMsg } from "./signaling";
import { getIceConfig } from "./ice";
import { notifTalks, alwaysLoud } from "./prefs";
import { diag } from "./diag";
import { audioRoute } from "./audioRoute";
import { tuneOpusSdp } from "./sdp";
import { TalkSessions, incomingGain, shouldYieldFloor, jitterBufferTargetMs } from "@voxa/shared";
import { poolTalkingId, poolLocked, stopTalk as poolStopTalk } from "./txPool";
import { clearDeliveredFor, noteSessionEnded } from "./native";

/**
 * The incoming-voice engine — app-level since 1.3.4.
 *
 * Until now the receiver logic lived inside the Talk screen, so an
 * offer was only answered if the receiver happened to be looking at
 * that exact friend's screen when it arrived; everywhere else the
 * sender sat on "Connecting…" forever and the other phone heard
 * nothing. This engine runs whenever the user is signed in: it
 * answers offers from accepted friends on any screen, plays the
 * audio through one shared element, drives the native loud-audio
 * route, and reports who's talking so Home and Talk can show it.
 */
export interface RxTalk { peerId: string; name: string; silentWarn: boolean; }

interface Handlers {
  myId: string;
  isFriend: (id: string) => boolean;
  nameOf: (id: string) => string;
  onTalk: (t: RxTalk | null) => void;
  onBlocked: (b: boolean) => void;
}

interface RxPeer { pc: RTCPeerConnection; pendingIce: RTCIceCandidateInit[]; gen?: number; }

let audioEl: HTMLAudioElement | null = null;
let stopCurrent: (() => void) | null = null;

function getAudioEl(): HTMLAudioElement {
  if (!audioEl) { audioEl = new Audio(); audioEl.autoplay = true; }
  return audioEl;
}

/** Retry playing remote audio (called on any user tap while blocked). */
export function resumeRxAudio(): void {
  const el = audioEl;
  if (el && el.srcObject) void el.play().catch(() => {});
}

export function startRxEngine(h: Handlers): () => void {
  stopCurrent?.();
  const peers = new Map<string, RxPeer>();
  let activePeer: string | null = null;
  let routeEngaged = false;
  let disposed = false;
  // The talk-session state machine (shared, unit-tested): "Receiving"
  // is shown only while a session is being fed by heartbeats and/or
  // real audio packets. talk-end, peer-offline, a stalled packet
  // stream, or 4 s of silence each clear it — it can no longer stick.
  const sessions = new TalkSessions();
  let lastRxPackets = 0;
  let firstAudioMarked = false;
  let beginAt = 0; // when the current beginTalk happened (media-adoption window)
  const lastSessByPeer = new Map<string, string>();

  const engageRoute = () => {
    if (routeEngaged) return;
    routeEngaged = true;
    void audioRoute.engage(alwaysLoud());
  };
  const releaseRoute = () => {
    if (!routeEngaged) return;
    routeEngaged = false;
    void audioRoute.release();
  };
  // THE GATE (1.6.0): `shownPeer` is the ONLY talking state the UI
  // ever sees, and it is a pure function of the session machine,
  // re-evaluated every stats tick: shown ⇔ sessions.visible()
  // (session exists + real audio packets seen + not expired). The
  // pre-1.6 code called beginTalk() directly from pc.ontrack — a
  // warm connection's muted track "arriving" set the UI talking with
  // NO session at all, and since no session existed, no expiry ever
  // cleared it: the immortal ghost banner. ontrack now only attaches
  // the stream; it can never touch the UI state.
  let shownPeer: string | null = null;
  const hideShown = (peerId: string, sessId?: string) => {
    if (shownPeer !== peerId) return;
    shownPeer = null;
    if (activePeer === peerId) activePeer = null;
    h.onTalk(null);
    releaseRoute();
    noteSessionEnded(sessId ?? lastSessByPeer.get(peerId) ?? "");
    void clearDeliveredFor(peerId, "talk");
  };
  const evaluateGate = async () => {
    if (disposed) return;
    const cur = sessions.current();
    if (cur && sessions.visible(Date.now())) {
      activePeer = cur.peerId;
      // Cut-in yield: I'm transmitting LOCKED to this same friend
      // and they've cut in with real audio — my floor time is over.
      if (shouldYieldFloor({ iAmTransmittingToPeer: poolTalkingId() === cur.peerId, myTalkLocked: poolLocked(), incomingFromSamePeer: true, incomingHasAudio: cur.packetsSeen })) {
        poolStopTalk();
        diag.log("rx", "floor-yield");
      }
      if (shownPeer === cur.peerId) return;
      shownPeer = cur.peerId;
      engageRoute();
      let silentWarn = false;
      const st = await audioRoute.status();
      if (st && st.ringerMode === 0) {
        silentWarn = true;
        if ("vibrate" in navigator) navigator.vibrate([70, 50, 70]);
      }
      if (!disposed && shownPeer === cur.peerId) h.onTalk({ peerId: cur.peerId, name: h.nameOf(cur.peerId), silentWarn });
    } else if (shownPeer) {
      hideShown(shownPeer);
    }
  };
  const noteBegin = (peerId: string) => {
    // A talk-start (or late-join) arrived: reset the media counters
    // so the gate measures THIS talk's audio, not the last one's.
    if (activePeer !== peerId) { activePeer = peerId; lastRxPackets = 0; firstAudioMarked = false; }
    beginAt = Date.now();
  };
  const endTalk = (peerId: string, sessId?: string) => {
    // A session-tagged end that doesn't match the live session is a
    // late duplicate for an old talk — it must not kill the new one.
    const cleared = sessions.end(peerId, sessId);
    if (sessId && !cleared && sessions.current()?.peerId === peerId) return;
    hideShown(peerId, sessId);
  };

  void ensureSocket(h.myId).catch(() => {});
  const off = onSignal(async (m: SignalMsg) => {
    if (disposed || !m.from) return;
    const from = m.from;
    if (m.type === "talk-start" || m.type === "talk-live") {
      // talk-live = late join (1.6.0): the server tells a reconnected
      // user about a session that is live right now. Same handling —
      // a session opens; the GATE decides if/when the UI may show it
      // (only once this talk's audio actually arrives).
      if (h.isFriend(from)) {
        if (m.sess) lastSessByPeer.set(from, m.sess);
        sessions.start(from, m.sess ?? "", Date.now());
        diag.mark("talkRx");
        noteBegin(from);
      }
      return;
    }
    if (m.type === "talk-ping") { sessions.ping(from, m.sess ?? "", Date.now()); return; }
    if (m.type === "talk-end") { endTalk(from, m.sess); return; }
    // Server-authoritative expiry (1.5.1): the server tracks the
    // session's heartbeat itself and declares it dead — trust it
    // immediately, don't wait for local timers.
    if (m.type === "talk-expired") { const c = sessions.current(); if (c && c.peerId === from && (!m.sess || c.sessionId === "media" || c.sessionId === m.sess)) { sessions.clear(); endTalk(from, m.sess); } return; }
    if (m.type === "peer-offline") { endTalk(from); return; }
    if (m.type === "ice" && m.candidate) {
      const p = peers.get(from);
      if (p) {
        // Generation guard (1.6.0): candidates from an older
        // generation of the sender's connection are stale.
        if (typeof m.gen === "number" && typeof p.gen === "number" && m.gen < p.gen) return;
        if (p.pc.remoteDescription) await p.pc.addIceCandidate(m.candidate).catch(() => {});
        else p.pendingIce.push(m.candidate);
      }
      return;
    }
    if (m.type === "offer" && m.sdp) {
      if (!h.isFriend(from)) return;         // strangers can't reach you — the server enforces this too
      if (!notifTalks()) return;             // "Incoming talks" setting off
      try {
        // A newer-generation offer replaces the old PC outright
        // (perfect-negotiation, simplified by design: for each
        // direction exactly one side ever offers — the sender's
        // pool — so there is no glare to resolve on a single PC;
        // the answerer is always polite and yields to the newest
        // generation).
        if (typeof m.gen === "number") { const old = peers.get(from); if (old && typeof old.gen === "number" && m.gen < old.gen) return; }
        peers.get(from)?.pc.close();
        const pc = new RTCPeerConnection(await getIceConfig());
        const peer: RxPeer = { pc, pendingIce: [], gen: m.gen };
        peers.set(from, peer);
        pc.onicecandidate = (e) => { if (e.candidate) { diag.log("tx", "ice"); void sendSignal(h.myId, { to: from, type: "ice", candidate: e.candidate.toJSON() }).catch(() => {}); } };
        pc.ontrack = (e) => {
          // Attach and play ONLY. ontrack fires for every warm
          // connection's (muted) track — it must never set the
          // talking UI. The session gate owns the UI (see above).
          const el = getAudioEl();
          el.srcObject = e.streams[0];
          diag.setAudioEl("track attached");
          void el.play().then(() => { h.onBlocked(false); diag.setAudioEl("playing"); }).catch(() => { h.onBlocked(true); diag.setAudioEl("BLOCKED (needs a tap)"); });
        };
        pc.onconnectionstatechange = () => {
          diag.setRxPc({ ice: pc.iceConnectionState, conn: pc.connectionState, pair: diag.snapshot().rxPc?.pair ?? "—" });
          if (pc.connectionState === "failed") { try { pc.close(); } catch { /* noop */ } if (peers.get(from)?.pc === pc) peers.delete(from); endTalk(from); }
        };
        await pc.setRemoteDescription(m.sdp);
        try { pc.getReceivers().forEach((r) => { const anyR = r as unknown as { jitterBufferTarget?: number; playoutDelayHint?: number }; try { anyR.jitterBufferTarget = jitterBufferTargetMs(undefined); } catch { /* unsupported */ } try { anyR.playoutDelayHint = 0.05; } catch { /* unsupported */ } }); } catch { /* unsupported */ }
        for (const c of peer.pendingIce.splice(0)) await pc.addIceCandidate(c).catch(() => {});
        const ans = await pc.createAnswer();
        if (ans.sdp) ans.sdp = tuneOpusSdp(ans.sdp);
        await pc.setLocalDescription(ans);
        await sendSignal(h.myId, { to: from, type: "answer", sdp: pc.localDescription ?? undefined, gen: m.gen });
      } catch { /* a later offer retries */ }
    }
  });

  // The session sweeper + media stats, once a second: feed real audio
  // packets into the session tracker, and clear any talk whose feed
  // has stopped (heartbeat gone, audio stalled, none ever arrived).
  const sweep = () => {
    if (disposed) return;
    if (sessions.expired(Date.now())) {
      const dead = sessions.current()?.peerId;
      sessions.clear();
      if (dead) hideShown(dead);
    }
    void evaluateGate();
  };
  // Stats + gate tick, twice a second: feed real audio packets into
  // the session machine, collect latency stats, and re-evaluate the
  // gate — the UI follows the machine, never the other way round.
  const statsTimer = window.setInterval(async () => {
    if (disposed) return;
    sweep();
    const peerForStats = sessions.current()?.peerId ?? activePeer;
    if (!peerForStats) return;
    const p = peers.get(peerForStats);
    if (!p) { void evaluateGate(); return; }
    try {
      const stats = await p.pc.getStats();
      let bytes = 0; let packets = 0; let pairType = "—";
      let jitterMs: number | undefined; let lost = 0; let rttMs: number | undefined; let jbMs: number | undefined;
      const candById = new Map<string, string>();
      stats.forEach((r) => { if (r.type === "local-candidate" || r.type === "remote-candidate") candById.set(r.id, (r as { candidateType?: string }).candidateType ?? "?"); });
      stats.forEach((r) => {
        const rr = r as { kind?: string; mediaType?: string; bytesReceived?: number; packetsReceived?: number; jitter?: number; packetsLost?: number; jitterBufferDelay?: number; jitterBufferEmittedCount?: number; currentRoundTripTime?: number; localCandidateId?: string; remoteCandidateId?: string; state?: string; nominated?: boolean };
        if (r.type === "inbound-rtp" && (rr.kind === "audio" || rr.mediaType === "audio")) {
          bytes += rr.bytesReceived ?? 0; packets += rr.packetsReceived ?? 0;
          if (typeof rr.jitter === "number") jitterMs = Math.round(rr.jitter * 1000);
          lost += rr.packetsLost ?? 0;
          if (typeof rr.jitterBufferDelay === "number" && rr.jitterBufferEmittedCount) jbMs = Math.round((rr.jitterBufferDelay / rr.jitterBufferEmittedCount) * 1000);
        }
        if (r.type === "candidate-pair" && (rr.state === "succeeded" || rr.nominated)) {
          if (typeof rr.currentRoundTripTime === "number") rttMs = Math.round(rr.currentRoundTripTime * 1000);
          pairType = `${candById.get(rr.localCandidateId ?? "") ?? "?"}/${candById.get(rr.remoteCandidateId ?? "") ?? "?"}`;
        }
      });
      diag.setRxMedia(bytes, packets);
      diag.setRxNet({ rttMs, jitterMs, lost, jbMs });
      // Adaptive jitter buffer (1.7.1): retarget the receiver's
      // buffer from the MEASURED jitter every stats tick (shared
      // rule, unit-tested) — 30 ms on clean Wi-Fi, growing toward
      // 120 ms only when the network actually misbehaves.
      try {
        const target = jitterBufferTargetMs(jitterMs);
        p.pc.getReceivers().forEach((r) => { const anyR = r as unknown as { jitterBufferTarget?: number }; try { anyR.jitterBufferTarget = target; } catch { /* unsupported */ } });
      } catch { /* unsupported */ }
      diag.setRxSession(sessions.current() ? { id: sessions.current()!.sessionId, peer: sessions.current()!.peerId, signalAgeMs: Date.now() - sessions.current()!.lastSignalAt, packetsSeen: sessions.current()!.packetsSeen } : (activePeer ? { id: "—", peer: activePeer, signalAgeMs: -1, packetsSeen: false } : null));
      // Floor rules (1.7.0, shared/floor.ts): while I transmit, the
      // incoming audio is DUCKED (0.35), never muted to zero — the
      // 1.6.0 mute-to-zero rule is why talk-back failed: a friend
      // who kept holding heard the cutter at volume 0. And if my
      // talk is LOCKED and this friend cuts in with real audio, I
      // yield the floor (my transmission stops) so they play at
      // full volume — checked in evaluateGate below.
      const elNow = audioEl;
      if (elNow) { const target = incomingGain(poolTalkingId() != null); if (elNow.volume !== target) elNow.volume = target; }
      // Audio proof for the session machine: packets increasing feed
      // packet() ONLY when a session for this peer already exists
      // (opened by talk-start / talk-live). Packets alone can never
      // create a session — a warm connection's muted track sends
      // silence RTP forever, and that must mean nothing.
      if (packets > lastRxPackets) {
        lastRxPackets = packets;
        if (sessions.current()?.peerId === peerForStats) {
          sessions.packet(peerForStats, Date.now());
          if (!firstAudioMarked) { firstAudioMarked = true; diag.mark("firstAudio"); }
        }
      }
      diag.setRxPc({ ice: p.pc.iceConnectionState, conn: p.pc.connectionState, pair: pairType });
      const el = audioEl;
      if (el) diag.setAudioEl(el.srcObject ? (el.paused ? "paused" : "playing") : "no stream");
    } catch { /* best-effort */ }
    void evaluateGate();
  }, 500);

  // Any tap counts as the user gesture Android wants before audio plays.
  const onTap = () => { resumeRxAudio(); };
  document.addEventListener("pointerdown", onTap);
  // Timers throttle in the background; the moment the app is visible
  // again, re-validate the talk state instead of trusting it.
  const onVis = () => { if (document.visibilityState === "visible") sweep(); };
  document.addEventListener("visibilitychange", onVis);

  const stop = () => {
    if (disposed) return;
    disposed = true;
    off();
    window.clearInterval(statsTimer);
    document.removeEventListener("pointerdown", onTap);
    document.removeEventListener("visibilitychange", onVis);
    sessions.clear();
    peers.forEach((p) => { try { p.pc.close(); } catch { /* noop */ } });
    peers.clear();
    releaseRoute();
    if (audioEl) { audioEl.srcObject = null; }
    diag.setRxPc(null);
    if (stopCurrent === stop) stopCurrent = null;
  };
  stopCurrent = stop;
  return stop;
}
