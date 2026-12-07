import { useForm } from "react-hook-form"; import { zodResolver } from "@hookform/resolvers/zod"; import { z } from "zod";
import { useNavigate, Link } from "react-router-dom"; import { useApp } from "../store/app"; import { supabase, isDemo } from "../lib/supabase"; import { useState } from "react";
import { Page } from "../components/ui"; import { Button } from "../components/ui/button"; import { Input } from "../components/ui/input";
import { ShineBorder } from "../components/magicui/shine-border"; import { AnimatedGradientText } from "../components/magicui/animated-gradient-text"; import { BlurFade } from "../components/magicui/blur-fade";
const schema=z.object({ email:z.string().email("Enter a valid email"), password:z.string().min(8,"Use at least 8 characters"), name:z.string().min(1,"Add your display name").optional() });
// Raw auth errors are written for developers; translate the ones a person
// can actually act on into plain words.
export function friendlyAuthError(e: unknown, fallback: string): string {
  const m = (e instanceof Error ? e.message : String(e ?? "")).toLowerCase();
  if (m.includes("rate limit")) return "Too many sign-ups in the last hour — the email service is taking a breather. Please wait a little while and try again.";
  if (m.includes("already registered") || m.includes("already exists")) return "That email already has a Voxa account — log in instead.";
  if (m.includes("invalid login credentials")) return "Email or password doesn't match. Check them and try again.";
  if (m.includes("email not confirmed")) return "Confirm your email first — tap the link in your inbox, then log in.";
  if (m.includes("password should be")) return "That password is too short — use at least 8 characters.";
  if (m.includes("failed to fetch") || m.includes("network")) return "No connection — check your internet and try again.";
  if (m.includes("invalid email")) return "That email address doesn't look right.";
  return fallback;
}
type F=z.infer<typeof schema>;
export function Signup(){ const nav=useNavigate(); const {register:registerAccount}=useApp(); const [err,setErr]=useState(""); const [info,setInfo]=useState(""); const [busy,setBusy]=useState(false); const {register,handleSubmit,formState:{errors}}=useForm<F>({resolver:zodResolver(schema)});
 const on=async(d:F)=>{ setErr(""); setInfo(""); setBusy(true); try{ if(!isDemo&&supabase){ const {data,error}=await supabase.auth.signUp({email:d.email,password:d.password,options:{data:{display_name:d.name??""}}}); if(error) throw error;
   if(!data.session){ // Email confirmation is on: there is no session yet, so no profile/PIN can be created until they confirm and log in.
     // Supabase answers an already-registered email with an obfuscated user
     // whose identities list is empty — no confirmation email is coming.
     if(data.user && Array.isArray(data.user.identities) && data.user.identities.length===0){ setInfo("This email already has a Voxa account — no new email is coming. Log in instead."); return; }
     setInfo("Account created. Check your email to confirm it, then log in — you'll set up your profile and get your PIN right after."); return; } }
  registerAccount(d.email,d.name); nav("/create-profile"); }catch(e){ setErr(friendlyAuthError(e,"Could not sign up. Try again.")); } finally{ setBusy(false); } };
 return <Page className="pt-10"><BlurFade><h1 className="font-display text-[34px] leading-[1.08] tracking-tight font-bold">Create your account</h1><p className="text-mist/70 mt-2">Email, a name, a password. Thirty seconds, and your circle begins.</p></BlurFade>
 <BlurFade delay={0.08}><ShineBorder className="mt-7" borderRadius={30}><div className="glass-deep rounded-[30px] p-5 sm:p-6">
 <form onSubmit={handleSubmit(on)} className="space-y-4">{err&&<p role="alert" className="text-magenta">{err}</p>}{info&&<p role="status" className="glass rounded-[18px] p-4 text-sm text-mist/85">{info} <Link className="text-cyanx font-semibold" to="/login">Go to log in</Link></p>}
 <label className="block">Display name<Input {...register("name")} className="mt-1.5" placeholder="Your name" autoComplete="name"/></label>{errors.name&&<p className="text-magenta text-sm">{errors.name.message}</p>}
 <label className="block">Email<Input type="email" {...register("email")} className="mt-1.5" autoComplete="email" spellCheck={false}/></label>{errors.email&&<p className="text-magenta text-sm">{errors.email.message}</p>}
 <label className="block">Password<Input type="password" {...register("password")} className="mt-1.5" autoComplete="new-password"/></label>{errors.password&&<p className="text-magenta text-sm">{errors.password.message}</p>}
 <Button type="submit" disabled={busy} className="w-full">{busy?"Creating your account…":"Sign up"}</Button></form></div></ShineBorder></BlurFade>
 <p className="mt-4 text-sm">Already have an account? <Link className="text-cyanx" to="/login">Log in</Link></p><p className="mt-2 text-xs text-mist/60">No feeds, no followers, no strangers. Just your people — that's the whole idea.</p></Page>; }
export function Login(){ const nav=useNavigate(); const {login}=useApp(); const [err,setErr]=useState(""); const [info,setInfo]=useState(""); const [busy,setBusy]=useState(false); const {register,handleSubmit,getValues,formState:{errors}}=useForm<F>({resolver:zodResolver(schema.omit({name:true}))});
 const on=async(d:F)=>{ setBusy(true); try{ let metaName:string|undefined; if(!isDemo&&supabase){ const {error}=await supabase.auth.signInWithPassword({email:d.email,password:d.password}); if(error) throw error;
   const {data:u}=await supabase.auth.getUser(); metaName=(u.user?.user_metadata?.display_name as string|undefined)||undefined; } const err2=login(d.email, metaName); if(err2){ setErr(err2); return; } nav("/"); }catch(e){ setErr(friendlyAuthError(e,"Could not log in. Check your details and try again.")); } finally{ setBusy(false); } };
 return <Page className="pt-10"><BlurFade><h1 className="font-display text-[34px] leading-[1.08] tracking-tight font-bold">Welcome back</h1></BlurFade>
 <BlurFade delay={0.08}><ShineBorder className="mt-7" borderRadius={30}><div className="glass-deep rounded-[30px] p-5 sm:p-6">
 <form onSubmit={handleSubmit(on)} className="space-y-4">{err&&<p role="alert" className="text-magenta">{err}</p>}
 <label className="block">Email<Input type="email" {...register("email")} className="mt-1.5" autoComplete="email" spellCheck={false}/></label>{errors.email&&<p className="text-magenta text-sm">{errors.email.message}</p>}
 <label className="block">Password<Input type="password" {...register("password")} className="mt-1.5" autoComplete="current-password"/></label>{errors.password&&<p className="text-magenta text-sm">{errors.password.message}</p>}
 <Button type="submit" disabled={busy} className="w-full">{busy?"Logging you in…":"Log in"}</Button></form></div></ShineBorder></BlurFade>
 <button type="button" className="mt-3 text-sm text-cyanx min-h-[48px]" onClick={async()=>{ const e=getValues("email"); if(!e){ setErr("Enter your email above first, then tap Forgot password."); return; } setErr(""); try{ if(!isDemo&&supabase){ const {error}=await supabase.auth.resetPasswordForEmail(e); if(error) throw error; } setInfo("If that email has an account, a reset link is on its way."); }catch(x){ setErr(friendlyAuthError(x,"Could not send the reset email.")); } }}>Forgot password?</button>{info&&<p role="status" className="mt-2 text-sm text-cyanx">{info}</p>}
 <p className="mt-4 text-sm">New here? <Link className="text-cyanx" to="/signup">Sign up</Link></p>
 <Link to="/offline" className="mt-5 flex items-center gap-3 glass rounded-[24px] p-4 min-h-[56px] active:scale-[0.98] transition-transform"><span className="w-9 h-9 rounded-full bg-cyanx/20 text-cyanx flex items-center justify-center font-display font-bold">◉</span><span className="flex-1 min-w-0"><span className="block font-medium text-[15px]">No internet? Talk nearby</span><span className="block text-[13px] text-mist/60">Offline Mode — phone-to-phone, no account needed.</span></span><span className="text-cyanx">Open →</span></Link></Page>; }
