import { Link, useNavigate } from "react-router-dom"; import { motion, AnimatePresence } from "framer-motion";
import { useApp } from "../store/app"; import { Avatar, statusDot, statusLabel, Page, Stagger, staggerItem, springSoft, EASE, Skeleton } from "../components/ui"; import { POKE_VARIANTS, POKE_LABELS } from "@voxa/shared"; import { memo, useCallback, useState } from "react";
import { ShineBorder } from "../components/magicui/shine-border"; import { AnimatedGradientText } from "../components/magicui/animated-gradient-text";
import { GlowEffect } from "../components/motion-primitives/glow-effect";
export default function Home(){ const {user,friends,requests,poke,incomingPoke,connState,rxTalk,rxAudioBlocked,resumeRxAudio}=useApp(); const nav=useNavigate(); const [toast,setToast]=useState(""); const [burst,setBurst]=useState<string|null>(null);
 if(!user) return null;
 const openTalk=useCallback((id:string)=>{ nav(`/talk/${id}`); },[nav]);
 const around=friends.filter(f=>f.online&&f.status==="online").length;
 const doPoke=useCallback(async(id:string,name:string)=>{ const variant=POKE_VARIANTS[Math.floor(Math.random()*POKE_VARIANTS.length)]; const msg=await poke(id, variant); const cooling=msg.includes("recently"); const failed=msg.includes("Couldn't"); if(!cooling&&!failed) setBurst(id); setToast(cooling||failed?msg:`Poked ${name} — "${POKE_LABELS[variant]}"`); if("vibrate" in navigator) navigator.vibrate(12); setTimeout(()=>setBurst(null),700); setTimeout(()=>setToast(""),2400); },[poke]);
 return <Page>
  <header className="flex items-start justify-between">
   <div><motion.p initial={{opacity:0,y:8}} animate={{opacity:1,y:0}} transition={{duration:0.45, ease:[...EASE]}} className="text-mist/60 text-sm font-medium">Good {new Date().getHours()<12?"morning":new Date().getHours()<18?"afternoon":"evening"}, <span className="font-bold text-mist">{user.name.split(" ")[0]}</span></motion.p>
   <motion.h1 initial={{opacity:0,y:12}} animate={{opacity:1,y:0}} transition={{duration:0.55, ease:[...EASE], delay:0.06}} className="font-display text-[32px] leading-[1.05] font-bold tracking-tight mt-1">Your circle</motion.h1></div>
   <motion.div whileTap={{scale:0.92}} transition={springSoft}><Link to="/settings" aria-label="Settings and your profile" className="relative block rounded-full ring-1 ring-white/10"><Avatar name={user.name} photo={user.photo} size={52} status={user.status}/>{requests.length>0&&<span className="absolute -top-1 -right-1 min-w-[20px] h-5 px-1 rounded-full bg-magenta text-white text-[11px] font-bold flex items-center justify-center ring-2 ring-harbor" aria-label={`${requests.length} friend requests waiting`}>{requests.length}</span>}</Link></motion.div>
  </header>

  {/* Ready card: live presence summary with breathing mini-orb */}
  <GlowEffect className="mt-6 rounded-[30px]"><ShineBorder borderRadius={30}><motion.section initial={{opacity:0,y:16}} animate={{opacity:1,y:0}} transition={{duration:0.55, ease:[...EASE], delay:0.12}} className="glass-deep rounded-[30px] p-5 flex items-center gap-4" aria-label="Your status">
   <div className="relative w-[54px] h-[54px] shrink-0 flex items-center justify-center">
    <motion.span className="absolute inset-0 rounded-full bg-cyanx/25" animate={{scale:[1,1.28,1], opacity:[0.7,0.15,0.7]}} transition={{duration:2.8, repeat:Infinity, ease:"easeInOut"}}/>
    <span className="relative w-[38px] h-[38px] rounded-full bg-cyanx shadow-[inset_0_2px_3px_rgba(255,255,255,0.6),0_10px_22px_-6px_rgba(139,124,199,0.7)]"/>
   </div>
   <div className="flex-1 min-w-0"><p className="font-display font-bold text-[17px] leading-tight">{around>0?`${around} friend${around>1?"s":""} around now`:"All quiet in your circle"}</p><p className="text-sm text-mist/65 mt-0.5">You're {user.status==="online"?"around":user.status==="silent"?"on silent":"on do not disturb"} — pick a face, hold, and talk. Like they're in the next room.</p></div>
  </motion.section></ShineBorder></GlowEffect>

  {/* Status segmented control with sliding thumb */}
  <div className="glass rounded-full p-1.5 flex mt-4" role="group" aria-label="Your status">
   {(["online","silent","dnd"] as const).map(s=>(<StatusPill key={s} s={s}/>))}
  </div>

  {/* Offline Mode entry (1.8.0): the second mode, side by side with Online. */}
  <motion.div initial={{opacity:0,y:10}} animate={{opacity:1,y:0}} transition={{duration:0.45, ease:[...EASE], delay:0.18}}><Link to="/offline" className="mt-4 flex items-center gap-3 glass rounded-[24px] p-4 min-h-[56px] active:scale-[0.98] transition-transform"><span className="w-9 h-9 rounded-full bg-cyanx/20 text-cyanx flex items-center justify-center font-display font-bold">◉</span><span className="flex-1 min-w-0"><span className="block font-medium text-[15px]">Offline · Nearby</span><span className="block text-[13px] text-mist/60">No internet? Talk phone-to-phone, up to ~100 m.</span></span><span className="text-cyanx">Open →</span></Link></motion.div>

  <AnimatePresence>{requests.length>0&&<motion.div initial={{opacity:0,y:10,scale:0.98}} animate={{opacity:1,y:0,scale:1}} exit={{opacity:0,y:-8}} transition={{duration:0.4, ease:[...EASE]}}><Link to="/requests" className="mt-4 flex items-center gap-3 glass rounded-[24px] p-4 min-h-[56px] active:scale-[0.98] transition-transform"><span className="w-9 h-9 rounded-full bg-magenta/30 text-[#E9E4F8] flex items-center justify-center font-display font-bold">{requests.length}</span><span className="font-medium text-[15px]">Friend request{requests.length>1?"s":""} waiting</span><span className="ml-auto text-cyanx">Review →</span></Link></motion.div>}</AnimatePresence>

  <AnimatePresence>{toast&&<motion.p role="status" initial={{opacity:0,y:8}} animate={{opacity:1,y:0}} exit={{opacity:0}} className="mt-3 text-cyanx text-sm font-medium">{toast}</motion.p>}</AnimatePresence>
  <AnimatePresence>{incomingPoke&&<motion.div key={incomingPoke.at} role="status" initial={{opacity:0,y:-10,scale:0.96}} animate={{opacity:1,y:0,scale:1,rotate:[0,-1.1,1.1,-0.5,0]}} exit={{opacity:0,y:-8}} transition={{duration:0.35, ease:[...EASE], rotate:{duration:0.55, delay:0.1}}} className="mt-3 glass-deep rounded-[22px] px-4 py-3 flex items-center gap-3"><span className="w-2.5 h-2.5 rounded-full bg-cyanx pulse-dot shrink-0" aria-hidden/><p className="text-sm flex-1"><strong>{incomingPoke.fromName}</strong> poked you — “{incomingPoke.label}”</p><button onClick={()=>void doPoke(incomingPoke.fromId, incomingPoke.fromName)} className="shrink-0 min-h-[44px] px-3.5 rounded-full bg-cyanx/15 border border-cyanx/30 text-cyanx text-[13px] font-bold active:scale-95 transition-transform">Poke back</button></motion.div>}</AnimatePresence>
  <AnimatePresence>{rxTalk&&<motion.div key={rxTalk.peerId} role="status" initial={{opacity:0,y:-10,scale:0.96}} animate={{opacity:1,y:0,scale:1}} exit={{opacity:0,y:-8}} transition={{duration:0.35, ease:[...EASE]}} className="mt-3 glass-deep rounded-[22px] px-4 py-3">
   <div className="flex items-center gap-3"><span className="w-2.5 h-2.5 rounded-full bg-cyanx pulse-dot" aria-hidden/><p className="text-sm"><strong>{rxTalk.name}</strong> is talking…</p>{rxAudioBlocked
     ? <button type="button" onClick={resumeRxAudio} className="ml-auto shrink-0 bg-cyanx/20 border border-cyanx/30 text-cyanx rounded-full px-3 min-h-[40px] text-[13px] font-semibold active:scale-95 transition-transform">Tap to hear</button>
     : <Link to={`/talk/${rxTalk.peerId}`} className="ml-auto shrink-0 text-cyanx text-[13px] font-semibold min-h-[40px] flex items-center">Open to reply →</Link>}</div>
   {rxTalk.silentWarn&&<p className="text-[13px] text-amberx mt-1.5">Your phone is on silent — Android won't let Voxa play this out loud. Turn the ringer on to hear them.</p>}
  </motion.div>}</AnimatePresence>

  {connState==="error"&&<motion.p role="status" initial={{opacity:0,y:8}} animate={{opacity:1,y:0}} className="mt-4 text-amberx text-sm font-medium">Couldn't refresh just now — check your connection. Showing the last circle we loaded.</motion.p>}
  {friends.length===0&&connState==="syncing"? <div className="mt-6"><Skeleton/></div>
  : friends.length===0? <motion.div initial={{opacity:0,y:16}} animate={{opacity:1,y:0}} transition={{delay:0.15, duration:0.5, ease:[...EASE]}} className="mt-14 text-center glass rounded-[30px] p-8"><p className="font-display text-2xl font-bold">No one here yet</p><p className="text-mist/70 mt-2">It starts with a single PIN. Add one friend, and they're right here — one hold away.</p><Link to="/add" className="inline-block mt-5 bg-cyanx text-harbor font-bold px-6 py-3 rounded-full min-h-[52px] shadow-[0_14px_30px_-10px_rgba(139,124,199,0.55)]">Add by PIN</Link></motion.div>
  : <Stagger className="grid grid-cols-2 gap-3 mt-6">{friends.map((f)=>(<FriendCard key={f.id} f={f} burst={burst===f.id} onOpen={openTalk} onPoke={doPoke}/>))}</Stagger>}

 </Page>; }

/** One friend card, memoised: Home re-renders for toasts, pokes and sync
 * state, but a card only needs to redraw when its own friend or its poke
 * burst changes. Keeps tap response and scroll off the main thread's
 * critical path on mid-range phones. */
const FriendCard = memo(function FriendCard({f, burst, onOpen, onPoke}:{f:{id:string;name:string;photo?:string;status:"online"|"silent"|"dnd";muted:boolean;online:boolean}; burst:boolean; onOpen:(id:string)=>void; onPoke:(id:string,name:string)=>void}){
 return <motion.div variants={staggerItem} className="relative min-w-0">
  <motion.button whileTap={{scale:0.955}} transition={springSoft} onClick={()=>onOpen(f.id)} className="w-full glass-lite rounded-[26px] p-4 text-left min-h-[168px]" aria-label={`Talk to ${f.name}, ${statusLabel(f.online?f.status:"offline")}`}>
   <Avatar name={f.name} photo={f.photo} size={58} status={f.online?f.status:"offline"}/>
   <p className="font-display font-bold text-[17px] mt-3 leading-snug break-words">{f.name}</p>
   <p className="text-[13px] text-mist/70 flex items-center gap-1.5 mt-1"><span className={`w-2 h-2 rounded-full ${statusDot(f.online?f.status:"offline")}`}/>{f.muted?"Muted by you":statusLabel(f.online?f.status:"offline")}</p>
   <span className="inline-flex mt-3 text-[12px] font-semibold text-cyanx bg-cyanx/10 border border-cyanx/20 rounded-full px-2.5 py-1">Hold to talk</span>
  </motion.button>
  <motion.button whileTap={{scale:0.9}} transition={springSoft} disabled={f.status==="dnd"} className="absolute top-3 right-3 min-w-[48px] min-h-[48px] rounded-full glass-lite text-[13px] font-semibold px-3 disabled:opacity-40" onClick={()=>onPoke(f.id,f.name)} aria-label={f.status==="dnd"?`${f.name} is on Do not disturb`:`Poke ${f.name}`}>{f.status==="dnd"?"DND":"Poke"}</motion.button>
  <AnimatePresence>{burst&&[0,1,2,3,4,5].map(i=>(<motion.span key={i} className="absolute top-8 right-8 w-2 h-2 rounded-full bg-cyanx pointer-events-none" initial={{x:0,y:0,opacity:1,scale:1}} animate={{x:Math.cos(i*Math.PI/3)*44, y:Math.sin(i*Math.PI/3)*44, opacity:0, scale:0.4}} exit={{opacity:0}} transition={{duration:0.65, ease:[0.22,1,0.36,1]}}/>))}</AnimatePresence>
 </motion.div>;
});
function StatusPill({s}:{s:"online"|"silent"|"dnd"}){ const {user,setStatus}=useApp(); const active=user?.status===s;
 return <button onClick={()=>{ setStatus(s); if("vibrate" in navigator) navigator.vibrate(6); }} aria-pressed={active} className="relative flex-1 min-h-[48px] rounded-full text-[13.5px] font-semibold">
  {active&&<motion.span layoutId="status-thumb" transition={{type:"spring", stiffness:380, damping:32}} className={`absolute inset-0 rounded-full ${s==="dnd"?"bg-magenta text-white":"bg-cyanx"} shadow-[inset_0_1px_0_rgba(255,255,255,0.45),0_8px_20px_-8px_rgba(139,124,199,0.6)]`}/>}
  <span className={`relative z-10 ${active?(s==="dnd"?"text-white":"text-harbor"):"text-mist/75"}`}>{s==="online"?"Around":s==="silent"?"Silent":"Do not disturb"}</span></button>; }
