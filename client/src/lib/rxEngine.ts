import { onSignal, sendSignal, ensureSocket, type SignalMsg } from "./signaling";
import { getIceConfig } from "./ice";
import { notifTalks, alwaysLoud } from "./prefs";
import { diag } from "./diag";
import { audioRoute } from "./audioRoute";
import { tuneOpusSdp } from "../hooks/useVoice";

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
  const endTalk = (peerId: string) => {
    if (activePeer !== peerId) return;
    activePeer = null;
    h.onTalk(null);
    releaseRoute();
  };

  void ensureSocket(h.myId).catch(() => {});
  const off = onSignal(async (m: SignalMsg) => {
    if (disposed || !m.from) return;
    const from = m.from;
    if (m.type === "talk-start") {
      if (h.isFriend(from)) void beginTalk(from);
      return;
    }
    if (m.type === "talk-end") { endTalk(from); return; }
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
        try { pc.getReceivers().forEach((r) => { const anyR = r as unknown as { jitterBufferTarget?: number; playoutDelayHint?: number }; try { anyR.jitterBufferTarget = 80; } catch { /* unsupported */ } try { anyR.playoutDelayHint = 0.08; } catch { /* unsupported */ } }); } catch { /* unsupported */ }
        for (const c of peer.pendingIce.splice(0)) await pc.addIceCandidate(c).catch(() => {});
        const ans = await pc.createAnswer();
        if (ans.sdp) ans.sdp = tuneOpusSdp(ans.sdp);
        await pc.setLocalDescription(ans);
        await sendSignal(h.myId, { to: from, type: "answer", sdp: pc.localDescription ?? undefined });
      } catch { /* a later offer retries */ }
    }
  });

  // Media stats for the debug panel: is remote audio actually arriving?
  const statsTimer = window.setInterval(async () => {
    if (disposed || !activePeer) return;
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
      diag.setRxPc({ ice: p.pc.iceConnectionState, conn: p.pc.connectionState, pair: pairType });
      const el = audioEl;
      if (el) diag.setAudioEl(el.srcObject ? (el.paused ? "paused" : "playing") : "no stream");
    } catch { /* best-effort */ }
  }, 1_000);

  // Any tap counts as the user gesture Android wants before audio plays.
  const onTap = () => { resumeRxAudio(); };
  document.addEventListener("pointerdown", onTap);

  const stop = () => {
    if (disposed) return;
    disposed = true;
    off();
    window.clearInterval(statsTimer);
    document.removeEventListener("pointerdown", onTap);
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
