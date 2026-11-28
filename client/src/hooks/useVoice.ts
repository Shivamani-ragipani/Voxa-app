import { useEffect, useRef, useState, useCallback } from "react";
import { ensureSocket, onSignal, sendSignal, type SignalMsg } from "../lib/signaling";
import { getIceConfig } from "../lib/ice";
import { diag } from "../lib/diag";
export type ConnState = "idle"|"connecting"|"live"|"reconnecting"|"ended"|"denied"|"error";
export type Quality = "good"|"fair"|"poor";
// Voice quality: browsers default Opus to a conservative bitrate. Rewrite
// the opus fmtp line in the SDP we send: 32 kbps mono (the sweet spot for
// speech — clear voice at half the data of 64k), in-band FEC on (repairs
// lost packets on mobile data), DTX OFF (walkie-talkie speech starts
// instantly — DTX can clip the first syllable), 10 ms min packets.
export function tuneOpusSdp(sdp: string): string {
  const m = sdp.match(/a=rtpmap:(\d+) opus\/48000\/2/);
  if (!m) return sdp;
  const pt = m[1];
  const fmtp = `a=fmtp:${pt} minptime=10;useinbandfec=1;usedtx=0;stereo=0;maxaveragebitrate=32000`;
  if (new RegExp(`a=fmtp:${pt} `).test(sdp)) return sdp.replace(new RegExp(`a=fmtp:${pt} [^\r\n]*`), fmtp);
  return sdp.replace(m[0], `${m[0]}\r\n${fmtp}`);
}

/**
 * Transmit side, rebuilt around a WARM SESSION (1.3.3):
 *
 * The old flow ran the whole setup on every press — getUserMedia, a TURN
 * credentials fetch (up to a 4 s timeout against a possibly-sleeping
 * backend), a new RTCPeerConnection, offer/answer, ICE gathering — so the
 * first word was routinely late or clipped. Now `prepare()` runs when the
 * Talk screen opens: mic acquired (track DISABLED), peer connection
 * negotiated and kept alive for the whole visit. A press then only
 * enables the track and sends talk-start — audio flows immediately.
 * Release disables the track and sends talk-end; the session stays warm
 * for the next press. Leaving the screen tears everything down.
 */
interface TxSession {
  peerId: string;
  pc: RTCPeerConnection;
  stream: MediaStream;
  off: () => void;
  pendingIce: RTCIceCandidateInit[];
  ctx: AudioContext | null;
  analyser: AnalyserNode | null;
  statsTimer: number | undefined;
  discTimer: number | undefined;
  prevLost: number;
  prevRecv: number;
  offerAt: number;
  watchdogs: number[];
}

export function useVoice(myId: string | undefined){
 const [state,setState]=useState<ConnState>("idle"); const [level,setLevel]=useState(0); const [quality,setQuality]=useState<Quality>("good");
 const sessionRef=useRef<TxSession|null>(null); const preparingRef=useRef<string|null>(null); const transmittingRef=useRef(false); const rafRef=useRef<number>(0); const levelRef=useRef(0);

 const teardown=useCallback((s: TxSession)=>{
   s.off();
   if (s.statsTimer !== undefined) window.clearInterval(s.statsTimer);
   if (s.discTimer !== undefined) window.clearTimeout(s.discTimer);
   s.watchdogs.forEach((t)=>window.clearTimeout(t)); s.watchdogs = [];
   try { s.pc.close(); } catch { /* already closed */ }
   s.stream.getTracks().forEach(t=>t.stop());
   if (s.ctx) void s.ctx.close().catch(()=>{});
   diag.setTxPc(null);
 },[]);

 const renegotiate=useCallback(async()=>{
   const s = sessionRef.current; if (!s || !myId) return;
   try {
     const offer = await s.pc.createOffer({ iceRestart: true });
     if (offer.sdp) offer.sdp = tuneOpusSdp(offer.sdp);
     await s.pc.setLocalDescription(offer);
     await sendSignal(myId, { to: s.peerId, type: "offer", sdp: s.pc.localDescription ?? undefined });
     s.offerAt = Date.now();
   } catch { /* next state change retries */ }
 },[myId]);

 const startStats=useCallback((s: TxSession)=>{
   if (s.statsTimer !== undefined) return;
   s.statsTimer = window.setInterval(async () => {
     if (sessionRef.current !== s) return;
     try {
       const stats = await s.pc.getStats();
       let rtt: number | undefined; let lost = 0; let recv = 0; let pairType = "—";
       const candById = new Map<string, string>();
       stats.forEach((r) => { if (r.type === "local-candidate" || r.type === "remote-candidate") candById.set(r.id, r.candidateType ?? "?"); });
       stats.forEach((r) => {
         if (r.type === "candidate-pair" && (r.state === "succeeded" || r.nominated)) { if (typeof r.currentRoundTripTime === "number") rtt = r.currentRoundTripTime; pairType = `${candById.get(r.localCandidateId) ?? "?"}/${candById.get(r.remoteCandidateId) ?? "?"}`; }
         if (r.type === "inbound-rtp" && (r.kind === "audio" || r.mediaType === "audio")) { lost += r.packetsLost ?? 0; recv += r.packetsReceived ?? 0; }
       });
       diag.setTxPc({ ice: s.pc.iceConnectionState, conn: s.pc.connectionState, pair: pairType });
       const dLost = lost - s.prevLost; const dRecv = recv - s.prevRecv; s.prevLost = lost; s.prevRecv = recv;
       const lossRatio = dRecv + dLost > 0 ? dLost / (dRecv + dLost) : 0;
       const q: Quality = (rtt !== undefined && rtt < 0.15 && lossRatio < 0.02) ? "good" : (rtt !== undefined && rtt < 0.35 && lossRatio < 0.06) ? "fair" : (rtt === undefined && dRecv === 0 ? quality : "poor");
       if (q !== quality) setQuality(q);
     } catch { /* stats are best-effort */ }
   }, 2_000);
 },[quality]);

 const prepare=useCallback(async(peerId: string)=>{
   if (!myId) return;
   const existing = sessionRef.current;
   if (existing && existing.peerId === peerId && existing.pc.connectionState !== "closed") {
     // A warm session exists — but if its offer was never answered
     // (the friend's app wasn't ready when the screen opened), don't
     // just trust it: re-offer. This is what makes opening a profile
     // whose friend has JUST come online connect on its own.
     if (!existing.pc.remoteDescription && Date.now() - existing.offerAt > 6_000) void renegotiate();
     return;
   }
   if (preparingRef.current === peerId) return;
   preparingRef.current = peerId;
   if (existing) { teardown(existing); sessionRef.current = null; }
   let stream: MediaStream;
   try {
     stream = await navigator.mediaDevices.getUserMedia({ audio:{ echoCancellation:true, noiseSuppression:true, autoGainControl:true, channelCount:1, sampleRate:48000 }, video:false });
     stream.getAudioTracks().forEach(t=>{ t.enabled = false; try{ t.contentHint="speech"; }catch{ /* older browsers */ } });
   } catch { preparingRef.current = null; setState("denied"); return; }
   try {
     const pc = new RTCPeerConnection(await getIceConfig());
     const s: TxSession = { peerId, pc, stream, off: () => {}, pendingIce: [], ctx: null, analyser: null, statsTimer: undefined, discTimer: undefined, prevLost: 0, prevRecv: 0, offerAt: 0, watchdogs: [] };
     sessionRef.current = s;
     stream.getAudioTracks().forEach(t=>pc.addTrack(t, stream));
     // Do NOT await the socket here: against a sleeping backend the
     // WebSocket handshake waits for the whole wake-up (30–60 s), and
     // prepare() used to sit blocked on it before even creating the
     // offer — the "Connecting… for a looong time" stall. The socket
     // is kept warm from sign-in; sendSignal ensures it per-send, so
     // the offer and ICE flow the moment it is up, in parallel with
     // ICE gathering instead of behind the handshake.
     void ensureSocket(myId).catch(()=>{});
     // ICE goes through sendSignal (always the CURRENT socket), never a
     // captured socket instance: WebSocket.send() on a closing/closed
     // socket silently DISCARDS data in browsers — it doesn't throw —
     // so the old try/catch fallback never fired, and if the socket had
     // been replaced (reconnect, server replacement, an effect cleanup)
     // every later ICE candidate from the sender vanished without a
     // trace, leaving the connection stuck in "checking" forever.
     pc.onicecandidate = (e)=>{ if (e.candidate) { diag.log("tx", "ice"); void sendSignal(myId, { to: peerId, type: "ice", candidate: e.candidate.toJSON() }).catch(()=>{}); } };
     pc.onconnectionstatechange = ()=>{
       if (sessionRef.current !== s) return;
       diag.setTxPc({ ice: pc.iceConnectionState, conn: pc.connectionState, pair: diag.snapshot().txPc?.pair ?? "—" });
       if (pc.connectionState === "connected") { setState("live"); startStats(s); }
       if (pc.connectionState === "disconnected") {
         setState("reconnecting");
         if (s.discTimer !== undefined) window.clearTimeout(s.discTimer);
         s.discTimer = window.setTimeout(()=>{ if (sessionRef.current === s && pc.connectionState !== "connected") void renegotiate(); }, 3_500);
       }
       // A real ICE restart = a FRESH offer with iceRestart (the old code
       // called pc.restartIce() and never re-offered, which does nothing).
       if (pc.connectionState === "failed") { setState("reconnecting"); void renegotiate(); }
     };
     pc.oniceconnectionstatechange = ()=>{ if (sessionRef.current === s && (pc.iceConnectionState === "connected" || pc.iceConnectionState === "completed")) setState("live"); };
     const off = onSignal(async (m: SignalMsg)=>{
       if (m.from !== peerId || sessionRef.current !== s) return;
       if (m.type === "answer" && m.sdp) { try { await pc.setRemoteDescription(m.sdp); for (const c of s.pendingIce.splice(0)) await pc.addIceCandidate(c).catch(()=>{}); } catch { /* a later answer may still land */ } }
       if (m.type === "ice" && m.candidate) { if (pc.remoteDescription) await pc.addIceCandidate(m.candidate).catch(()=>{}); else s.pendingIce.push(m.candidate); }
     });
     s.off = off;
     // Level meter plumbing (analyser created once per session).
     try {
       let ctx: AudioContext; try { ctx = new AudioContext({ sampleRate: 48000 }); } catch { ctx = new AudioContext(); }
       s.ctx = ctx;
       const src = ctx.createMediaStreamSource(stream); const an = ctx.createAnalyser(); an.fftSize = 256; an.smoothingTimeConstant = 0.82; src.connect(an); s.analyser = an;
     } catch { /* meter is decorative */ }
     setState("connecting");
     const offer = await pc.createOffer(); if (offer.sdp) offer.sdp = tuneOpusSdp(offer.sdp);
     await pc.setLocalDescription(offer);
     await sendSignal(myId, { to: peerId, type: "offer", sdp: pc.localDescription ?? undefined });
     s.offerAt = Date.now();
     // Screen-open watchdog: if this offer goes unanswered for 7 s,
     // re-offer once on its own — previously an unanswered first offer
     // left the header on "Connecting…" until the user happened to
     // press (only a press had a retry path).
     s.watchdogs.push(window.setTimeout(()=>{ if (sessionRef.current === s && !pc.remoteDescription && pc.connectionState !== "connected") void renegotiate(); }, 7_000));
   } catch {
     const s = sessionRef.current; if (s) { teardown(s); sessionRef.current = null; }
     stream.getTracks().forEach(t=>t.stop());
     setState("error");
   } finally { preparingRef.current = null; }
 },[myId, teardown, renegotiate, startStats]);

 const startLevelMeter=useCallback(()=>{
   const s = sessionRef.current; if (!s?.analyser || !s.ctx) return;
   void s.ctx.resume().catch(()=>{});
   const an = s.analyser; const data = new Uint8Array(an.frequencyBinCount);
   let smooth = 0;
   const tick = ()=>{
     if (!transmittingRef.current) return;
     an.getByteFrequencyData(data);
     const raw = data.reduce((a,b)=>a+b,0)/data.length/255;
     const target = Math.min(1, raw*1.6);
     smooth += (target-smooth)*(target>smooth?0.38:0.10);
     if (Math.abs(smooth - levelRef.current) >= 0.02) { levelRef.current = smooth; setLevel(smooth); diag.setMicLevel(smooth); }
     rafRef.current = requestAnimationFrame(tick);
   };
   tick();
 },[]);

 const start=useCallback(async(peerId: string)=>{
   if (!myId) return;
   const s = sessionRef.current;
   if (!s || s.peerId !== peerId) { await prepare(peerId); }
   const sess = sessionRef.current; if (!sess) return; // prepare failed (denied/error already set)
   // THE 1.3.3 trap, fixed: a press used to trust the screen-open offer
   // forever. If that offer was never answered (the receiver's app wasn't
   // ready for it, or a relay hiccup dropped it), the connection sat in
   // "new" and a press only sent talk-start — "Connecting…" forever. A
   // press now re-offers whenever the connection isn't established or
   // its offer has gone unanswered too long, and a watchdog retries at
   // 8 s, then fails honestly at 16 s instead of spinning forever.
   const cs = sess.pc.connectionState;
   const unanswered = !sess.pc.remoteDescription || cs === "new" || cs === "closed" || cs === "failed" || cs === "disconnected" || (cs === "connecting" && Date.now() - sess.offerAt > 6_000);
   if (unanswered) void renegotiate();
   sess.stream.getAudioTracks().forEach(t=>{ t.enabled = true; });
   transmittingRef.current = true;
   if (sess.pc.connectionState !== "connected") setState("connecting");
   await sendSignal(myId, { to: peerId, type: "talk-start" }).catch(()=>{});
   startLevelMeter();
   sess.watchdogs.forEach((t)=>window.clearTimeout(t));
   sess.watchdogs = [
     window.setTimeout(()=>{ if (transmittingRef.current && sessionRef.current === sess && sess.pc.connectionState !== "connected") void renegotiate(); }, 8_000),
     window.setTimeout(()=>{
       if (!transmittingRef.current || sessionRef.current !== sess || sess.pc.connectionState === "connected") return;
       sess.stream.getAudioTracks().forEach(t=>{ t.enabled = false; });
       transmittingRef.current = false;
       cancelAnimationFrame(rafRef.current);
       levelRef.current = 0; setLevel(0);
       if (myId) void sendSignal(myId, { to: peerId, type: "talk-end" }).catch(()=>{});
       setState("error");
     }, 16_000),
   ];
 },[myId, prepare, renegotiate, startLevelMeter]);

 /** End the current transmission: mute + talk-end. The session stays warm. */
 const stop=useCallback(()=>{
   const s = sessionRef.current;
   if (s) { s.watchdogs.forEach((t)=>window.clearTimeout(t)); s.watchdogs = []; }
   transmittingRef.current = false;
   cancelAnimationFrame(rafRef.current);
   levelRef.current = 0; setLevel(0);
   if (!s) { setState("ended"); return; }
   s.stream.getAudioTracks().forEach(t=>{ t.enabled = false; });
   if (myId) void sendSignal(myId, { to: s.peerId, type: "talk-end" }).catch(()=>{});
   setState(s.pc.connectionState === "connected" ? "live" : "idle");
 },[myId]);

 // Leaving the Talk screen (or switching friend) tears the session down.
 useEffect(()=>()=>{
   const s = sessionRef.current;
   if (s) { if (transmittingRef.current && myId) void sendSignal(myId, { to: s.peerId, type: "talk-end" }).catch(()=>{}); teardown(s); sessionRef.current = null; }
   transmittingRef.current = false;
   cancelAnimationFrame(rafRef.current);
 },[teardown, myId]);

 // Network came back (Wi-Fi ↔ mobile data switch): if the warm session is
 // not connected, renegotiate immediately instead of waiting for failure.
 useEffect(()=>{
   const onOnline = ()=>{ const s = sessionRef.current; if (s && s.pc.connectionState !== "connected" && s.pc.connectionState !== "connecting") void renegotiate(); };
   window.addEventListener("online", onOnline);
   return ()=>window.removeEventListener("online", onOnline);
 },[renegotiate]);

 return { state, level, quality, prepare, start, stop, setState };
}


// The receive path lives in lib/rxEngine.ts since 1.3.4 (app-level, not per-screen).
