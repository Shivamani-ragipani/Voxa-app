import { useEffect, useRef, useState, useCallback } from "react";
import { httpBase } from "../lib/config";
import { ensureSocket, onSignal, sendSignal, type SignalMsg } from "../lib/signaling";
import { supabase, isDemo } from "../lib/supabase";
import { notifTalks } from "../lib/prefs";
export type ConnState = "idle"|"connecting"|"live"|"reconnecting"|"ended"|"denied"|"error";
// Voice quality: browsers default Opus to a conservative bitrate. Rewrite the
// opus fmtp line in the SDP we send: 64 kbps mono (very clean speech),
// in-band FEC on (repairs lost packets on mobile data), DTX OFF (walkie-talkie
// speech starts instantly — DTX can clip the first syllable), 10 ms packets.
export function tuneOpusSdp(sdp: string): string {
  const m = sdp.match(/a=rtpmap:(\d+) opus\/48000\/2/);
  if (!m) return sdp;
  const pt = m[1];
  const fmtp = `a=fmtp:${pt} minptime=10;useinbandfec=1;usedtx=0;stereo=0;maxaveragebitrate=64000`;
  if (new RegExp(`a=fmtp:${pt} `).test(sdp)) return sdp.replace(new RegExp(`a=fmtp:${pt} [^\\r\\n]*`), fmtp);
  return sdp.replace(m[0], `${m[0]}\r\n${fmtp}`);
}
async function iceConfig(): Promise<RTCConfiguration> {
  const ice: RTCConfiguration = { iceServers: [{ urls: "stun:stun.l.google.com:19302" }] };
  try {
    const headers: Record<string, string> = {};
    if (!isDemo) { const { data } = await supabase!.auth.getSession(); if (data.session) headers.Authorization = `Bearer ${data.session.access_token}`; }
    const r = await fetch(`${httpBase()}/api/turn-credentials`, { headers, signal: AbortSignal.timeout(4_000) });
    if (r.ok) return (await r.json()) as RTCConfiguration;
  } catch { /* STUN fallback */ }
  return ice;
}
export function useVoice(myId: string | undefined){
 const [state,setState]=useState<ConnState>("idle"); const [level,setLevel]=useState(0); const [quality,setQuality]=useState<"good"|"fair"|"poor">("good");
 const streamRef=useRef<MediaStream|null>(null); const ctxRef=useRef<AudioContext|null>(null); const startingRef=useRef(false); const pcRef=useRef<RTCPeerConnection|null>(null); const rafRef=useRef<number>(0); const peerRef=useRef<string|null>(null); const offRef=useRef<(()=>void)|null>(null);
 const stop=useCallback(()=>{ startingRef.current=false; offRef.current?.(); offRef.current=null; if(peerRef.current && myId) void sendSignal(myId,{to:peerRef.current,type:"talk-end"}).catch(()=>{}); streamRef.current?.getTracks().forEach(t=>t.stop()); streamRef.current=null; pcRef.current?.close(); pcRef.current=null; ctxRef.current?.close().catch(()=>{}); ctxRef.current=null; cancelAnimationFrame(rafRef.current); setLevel(0); setState("ended"); },[myId]);
 const start=useCallback(async(peerId:string)=>{
   if(!myId || startingRef.current || streamRef.current) return; startingRef.current=true; setState("connecting"); peerRef.current=peerId;
   let stream: MediaStream;
   try{
     stream=await navigator.mediaDevices.getUserMedia({ audio:{ echoCancellation:true, noiseSuppression:true, autoGainControl:true, channelCount:1, sampleRate:48000 }, video:false });
     stream.getAudioTracks().forEach(t=>{ try{ t.contentHint="speech"; }catch{ /* older browsers */ } });
   }catch{ startingRef.current=false; setState("denied"); return; }
   try{
     streamRef.current=stream;
     const pc=new RTCPeerConnection(await iceConfig()); pcRef.current=pc;
     stream.getAudioTracks().forEach(t=>pc.addTrack(t,stream));
     pc.onconnectionstatechange=()=>{ if(pc.connectionState==="connected") setState("live"); if(pc.connectionState==="disconnected") setState("reconnecting"); if(pc.connectionState==="failed"){ setState("reconnecting"); pc.restartIce(); } };
     pc.oniceconnectionstatechange=()=>{ if(pc.iceConnectionState==="connected"||pc.iceConnectionState==="completed") setState("live"); };
     const sock=await ensureSocket(myId);
     pc.onicecandidate=(e)=>{ if(e.candidate) sock.send(JSON.stringify({to:peerId,type:"ice",candidate:e.candidate.toJSON()})); };
     // Candidates that arrive before the answer is set would throw inside
     // addIceCandidate — queue them and flush once the remote description lands.
     const pendingIce: RTCIceCandidateInit[] = [];
     const off=onSignal(async(m:SignalMsg)=>{ if(m.from!==peerId) return;
       if(m.type==="answer" && m.sdp){ try{ await pc.setRemoteDescription(m.sdp); for(const c of pendingIce.splice(0)) await pc.addIceCandidate(c).catch(()=>{}); }catch{ /* retry on next answer */ } }
       if(m.type==="ice" && m.candidate){ if(pc.remoteDescription) await pc.addIceCandidate(m.candidate).catch(()=>{}); else pendingIce.push(m.candidate); }
       if(m.type==="talk-end"){ off(); offRef.current=null; }
     });
     offRef.current=off;
     const offer=await pc.createOffer(); if(offer.sdp) offer.sdp=tuneOpusSdp(offer.sdp); await pc.setLocalDescription(offer);
     sock.send(JSON.stringify({to:peerId,type:"talk-start"}));
     sock.send(JSON.stringify({to:peerId,type:"offer",sdp:pc.localDescription ?? undefined}));
     let ctx: AudioContext; try{ ctx=new AudioContext({ sampleRate:48000 }); }catch{ ctx=new AudioContext(); } ctxRef.current=ctx; const src=ctx.createMediaStreamSource(stream); const an=ctx.createAnalyser(); an.fftSize=256; an.smoothingTimeConstant=0.82; src.connect(an); const data=new Uint8Array(an.frequencyBinCount);
     let smooth=0;
     const tick=()=>{ an.getByteFrequencyData(data); const raw=data.reduce((a,b)=>a+b,0)/data.length/255; const target=Math.min(1, raw*1.6); smooth += (target-smooth)*(target>smooth?0.38:0.10); setLevel(smooth); setQuality(smooth>0.22?"good":smooth>0.07?"fair":"poor"); rafRef.current=requestAnimationFrame(tick); }; tick();
     // "live" is set by onconnectionstatechange once media can actually flow.
   }catch{ startingRef.current=false; streamRef.current?.getTracks().forEach(t=>t.stop()); streamRef.current=null; pcRef.current?.close(); pcRef.current=null; setState("error"); }
 },[myId]);
 useEffect(()=>()=>{ stop(); },[stop]);
 return { state, level, quality, start, stop, setState };
}
// Receive path: while this screen is open, an accepted friend's talk-start +
// offer is answered automatically (walkie-talkie semantics: voice just plays).
export function useIncoming(peerId: string | undefined, myId: string | undefined){
 const [receiving,setReceiving]=useState(false); const [audioBlocked,setAudioBlocked]=useState(false); const pcRef=useRef<RTCPeerConnection|null>(null); const audioRef=useRef<HTMLAudioElement|null>(null);
 const resumeAudio=useCallback(()=>{ const el=audioRef.current; if(el) void el.play().then(()=>setAudioBlocked(false)).catch(()=>{}); },[]);
 useEffect(()=>{ if(!peerId || !myId) return; let live=true;
   void ensureSocket(myId).catch(()=>{});
   // ICE candidates can beat the offer (or land mid-setRemoteDescription):
   // queue them and flush after the remote description is in place.
   const pendingIce: RTCIceCandidateInit[] = [];
   const off=onSignal(async(m:SignalMsg)=>{ if(!live || m.from!==peerId) return;
     if(m.type==="offer" && m.sdp){
       // The Settings "Incoming talks" toggle: when off, talks don't
       // auto-answer while the app is open.
       if(!notifTalks()) return;
       try{
         pcRef.current?.close();
         const pc=new RTCPeerConnection(await iceConfig()); pcRef.current=pc;
         pc.onicecandidate=(e)=>{ if(e.candidate) void sendSignal(myId,{to:peerId,type:"ice",candidate:e.candidate.toJSON()}); };
         pc.ontrack=(e)=>{ const el=audioRef.current ?? new Audio(); audioRef.current=el; el.srcObject=e.streams[0]; void el.play().then(()=>setAudioBlocked(false)).catch(()=>setAudioBlocked(true)); setReceiving(true); };
         await pc.setRemoteDescription(m.sdp);
         for(const c of pendingIce.splice(0)) await pc.addIceCandidate(c).catch(()=>{});
         const ans=await pc.createAnswer(); if(ans.sdp) ans.sdp=tuneOpusSdp(ans.sdp); await pc.setLocalDescription(ans);
         await sendSignal(myId,{to:peerId,type:"answer",sdp:pc.localDescription ?? undefined});
       }catch{ /* ignore */ }
     }
     if(m.type==="ice" && m.candidate){ const pc=pcRef.current; if(pc && pc.remoteDescription) await pc.addIceCandidate(m.candidate).catch(()=>{}); else pendingIce.push(m.candidate); }
     if(m.type==="talk-end"){ pcRef.current?.close(); pcRef.current=null; if(audioRef.current){ audioRef.current.srcObject=null; } setReceiving(false); setAudioBlocked(false); }
   });
   return ()=>{ live=false; off(); pcRef.current?.close(); pcRef.current=null; if(audioRef.current){ audioRef.current.srcObject=null; } };
 },[peerId,myId]);
 return { receiving, audioBlocked, resumeAudio };
}
