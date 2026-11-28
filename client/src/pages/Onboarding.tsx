import { useNavigate } from "react-router-dom"; import { useApp } from "../store/app"; import { useState } from "react"; import { Shell } from "../components/ui"; import { motion, useReducedMotion } from "framer-motion"; import { AvatarPicker } from "../components/AvatarPicker"; import { avatarSrc } from "../lib/avatars"; import { isDemo } from "../lib/supabase"; import * as db from "../lib/db"; import { Button } from "../components/ui/button"; import { Input } from "../components/ui/input"; import { AnimatedGradientText } from "../components/magicui/animated-gradient-text"; import { BlurFade } from "../components/magicui/blur-fade";
export function CreateProfile(){ const {user,updateProfile}=useApp(); const nav=useNavigate(); const [name,setName]=useState(user?.name??""); const [photo,setPhoto]=useState<string|undefined>(user?.photo); const [photoFile,setPhotoFile]=useState<File|null>(null); const [busy,setBusy]=useState(false); const [err,setErr]=useState("");
 const onFile=(e:React.ChangeEvent<HTMLInputElement>)=>{ const file=e.target.files?.[0]; if(file){ setPhotoFile(file); setPhoto(URL.createObjectURL(file)); } };
 const onPickAvatar=(v:string|undefined)=>{ setPhoto(v); setPhotoFile(null); };
 const onContinue=async()=>{ setBusy(true); setErr(""); let finalPhoto=photo;
  try{ if(photoFile){ if(!isDemo){ const uid=await db.authUid(); if(!uid){ setErr("Your session expired — log in again, then set your photo."); setBusy(false); return; } finalPhoto=await db.uploadAvatar(uid, photoFile); }
    else { finalPhoto=await new Promise<string>((res,rej)=>{ const r=new FileReader(); r.onload=()=>res(r.result as string); r.onerror=rej; r.readAsDataURL(photoFile); }); } } }
  catch{ setErr("That photo couldn't be uploaded — check your connection, or pick a profile icon instead."); setBusy(false); return; }
  updateProfile({name, photo: finalPhoto}); setBusy(false); nav("/pin"); };
 return <Shell title="Your profile"><BlurFade><p className="text-mist/70 mb-5">Friends see your name and your photo. Nothing else — never your email, never your PIN.</p>
 <label className="block">Display name<Input value={name} maxLength={40} onChange={e=>setName(e.target.value)} className="mt-1.5"/></label>
 <div className="mt-5"><p className="mb-2 font-medium">Pick a profile icon</p><AvatarPicker value={photo} onPick={onPickAvatar}/></div></BlurFade>
 <label className="block mt-4">…or use your own photo<input type="file" accept="image/*" onChange={onFile} className="mt-1.5 w-full min-h-[52px] rounded-[18px] input-glass px-4 py-3"/></label>
 {photo&&<img src={avatarSrc(photo)} alt="Your profile" className="w-20 h-20 rounded-full object-cover mt-4 ring-1 ring-white/15"/>}
 {err&&<p role="alert" className="mt-4 text-sm text-magenta">{err}</p>}
 <Button size="lg" disabled={!name.trim()||busy} onClick={onContinue} className="mt-6 w-full">{busy?"Saving…":"Continue"}</Button></Shell>; }
export function YourPin(){ const {user}=useApp(); const nav=useNavigate(); const [copied,setCopied]=useState(false);
 return <Shell title="Your PIN"><p className="text-mist/70">This PIN is the only door to you. Hand it to real friends — there's no search, no suggestions, no other way in.</p>
 <div className="mt-6 glass-deep rounded-[32px] p-6 sm:p-8 text-center overflow-hidden"><p className="font-display font-bold tabular-nums tracking-[0.18em] text-[clamp(26px,9vw,42px)] whitespace-nowrap"><AnimatedGradientText>{user?.pin}</AnimatedGradientText></p></div>
 <Button size="lg" className="mt-4 w-full" onClick={async()=>{ await navigator.clipboard.writeText(user?.pin??""); setCopied(true); }}>{copied?"Copied":"Copy PIN"}</Button>
 <Button variant="glass" className="mt-3 w-full" onClick={async()=>{ if(navigator.share) await navigator.share({title:"Add me on Voxa", text:`Add me on Voxa with PIN ${user?.pin}`}); }}>Share PIN</Button>
 <Button variant="ghost" className="mt-3 w-full" onClick={()=>nav("/")}>Go to your circle</Button></Shell>; }
export function Splash(){
  const reduce = useReducedMotion();
  const bars = [0, 1, 2, 3, 4];
  const heights = [[10, 24, 12, 26, 14], [18, 10, 26, 12, 22], [26, 16, 10, 24, 12], [12, 26, 18, 10, 24], [20, 12, 24, 16, 10]];
  return (
    <motion.main className="min-h-dvh relative flex flex-col items-center justify-center px-6 text-center overflow-hidden"
      initial={{ opacity: 0 }} animate={{ opacity: [0, 1, 1, 0] }} transition={{ duration: 2.1, times: [0, 0.1, 0.88, 1], ease: "easeInOut" }}>
      <div className="relative w-40 h-40 flex items-center justify-center">
        {!reduce && [0, 1, 2].map(i => (
          <motion.span key={i} className="absolute rounded-full border-2 border-cyanx/40"
            style={{ width: 112, height: 112 }}
            initial={{ scale: 0.72, opacity: 0.65 }}
            animate={{ scale: [0.72, 1.85], opacity: [0.65, 0] }}
            transition={{ duration: 2.1, repeat: Infinity, delay: i * 0.55, ease: [0.22, 1, 0.36, 1] }} />
        ))}
        <motion.div className="relative w-28 h-28 rounded-full flex items-center justify-center gap-[6px]"
          style={{ background: "linear-gradient(135deg,#C9C2E3,#5A3B8C)", boxShadow: "0 0 64px rgba(139,124,199,0.45), inset 0 2px 10px rgba(255,255,255,0.45)" }}
          initial={{ scale: 0.55, opacity: 0 }} animate={{ scale: 1, opacity: 1 }}
          transition={{ type: "spring", stiffness: 210, damping: 17, delay: 0.12 }}>
          {bars.map(i => (
            <motion.span key={i} className="w-[7px] rounded-full bg-harbor"
              initial={{ height: 12 }}
              animate={reduce ? { height: 18 } : { height: heights[i] }}
              transition={reduce ? { duration: 0.3 } : { duration: 1.15, repeat: Infinity, ease: "easeInOut", delay: i * 0.09 }} />
          ))}
        </motion.div>
        <motion.span className="absolute rounded-full border-[3px] border-transparent border-t-cyanx"
          style={{ width: 148, height: 148 }}
          initial={{ rotate: -40, opacity: 0 }} animate={{ rotate: 24, opacity: 1 }}
          transition={{ duration: 1.1, delay: 0.35, ease: [0.22, 1, 0.36, 1] }} />
      </div>
      <h1 className="font-display text-6xl font-bold mt-8 tracking-tight flex" aria-label="Voxa">
        {"Voxa".split("").map((ch, i) => (
          <motion.span key={i} initial={{ y: 26, opacity: 0 }} animate={{ y: 0, opacity: 1 }}
            transition={{ delay: 0.45 + i * 0.07, type: "spring", stiffness: 320, damping: 22 }}>{ch}</motion.span>
        ))}
      </h1>
      <motion.p className="text-mist/75 mt-3 max-w-xs"
        initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0.85, duration: 0.5 }}>
        Hold to talk to your real friends.<br />Voice only. Nothing else.
      </motion.p>
      <motion.div className="absolute bottom-14 h-[3px] w-36 rounded-full bg-white/10 overflow-hidden">
        <motion.div className="h-full rounded-full bg-cyanx" initial={{ width: "0%" }} animate={{ width: "100%" }}
          transition={{ duration: 1.75, delay: 0.15, ease: [0.22, 1, 0.36, 1] }} />
      </motion.div>
    </motion.main>
  );
}
