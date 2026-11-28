import { onSignal, sendSignal, ensureSocket, type SignalMsg } from "./signaling";
import { getIceConfig } from "./ice";
import { notifTalks, alwaysLoud } from "./prefs";
import { diag } from "./diag";
import { audioRoute } from "./audioRoute";
import { tuneOpusSdp } from "./sdp";
import { TalkSessions } from "@voxa/shared";
import { poolTalkingId } from "./txPool";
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

interface RxPeer { pc: RTCPeerConnection; pendingIce: RTCIceCandidateInit[]; }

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
  const beginTalk = async (peerId: string) => {
    if (activePeer === peerId) return;
    activePeer = peerId;
    beginAt = Date.now();
    lastRxPackets = 0;
    firstAudioMarked = false;
    engageRoute();
    let silentWarn = false;
    const st = await audioRoute.status();
    if (st && st.ringerMode === 0) {
      silentWarn = true;
      // Android won't let us override silent mode — vibrate instead so
      // the user at least feels the talk, and the UI warns honestly.
      if ("vibrate" in navigator) navigator.vibrate([70, 50, 70]);
    }
    if (!disposed && activePeer === peerId) h.onTalk({ peerId, name: h.nameOf(peerId), silentWarn });
  };
  const endTalk = (peerId: string, sessId?: string) => {
    // A session-tagged end that doesn't match the live session is a
    // late duplicate for an old talk — it must not kill the new one.
    const cleared = sessions.end(peerId, sessId);
    if (sessId && !cleared && sessions.current()?.peerId === peerId) return;
    if (activePeer !== peerId) return;
    activePeer = null;
    h.onTalk(null);
    releaseRoute();
    // Remember the ended session so a late FCM push for it is
    // ignored, and clear its wake-up notification — its job is done.
    noteSessionEnded(sessId ?? sessions.current()?.sessionId ?? lastSessByPeer.get(peerId) ?? "");
    void clearDeliveredFor(peerId, "talk");
  };

  void ensureSocket(h.myId).catch(() => {});
  const off = onSignal(async (m: SignalMsg) => {
    if (disposed || !m.from) return;
    const from = m.from;
    if (m.type === "talk-start") {
      if (h.isFriend(from)) {
        if (m.sess) lastSessByPeer.set(from, m.sess);
        sessions.start(from, m.sess ?? "", Date.now());
        diag.mark("talkRx");
        void beginTalk(from);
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
        if (p.pc.remoteDescription) await p.pc.addIceCandidate(m.candidate).catch(() => {});
        else p.pendingIce.push(m.candidate);
      }
      return;
    }
    if (m.type === "offer" && m.sdp) {
      if (!h.isFriend(from)) return;         // strangers can't reach you — the server enforces this too
      if (!notifTalks()) return;             // "Incoming talks" setting off
      try {
        peers.get(from)?.pc.close();
        const pc = new RTCPeerConnection(await getIceConfig());
        const peer: RxPeer = { pc, pendingIce: [] };
        peers.set(from, peer);
        pc.onicecandidate = (e) => { if (e.candidate) { diag.log("tx", "ice"); void sendSignal(h.myId, { to: from, type: "ice", candidate: e.candidate.toJSON() }).catch(() => {}); } };
        pc.ontrack = (e) => {
          const el = getAudioEl();
          el.srcObject = e.streams[0];
          diag.setAudioEl("track attached");
          void el.play().then(() => { h.onBlocked(false); diag.setAudioEl("playing"); }).catch(() => { h.onBlocked(true); diag.setAudioEl("BLOCKED (needs a tap)"); });
          void beginTalk(from);
        };
        pc.onconnectionstatechange = () => {
          diag.setRxPc({ ice: pc.iceConnectionState, conn: pc.connectionState, pair: diag.snapshot().rxPc?.pair ?? "—" });
          if (pc.connectionState === "failed") { try { pc.close(); } catch { /* noop */ } if (peers.get(from)?.pc === pc) peers.delete(from); endTalk(from); }
        };
        await pc.setRemoteDescription(m.sdp);
        try { pc.getReceivers().forEach((r) => { const anyR = r as unknown as { jitterBufferTarget?: number; playoutDelayHint?: number }; try { anyR.jitterBufferTarget = 50; } catch { /* unsupported */ } try { anyR.playoutDelayHint = 0.05; } catch { /* unsupported */ } }); } catch { /* unsupported */ }
        for (const c of peer.pendingIce.splice(0)) await pc.addIceCandidate(c).catch(() => {});
        const ans = await pc.createAnswer();
        if (ans.sdp) ans.sdp = tuneOpusSdp(ans.sdp);
        await pc.setLocalDescription(ans);
        await sendSignal(h.myId, { to: from, type: "answer", sdp: pc.localDescription ?? undefined });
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
      if (dead) endTalk(dead);
    }
  };
  const statsTimer = window.setInterval(async () => {
    if (disposed) return;
    sweep();
    if (!activePeer) return;
    const p = peers.get(activePeer);
    if (!p) return;
    try {
      const stats = await p.pc.getStats();
      let bytes = 0; let packets = 0; let pairType = "—";
      const candById = new Map<string, string>();
      stats.forEach((r) => { if (r.type === "local-candidate" || r.type === "remote-candidate") candById.set(r.id, (r as { candidateType?: string }).candidateType ?? "?"); });
      stats.forEach((r) => {
        if (r.type === "inbound-rtp" && ((r as { kind?: string }).kind === "audio" || (r as { mediaType?: string }).mediaType === "audio")) { bytes += (r as { bytesReceived?: number }).bytesReceived ?? 0; packets += (r as { packetsReceived?: number }).packetsReceived ?? 0; }
        if (r.type === "candidate-pair" && ((r as { state?: string }).state === "succeeded" || (r as { nominated?: boolean }).nominated)) {
          const lt = candById.get((r as { localCandidateId?: string }).localCandidateId ?? "");
          const rt = candById.get((r as { remoteCandidateId?: string }).remoteCandidateId ?? "");
          pairType = `${lt ?? "?"}/${rt ?? "?"}`;
        }
      });
      diag.setRxMedia(bytes, packets);
      diag.setRxSession(sessions.current() ? { id: sessions.current()!.sessionId, peer: sessions.current()!.peerId, signalAgeMs: Date.now() - sessions.current()!.lastSignalAt, packetsSeen: sessions.current()!.packetsSeen } : (activePeer ? { id: "—", peer: activePeer, signalAgeMs: -1, packetsSeen: false } : null));
      // Echo guard: if BOTH friends talk at once, my voice plays on
      // their loudspeaker while their mic is live — the classic
      // speaker→mic loop. The platform AEC (mic runs in
      // voice-communication mode) does most of the work; on top of
      // that, duck the incoming level while we are both live, which
      // drops the loop gain below the feedback threshold. One-way
      // talks are never ducked.
      const elNow = audioEl;
      if (elNow) { const both = poolTalkingId() === activePeer; const target = both ? 0.6 : 1; if (elNow.volume !== target) elNow.volume = target; }
      // Audio proof for the session tracker: packets increasing means
      // audio is flowing. Media adoption (1.5.1, tightened): adopt a
      // media-proven session ONLY while a session for this peer is
      // signal-fresh or was opened in the last 10 s — a warm
      // connection's muted track sends silence RTP forever, and that
      // stream must never resurrect "talking" on its own. (In 1.5.0
      // adoption was unconditional and packet() refreshed the signal
      // clock — together they made the banner immortal.)
      if (packets > lastRxPackets) {
        lastRxPackets = packets;
        const cur = sessions.current();
        const adoptable = cur?.peerId === activePeer || (activePeer != null && beginAt > 0 && Date.now() - beginAt < 10_000);
        if (adoptable) {
          if (cur?.peerId !== activePeer) sessions.start(activePeer, "media", Date.now());
          sessions.packet(activePeer, Date.now());
        }
        if (!firstAudioMarked) { firstAudioMarked = true; diag.mark("firstAudio"); }
      }
      diag.setRxPc({ ice: p.pc.iceConnectionState, conn: p.pc.connectionState, pair: pairType });
      const el = audioEl;
      if (el) diag.setAudioEl(el.srcObject ? (el.paused ? "paused" : "playing") : "no stream");
    } catch { /* best-effort */ }
  }, 1_000);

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
