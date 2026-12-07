import { Link } from "react-router-dom";
import { motion } from "framer-motion";
import type { ReactNode } from "react";
import { avatarSrc } from "../lib/avatars";
import { TextEffect } from "./motion-primitives/text-effect";
export const EASE = [0.22, 1, 0.36, 1] as const;
export const springSoft = { type: "spring", stiffness: 260, damping: 28, mass: 0.9 } as const;
export const statusDot = (s:string)=> s==="offline"?"bg-white/25":s==="online"?"bg-cyanx":s==="silent"?"bg-amberx":"bg-magenta ring-2 ring-[#C9C2E3]/70 ring-inset";
export const statusLabel = (s:string)=> s==="offline"?"Offline":s==="online"?"Around":s==="silent"?"Silent — reachable later":"Do not disturb";
export function Avatar({name,photo,size=64,status}:{name:string;photo?:string;size?:number;status?:string}){
 return <div className="relative shrink-0" style={{width:size,height:size}}>
  {photo ? <img src={avatarSrc(photo)} alt="" loading="lazy" decoding="async" style={{width:size,height:size}} className="rounded-full object-cover ring-1 ring-white/15"/>
  : <div style={{width:size,height:size}} className="rounded-full glass flex items-center justify-center font-display font-bold" aria-hidden><span style={{fontSize:size*0.36}}>{name.slice(0,1).toUpperCase()}</span></div>}
  {status && <span className={`absolute bottom-0 right-0 w-[26%] h-[26%] min-w-[10px] min-h-[10px] rounded-full border-2 border-harbor ${statusDot(status)} ${status==="online"?"pulse-dot":""}`} aria-hidden/>}
 </div>;
}
/** One motion system for every screen: fade + 14px rise + de-blur, transform/opacity/filter only. */
export function Page({children,className=""}:{children:ReactNode;className?:string}){
 return <motion.main initial={{opacity:0, y:10}} animate={{opacity:1, y:0}} exit={{opacity:0, y:-6, transition:{duration:0.13, ease:"easeIn"}}} transition={{duration:0.27, ease:[...EASE]}} className={`relative z-10 min-h-dvh max-w-md mx-auto px-5 pb-32 pt-[max(1.5rem,env(safe-area-inset-top))] ${className}`}>{children}</motion.main>;
}
export function Shell({title,children,back}:{title:string;children:ReactNode;back?:string}){
 return <Page>{back&&<Link to={back} className="inline-flex items-center min-h-[48px] text-cyanx text-sm font-medium active:scale-95 transition-transform">← Back</Link>}
 <h1 className="font-display text-[30px] leading-[1.08] font-bold tracking-tight mt-1 mb-6"><TextEffect>{title}</TextEffect></h1>{children}</Page>;
}
export function PrimaryButton({children,onClick,disabled,className=""}:{children:ReactNode;onClick?:()=>void;disabled?:boolean;className?:string}){
 return <motion.button whileTap={{scale:0.965}} transition={springSoft} disabled={disabled} onClick={onClick} className={`min-h-[54px] rounded-full bg-cyanx text-harbor font-bold shadow-[0_14px_34px_-10px_rgba(139,124,199,0.55),inset_0_1px_0_rgba(255,255,255,0.5)] disabled:opacity-40 transition-shadow ${className}`}>{children}</motion.button>;
}
export function GhostButton({children,onClick,className=""}:{children:ReactNode;onClick?:()=>void;className?:string}){
 return <motion.button whileTap={{scale:0.965}} transition={springSoft} onClick={onClick} className={`min-h-[52px] rounded-full glass font-bold ${className}`}>{children}</motion.button>;
}
export function Skeleton(){ return <div className="space-y-3" aria-label="Loading"><div className="h-[104px] shimmer rounded-[28px]"/><div className="grid grid-cols-2 gap-3"><div className="h-[168px] shimmer rounded-[28px]"/><div className="h-[168px] shimmer rounded-[28px]"/></div></div>; }
export function Stagger({children,className=""}:{children:ReactNode;className?:string}){
 return <motion.div initial="hidden" animate="show" variants={{hidden:{},show:{transition:{staggerChildren:0.055, delayChildren:0.08}}}} className={className}>{children}</motion.div>;
}
export const staggerItem = { hidden:{opacity:0, y:16, scale:0.985}, show:{opacity:1, y:0, scale:1, transition:{duration:0.5, ease:[0.22,1,0.36,1]}} } as const;
