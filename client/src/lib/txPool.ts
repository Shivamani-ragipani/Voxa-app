import { onSignal, sendSignal, ensureSocket, type SignalMsg } from "./signaling";
import { getIceConfig } from "./ice";
import { diag } from "./diag";
import { tuneOpusSdp } from "./sdp";

/**
 * The warm transmit pool — 1.4.0's answer to "Connecting… forever".
 *
 * Before: every Talk screen negotiated a brand-new peer connection
 * when it opened, and a press trusted that one offer. If anything in
 * that chain hiccuped (friend's app not ready, socket reconnecting,
 * backend waking), the press went nowhere and the header spun.
 *
 * Now the pool keeps a READY peer connection for every online friend,
 * maintained from sign-in: one shared microphone stream, one cloned
 * (independently muteable) track per friend, offers sent as soon as a
 * friend comes online and re-sent whenever one goes unanswered.
 * Pressing the orb then does exactly two things — unmute that
 * friend's clone and send talk-start — so audio flows over an
 * already-connected connection, typically within a frame or two.
 *
 * The receive direction stays in rxEngine (a separate PC pair per
 * direction, as before — walkie-talkie is half-duplex).
 */
export type PoolPeerState = "connecting" | "live" | "error";
export type Quality = "good" | "fair" | "poor";
export interface PoolPeerInfo { id: string; state: PoolPeerState; quality: Quality; failReason?: Peer["failReason"]; }

interface Peer {
  id: string;
  pc: RTCPeerConnection;
  track: MediaStreamTrack | null;
  pendingIce: RTCIceCandidateInit[];
  state: PoolPeerState;
  quality: Quality;
  offerAt: number;
  statsTimer: number | undefined;
  discTimer: number | undefined;
  reofferTimer: number | undefined;
  prevLost: number;
  prevRecv: number;
  /** Connection generation (1.6.0): bumped on every rebuild. Offers,
   *  answers and candidates carry it; anything from an older
   *  generation is ignored, so a rebuilt connection can never be
   *  poisoned by its predecessor's late messages. */
  gen: number;
  /** Why the last press failed, in the Talk screen's vocabulary. */
  failReason: "offline" | "ice" | "signaling" | null;
  lastRebuildAt: number;
  bytesSentPrev: number;
}

const MAX_WARM = 12;

let myId: string | null = null;
let started = false;
let offSignal: (() => void) | null = null;
const peers = new Map<string, Peer>();
const listeners = new Set<() => void>();
const levelListeners = new Set<(v: number) => void>();

let micStream: MediaStream | null = null;
let micPromise: Promise<MediaStream | null> | null = null;
let micDeniedFlag = false;
let analyser: AnalyserNode | null = null;
let audioCtx: AudioContext | null = null;
let levelRaf = 0;
let levelValue = 0;

let focusId: string | null = null;
let talkingId: string | null = null;
let talkSessionId: string | null = null;
let pingTimer: number | undefined;
let errorTimer: number | undefined;

function emit() { listeners.forEach((fn) => { try { fn(); } catch { /* listener errors are isolated */ } }); }
export function onPoolChange(fn: () => void): () => void { listeners.add(fn); return () => { listeners.delete(fn); }; }
export function onPoolLevel(fn: (v: number) => void): () => void { levelListeners.add(fn); return () => { levelListeners.delete(fn); }; }
export function poolMicDenied(): boolean { return micDeniedFlag; }
export function getPeerInfo(id: string): PoolPeerInfo | undefined {
  const p = peers.get(id);
  return p ? { id: p.id, state: p.state, quality: p.quality, failReason: p.failReason } : undefined;
}
export function setPoolFocus(id: string | null): void {
  focusId = id;
  const p = id ? peers.get(id) : undefined;
  if (p) diag.setTxPc({ ice: p.pc.iceConnectionState, conn: p.pc.connectionState, pair: "—" });
}

async function acquireMic(): Promise<MediaStream | null> {
  if (micStream) return micStream;
  if (micPromise) return micPromise;
  micPromise = (async () => {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true, channelCount: 1, sampleRate: 48000 }, video: false });
      stream.getAudioTracks().forEach((t) => { try { t.contentHint = "speech"; } catch { /* older browsers */ } });
      micStream = stream;
      micDeniedFlag = false;
      try {
        let ctx: AudioContext; try { ctx = new AudioContext({ sampleRate: 48000 }); } catch { ctx = new AudioContext(); }
        audioCtx = ctx;
        const src = ctx.createMediaStreamSource(stream);
        const an = ctx.createAnalyser(); an.fftSize = 256; an.smoothingTimeConstant = 0.82;
        src.connect(an); analyser = an;
      } catch { /* the meter is decorative */ }
      return stream;
    } catch {
      micDeniedFlag = true;
      return null;
    } finally { micPromise = null; }
  })();
  return micPromise;
}
/** Talk-screen retry after the user grants mic permission. */
export async function retryPoolMic(): Promise<boolean> { micDeniedFlag = false; micStream = null; const s = await acquireMic(); return !!s; }

function startLevelMeter(): void {
  if (!analyser || !audioCtx) return;
  void audioCtx.resume().catch(() => {});
  const an = analyser; const data = new Uint8Array(an.frequencyBinCount);
  let smooth = 0;
  const tick = () => {
    if (!talkingId) { levelValue = 0; levelListeners.forEach((fn) => fn(0)); return; }
    an.getByteFrequencyData(data);
    const raw = data.reduce((a, b) => a + b, 0) / data.length / 255;
    const target = Math.min(1, raw * 1.6);
    smooth += (target - smooth) * (target > smooth ? 0.38 : 0.10);
    if (Math.abs(smooth - levelValue) >= 0.02) { levelValue = smooth; diag.setMicLevel(smooth); levelListeners.forEach((fn) => fn(smooth)); }
    levelRaf = requestAnimationFrame(tick);
  };
  tick();
}
function stopLevelMeter(): void { cancelAnimationFrame(levelRaf); levelValue = 0; diag.setMicLevel(0); levelListeners.forEach((fn) => fn(0)); }

async function renegotiate(p: Peer): Promise<void> {
  if (!myId) return;
  try {
    const offer = await p.pc.createOffer({ iceRestart: true });
    if (offer.sdp) offer.sdp = tuneOpusSdp(offer.sdp);
    await p.pc.setLocalDescription(offer);
    await sendSignal(myId, { to: p.id, type: "offer", sdp: p.pc.localDescription ?? undefined, gen: p.gen });
    p.offerAt = Date.now();
    if (focusId === p.id) diag.mark("offer");
  } catch { /* the next state change retries */ }
}

/** Full rebuild (1.6.0): close the PC and create a fresh one with a
 *  new generation. Used when ICE has failed, when a peer comes back
 *  online, and when the health check finds a zombie connection
 *  (signaling says connected, no bytes move). An ICE-restart offer
 *  cannot revive a PC whose remote side is a brand-new app process —
 *  a fresh offer can, because the receiver builds a fresh answerer. */
async function rebuildPeer(p: Peer): Promise<void> {
  const id = p.id;
  const gen = p.gen + 1;
  closePeer(p);
  const np = await createPeer(id);
  if (np) { np.gen = gen; np.lastRebuildAt = Date.now(); }
  emit();
}

function armReoffer(p: Peer): void {
  if (p.reofferTimer !== undefined) window.clearTimeout(p.reofferTimer);
  p.reofferTimer = window.setTimeout(() => {
    p.reofferTimer = undefined;
    if (peers.get(p.id) === p && !p.pc.remoteDescription && p.pc.connectionState !== "connected") void renegotiate(p);
  }, 7_000);
}

function startStats(p: Peer): void {
  if (p.statsTimer !== undefined) return;
  p.statsTimer = window.setInterval(async () => {
    if (peers.get(p.id) !== p) return;
    try {
      const stats = await p.pc.getStats();
      let rtt: number | undefined; let lost = 0; let recv = 0; let pairType = "—";
      const candById = new Map<string, string>();
      stats.forEach((r) => { if (r.type === "local-candidate" || r.type === "remote-candidate") candById.set(r.id, (r as { candidateType?: string }).candidateType ?? "?"); });
      stats.forEach((r) => {
        if (r.type === "candidate-pair" && ((r as { state?: string }).state === "succeeded" || (r as { nominated?: boolean }).nominated)) { const rr = r as { currentRoundTripTime?: number; localCandidateId?: string; remoteCandidateId?: string }; if (typeof rr.currentRoundTripTime === "number") rtt = rr.currentRoundTripTime; pairType = `${candById.get(rr.localCandidateId ?? "") ?? "?"}/${candById.get(rr.remoteCandidateId ?? "") ?? "?"}`; }
        if (r.type === "inbound-rtp" && ((r as { kind?: string }).kind === "audio" || (r as { mediaType?: string }).mediaType === "audio")) { const rr = r as { packetsLost?: number; packetsReceived?: number }; lost += rr.packetsLost ?? 0; recv += rr.packetsReceived ?? 0; }
      });
      if (focusId === p.id) diag.setTxPc({ ice: p.pc.iceConnectionState, conn: p.pc.connectionState, pair: pairType });
      // Health check (1.6.0): while WE are talking to this peer, our
      // outbound bytes must grow. A "connected" PC whose bytes froze
      // is a zombie (the classic after-reopen corpse) — rebuild it
      // instead of letting the press die on it. Debounced by
      // lastRebuildAt so a rebuild gets time to land.
      let sent = 0;
      stats.forEach((r) => { if (r.type === "outbound-rtp" && ((r as { kind?: string }).kind === "audio" || (r as { mediaType?: string }).mediaType === "audio")) sent += (r as { bytesSent?: number }).bytesSent ?? 0; });
      if (talkingId === p.id) {
        if (p.bytesSentPrev > 0 && sent <= p.bytesSentPrev && p.pc.connectionState === "connected" && Date.now() - p.lastRebuildAt > 8_000) { void rebuildPeer(p); return; }
        p.bytesSentPrev = sent;
      }
      const dLost = lost - p.prevLost; const dRecv = recv - p.prevRecv; p.prevLost = lost; p.prevRecv = recv;
      const lossRatio = dRecv + dLost > 0 ? dLost / (dRecv + dLost) : 0;
      const q: Quality = (rtt !== undefined && rtt < 0.15 && lossRatio < 0.02) ? "good" : (rtt !== undefined && rtt < 0.35 && lossRatio < 0.06) ? "fair" : "poor";
      if (q !== p.quality) { p.quality = q; emit(); }
    } catch { /* stats are best-effort */ }
  }, 2_000);
}

function closePeer(p: Peer): void {
  if (p.statsTimer !== undefined) window.clearInterval(p.statsTimer);
  if (p.discTimer !== undefined) window.clearTimeout(p.discTimer);
  if (p.reofferTimer !== undefined) window.clearTimeout(p.reofferTimer);
  try { p.pc.close(); } catch { /* already closed */ }
  try { p.track?.stop(); } catch { /* noop */ }
  peers.delete(p.id);
}

async function createPeer(id: string): Promise<Peer | null> {
  if (!myId) return null;
  const stream = await acquireMic();
  const pc = new RTCPeerConnection(await getIceConfig());
  const p: Peer = { id, pc, track: null, pendingIce: [], state: "connecting", quality: "good", offerAt: 0, statsTimer: undefined, discTimer: undefined, reofferTimer: undefined, prevLost: 0, prevRecv: 0, gen: 1, failReason: null, lastRebuildAt: 0, bytesSentPrev: 0 };
  peers.set(id, p);
  if (stream) {
    // A CLONE per peer: clones share the microphone source but have
    // independent enabled flags — enabling Tech's clone must never
    // send your voice to anyone else's warm connection.
    const clone = stream.getAudioTracks()[0]?.clone() ?? null;
    if (clone) { clone.enabled = false; p.track = clone; pc.addTrack(clone, stream); }
  }
  pc.onicecandidate = (e) => { if (e.candidate) { diag.log("tx", "ice"); void sendSignal(myId as string, { to: id, type: "ice", candidate: e.candidate.toJSON(), gen: p.gen }).catch(() => {}); } };
  pc.onconnectionstatechange = () => {
    if (peers.get(id) !== p) return;
    if (focusId === id) diag.setTxPc({ ice: pc.iceConnectionState, conn: pc.connectionState, pair: "—" });
    if (pc.connectionState === "connected") {
      p.state = "live"; startStats(p); emit();
      if (focusId === id) diag.mark("ice");
    }
    if (pc.connectionState === "disconnected") {
      if (p.discTimer !== undefined) window.clearTimeout(p.discTimer);
      p.discTimer = window.setTimeout(() => { if (peers.get(id) === p && pc.connectionState !== "connected") void renegotiate(p); }, 3_500);
    }
    if (pc.connectionState === "failed") { p.state = "connecting"; p.failReason = "ice"; emit(); void rebuildPeer(p); }
  };
  pc.oniceconnectionstatechange = () => { if (peers.get(id) === p && (pc.iceConnectionState === "connected" || pc.iceConnectionState === "completed") && p.state !== "live") { p.state = "live"; startStats(p); emit(); if (focusId === id) diag.mark("ice"); } };
  try {
    const offer = await pc.createOffer(); if (offer.sdp) offer.sdp = tuneOpusSdp(offer.sdp);
    await pc.setLocalDescription(offer);
    await sendSignal(myId, { to: id, type: "offer", sdp: pc.localDescription ?? undefined, gen: p.gen });
    p.offerAt = Date.now();
    if (focusId === id) diag.mark("offer");
    armReoffer(p);
  } catch { p.state = "error"; emit(); }
  return p;
}

/** Ensure a warm connection exists for this peer (idempotent). */
export async function ensurePoolPeer(id: string): Promise<void> {
  if (!myId) return;
  const existing = peers.get(id);
  if (existing) {
    if (!existing.pc.remoteDescription && Date.now() - existing.offerAt > 6_000 && existing.pc.connectionState !== "connected") void renegotiate(existing);
    return;
  }
  if (peers.size >= MAX_WARM) return;
  await createPeer(id);
}

/** Keep warm connections for exactly these (online) friends. */
export function syncPoolPeers(ids: string[]): void {
  const want = new Set(ids.slice(0, MAX_WARM));
  for (const id of want) void ensurePoolPeer(id);
  // Peers that dropped out of the online set are kept (cheap, and
  // presence can flap) unless they're gone from the list entirely
  // for a while — the store passes accepted friends only when they
  // are removed/blocked via stopPoolPeer from Talk-independent code.
  void want;
}

/** Close one peer's warm connection (friend removed/blocked). */
export function stopPoolPeer(id: string): void {
  const p = peers.get(id);
  if (p) { closePeer(p); emit(); }
}

/** Recreate a peer's connection from scratch — used after the mic is
 *  granted late (the first PCs were built trackless while denied). */
export async function recreatePoolPeer(id: string): Promise<void> {
  const p = peers.get(id);
  if (p) closePeer(p);
  await createPeer(id);
  emit();
}

export function startTxPool(id: string): void {
  myId = id;
  if (started) return;
  started = true;
  void ensureSocket(id).catch(() => {});
  offSignal = onSignal(async (m: SignalMsg) => {
    if (!m.from) return;
    const p = peers.get(m.from);
    if (m.type === "peer-offline") {
      // The friend's socket died: if we're mid-talk to them, end the
      // talk cleanly instead of pinging a ghost.
      if (talkingId === m.from) stopTalk();
      if (p) void renegotiate(p); // harmless if they're really gone; ready if they reconnect
      return;
    }
    if (m.type === "peer-online") {
      // THE Bug B fix (1.6.0): the friend's app (re)connected. Their
      // old receiving PC died with their old process, and an
      // ICE-restart offer to our existing PC can deadlock against
      // their fresh answerer — so rebuild OUR connection to them
      // from scratch, at once, before anyone presses. Debounced:
      // presence flapping must not churn connections.
      if (p && p.pc.connectionState !== "connected" && Date.now() - p.lastRebuildAt > 3_000) void rebuildPeer(p);
      else if (p && p.pc.connectionState === "connected") { /* healthy — leave it */ }
      else if (!p) void ensurePoolPeer(m.from);
      return;
    }
    if (!p) return;
    // Generation guard: answers/candidates from an older generation
    // of this connection are stale — ignore them.
    if ((m.type === "answer" || m.type === "ice") && typeof m.gen === "number" && m.gen < p.gen) return;
    if (m.type === "answer" && m.sdp) {
      if (focusId === p.id) diag.mark("answer");
      try { await p.pc.setRemoteDescription(m.sdp); for (const c of p.pendingIce.splice(0)) await p.pc.addIceCandidate(c).catch(() => {}); } catch { /* a later answer may still land */ }
    }
    if (m.type === "ice" && m.candidate) {
      if (p.pc.remoteDescription) await p.pc.addIceCandidate(m.candidate).catch(() => {});
      else p.pendingIce.push(m.candidate);
    }
  });
  window.addEventListener("online", () => {
    peers.forEach((p) => { if (p.pc.connectionState !== "connected" && p.pc.connectionState !== "connecting") void renegotiate(p); });
  });
}

export function stopTxPool(): void {
  stopTalk();
  peers.forEach((p) => closePeer(p));
  peers.clear();
  offSignal?.(); offSignal = null;
  started = false;
  myId = null;
  micStream?.getTracks().forEach((t) => t.stop());
  micStream = null;
  if (audioCtx) void audioCtx.close().catch(() => {});
  audioCtx = null; analyser = null;
  emit();
}

function newSessionId(): string {
  return `${Date.now().toString(36)}-${Math.floor(Math.random() * 1e9).toString(36)}`;
}

/**
 * Begin transmitting to a peer. Synchronous where it matters: the
 * track unmutes and talk-start leaves immediately; if the warm
 * connection is somehow not live yet, the track is already enabled,
 * so audio flows the moment the connection lands — no clipped first
 * word, no second press.
 */
export async function startTalk(id: string): Promise<void> {
  if (!myId) return;
  diag.mark("press");
  await ensurePoolPeer(id);
  const p = peers.get(id);
  if (!p) return;
  if (talkingId && talkingId !== id) stopTalk();
  if (p.track) p.track.enabled = true;
  talkingId = id;
  talkSessionId = newSessionId();
  void sendSignal(myId, { to: id, type: "talk-start", sess: talkSessionId }).catch(() => {});
  if (pingTimer !== undefined) window.clearInterval(pingTimer);
  const sess = talkSessionId;
  pingTimer = window.setInterval(() => {
    if (talkingId === id && myId) void sendSignal(myId, { to: id, type: "talk-ping", sess }).catch(() => {});
  }, 2_000);
  startLevelMeter();
  // Retry before failing (1.6.0): a press on a not-yet-live
  // connection retries the negotiation fast — renegotiate at 2 s,
  // full rebuild at 6 s — and only surfaces an error at 12 s, with a
  // specific reason. "Couldn't connect" with no retry was Bug B's
  // user-visible half.
  if (errorTimer !== undefined) window.clearTimeout(errorTimer);
  const retryTimers = [
    window.setTimeout(() => { const q = peers.get(id); if (talkingId === id && q && q.pc.connectionState !== "connected") void renegotiate(q); }, 2_000),
    window.setTimeout(() => { const q = peers.get(id); if (talkingId === id && q && q.pc.connectionState !== "connected") void rebuildPeer(q); }, 6_000),
  ];
  errorTimer = window.setTimeout(() => {
    retryTimers.forEach((t) => window.clearTimeout(t));
    const q = peers.get(id);
    if (talkingId === id && q && q.pc.connectionState !== "connected") {
      if (!q.failReason) q.failReason = "ice";
      q.state = "error"; emit();
      stopTalk();
    }
  }, 12_000);
  emit();
}

/** End the current transmission (mute + talk-end). Sessions stay warm. */
export function stopTalk(): void {
  if (pingTimer !== undefined) { window.clearInterval(pingTimer); pingTimer = undefined; }
  if (errorTimer !== undefined) { window.clearTimeout(errorTimer); errorTimer = undefined; }
  const id = talkingId;
  talkingId = null;
  stopLevelMeter();
  if (!id) return;
  const p = peers.get(id);
  if (p?.track) p.track.enabled = false;
  if (myId) void sendSignal(myId, { to: id, type: "talk-end", sess: talkSessionId ?? undefined }).catch(() => {});
  talkSessionId = null;
  emit();
}

export function poolTalkingId(): string | null { return talkingId; }
