import { useParams, Link, useSearchParams } from "react-router-dom"; import { useEffect, useRef, useState } from "react";
import { motion, AnimatePresence } from "framer-motion";
import { useApp } from "../store/app"; import Orb from "../components/Orb"; import { useVoice } from "../hooks/useVoice"; import { setPoolLocked } from "../lib/txPool"; import { Avatar, statusLabel, Page, EASE } from "../components/ui"; import { ShineBorder } from "../components/magicui/shine-border"; import { Ripple } from "../components/magicui/ripple"; import { AnimatedGradientText } from "../components/magicui/animated-gradient-text"; import DebugPanel from "../components/DebugPanel"; import { Button } from "../components/ui/button";
function fmt(s:number){ return `${Math.floor(s/60)}:${String(s%60).padStart(2,"0")}`; }
export default function Talk(){ const {id}=useParams(); const [params]=useSearchParams(); const via=params.get("via"); const {friends,user,rxTalk,rxAudioBlocked,resumeRxAudio,poke}=useApp(); const f=friends.find(x=>x.id===id); const voice=useVoice(user?.id); const [locked,setLocked]=useState(false); const [holding,setHolding]=useState(false); const [secs,setSecs]=useState(0); const [showDebug,setShowDebug]=useState(false); const pressTimer=useRef<number|undefined>(undefined);
 // Arrived here by tapping a "X is live" notification: if they are no
 // longer talking, say so warmly and offer a one-tap poke back,
 // instead of a bare screen that looks like nothing happened.
 const [cameByTalkPush] = useState(via === "talk");
 const [pokeBackMsg, setPokeBackMsg] = useState("");
 const transmitting=holding||locked;
 // Floor yield sync (1.7.0): if the pool stopped my transmission
 // (a cut-in took the floor while I was locked), my local lock/hold
 // state must follow — otherwise the orb would show "Locked" while
 // nothing is being sent.
 useEffect(()=>{ if((locked||holding) && voice.talkingTo !== f?.id && voice.state !== "connecting"){ setLocked(false); setHolding(false); setPoolLocked(false); } },[voice.talkingTo]); // eslint-disable-line react-hooks/exhaustive-deps
 // Warm the voice session as soon as the screen opens (mic + connection
 // negotiated in the background), so a press only unmutes — no setup wait.
 useEffect(()=>{ if(f?.id) void voice.prepare(f.id); },[f?.id, f?.online]); // eslint-disable-line react-hooks/exhaustive-deps
 // The timer measures the live connection, not the press: time spent in
 // Connecting…/Reconnecting… doesn't count.
 useEffect(()=>{ if(!transmitting){ setSecs(0); return; } if(voice.state!=="live") return; const t=setInterval(()=>setSecs(s=>s+1),1000); return ()=>clearInterval(t); },[transmitting, voice.state]);
 if(!f) return <Page><p className="font-display text-2xl font-bold">Friend not found</p><p className="text-mist/70 mt-2">They may have been removed or blocked.</p><Link className="text-cyanx inline-block mt-3 min-h-[48px]" to="/">Back to your circle</Link></Page>;
 const receiving = rxTalk?.peerId === f.id;
 const showHearBanner = rxAudioBlocked && receiving;
 const blockedReason = f.status==="dnd" ? `${f.name} is on Do not disturb — nothing gets through right now.` : f.muted ? `You have muted ${f.name}. Unmute in Settings to talk.` : null;
 return <Page className="flex flex-col">
  {/* ambient state glow */}
  <motion.div aria-hidden className="fixed inset-0 pointer-events-none" animate={{ opacity: transmitting?1:0 }} transition={{duration:0.6, ease:[...EASE]}} style={{background:"radial-gradient(60% 42% at 50% 58%, rgba(90,59,140,0.16), transparent 70%)"}}/>
  <Link to="/" className="relative text-cyanx text-sm font-medium inline-flex items-center min-h-[48px] active:scale-95 transition-transform w-fit">← Your circle</Link>
  <ShineBorder className="mt-2" borderRadius={30}><motion.div initial={{opacity:0,y:12}} animate={{opacity:1,y:0}} transition={{duration:0.5, ease:[...EASE], delay:0.05}} className="relative glass rounded-[30px] p-4 flex items-center gap-3" onPointerDown={()=>{ pressTimer.current = window.setTimeout(()=>setShowDebug(true), 650); }} onPointerUp={()=>{ if(pressTimer.current) window.clearTimeout(pressTimer.current); }} onPointerLeave={()=>{ if(pressTimer.current) window.clearTimeout(pressTimer.current); }}>
   <Avatar name={f.name} photo={f.photo} size={56} status={f.online?f.status:"offline"}/><div className="min-w-0"><h1 className="font-display text-[22px] font-bold leading-tight truncate">{f.name}</h1><p className="text-sm text-mist/70">{statusLabel(f.online?f.status:"offline")}</p></div>
   <div className="ml-auto text-right shrink-0">
    <AnimatePresence mode="wait"><motion.p key={voice.state} initial={{opacity:0,y:6}} animate={{opacity:1,y:0}} exit={{opacity:0,y:-6}} transition={{duration:0.25}} className={`text-[13px] font-semibold ${voice.state==="live"?"text-cyanx":voice.state==="reconnecting"?"text-amberx":voice.state==="denied"||voice.state==="error"?"text-magenta":"text-mist/70"}`}>{receiving&&transmitting?"Cutting in…":receiving?"Receiving":voice.ringState==="ringing"?"Ringing "+f.name.split(" ")[0]+"…":voice.ringState==="no_answer"?f.name.split(" ")[0]+" didn't answer":transmitting&&!f.online?(voice.wakeStatus==="no_tokens"||voice.wakeStatus==="not_configured"?"Couldn't reach them":voice.wakeStatus==="sent"?"Waking them up…":"Waking them up…"):!f.online&&voice.state!=="live"?"Asleep · will wake":voice.state==="reconnecting"?"Reconnecting…":voice.state==="live"?(transmitting?<AnimatedGradientText>{`Live · ${fmt(secs)}`}</AnimatedGradientText>:"Ready"):voice.state==="denied"?"Mic blocked":voice.state==="error"?"Couldn't connect":voice.state==="connecting"?"Getting ready…":"Ready"}</motion.p></AnimatePresence>
    <div className="flex gap-[3px] justify-end mt-1.5" aria-label={voice.state==="live"?`Connection ${voice.quality}`:"Not connected"}>{[0,1,2,3].map(i=>{ const lit = voice.state==="live" && i < (voice.quality==="good"?4:voice.quality==="fair"?3:2); return (<motion.span key={i} className={`w-[3.5px] rounded-full ${lit?"bg-cyanx":"bg-white/20"}`} animate={{height: voice.state==="live"? 5+i*3.4 : 4}} transition={{duration:0.3}}/>); })}</div>
   </div>
  </motion.div></ShineBorder>
  <AnimatePresence>{showHearBanner&&<motion.button type="button" role="alert" initial={{opacity:0,y:10}} animate={{opacity:1,y:0}} exit={{opacity:0}} onClick={resumeRxAudio} className="relative mt-4 w-full bg-cyanx/15 border border-cyanx/30 text-cyanx rounded-[24px] p-4 text-sm font-semibold min-h-[52px]">{f.name} is talking — tap here to hear them</motion.button>}
  {receiving&&rxTalk?.silentWarn&&<motion.p role="alert" initial={{opacity:0,y:10}} animate={{opacity:1,y:0}} exit={{opacity:0}} className="relative mt-4 bg-amberx/15 border border-amberx/25 text-amberx rounded-[24px] p-4 text-sm">Your phone is on silent — Android won't let Voxa play this out loud. Turn the ringer on to hear {f.name}.</motion.p>}
  {blockedReason&&<motion.p role="alert" initial={{opacity:0,y:10}} animate={{opacity:1,y:0}} className="relative mt-4 bg-amberx/15 border border-amberx/25 text-amberx rounded-[24px] p-4 text-sm">{blockedReason}</motion.p>}
  {cameByTalkPush&&!receiving&&<motion.div initial={{opacity:0,y:10}} animate={{opacity:1,y:0}} className="relative mt-4 bg-cyanx/10 border border-cyanx/25 rounded-[24px] p-4 text-sm flex items-center gap-3"><p className="flex-1 text-mist/85">{pokeBackMsg || `${f.name} was talking a moment ago.`}</p>{!pokeBackMsg&&<Button size="sm" className="shrink-0" onClick={async()=>{ const m = await poke(f.id, "hey"); setPokeBackMsg(m); }}>Poke back</Button>}</motion.div>}
  {!f.online&&!blockedReason&&<motion.p initial={{opacity:0,y:10}} animate={{opacity:1,y:0}} exit={{opacity:0}} className="relative mt-4 bg-cyanx/10 border border-cyanx/25 text-mist/85 rounded-[24px] p-4 text-sm">{f.name}'s phone is asleep. Hold to talk — Voxa will wake them with a notification, and the moment they tap it, you're live.</motion.p>}
  {voice.state==="denied"&&<motion.p role="alert" initial={{opacity:0,y:10}} animate={{opacity:1,y:0}} exit={{opacity:0}} className="relative mt-4 bg-magenta/15 border border-magenta/25 text-[#C9C2E3] rounded-[24px] p-4 text-sm">Microphone is blocked. Allow microphone access for Voxa in your browser or phone settings, then try again.</motion.p>}
  {voice.state==="error"&&<motion.div role="alert" initial={{opacity:0,y:10}} animate={{opacity:1,y:0}} exit={{opacity:0}} className="relative mt-4 bg-magenta/15 border border-magenta/25 text-[#C9C2E3] rounded-[24px] p-4 text-sm flex items-center gap-3"><p className="flex-1">{!f.online ? `${f.name} seems offline right now — Voxa already retried twice. They'll get a notification.` : voice.failReason === "signaling" ? `The connection to the Voxa server dropped — Voxa already retried twice. Check your internet, then try again.` : `The voice path to ${f.name} couldn't be built (network/ICE) — Voxa already retried twice, including a full rebuild. Try again, ideally on the same Wi-Fi.`}</p><Button size="sm" variant="glass" className="shrink-0" onClick={()=>{ void voice.prepare(f.id); }}>Retry</Button></motion.div>}
  {!navigator.onLine&&<motion.p role="alert" initial={{opacity:0,y:10}} animate={{opacity:1,y:0}} className="relative mt-4 bg-amberx/15 border border-amberx/25 text-amberx rounded-[24px] p-4 text-sm">You're offline. Talking will reconnect when you're back online.</motion.p>}</AnimatePresence>
  {/* NOTE: no long-press handler here — holding the orb IS a long press,
      and a 1.3.5 handler on this container opened the debug panel in the
      middle of talks. The panel opens from the name card only. */}
  <div className="relative flex-1 flex items-center justify-center py-6">
   <Ripple active={transmitting || receiving} mainCircleSize={190} numCircles={4}/>
   <Orb receiving={receiving} disabled={!!blockedReason} name={f.name} level={transmitting?voice.level:0} transmitting={transmitting} locked={locked} state={voice.state}
    onStart={()=>{ setHolding(true); voice.start(f.id); if("vibrate" in navigator) navigator.vibrate(10); }}
    onEnd={()=>{ if("vibrate" in navigator) navigator.vibrate(6); setPoolLocked(false); if(locked) { setLocked(false); voice.stop(); } else { setHolding(false); voice.stop(); } }}
    onLock={()=>{ if("vibrate" in navigator) navigator.vibrate([16, 40, 16]); setLocked(true); setHolding(false); setPoolLocked(true); }} />
  </div>
  <motion.p initial={{opacity:0}} animate={{opacity:1}} transition={{delay:0.4}} className="relative text-center text-xs text-mist/60">Nothing recorded. Nothing stored. Just your voices — then it's gone.</motion.p>
  <DebugPanel open={showDebug} onClose={()=>setShowDebug(false)} friendName={f.name}/>
 </Page>; }
