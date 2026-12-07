import { onSignal, sendSignal, ensureSocket, type SignalMsg } from "./signaling";
import { getIceConfig } from "./ice";
import { diag } from "./diag";
import { tuneOpusSdp } from "./sdp";
import { PreRollBuffer } from "@voxa/shared";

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
/** Ringing state (1.8.1): "ringing" while a woken phone is still
 *  joining, "no_answer" after the 30 s ring timeout with no join. */
export type RingState = "ringing" | "no_answer" | null;
export interface PoolPeerInfo { id: string; state: PoolPeerState; quality: Quality; failReason?: Peer["failReason"]; wakeStatus?: string | null; ringState?: RingState; }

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
  /** Last talk-wake delivery receipt from the server (1.7.0). */
  wakeStatus: string | null;
  /** Ringing state (1.8.1): the phone is being woken / never answered. */
  ringState: RingState;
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

/**
 * RINGING (1.8.1) — the fix for "wake arrives as a notification
 * with no voice behind it". A momentary press is 2–4 s; waking a
 * killed app (FCM delivery + cold start + session restore +
 * socket + ICE) takes longer than that. Before, releasing the orb
 * sent talk-end immediately and the server session died within
 * 3 s of the last ping — so by the time the friend's phone woke,
 * there was no live session left to join, and the only thing that
 * ever appeared was the wake notification itself. Now, when a
 * talk-wake receipt says the push was SENT and the friend hasn't
 * come online, releasing enters RINGING instead of ending: the
 * session stays alive (pings keep flowing), the connection stays
 * warm, and when peer-online arrives the session is re-announced
 * and a fresh offer goes out at once. After RING_TIMEOUT_MS with
 * no join, the ring ends honestly ("no_answer").
 */
const RING_TIMEOUT_MS = 30_000;
let wakePendingFor: string | null = null;
let ringingId: string | null = null;
let ringingSess: string | null = null;
let ringTimer: number | undefined;
/** Slide-to-lock state of the current talk (floor rules, 1.7.0). */
let talkLocked = false;
export function setPoolLocked(v: boolean): void { talkLocked = v; }
export function poolLocked(): boolean { return talkLocked; }

/* Pre-roll (1.7.0): the mic runs through an AudioContext graph —
 * source → live gain → MediaStreamDestination (the stream the peer
 * connections actually send) — while a ScriptProcessor taps the
 * source into a 3-second in-memory ring buffer. If a press starts
 * before the connection is live (friend's phone waking), the
 * buffered words from the press moment are replayed into the
 * destination at 1.25× when the connection lands, then live audio
 * resumes. Memory only; the buffer is discarded on stop/logout.
 * Every step is guarded: any failure leaves the plain live path. */
let txStream: MediaStream | null = null;
let prerollBuf: PreRollBuffer | null = null;
let liveGain: GainNode | null = null;
let destNode: MediaStreamAudioDestinationNode | null = null;
let pressSample = 0;
let pendingPrerollFor: string | null = null;

function playPreroll(peerId: string): void {
  try {
    if (!prerollBuf || !audioCtx || !destNode || !liveGain) return;
    const samples = prerollBuf.extract(pressSample, prerollBuf.head());
    if (samples.length < audioCtx.sampleRate * 0.2) return; // <0.2 s: not worth replaying
    const buffer = audioCtx.createBuffer(1, samples.length, audioCtx.sampleRate);
    buffer.copyToChannel(samples as Float32Array<ArrayBuffer>, 0);
    const src = audioCtx.createBufferSource();
    src.buffer = buffer;
    src.playbackRate.value = 1.25; // short catch-up, slightly faster
    src.connect(destNode);
    liveGain.gain.value = 0; // don't double-send live audio during catch-up
    src.onended = () => { if (liveGain) liveGain.gain.value = 1; };
    src.start();
    diag.log("tx", "preroll");
    void peerId;
  } catch { if (liveGain) liveGain.gain.value = 1; }
}

function emit() { listeners.forEach((fn) => { try { fn(); } catch { /* listener errors are isolated */ } }); }
export function onPoolChange(fn: () => void): () => void { listeners.add(fn); return () => { listeners.delete(fn); }; }
export function onPoolLevel(fn: (v: number) => void): () => void { levelListeners.add(fn); return () => { levelListeners.delete(fn); }; }
export function poolMicDenied(): boolean { return micDeniedFlag; }
export function getPeerInfo(id: string): PoolPeerInfo | undefined {
  const p = peers.get(id);
  return p ? { id: p.id, state: p.state, quality: p.quality, failReason: p.failReason, wakeStatus: p.wakeStatus, ringState: p.ringState } : undefined;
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
        // Pre-roll graph (see the note at the module vars). PCs send
        // the DESTINATION stream; the ring buffer taps the source.
        try {
          destNode = ctx.createMediaStreamDestination();
          liveGain = ctx.createGain(); liveGain.gain.value = 1;
          src.connect(liveGain); liveGain.connect(destNode);
          txStream = destNode.stream;
          prerollBuf = new PreRollBuffer(ctx.sampleRate, 3);
          const proc = ctx.createScriptProcessor(4096, 1, 1);
          const zero = ctx.createGain(); zero.gain.value = 0;
          proc.onaudioprocess = (e) => { try { prerollBuf?.write(e.inputBuffer.getChannelData(0).slice()); } catch { /* tap is best-effort */ } };
          src.connect(proc); proc.connect(zero); zero.connect(ctx.destination);
        } catch { txStream = null; prerollBuf = null; /* raw-track fallback */ }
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
  let lastEmitAt = 0;
  const tick = () => {
    if (!talkingId) { levelValue = 0; levelListeners.forEach((fn) => fn(0)); return; }
    an.getByteFrequencyData(data);
    const raw = data.reduce((a, b) => a + b, 0) / data.length / 255;
    const target = Math.min(1, raw * 1.6);
    smooth += (target - smooth) * (target > smooth ? 0.38 : 0.10);
    // Smoothness (1.8.1): the meter used to notify React listeners
    // on EVERY animation frame (up to 60/s) — each notification
    // re-rendered the whole Talk screen, which is the lag Kabir
    // felt while talking. Cap notifications at ~15 fps; the orb's
    // spring interpolates between them, so it still looks live.
    const now = Date.now();
    if (Math.abs(smooth - levelValue) >= 0.02 && now - lastEmitAt >= 66) {
      levelValue = smooth; lastEmitAt = now;
      diag.setMicLevel(smooth); levelListeners.forEach((fn) => fn(smooth));
    }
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
  // A rebuild MID-TALK must not silently mute the talk (found in
  // the 1.7.0 audit: closePeer stops the old track, createPeer
  // builds the new track DISABLED, and nothing re-enabled it — the
  // user kept "talking" into a dead clone). Preserve the talk:
  // re-enable the new track, re-announce the SAME session, and arm
  // pre-roll so the rebuild gap is replayed on connect.
  const wasTalking = talkingId === id;
  if (wasTalking && prerollBuf) { pressSample = prerollBuf.head(); pendingPrerollFor = id; }
  closePeer(p);
  const np = await createPeer(id);
  if (np) {
    np.gen = gen; np.lastRebuildAt = Date.now();
    if (wasTalking) {
      if (np.track) np.track.enabled = true;
      if (myId) void sendSignal(myId, { to: id, type: "talk-start", sess: talkSessionId ?? undefined }).catch(() => {});
    }
  }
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
      let sent = 0; let sentPkts = 0;
      stats.forEach((r) => { if (r.type === "outbound-rtp" && ((r as { kind?: string }).kind === "audio" || (r as { mediaType?: string }).mediaType === "audio")) { sent += (r as { bytesSent?: number }).bytesSent ?? 0; sentPkts += (r as { packetsSent?: number }).packetsSent ?? 0; } });
      if (focusId === p.id) diag.setTxMedia(sent, sentPkts);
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
  const p: Peer = { id, pc, track: null, pendingIce: [], state: "connecting", quality: "good", offerAt: 0, statsTimer: undefined, discTimer: undefined, reofferTimer: undefined, prevLost: 0, prevRecv: 0, gen: 1, failReason: null, lastRebuildAt: 0, bytesSentPrev: 0, wakeStatus: null, ringState: null };
  peers.set(id, p);
  if (stream) {
    // A CLONE per peer: clones share the microphone source but have
    // independent enabled flags — enabling Tech's clone must never
    // send your voice to anyone else's warm connection. The source
    // is the pre-roll destination stream when the graph is up
    // (identical live audio, plus catch-up replay), else the raw
    // mic stream.
    const sendStream = txStream ?? stream;
    const clone = sendStream.getAudioTracks()[0]?.clone() ?? null;
    if (clone) { clone.enabled = false; p.track = clone; pc.addTrack(clone, sendStream); }
  }
  pc.onicecandidate = (e) => { if (e.candidate) { diag.log("tx", "ice"); void sendSignal(myId as string, { to: id, type: "ice", candidate: e.candidate.toJSON(), gen: p.gen }).catch(() => {}); } };
  pc.onconnectionstatechange = () => {
    if (peers.get(id) !== p) return;
    if (focusId === id) diag.setTxPc({ ice: pc.iceConnectionState, conn: pc.connectionState, pair: "—" });
    if (pc.connectionState === "connected") {
      p.state = "live"; startStats(p); emit();
      if (focusId === id) diag.mark("ice");
      // Pre-roll catch-up: this connection just landed for a press
      // that started while it was still waking — replay the words.
      if (pendingPrerollFor === id && talkingId === id) { pendingPrerollFor = null; playPreroll(id); }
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
    if (m.type === "talk-wake") {
      // Server receipt for a wake push to an offline friend (1.7.0):
      // drives the sender's honest delivery status. A "sent" receipt
      // arms RINGING (1.8.1): if the sender releases before the
      // friend comes online, the session is kept alive instead of
      // ended, so the wake has something to join.
      const tp = m.to ? peers.get(m.to) : undefined;
      if (tp) {
        tp.wakeStatus = m.status ?? null;
        if (m.status === "no_tokens" || m.status === "not_configured") tp.failReason = "offline";
        if (m.status === "sent" && m.to) wakePendingFor = m.to;
        emit();
      }
      return;
    }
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
      // A rebuild already sends a fresh offer (createPeer offers
      // on creation), so the ringing branch below must not ALSO
      // renegotiate the old PC — that offer would carry a stale
      // generation and be ignored, or race the rebuild's close.
      let rebuilt = false;
      if (p && p.pc.connectionState !== "connected" && Date.now() - p.lastRebuildAt > 3_000) { void rebuildPeer(p); rebuilt = true; }
      else if (p && p.pc.connectionState === "connected") { /* healthy — leave it */ }
      else if (!p) void ensurePoolPeer(m.from);
      // RINGING ANSWER (1.8.1): the woken phone just came online
      // while we were ringing for it. Re-announce the still-live
      // session (same sess — the server also sends talk-live) and,
      // only if no rebuild just fired, re-offer at once, so the
      // voice path is live the moment their app is up. Without
      // this, the receiver woke to a dead session and heard nothing.
      if (p && ringingId === m.from && ringingSess && myId) {
        const sess = ringingSess;
        wakePendingFor = null;
        p.ringState = null;
        ringingId = null; ringingSess = null;
        if (ringTimer !== undefined) { window.clearTimeout(ringTimer); ringTimer = undefined; }
        void sendSignal(myId, { to: m.from, type: "talk-start", sess }).catch(() => {});
        if (!rebuilt) void renegotiate(p);
        emit();
      }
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
  // A logout / engine restart must not leave a ring pinging a
  // dead session: cancel any ring outright before stopping.
  if (ringTimer !== undefined) { window.clearTimeout(ringTimer); ringTimer = undefined; }
  ringingId = null; ringingSess = null; wakePendingFor = null;
  stopTalk();
  peers.forEach((p) => closePeer(p));
  peers.clear();
  offSignal?.(); offSignal = null;
  started = false;
  myId = null;
  micStream?.getTracks().forEach((t) => t.stop());
  micStream = null;
  txStream = null; prerollBuf = null; liveGain = null; destNode = null;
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
  // Pre-roll anchor: everything said from THIS sample onward is in
  // the ring buffer; if the connection isn't live yet, it replays
  // on connect instead of being lost while their phone wakes.
  if (prerollBuf) pressSample = prerollBuf.head();
  await ensurePoolPeer(id);
  { const q = peers.get(id); if (q && q.pc.connectionState !== "connected") pendingPrerollFor = id; }
  const p = peers.get(id);
  if (!p) return;
  if (talkingId && talkingId !== id) stopTalk();
  // A fresh press cancels any ring for this friend (new session).
  if (ringingId === id) {
    if (ringTimer !== undefined) { window.clearTimeout(ringTimer); ringTimer = undefined; }
    ringingId = null; ringingSess = null;
    p.ringState = null;
  }
  if (p.track) p.track.enabled = true;
  talkingId = id;
  talkSessionId = newSessionId();
  void sendSignal(myId, { to: id, type: "talk-start", sess: talkSessionId }).catch(() => {});
  if (pingTimer !== undefined) window.clearInterval(pingTimer);
  // The heartbeat target is live state, not the press: it pings
  // while talking AND while ringing for this friend (1.8.1) — the
  // server session must survive the wake, or there is nothing for
  // the woken phone to join.
  pingTimer = window.setInterval(() => {
    const target = talkingId ?? ringingId;
    if (target && talkSessionId && myId) void sendSignal(myId, { to: target, type: "talk-ping", sess: talkSessionId }).catch(() => {});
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
      // A "sent" wake receipt means the friend's phone is still
      // waking — that is not a connection failure, it is a ring.
      // Arm it so stopTalk enters RINGING instead of failing.
      if (q.wakeStatus === "sent") wakePendingFor = id;
      if (!q.failReason) q.failReason = "ice";
      q.state = "error"; emit();
      stopTalk();
    }
  }, 12_000);
  emit();
}

/** End a talk session for real: stop heartbeats, tell the other
 *  side, drop the session id. Used by stopTalk and by the ring
 *  timeout — never called while a ring is holding the session. */
function endTalkNow(id: string): void {
  if (pingTimer !== undefined) { window.clearInterval(pingTimer); pingTimer = undefined; }
  if (myId) void sendSignal(myId, { to: id, type: "talk-end", sess: talkSessionId ?? undefined }).catch(() => {});
  talkSessionId = null;
  wakePendingFor = null;
}

/** Enter RINGING for a friend whose phone is still waking: keep
 *  the session (pings keep flowing, PC stays warm) for up to
 *  RING_TIMEOUT_MS. The mic is muted — the user released — but
 *  the session is alive, so when peer-online arrives the voice
 *  path can be built at once. */
function enterRinging(id: string): void {
  const p = peers.get(id);
  if (!p || !talkSessionId) { endTalkNow(id); return; }
  ringingId = id;
  ringingSess = talkSessionId;
  p.ringState = "ringing";
  if (ringTimer !== undefined) window.clearTimeout(ringTimer);
  ringTimer = window.setTimeout(() => {
    const rid = ringingId;
    ringingId = null; ringingSess = null; ringTimer = undefined;
    if (rid) {
      const q = peers.get(rid);
      if (q) q.ringState = "no_answer";
      endTalkNow(rid);
    }
    emit();
  }, RING_TIMEOUT_MS);
}

/** End the current transmission (mute + talk-end). Sessions stay warm.
 *  EXCEPT when a wake is pending for this friend: then releasing
 *  enters RINGING instead (see above) — ending immediately is what
 *  made wakes arrive as a bare notification with no voice. */
export function stopTalk(): void {
  if (errorTimer !== undefined) { window.clearTimeout(errorTimer); errorTimer = undefined; }
  talkLocked = false;
  pendingPrerollFor = null;
  if (liveGain) liveGain.gain.value = 1;
  const id = talkingId;
  talkingId = null;
  stopLevelMeter();
  // Explicit stop while ringing (user tapped End on the Talk
  // screen): cancel the ring — don't leave it ringing for 30 s
  // after the user said stop.
  if (!id && ringingId) {
    const rid = ringingId;
    ringingId = null; ringingSess = null;
    if (ringTimer !== undefined) { window.clearTimeout(ringTimer); ringTimer = undefined; }
    const q = peers.get(rid);
    if (q) q.ringState = null;
    endTalkNow(rid);
    emit();
    return;
  }
  if (!id) return;
  const p = peers.get(id);
  if (p?.track) p.track.enabled = false;
  if (wakePendingFor === id && p && p.pc.connectionState !== "connected") {
    enterRinging(id);
    emit();
    return;
  }
  endTalkNow(id);
  emit();
}

export function poolTalkingId(): string | null { return talkingId; }
