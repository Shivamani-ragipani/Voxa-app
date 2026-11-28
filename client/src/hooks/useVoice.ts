import { useEffect, useRef, useState, useCallback } from "react";
import { ensureSocket, onSignal, sendSignal, type SignalMsg } from "../lib/signaling";
import { notifTalks } from "../lib/prefs";
import { getIceConfig } from "../lib/ice";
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
}

export function useVoice(myId: string | undefined){
 const [state,setState]=useState<ConnState>("idle"); const [level,setLevel]=useState(0); const [quality,setQuality]=useState<Quality>("good");
 const sessionRef=useRef<TxSession|null>(null); const preparingRef=useRef<string|null>(null); const transmittingRef=useRef(false); const rafRef=useRef<number>(0); const levelRef=useRef(0);

 const teardown=useCallback((s: TxSession)=>{
   s.off();
   if (s.statsTimer !== undefined) window.clearInterval(s.statsTimer);
   if (s.discTimer !== undefined) window.clearTimeout(s.discTimer);
   try { s.pc.close(); } catch { /* already closed */ }
   s.stream.getTracks().forEach(t=>t.stop());
   if (s.ctx) void s.ctx.close().catch(()=>{});
 },[]);

 const renegotiate=useCallback(async()=>{
   const s = sessionRef.current; if (!s || !myId) return;
   try {
     const offer = await s.pc.createOffer({ iceRestart: true });
     if (offer.sdp) offer.sdp = tuneOpusSdp(offer.sdp);
     await s.pc.setLocalDescription(offer);
     await sendSignal(myId, { to: s.peerId, type: "offer", sdp: s.pc.localDescription ?? undefined });
   } catch { /* next state change retries */ }
 },[myId]);

 const startStats=useCallback((s: TxSession)=>{
   if (s.statsTimer !== undefined) return;
   s.statsTimer = window.setInterval(async () => {
     if (sessionRef.current !== s) return;
     try {
       const stats = await s.pc.getStats();
       let rtt: number | undefined; let lost = 0; let recv = 0;
       stats.forEach((r) => {
         if (r.type === "candidate-pair" && (r.state === "succeeded" || r.nominated) && typeof r.currentRoundTripTime === "number") rtt = r.currentRoundTripTime;
         if (r.type === "inbound-rtp" && (r.kind === "audio" || r.mediaType === "audio")) { lost += r.packetsLost ?? 0; recv += r.packetsReceived ?? 0; }
       });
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
   if (existing && existing.peerId === peerId && existing.pc.connectionState !== "closed") return;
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
     const s: TxSession = { peerId, pc, stream, off: () => {}, pendingIce: [], ctx: null, analyser: null, statsTimer: undefined, discTimer: undefined, prevLost: 0, prevRecv: 0 };
     sessionRef.current = s;
     stream.getAudioTracks().forEach(t=>pc.addTrack(t, stream));
     const sock = await ensureSocket(myId);
     pc.onicecandidate = (e)=>{ if (e.candidate) { try { sock.send(JSON.stringify({ to: peerId, type: "ice", candidate: e.candidate.toJSON() })); } catch { void sendSignal(myId, { to: peerId, type: "ice", candidate: e.candidate.toJSON() }).catch(()=>{}); } } };
     pc.onconnectionstatechange = ()=>{
       if (sessionRef.current !== s) return;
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
     if (Math.abs(smooth - levelRef.current) >= 0.02) { levelRef.current = smooth; setLevel(smooth); }
     rafRef.current = requestAnimationFrame(tick);
   };
   tick();
 },[]);

 const start=useCallback(async(peerId: string)=>{
   if (!myId) return;
   const s = sessionRef.current;
   if (!s || s.peerId !== peerId) { await prepare(peerId); }
   const sess = sessionRef.current; if (!sess) return; // prepare failed (denied/error already set)
   if (sess.pc.connectionState === "failed" || sess.pc.connectionState === "disconnected" || sess.pc.connectionState === "closed") void renegotiate();
   sess.stream.getAudioTracks().forEach(t=>{ t.enabled = true; });
   transmittingRef.current = true;
   if (sess.pc.connectionState !== "connected") setState("connecting");
   await sendSignal(myId, { to: peerId, type: "talk-start" }).catch(()=>{});
   startLevelMeter();
 },[myId, prepare, renegotiate, startLevelMeter]);

 /** End the current transmission: mute + talk-end. The session stays warm. */
 const stop=useCallback(()=>{
   const s = sessionRef.current;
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

// Receive path: while this screen is open, an accepted friend's talk is
// answered automatically (walkie-talkie semantics: voice just plays).
// The receive connection is also kept WARM between transmissions
// (1.3.3): talk-end no longer closes it, so the next transmission starts
// with zero setup. A fresh offer (first talk, or the sender's ICE
// restart) replaces it.
export function useIncoming(peerId: string | undefined, myId: string | undefined){
 const [receiving,setReceiving]=useState(false); const [audioBlocked,setAudioBlocked]=useState(false); const pcRef=useRef<RTCPeerConnection|null>(null); const audioRef=useRef<HTMLAudioElement|null>(null);
 const resumeAudio=useCallback(()=>{ const el=audioRef.current; if(el) void el.play().then(()=>setAudioBlocked(false)).catch(()=>{}); },[]);
 useEffect(()=>{ if(!peerId || !myId) return; let live=true;
   void ensureSocket(myId).catch(()=>{});
   const pendingIce: RTCIceCandidateInit[] = [];
   const off=onSignal(async(m:SignalMsg)=>{ if(!live || m.from!==peerId) return;
     if(m.type==="talk-start"){ setReceiving(true); return; }
     if(m.type==="offer" && m.sdp){
       // The Settings "Incoming talks" toggle: when off, talks don't
       // auto-answer while the app is open.
       if(!notifTalks()) return;
       try{
         pcRef.current?.close();
         const pc=new RTCPeerConnection(await getIceConfig()); pcRef.current=pc;
         pc.onicecandidate=(e)=>{ if(e.candidate) void sendSignal(myId,{to:peerId,type:"ice",candidate:e.candidate.toJSON()}); };
         pc.ontrack=(e)=>{ const el=audioRef.current ?? new Audio(); audioRef.current=el; el.srcObject=e.streams[0]; void el.play().then(()=>setAudioBlocked(false)).catch(()=>setAudioBlocked(true)); setReceiving(true); };
         pc.onconnectionstatechange=()=>{ if(pc.connectionState==="failed"){ try{ pc.close(); }catch{ /* noop */ } if(pcRef.current===pc) pcRef.current=null; setReceiving(false); } };
         await pc.setRemoteDescription(m.sdp);
         // Ask the browser for a small, steady jitter buffer (~80 ms):
         // enough to smooth mobile-data jitter without adding walkie-talkie lag.
         try { pc.getReceivers().forEach((r)=>{ const anyR = r as unknown as { jitterBufferTarget?: number; playoutDelayHint?: number }; try { anyR.jitterBufferTarget = 80; } catch { /* unsupported */ } try { anyR.playoutDelayHint = 0.08; } catch { /* unsupported */ } }); } catch { /* unsupported */ }
         for(const c of pendingIce.splice(0)) await pc.addIceCandidate(c).catch(()=>{});
         const ans=await pc.createAnswer(); if(ans.sdp) ans.sdp=tuneOpusSdp(ans.sdp); await pc.setLocalDescription(ans);
         await sendSignal(myId,{to:peerId,type:"answer",sdp:pc.localDescription ?? undefined});
       }catch{ /* ignore */ }
     }
     if(m.type==="ice" && m.candidate){ const pc=pcRef.current; if(pc && pc.remoteDescription) await pc.addIceCandidate(m.candidate).catch(()=>{}); else pendingIce.push(m.candidate); }
     if(m.type==="talk-end"){ setReceiving(false); setAudioBlocked(false); /* keep the connection warm for the next transmission */ }
   });
   return ()=>{ live=false; off(); pcRef.current?.close(); pcRef.current=null; if(audioRef.current){ audioRef.current.srcObject=null; } };
 },[peerId,myId]);
 return { receiving, audioBlocked, resumeAudio };
}
