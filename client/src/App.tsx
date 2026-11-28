import { Routes, Route, Navigate, useLocation } from "react-router-dom";
import { AnimatePresence } from "framer-motion";
import { AppProvider, useApp } from "./store/app";
import Home from "./pages/Home";
import { Signup, Login } from "./pages/Auth"; import { Splash } from "./pages/Onboarding";
import { useEffect, useState, lazy, Suspense } from "react";
// Route-level code splitting: the first screens (Home, Auth) ship in the
// main bundle; everything else loads on first visit, so cold start on a
// slow phone parses far less JavaScript.
const Talk = lazy(() => import("./pages/Talk"));
const CreateProfile = lazy(() => import("./pages/Onboarding").then(m => ({ default: m.CreateProfile })));
const YourPin = lazy(() => import("./pages/Onboarding").then(m => ({ default: m.YourPin })));
const AddFriend = lazy(() => import("./pages/Misc").then(m => ({ default: m.AddFriend })));
const Requests = lazy(() => import("./pages/Misc").then(m => ({ default: m.Requests })));
const Blocked = lazy(() => import("./pages/Misc").then(m => ({ default: m.Blocked })));
const Settings = lazy(() => import("./pages/Misc").then(m => ({ default: m.Settings })));
const Legal = lazy(() => import("./pages/Misc").then(m => ({ default: m.Legal })));
import { Capacitor } from "@capacitor/core";
import { initPush, requestNotificationPermission } from "./lib/native";
import { isDemo, configBroken } from "./lib/supabase";
import { notifTalks } from "./lib/prefs";
import * as db from "./lib/db";
import { LogoMark } from "./components/Logo";
import { Backdrop } from "./components/Backdrop";
function Guard({children}:{children:React.ReactNode}){ const {user}=useApp(); return user? <>{children}</> : <Navigate to="/login" replace/>; }
function PermsPrimer({onDone}:{onDone:()=>void}){ const [busy,setBusy]=useState(false);
 return <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-harbor/80 backdrop-blur-sm p-4"><div className="glass rounded-[28px] p-6 max-w-sm w-full text-center">
  <div className="flex justify-center mb-4"><LogoMark size={72}/></div>
  <h2 className="font-display text-2xl font-bold">Two permissions, that's all</h2>
  <p className="text-mist/75 text-sm mt-3 text-left"><strong className="text-mist">Microphone</strong> — so your friends can hear you when you hold to talk. Voxa never records or stores audio.</p>
  <p className="text-mist/75 text-sm mt-2 text-left"><strong className="text-mist">Notifications</strong> — so an incoming talk or poke can wake your phone, even in your pocket.</p>
  <button disabled={busy} className="mt-5 w-full min-h-[52px] rounded-full bg-cyanx text-harbor font-bold active:scale-[0.98] transition-transform" onClick={async()=>{ setBusy(true);
    try{ await requestNotificationPermission(); }catch{ /* asked again later from the talk flow */ }
    try{ const st=await navigator.mediaDevices.getUserMedia({audio:true}); st.getTracks().forEach(t=>t.stop()); }catch{ /* user can allow later in system settings */ }
    try{ localStorage.setItem("voxa:perms-asked","1"); }catch{ /* ignore */ } onDone(); }}>{busy?"Asking…":"Enable mic & notifications"}</button>
  <button className="mt-2 w-full min-h-[48px] rounded-full text-mist/70" onClick={()=>{ try{ localStorage.setItem("voxa:perms-asked","1"); }catch{ /* ignore */ } onDone(); }}>Not now</button>
 </div></div>; }
function RoutesInner(){ const {user,needsProfile}=useApp(); const [primer,setPrimer]=useState(false);
 useEffect(()=>{ if(Capacitor.isNativePlatform()){ let asked=false; try{ asked=!!localStorage.getItem("voxa:perms-asked"); }catch{ /* ignore */ } if(!asked) setPrimer(true); } },[]);
 useEffect(()=>{ if(user && Capacitor.isNativePlatform() && !isDemo){ void initPush((t)=>{ if(notifTalks()) void db.savePushToken(user.id, t, Capacitor.getPlatform()).catch(()=>{}); }); } },[user?.id]); // eslint-disable-line react-hooks/exhaustive-deps
 const [splash,setSplash]=useState(true); const location=useLocation(); useEffect(()=>{ const t=setTimeout(()=>setSplash(false),2050); return ()=>clearTimeout(t); },[]);
 if(configBroken) return <div className="min-h-dvh flex items-center justify-center px-6 text-center"><div><h1 className="font-display text-3xl font-bold">Voxa isn't configured</h1><p className="text-mist/70 mt-3 max-w-sm">This build is missing its backend configuration, so it can't sign you in. Please install the latest build or contact the person who shared the app.</p></div></div>;
 if(splash) return <div onClick={()=>setSplash(false)} role="presentation"><Splash/></div>;
 // A brand-new account (profile created during this sign-in) goes through
 // profile setup and the PIN reveal exactly once; returning logins skip it.
 if(user && needsProfile && location.pathname!=="/create-profile" && location.pathname!=="/pin") return <><div className="ambient" aria-hidden/><Backdrop/><Navigate to="/create-profile" replace/></>;
 if(primer) return <><div className="ambient" aria-hidden/><Backdrop/><PermsPrimer onDone={()=>setPrimer(false)}/></>;
 return <><div className="ambient" aria-hidden/><Backdrop/><Suspense fallback={<div className="min-h-dvh flex items-center justify-center"><LogoMark size={56}/></div>}><AnimatePresence mode="wait"><Routes location={location} key={location.pathname}>
  <Route path="/signup" element={<Signup/>}/><Route path="/login" element={<Login/>}/>
  <Route path="/create-profile" element={<Guard><CreateProfile/></Guard>}/><Route path="/pin" element={<Guard><YourPin/></Guard>}/>
  <Route path="/" element={<Guard><Home/></Guard>}/><Route path="/talk/:id" element={<Guard><Talk/></Guard>}/>
  <Route path="/add" element={<Guard><AddFriend/></Guard>}/><Route path="/requests" element={<Guard><Requests/></Guard>}/>
  <Route path="/settings" element={<Guard><Settings/></Guard>}/><Route path="/blocked" element={<Guard><Blocked/></Guard>}/>
  <Route path="/privacy" element={<Legal kind="privacy"/>}/><Route path="/terms" element={<Legal kind="terms"/>}/>
  <Route path="*" element={<Navigate to="/" replace/>}/>
 </Routes></AnimatePresence></Suspense></>; }
export default function App(){ return <AppProvider><RoutesInner/></AppProvider>; }
