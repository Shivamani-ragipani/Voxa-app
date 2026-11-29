import { motion, useMotionValue, useTransform, useSpring, animate, AnimatePresence } from "framer-motion";
import { useEffect, useRef, useState } from "react";
interface Props { level:number; transmitting:boolean; locked:boolean; disabled?:boolean; onStart:()=>void; onEnd:()=>void; onLock:()=>void; name:string; state:string; receiving?:boolean; }
const EASE_OUT = [0.22, 1, 0.36, 1] as const;
export default function Orb({level,transmitting,locked,disabled,onStart,onEnd,onLock,name,state,receiving}:Props){
 const skippedEndRef = useRef(false);
 const y=useMotionValue(0);
 const smoothLevel = useSpring(level, { stiffness: 180, damping: 22, mass: 0.6 });
 useEffect(()=>{ smoothLevel.set(level); },[level, smoothLevel]);
 const [renderLevel,setRenderLevel]=useState(0);
 useEffect(()=> smoothLevel.on("change",(v)=>setRenderLevel(v)),[smoothLevel]);
 // Phase clock: drives the living spectrum + chase waves. Runs only while the
 // orb is active, throttled to ~30fps, and never with reduced motion.
 const active = transmitting || locked || receiving || state==="connecting";
 const [phase,setPhase]=useState(0);
 useEffect(()=>{ if(!active) return; if(window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) return;
   let raf=0; let last=0; const loop=(t:number)=>{ if(t-last>33){ last=t; setPhase(p=>p+0.055); } raf=requestAnimationFrame(loop); };
   raf=requestAnimationFrame(loop); return ()=>cancelAnimationFrame(raf);
 },[active]);
 const lockProgress=useTransform(y,[-96,0],[1,0]);
 const arcOpacity=useTransform(y,[-24,-96],[0,1]);
 const detents=useRef(new Set<number>());
 useEffect(()=>{ const unsub=y.on("change",(v)=>{ [0.45,0.85].forEach((t,i)=>{ if(v<-96*t && !detents.current.has(i)){ detents.current.add(i); if("vibrate" in navigator) navigator.vibrate(i===1?22:10); } if(v>-96*t+8) detents.current.delete(i); }); }); return unsub; },[y]);
 const accent = receiving ? "#C9C2E3" : transmitting ? "#C9C2E3" : locked ? "#5A3B8C" : "#8B7CC7";
 const deep = "#5A3B8C";
 // Effective level: live mic while transmitting, a synthetic incoming wave while receiving.
 const rxLevel = receiving ? 0.42 + 0.26*Math.sin(phase*1.9) + 0.12*Math.sin(phase*4.7) : 0;
 const effLevel = transmitting || locked ? renderLevel : rxLevel;
 const [burst,setBurst]=useState(0);
 const BARS=56;
 const bars=Array.from({length:BARS});
 const R=104, CIRC=2*Math.PI*R;
 const arcOffset = useTransform(lockProgress,(v)=>CIRC*(1-v));
 return (
  <div className="flex flex-col items-center gap-5 select-none">
   <div className="relative w-[min(300px,86vw)] aspect-square flex items-center justify-center" role="img" aria-label={`Talk orb for ${name}, ${receiving ? "receiving" : state}`}>
    {/* breathing halo, swells with the voice */}
    <motion.div className="absolute rounded-full" style={{width:"83%",height:"83%", background:`radial-gradient(circle, ${accent}30 0%, transparent 65%)`}} animate={{ scale: transmitting? 1.12+effLevel*0.24 : locked? 1.08 : [1,1.045,1], opacity: transmitting||receiving?0.95:0.7 }} transition={transmitting||locked||receiving?{duration:0.35}:{duration:3.6, repeat:Infinity, ease:"easeInOut"}} />
    {/* ripples: outward while you transmit, inward while a friend transmits */}
    <AnimatePresence>{transmitting && [0,1,2].map(i=>(<motion.div key={`tx${i}`} className="absolute rounded-full border-2" style={{borderColor:accent, width:"65%", height:"65%"}} initial={{scale:1,opacity:0.55}} animate={{scale:1.5+effLevel*0.35, opacity:0}} exit={{opacity:0}} transition={{duration:1.5, repeat:Infinity, delay:i*0.5, ease:[...EASE_OUT]}} />))}
    {receiving && [0,1].map(i=>(<motion.div key={`rx${i}`} className="absolute rounded-full border-2" style={{borderColor:accent, width:"65%", height:"65%"}} initial={{scale:1.5,opacity:0}} animate={{scale:1.02, opacity:[0,0.5,0]}} exit={{opacity:0}} transition={{duration:1.6, repeat:Infinity, delay:i*0.8, ease:[...EASE_OUT]}} />))}</AnimatePresence>
    {/* press burst: one-shot ring + sparks when a talk starts */}
    <AnimatePresence>{burst>0 && (<motion.div key={burst} className="absolute" style={{width:"65%",height:"65%"}}>
      <motion.span className="absolute inset-0 rounded-full border-2" style={{borderColor:accent}} initial={{scale:0.9,opacity:0.8}} animate={{scale:1.45,opacity:0}} transition={{duration:0.6, ease:[...EASE_OUT]}} />
      {Array.from({length:8}).map((_,i)=>{ const a=(i/8)*Math.PI*2 + 0.4; return <motion.span key={i} className="absolute left-1/2 top-1/2 w-[7px] h-[7px] rounded-full" style={{background:i%2?accent:deep}} initial={{x:0,y:0,opacity:1,scale:1}} animate={{x:Math.cos(a)*118, y:Math.sin(a)*118, opacity:0, scale:0.4}} transition={{duration:0.65, ease:[...EASE_OUT]}} />; })}
    </motion.div>)}</AnimatePresence>
    <svg viewBox="0 0 240 240" className="absolute inset-0 w-full h-full" aria-hidden>
     {/* counter-rotating dashed halo rings */}
     <motion.g style={{ transformBox:"fill-box", transformOrigin:"center" }} animate={{ rotate:360 }} transition={{ duration: state==="connecting"? 7 : 46, repeat:Infinity, ease:"linear" }}>
       <circle cx="120" cy="120" r="112" fill="none" stroke={deep} strokeWidth="1.6" strokeDasharray="3 11" opacity="0.75"/>
     </motion.g>
     <motion.g style={{ transformBox:"fill-box", transformOrigin:"center" }} animate={{ rotate:-360 }} transition={{ duration: state==="connecting"? 5 : 34, repeat:Infinity, ease:"linear" }}>
       <circle cx="120" cy="120" r="86" fill="none" stroke={accent} strokeWidth="1.4" strokeDasharray="26 15 6 15" opacity="0.5"/>
     </motion.g>
     {/* orbiting satellites while live */}
     {(transmitting||receiving) && [0,1,2].map(i=>(
       <motion.g key={`sat${i}`} style={{ transformBox:"fill-box", transformOrigin:"center" }} animate={{ rotate: i%2? -360:360 }} transition={{ duration: 6+i*2.6, repeat:Infinity, ease:"linear" }}>
         <circle cx={120+99} cy="120" r={i===1?3.4:2.6} fill={i%2? accent : deep} opacity="0.9"/>
       </motion.g>))}
     {/* the living spectrum: 56 bars, layered waves x live level */}
     <g className="-rotate-90" style={{ transformOrigin:"120px 120px" }}>
     {bars.map((_,i)=>{ const a=(i/BARS)*Math.PI*2;
       const wave = 0.5 + 0.5*Math.sin(phase*2.3 + i*0.55) * (0.65 + 0.35*Math.sin(phase*0.9 + i*0.23));
       const chase = state==="connecting" ? 0.5 + 0.5*Math.sin(phase*6 - i*0.62) : 0;
       const len = state==="connecting" ? 5 + chase*17
         : (transmitting||locked||receiving) ? 5 + effLevel*30*wave + 2.5*Math.sin(phase*3.1 + i*1.3)*Math.min(1,effLevel+0.25)
         : 4 + Math.sin(i*0.8)*1.2;
       const r1=92; const x1=120+Math.cos(a)*r1, y1=120+Math.sin(a)*r1, x2=120+Math.cos(a)*(r1+len), y2=120+Math.sin(a)*(r1+len);
       return <line key={i} x1={x1} y1={y1} x2={x2} y2={y2} stroke={i%5===0? deep : accent} strokeWidth="3.2" strokeLinecap="round" opacity={transmitting||receiving? 0.45+0.55*wave : 0.5}/>; })}
     </g>
     {/* slide-to-lock progress arc */}
     <motion.circle cx="120" cy="120" r={R} fill="none" stroke="#C9C2E3" strokeWidth="4" strokeLinecap="round" strokeDasharray={CIRC} style={{ strokeDashoffset: arcOffset, opacity: arcOpacity }} />
    </svg>
    {/* the orb itself */}
    <motion.button type="button" aria-label={locked?"Tap to end":receiving?`${name} is talking`:"Hold to talk"} drag={disabled?false:"y"} dragConstraints={{top:-104,bottom:0}} dragElastic={0.1}
      onDragEnd={(_,info)=>{ if(disabled) return; if(info.offset.y<-84){ onLock(); } else if(skippedEndRef.current){ skippedEndRef.current=false; onEnd(); } animate(y,0,{type:"spring",stiffness:420,damping:30}); }}
      onPointerDown={(e)=>{ if(!locked && !disabled){ e.currentTarget.setPointerCapture(e.pointerId); setBurst(b=>b+1); onStart(); } }}
      onPointerUp={()=>{ if(locked || disabled) return; if(y.get()<-56){ skippedEndRef.current=true; return; } onEnd(); }} onPointerCancel={()=>{ if(!locked && !disabled) onEnd(); }}
      onClick={()=>{ if(locked) onEnd(); }}
      animate={{ scale: transmitting? 1+effLevel*0.13 : receiving? 1+effLevel*0.05 : 1 }} transition={{ type:"spring", stiffness:240, damping:20 }}
      whileTap={{ scale: 0.965 }}
      className={`relative w-[63%] aspect-square rounded-full font-display touch-none overflow-hidden ${disabled?"opacity-45 saturate-50":""}`}
      style={{ y, background:`radial-gradient(circle at 32% 26%, rgba(255,255,255,0.34), rgba(255,255,255,0.05) 42%), linear-gradient(160deg, ${accent}, ${accent}b8 55%, rgba(14,11,29,0.35))`, boxShadow:`inset 0 2px 3px rgba(255,255,255,0.55), inset 0 -14px 28px rgba(0,0,0,0.28), 0 30px ${60+effLevel*46}px -18px ${accent}${transmitting||receiving?"aa":"88"}, 0 12px 28px rgba(0,0,0,0.5)` }}>
      {/* inner equalizer — anchored in the LOWER third of the orb.
          It used to sit dead-centre behind the label, and its bars
          grew up through the "On air"/"Locked" text (the overlap
          glitch). Now the bars live below the text and can never
          reach it: small, ghosted, purely decorative. */}
      <span className="absolute inset-0 flex items-end justify-center gap-[7px] opacity-20 pb-[15%]" aria-hidden>
        {[0,1,2,3,4].map(i=>(<motion.span key={i} className="w-[9px] rounded-full bg-harbor" animate={{ height: (transmitting||receiving) ? 10 + effLevel*20*(0.5+0.5*Math.sin(phase*3.4 + i*1.15)) : 10 }} transition={{ duration:0.12 }} />))}
      </span>
      <span className={`relative block px-5 text-center leading-tight ${accent==="#5A3B8C"?"text-white":"text-harbor"} font-bold text-[19px]`}>
        {disabled?"Unavailable":locked?"Locked":receiving?"Receiving":transmitting?"On air":"Hold to talk"}
      </span>
      <span className={`relative block text-center text-[12px] font-sans font-medium mt-1 ${accent==="#8B7CC7"?"text-harbor/70":"text-harbor/60"}`}>{locked?"tap to end":receiving?`${name} is talking`:transmitting?name:"press & hold"}</span>
    </motion.button>
   </div>
   <div className="h-12 flex flex-col items-center">
    <AnimatePresence mode="wait">
     <motion.p key={locked?"l":receiving?"r":transmitting?"t":"i"} initial={{opacity:0,y:8}} animate={{opacity:1,y:0}} exit={{opacity:0,y:-8}} transition={{duration:0.28, ease:[...EASE_OUT]}} className="text-sm text-mist/75 text-center">
      {locked?"Hands-free. Talk away — tap the orb to end.":receiving?`${name} is talking. Hold to cut in.`:transmitting?`You're live with ${name}. Release to end.`:"Hold to talk · slide up to lock"}
     </motion.p>
    </AnimatePresence>
    <motion.p style={{opacity:lockProgress}} className="text-amberx text-sm font-semibold mt-1">Release to lock ↑</motion.p>
   </div>
  </div>);
}
