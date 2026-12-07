import { useApp } from "../store/app"; import { Shell, Avatar } from "../components/ui"; import { AvatarPicker } from "../components/AvatarPicker"; import { useEffect, useState } from "react"; import { useNavigate, Link } from "react-router-dom";
import { Button } from "../components/ui/button"; import { Input } from "../components/ui/input"; import { Switch } from "../components/ui/switch";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter, DialogClose } from "../components/ui/dialog";
import { AnimatedGradientText } from "../components/magicui/animated-gradient-text"; import { BlurFade } from "../components/magicui/blur-fade";
import { isDemo } from "../lib/supabase"; import * as db from "../lib/db";
import { notifTalks, notifPokes, setNotifTalks, setNotifPokes, alwaysLoud, setAlwaysLoud, notifRequests, setNotifRequests, keepListening, setKeepListening, quietHours, setQuietHours } from "../lib/prefs";
import { pushNotifPrefs } from "../lib/signaling";
import { audioRoute } from "../lib/audioRoute"; import { Capacitor } from "@capacitor/core";
/** Full-screen wake row (1.8.1, Android only): on Android 14+ the
 *  user can revoke full-screen notifications, and then an incoming
 *  talk silently degrades to a tray notification — the exact
 *  "notification instead of direct voice" symptom, with nothing
 *  ever saying why. This row checks the real permission and shows
 *  it, instead of a blind "Open settings" button. */
function FullScreenRow(){ const [allowed,setAllowed]=useState<boolean|null>(null);
 useEffect(()=>{ let live=true; const check=()=>{ void audioRoute.fullScreenAllowed().then(v=>{ if(live) setAllowed(v); }); }; check(); const iv=window.setInterval(check, 4000); return ()=>{ live=false; window.clearInterval(iv); }; },[]);
 return <div className="mt-2"><div className="flex justify-between items-center gap-3 min-h-[48px]"><span>Wake my phone for talks</span>{allowed?<span className="text-cyanx text-sm font-semibold shrink-0">On</span>:<Button size="sm" className="shrink-0" onClick={()=>void audioRoute.openNotificationSettings()}>Allow</Button>}</div>
  <p className="text-xs text-mist/60 mt-1">{allowed===false?"Full-screen notifications are off — incoming talks will only appear as a notification, not open over your lock screen. Tap Allow, then switch on \"full-screen notifications\" on that page.":allowed?"Incoming talks can open over your lock screen like a phone call.":"Checking…"}</p></div>; }

/** Battery-exemption row (Android only): Doze is the main reason a
 *  backgrounded Voxa misses talks. The app can only ask — Android
 *  shows the prompt and the user decides. Hidden on web. */
function BatteryRow(){ const [exempt,setExempt]=useState<boolean|null>(null);
 useEffect(()=>{ let live=true; const check=()=>{ void audioRoute.batteryExempt().then(v=>{ if(live) setExempt(v); }); }; check(); const iv=window.setInterval(check, 4000); return ()=>{ live=false; window.clearInterval(iv); }; },[]);
 if(!Capacitor.isNativePlatform() || exempt===null) return null;
 return <div className="mt-3 pt-3 border-t border-white/8">
  <div className="flex justify-between items-center gap-3 min-h-[48px]"><span>Stay reachable in the background</span>{exempt?<span className="text-cyanx text-sm font-semibold shrink-0">On</span>:<Button size="sm" className="shrink-0" onClick={()=>void audioRoute.requestBatteryExemption()}>Allow</Button>}</div>
  <p className="text-xs text-mist/60 mt-1">{exempt?"Android won't put Voxa to sleep, so talks and pokes reach you even after the phone has been idle.":"Android's battery saver puts Voxa to sleep when it's closed, which delays talks and pokes. Allow Voxa to run without battery restrictions so friends can reach you any time."}</p></div>; }

export function AddFriend(){ const {addByPin}=useApp(); const [pin,setPin]=useState(""); const [msg,setMsg]=useState(""); const [busy,setBusy]=useState(false); const [retrying,setRetrying]=useState(false); const [sent,setSent]=useState<{name:string;photo?:string}|null>(null);
 const submit=async()=>{ setBusy(true); setRetrying(false); setSent(null); setMsg(""); const r=await addByPin(pin.toUpperCase(), ()=>setRetrying(true)); setBusy(false); setRetrying(false); if(r.ok && r.name) setSent({name:r.name, photo:r.photo}); else setMsg(r.msg); };
 return <Shell title="Add by PIN" back="/"><p className="text-mist/70 mb-4">No search. No suggestions. No strangers. Ask your friend for their 8-character PIN — it's the only way in, for everyone.</p>
 <Input value={pin} onChange={e=>{ setPin(e.target.value.toUpperCase()); setSent(null); }} onKeyDown={e=>{ if(e.key==="Enter" && pin.length===8 && !busy) void submit(); }} maxLength={8} placeholder="ABCD2345" autoComplete="off" autoCapitalize="characters" className="min-h-[56px] font-display text-2xl tracking-[0.2em] text-center" aria-label="Friend PIN"/>
 {busy&&retrying&&<p role="status" className="mt-3 text-sm text-amberx">Server is waking up, retrying…</p>}
 {msg&&<p role="status" className="mt-3 text-sm text-cyanx">{msg}</p>}
 {sent&&<div className="mt-4 glass rounded-[26px] p-4 flex items-center gap-3"><Avatar name={sent.name} photo={sent.photo}/><div className="min-w-0"><p className="font-bold">Request sent to {sent.name}</p><p className="text-sm text-mist/70 mt-0.5">Waiting for them to accept — they'll appear in your circle the moment they do.</p></div></div>}
 <Button onClick={submit} disabled={busy} className="mt-4 w-full">{busy?"Sending…":"Send request"}</Button></Shell>; }

export function Requests(){ const {requests,outgoing,accept,ignore}=useApp(); return <Shell title="Requests" back="/">{requests.length===0&&outgoing.length===0?<div><p className="font-display text-xl font-bold">Nobody's knocking</p><p className="text-mist/70 mt-2">When someone adds you by PIN, they'll wait here — and nothing happens until you say yes.</p></div>:<>
 {requests.length>0&&<ul className="space-y-3">{requests.map(r=>(<li key={r.id} className="glass rounded-[26px] p-4 flex items-center gap-3"><Avatar name={r.name} photo={r.photo}/><span className="font-bold flex-1 min-w-0 truncate">{r.name}</span><Button size="sm" className="shrink-0" onClick={()=>accept(r.id)}>Accept</Button><Button size="sm" variant="glass" className="shrink-0" onClick={()=>ignore(r.id)}>Ignore</Button></li>))}</ul>}
 {outgoing.length>0&&<><h2 className="font-display font-bold text-[17px] tracking-tight mt-7 mb-3">Sent by you</h2><ul className="space-y-3">{outgoing.map(r=>(<li key={r.id} className="glass rounded-[26px] p-4 flex items-center gap-3"><Avatar name={r.name} photo={r.photo}/><span className="font-bold flex-1 min-w-0 truncate">{r.name}</span><span className="text-[13px] text-mist/60 shrink-0">Waiting for them to accept</span></li>))}</ul></>}
 </>}</Shell>; }

export function Blocked(){ const {blocked,unblock}=useApp(); return <Shell title="Blocked" back="/settings">{blocked.length===0?<p className="text-mist/70">Nobody's blocked. Everyone in your circle is here because you chose them.</p>:<><p className="text-mist/60 text-sm mb-4">People you blocked can't reach you. Unblocking removes the connection completely — they can add you again by PIN afterwards.</p><ul className="space-y-3">{blocked.map(b=>(<li key={b.id} className="glass rounded-[26px] p-4 flex items-center gap-3"><Avatar name={b.name} photo={b.photo}/><span className="flex-1 min-w-0 truncate font-bold">{b.name}</span><Button size="sm" variant="glass" className="shrink-0" onClick={()=>unblock(b.id)}>Unblock</Button></li>))}</ul></>}</Shell>; }

export function Legal({kind}:{kind:"privacy"|"terms"}){ return <Shell title={kind==="privacy"?"Privacy":"Terms"} back="/settings"><div className="space-y-4 text-mist/80 text-sm leading-6">
 {kind==="privacy"?<><p>Voxa does not record, store, or transcribe your voice. Audio travels peer-to-peer where possible, or through a relay that cannot listen in bulk — relays forward encrypted media and keep no recordings.</p><p>We store only what's needed to run your circle: your email, display name, photo, PIN, friendships, and push token. Friends see only your name, photo, and status.</p><p>Delete your account in Settings and all of your data is hard-deleted.</p></>:<><p>Voxa is for talking with people you know. Don't use it to harass anyone — blocked users cannot reach you.</p><p>You are responsible for your account and PIN. Share your PIN only with people you trust.</p></>}</div></Shell>; }

export function Settings(){ const {user,updateProfile,rotatePin,logout,deleteAccount,friends,toggleMute,block}=useApp(); const nav=useNavigate();
 const [name,setName]=useState(user?.name??""); const [nameDirty,setNameDirty]=useState(false);
 const [talks,setTalks]=useState(notifTalks()); const [pokes,setPokes]=useState(notifPokes()); const [loud,setLoud]=useState(alwaysLoud());
 const [reqs,setReqs]=useState(notifRequests()); const [listening,setListening]=useState(keepListening()); const [qh,setQh]=useState(quietHours());
 const [savedName,setSavedName]=useState(false);
 const [rotateOpen,setRotateOpen]=useState(false); const [rotateMsg,setRotateMsg]=useState("");
 const [pwOpen,setPwOpen]=useState(false); const [pw1,setPw1]=useState(""); const [pw2,setPw2]=useState(""); const [pwMsg,setPwMsg]=useState(""); const [pwBusy,setPwBusy]=useState(false);
 const [delOpen,setDelOpen]=useState(false); const [delErr,setDelErr]=useState(""); const [delBusy,setDelBusy]=useState(false);
 // Keep the field in step with the synced profile name until the user edits it.
 useEffect(()=>{ if(!nameDirty && user?.name) setName(user.name); },[user?.name, nameDirty]);
 if(!user) return null;
 const doDelete=async()=>{ setDelBusy(true); setDelErr(""); const ok=await deleteAccount(); setDelBusy(false); if(ok){ setDelOpen(false); nav("/signup"); } else setDelErr("Couldn't delete your account — check your connection and try again. Nothing was removed."); };
 const doRotate=async()=>{ const ok=await rotatePin(); setRotateOpen(false); setRotateMsg(ok?"New PIN created — your old PIN stopped working immediately.":"Couldn't rotate your PIN. Check your connection and try again."); };
 const doPassword=async()=>{ setPwMsg(""); if(pw1.length<8){ setPwMsg("Use at least 8 characters."); return; } if(pw1!==pw2){ setPwMsg("The two passwords don't match."); return; }
  if(isDemo){ setPwMsg("Password changes apply to real accounts — this demo keeps everything on this device."); return; }
  setPwBusy(true); try{ await db.changePassword(pw1); setPwOpen(false); setPw1(""); setPw2(""); setRotateMsg("Password updated."); }catch(e){ setPwMsg(e instanceof Error?e.message:"Could not update the password."); } finally{ setPwBusy(false); } };
 return <Shell title="Settings" back="/"><div className="space-y-5">
  <BlurFade><section className="glass rounded-[28px] p-5"><h2 className="font-display font-bold text-[17px] tracking-tight mb-2">Profile</h2><label className="block">Display name<Input value={name} maxLength={40} onChange={e=>{ setName(e.target.value); setNameDirty(true); setSavedName(false); }} className="mt-1"/></label>
  <Button size="sm" className="mt-3" onClick={()=>{ updateProfile({name}); setSavedName(true); }}>{savedName?"Saved ✓":"Save name"}</Button>
  <div className="mt-4"><p className="mb-2 font-medium">Profile icon</p><AvatarPicker value={user.photo} onPick={(v)=>updateProfile({ photo: v })}/></div>
  <p className="mt-3 text-sm text-mist/70">Your PIN: <span className="font-bold tabular-nums tracking-widest"><AnimatedGradientText>{user.pin}</AnimatedGradientText></span></p>
  <Button size="sm" variant="pale" className="mt-2" onClick={()=>{ setRotateMsg(""); setRotateOpen(true); }}>Rotate PIN</Button>
  {rotateMsg&&<p role="status" className="mt-2 text-sm text-cyanx">{rotateMsg}</p>}</section></BlurFade>

  <BlurFade delay={0.06}><section className="glass rounded-[28px] p-5"><h2 className="font-display font-bold text-[17px] tracking-tight mb-2">Notifications</h2>
  <div className="flex justify-between items-center min-h-[48px]"><span id="nt-talks">Incoming talks</span><Switch aria-labelledby="nt-talks" checked={talks} onCheckedChange={(v)=>{ setTalks(v); setNotifTalks(v); pushNotifPrefs(); }}/></div>
  <div className="flex justify-between items-center min-h-[48px]"><span id="nt-pokes">Pokes</span><Switch aria-labelledby="nt-pokes" checked={pokes} onCheckedChange={(v)=>{ setPokes(v); setNotifPokes(v); pushNotifPrefs(); }}/></div>
  <div className="flex justify-between items-center min-h-[48px]"><span id="nt-reqs">Friend requests</span><Switch aria-labelledby="nt-reqs" checked={reqs} onCheckedChange={(v)=>{ setReqs(v); setNotifRequests(v); pushNotifPrefs(); }}/></div>
  <div className="flex justify-between items-center min-h-[48px]"><span id="nt-listen">Keep listening in the background</span><Switch aria-labelledby="nt-listen" checked={listening} onCheckedChange={(v)=>{ setListening(v); setKeepListening(v); }}/></div>
  <div className="mt-2"><span className="text-sm">Quiet hours</span>
   <div className="flex items-center gap-2 mt-2">
    <input type="time" aria-label="Quiet hours start" value={qh.start} onChange={(e)=>{ const n={...qh,start:e.target.value}; setQh(n); setQuietHours(n.start,n.end); pushNotifPrefs(); }} className="bg-white/8 rounded-xl px-3 min-h-[44px] text-sm flex-1"/>
    <span className="text-mist/60 text-sm">to</span>
    <input type="time" aria-label="Quiet hours end" value={qh.end} onChange={(e)=>{ const n={...qh,end:e.target.value}; setQh(n); setQuietHours(n.start,n.end); pushNotifPrefs(); }} className="bg-white/8 rounded-xl px-3 min-h-[44px] text-sm flex-1"/>
   </div></div>
  <p className="text-xs text-mist/60 mt-2">These are told to the server too, so pushes respect them when the app is closed. During quiet hours, talk, poke and request pushes are held back. "Keep listening" allows a small background service (with its own quiet notification) so talks can play live while the app is in the background. It also needs the server's auto-listen switch, which is OFF by default — until it's on, a backgrounded app is reached by notification instead, exactly like 1.4. Per-friend muting lives under Friends below.</p>
  <FullScreenRow />
  <p className="text-xs text-mist/60 mt-1">For a friend's voice to reach you with no tapping: allow Voxa's notifications, and on Android 14+ also allow "full-screen notifications" on that settings page — that's what lets an incoming talk open over your lock screen like a phone call. Add the battery Allow above, and on Xiaomi/Oppo/Vivo phones also enable Autostart for Voxa. A force-stopped app (swiped away in system settings) can't be woken by anything — that's an Android rule, not a Voxa choice.</p></section></BlurFade>

  <BlurFade delay={0.09}><section className="glass rounded-[28px] p-5"><h2 className="font-display font-bold text-[17px] tracking-tight mb-2">Voice</h2>
  <div className="flex justify-between items-center min-h-[48px]"><span id="vc-loud">Always play loud</span><Switch aria-labelledby="vc-loud" checked={loud} onCheckedChange={(v)=>{ setLoud(v); setAlwaysLoud(v); }}/></div>
  <p className="text-xs text-mist/60 mt-1">While a friend is talking, their voice plays through the loudspeaker at full volume — even if your volume was low. Your old volume comes back when they finish. Android still wins if your phone is on silent or Do Not Disturb; Voxa can't override those.</p>
  <BatteryRow/></section></BlurFade>

  <BlurFade delay={0.12}><section className="glass rounded-[28px] p-5"><h2 className="font-display font-bold text-[17px] tracking-tight mb-2">Friends</h2>{friends.map(f=>(<div key={f.id} className="flex items-center gap-2 py-2"><span className="flex-1 min-w-0 truncate">{f.name}</span><Button size="sm" variant="glass" className="shrink-0" onClick={()=>toggleMute(f.id)}>{f.muted?"Unmute":"Mute"}</Button><Button size="sm" variant="glass" className="shrink-0" onClick={()=>block(f.id)}>Block</Button></div>))}
  <Link to="/blocked" className="text-cyanx text-sm inline-block mt-1">Blocked list →</Link></section></BlurFade>

  <section className="space-y-2">
  <Button variant="glass" className="w-full" onClick={()=>{ setPwMsg(""); setPwOpen(true); }}>Change password</Button>
  <Link to="/privacy" className="block text-center min-h-[48px] py-3 text-cyanx">Privacy</Link><Link to="/terms" className="block text-center min-h-[48px] py-3 text-cyanx">Terms</Link>
  <Button variant="glass" className="w-full" onClick={()=>{ logout(); nav("/login"); }}>Log out</Button>
  <Button variant="destructive" className="w-full" onClick={()=>setDelOpen(true)}>Delete account</Button></section>
 </div>

 <Dialog open={rotateOpen} onOpenChange={setRotateOpen}><DialogContent><DialogHeader><DialogTitle>Rotate your PIN?</DialogTitle><DialogDescription>You'll get a brand-new PIN and your old one stops working immediately. Friends who have the old PIN will need the new one to add you again.</DialogDescription></DialogHeader><DialogFooter><DialogClose asChild><Button variant="glass">Keep my PIN</Button></DialogClose><Button onClick={doRotate}>Rotate PIN</Button></DialogFooter></DialogContent></Dialog>

 <Dialog open={pwOpen} onOpenChange={setPwOpen}><DialogContent><DialogHeader><DialogTitle>Change password</DialogTitle><DialogDescription>Choose a new password for your Voxa account (8+ characters).</DialogDescription></DialogHeader>
 <label className="block text-sm">New password<Input type="password" value={pw1} onChange={e=>setPw1(e.target.value)} className="mt-1"/></label>
 <label className="block text-sm">Repeat it<Input type="password" value={pw2} onChange={e=>setPw2(e.target.value)} className="mt-1"/></label>
 {pwMsg&&<p role="alert" className="text-sm text-magenta">{pwMsg}</p>}
 <DialogFooter><DialogClose asChild><Button variant="glass">Cancel</Button></DialogClose><Button disabled={pwBusy} onClick={doPassword}>{pwBusy?"Updating…":"Update password"}</Button></DialogFooter></DialogContent></Dialog>

 <Dialog open={delOpen} onOpenChange={setDelOpen}><DialogContent><DialogHeader><DialogTitle>Delete your account?</DialogTitle><DialogDescription>Your profile, PIN, friendships and push tokens are hard-deleted. This cannot be undone.</DialogDescription></DialogHeader>{delErr&&<p role="alert" className="text-sm text-magenta">{delErr}</p>}<DialogFooter><DialogClose asChild><Button variant="glass">Keep my account</Button></DialogClose><Button variant="destructive" disabled={delBusy} onClick={doDelete}>{delBusy?"Deleting…":"Delete everything"}</Button></DialogFooter></DialogContent></Dialog>
 </Shell>; }
