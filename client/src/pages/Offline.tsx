import { useCallback, useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { motion, AnimatePresence } from "framer-motion";
import QRCode from "qrcode";
import { encodeFriendPayload, decodeFriendPayload } from "@voxa/shared";
import { Page, Avatar, EASE } from "../components/ui";
import Orb from "../components/Orb";
import { Ripple } from "../components/magicui/ripple";
import { useApp } from "../store/app";
import { useVoice } from "../hooks/useVoice";
import { AVATAR_IDS, avatarSrc } from "../lib/avatars";
import { wifiDirect, isWifiDirectAvailable, type P2pPeer, type P2pConnInfo } from "../lib/wifiDirect";
import { localTransport, type LocalPeer } from "../lib/localTransport";
import { setOfflineIceMode } from "../lib/ice";
import { onSignal, sendSignal } from "../lib/signaling";
import { startRxEngine, resumeRxAudio, type RxTalk } from "../lib/rxEngine";
import { startTxPool, stopTxPool, syncPoolPeers, setPoolLocked } from "../lib/txPool";
import {
  loadOfflineProfile, createOfflineProfile, myFriendPayload, myFingerprint,
  loadOfflineFriends, addOfflineFriend, removeOfflineFriend,
  type OfflineProfile, type OfflineFriend,
} from "../lib/offlineProfile";

/**
 * Offline Mode (1.8.0) — talk phone-to-phone with NO internet and
 * NO SIM, over Wi-Fi Direct. This screen owns the whole local
 * stack while it is open: discovery (native plugin), the group,
 * the local signaling transport, and — for its duration — the
 * shared voice engines, which it hands back on exit via the
 * store's restartVoiceEngines().
 *
 * Honest limits, shown to the user right here: nearby only
 * (~100 m in the open), both apps open, no wake-up of a closed
 * phone. Nothing here phones home — there is no home to phone.
 */
export default function Offline() {
  const { user, restartVoiceEngines } = useApp();
  const [profile, setProfile] = useState<OfflineProfile | null>(() => loadOfflineProfile());
  const [friends, setFriends] = useState<OfflineFriend[]>(() => loadOfflineFriends());
  const [p2pPeers, setP2pPeers] = useState<P2pPeer[]>([]);
  const [conn, setConn] = useState<P2pConnInfo | null>(null);
  const [people, setPeople] = useState<LocalPeer[]>([]);
  const [selected, setSelected] = useState<LocalPeer | null>(null);
  const [notice, setNotice] = useState("");
  const [connectingAddr, setConnectingAddr] = useState<string | null>(null);
  const enginesOn = useRef(false);
  const stopRx = useRef<(() => void) | null>(null);
  const peopleRef = useRef<LocalPeer[]>([]);
  peopleRef.current = people;
  const friendsRef = useRef<OfflineFriend[]>(friends);
  friendsRef.current = friends;
  const profileRef = useRef(profile);
  profileRef.current = profile;

  const voice = useVoice(profile?.id);
  const [localRx, setLocalRx] = useState<RxTalk | null>(null);
  const [localBlocked, setLocalBlocked] = useState(false);
  const [holding, setHolding] = useState(false);
  const [locked, setLocked] = useState(false);
  const transmitting = holding || locked;

  /* ---------- local engines + transport, driven by the group ---------- */
  const startEngines = useCallback(async (info: P2pConnInfo) => {
    const p = profileRef.current;
    if (!p || enginesOn.current) return;
    enginesOn.current = true;
    setOfflineIceMode(true);
    await localTransport.start({ myId: p.id, myName: p.name, isOwner: info.isGroupOwner, ownerAddress: info.ownerAddress });
    startTxPool(p.id);
    stopRx.current = startRxEngine({
      myId: p.id,
      // Anyone who physically paired into this group can talk —
      // the Android accept prompt + joining the group IS the
      // consent. Saved offline friends are recognised by id too.
      isFriend: (id) => peopleRef.current.some((x) => x.id === id) || friendsRef.current.some((f) => f.id === id),
      nameOf: (id) => peopleRef.current.find((x) => x.id === id)?.name ?? friendsRef.current.find((f) => f.id === id)?.name ?? "A friend nearby",
      onTalk: (t) => setLocalRx(t),
      onBlocked: (b) => setLocalBlocked(b),
    });
  }, []);

  const stopEngines = useCallback(() => {
    if (!enginesOn.current) return;
    enginesOn.current = false;
    stopRx.current?.();
    stopRx.current = null;
    stopTxPool();
    localTransport.stop();
    setOfflineIceMode(false);
    setPeople([]);
    setSelected(null);
    setLocalRx(null);
  }, []);

  /* ---------- discovery + connection wiring ---------- */
  useEffect(() => {
    if (!profile) return;
    let live = true;
    const handles: { remove: () => Promise<void> }[] = [];
    void (async () => {
      await wifiDirect.requestPermissions();
      try { await wifiDirect.startDiscovery(); } catch { if (live) setNotice("Nearby search couldn't start. Check that Wi-Fi is ON, then reopen this screen."); }
      handles.push(await wifiDirect.onPeers((peers) => { if (live) setP2pPeers(peers); }));
      handles.push(await wifiDirect.onConnection((info) => {
        if (!live) return;
        setConn(info.groupFormed ? info : null);
        setConnectingAddr(null);
        if (info.groupFormed) void startEngines(info);
        else stopEngines();
      }));
    })();
    const offPeers = localTransport.onPeers((list) => { if (live) { setPeople(list); syncPoolPeers(list.map((x) => x.id)); } });
    const offLeft = localTransport.onPeerLeft((peerId) => {
      if (!live) return;
      setSelected((sel) => {
        if (sel && sel.id === peerId) {
          setNotice("Connection ended — they left or walked out of range.");
          return null;
        }
        return sel;
      });
    });
    const offPoke = onSignal((m) => {
      if (m.type === "poke" && m.from && live) {
        const name = peopleRef.current.find((x) => x.id === m.from)?.name ?? "A friend nearby";
        setNotice(`${name} poked you`);
        if ("vibrate" in navigator) navigator.vibrate([18, 40, 18]);
      }
    });
    return () => {
      live = false;
      handles.forEach((h) => { void h.remove().catch(() => {}); });
      offPeers(); offLeft(); offPoke();
      stopEngines();
      void wifiDirect.stopDiscovery();
      void wifiDirect.disconnect();
      if (user) restartVoiceEngines();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [profile?.id]);

  /* Floor yield sync, same rule as the online Talk screen. */
  useEffect(() => {
    if ((locked || holding) && selected && voice.talkingTo !== selected.id && voice.state !== "connecting") {
      setLocked(false); setHolding(false); setPoolLocked(false);
    }
  }, [voice.talkingTo]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => { if (selected) void voice.prepare(selected.id); }, [selected?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  /* ------------------------------ setup ------------------------------ */
  if (!profile) return <ProfileSetup onDone={(p) => setProfile(p)} />;

  /* ------------------------------ talk view ------------------------------ */
  if (selected) {
    const receiving = localRx?.peerId === selected.id;
    return (
      <Page className="flex flex-col">
        <button type="button" onClick={() => { setSelected(null); setLocked(false); setHolding(false); setPoolLocked(false); voice.stop(); }} className="relative text-cyanx text-sm font-medium inline-flex items-center min-h-[48px] active:scale-95 transition-transform w-fit">← Nearby people</button>
        <div className="mt-2 glass rounded-[30px] p-4 flex items-center gap-3">
          <Avatar name={selected.name} size={56} status="online" />
          <div className="min-w-0">
            <h1 className="font-display text-[22px] font-bold leading-tight truncate">{selected.name}</h1>
            <p className="text-sm text-mist/70">Offline · Nearby</p>
          </div>
          <div className="ml-auto text-right shrink-0">
            <p className={`text-[13px] font-semibold ${voice.state === "live" ? "text-cyanx" : voice.state === "error" || voice.state === "denied" ? "text-magenta" : "text-mist/70"}`}>
              {receiving && transmitting ? "Cutting in…" : receiving ? "Receiving" : voice.state === "live" ? (transmitting ? "Live" : "Ready") : voice.state === "denied" ? "Mic blocked" : voice.state === "error" ? "Couldn't connect" : "Getting ready…"}
            </p>
            <div className="flex gap-[3px] justify-end mt-1.5" aria-label={voice.state === "live" ? `Connection ${voice.quality}` : "Not connected"}>
              {[0, 1, 2, 3].map((i) => {
                const lit = voice.state === "live" && i < (voice.quality === "good" ? 4 : voice.quality === "fair" ? 3 : 2);
                return <span key={i} className={`w-[3.5px] rounded-full ${lit ? "bg-cyanx" : "bg-white/20"}`} style={{ height: voice.state === "live" ? 5 + i * 3.4 : 4 }} />;
              })}
            </div>
          </div>
        </div>
        <AnimatePresence>
          {localBlocked && receiving && (
            <motion.button type="button" role="alert" initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }} onClick={() => resumeRxAudio()} className="relative mt-4 w-full bg-cyanx/15 border border-cyanx/30 text-cyanx rounded-[24px] p-4 text-sm font-semibold min-h-[52px]">{selected.name} is talking — tap here to hear them</motion.button>
          )}
          {voice.state === "error" && (
            <motion.p role="alert" initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }} className="relative mt-4 bg-magenta/15 border border-magenta/25 text-[#C9C2E3] rounded-[24px] p-4 text-sm">The voice path couldn't be built. Stay close to each other and tap their name again — if you're on different sides of thick walls, move nearer.</motion.p>
          )}
          {voice.state === "denied" && (
            <motion.p role="alert" initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }} className="relative mt-4 bg-magenta/15 border border-magenta/25 text-[#C9C2E3] rounded-[24px] p-4 text-sm">Microphone is blocked. Allow microphone access for Voxa, then try again.</motion.p>
          )}
        </AnimatePresence>
        <div className="relative flex-1 flex items-center justify-center py-6">
          <Ripple active={transmitting || receiving} mainCircleSize={190} numCircles={4} />
          <Orb receiving={receiving} name={selected.name} level={transmitting ? voice.level : 0} transmitting={transmitting} locked={locked} state={voice.state}
            onStart={() => { setHolding(true); void voice.start(selected.id); if ("vibrate" in navigator) navigator.vibrate(10); }}
            onEnd={() => { if ("vibrate" in navigator) navigator.vibrate(6); setPoolLocked(false); if (locked) { setLocked(false); voice.stop(); } else { setHolding(false); voice.stop(); } }}
            onLock={() => { if ("vibrate" in navigator) navigator.vibrate([16, 40, 16]); setLocked(true); setHolding(false); setPoolLocked(true); }} />
        </div>
        <p className="relative text-center text-xs text-mist/60">Phone to phone. Nothing recorded, nothing stored, nothing leaves this room.</p>
      </Page>
    );
  }

  /* ------------------------------ lobby ------------------------------ */
  const myPayload = encodeFriendPayload(myFriendPayload(profile));
  return (
    <Page>
      <Link to={user ? "/" : "/login"} className="text-cyanx text-sm font-medium inline-flex items-center min-h-[48px] active:scale-95 transition-transform">← {user ? "Your circle" : "Back"}</Link>
      <h1 className="font-display text-[30px] leading-[1.08] font-bold tracking-tight">Offline · Nearby</h1>
      <p className="text-mist/70 text-sm mt-2">Talk phone-to-phone with <strong className="text-mist">no internet and no SIM</strong>. Just keep Wi-Fi ON in both phones and stay nearby — up to about 100 metres in the open. Walls and distance make it weaker, like a real walkie-talkie.</p>
      <p className="text-mist/55 text-[13px] mt-2">Friends can only reach you while this screen is open — a closed phone can't be woken up without internet. That's physics, not a bug.</p>

      {!isWifiDirectAvailable() && (
        <p role="alert" className="mt-4 bg-amberx/15 border border-amberx/25 text-amberx rounded-[24px] p-4 text-sm">You're viewing this in a browser. Offline Mode needs the Voxa Android app, where Wi-Fi Direct lives.</p>
      )}

      <AnimatePresence>{notice && (
        <motion.p role="status" initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }} className="mt-4 glass-deep rounded-[22px] px-4 py-3 text-sm">{notice}<button type="button" className="ml-2 text-cyanx font-semibold" onClick={() => setNotice("")}>OK</button></motion.p>
      )}</AnimatePresence>

      {/* Connected people — the talk list */}
      <h2 className="font-display font-bold text-[19px] mt-7">Connected now</h2>
      {people.length === 0 ? (
        <p className="text-mist/60 text-sm mt-2">{conn ? "Group formed — saying hello…" : "Connect with a nearby phone below, and they'll appear here, ready to talk."}</p>
      ) : (
        <div className="grid grid-cols-2 gap-3 mt-3">
          {people.map((p) => (
            <button key={p.id} type="button" onClick={() => setSelected(p)} className="glass-lite rounded-[26px] p-4 text-left min-h-[150px] active:scale-[0.97] transition-transform" aria-label={`Talk to ${p.name}`}>
              <Avatar name={p.name} size={52} status="online" />
              <p className="font-display font-bold text-[16px] mt-3 leading-snug break-words">{p.name}</p>
              <span className="inline-flex mt-2 text-[12px] font-semibold text-cyanx bg-cyanx/10 border border-cyanx/20 rounded-full px-2.5 py-1">Hold to talk</span>
            </button>
          ))}
        </div>
      )}
      {people.length > 0 && (
        <div className="flex gap-2 mt-3">
          {people.map((p) => (
            <button key={p.id} type="button" onClick={() => { void sendSignal(profile.id, { to: p.id, type: "poke", variant: "hey" }); setNotice(`Poked ${p.name}`); }} className="min-h-[44px] px-4 rounded-full bg-cyanx/15 border border-cyanx/30 text-cyanx text-[13px] font-bold active:scale-95 transition-transform">Poke {p.name.split(" ")[0]}</button>
          ))}
        </div>
      )}

      {/* Discovery */}
      <h2 className="font-display font-bold text-[19px] mt-8">Nearby phones</h2>
      <p className="text-mist/60 text-sm mt-1">Both phones: Wi-Fi ON, this screen open. Tap a phone to connect — Android may ask the other person to accept. That one tap is Android's rule. On older Android, Voxa also needs the location permission for this search — it's used only to find nearby phones, never to track you.</p>
      {p2pPeers.length === 0 ? (
        <p className="text-mist/50 text-sm mt-3">Searching… no phones found yet.</p>
      ) : (
        <div className="mt-3 space-y-2">
          {p2pPeers.map((d) => (
            <button key={d.address} type="button" disabled={connectingAddr === d.address}
              onClick={async () => { setConnectingAddr(d.address); try { await wifiDirect.connect(d.address); } catch { setConnectingAddr(null); setNotice("Couldn't connect. Make sure the other phone has this screen open, then try again."); } }}
              className="w-full glass rounded-[22px] p-4 flex items-center gap-3 min-h-[64px] text-left active:scale-[0.98] transition-transform">
              <Avatar name={d.name || "Phone"} size={44} status={d.status === 0 ? "online" : "offline"} />
              <span className="flex-1 min-w-0"><span className="block font-semibold truncate">{d.name || "Nearby phone"}</span><span className="block text-[13px] text-mist/60">{d.status === 0 ? "Connected" : connectingAddr === d.address ? "Connecting…" : "Tap to connect"}</span></span>
              <span className="text-cyanx text-sm font-semibold">{d.status === 0 ? "In group" : "Connect"}</span>
            </button>
          ))}
        </div>
      )}
      {conn && (
        <button type="button" onClick={() => { stopEngines(); void wifiDirect.disconnect(); setConn(null); }} className="mt-4 min-h-[48px] px-5 rounded-full bg-magenta/15 border border-magenta/30 text-[#C9C2E3] text-sm font-semibold active:scale-95 transition-transform">Leave the group</button>
      )}

      <FriendCodes profile={profile} friends={friends} myPayload={myPayload}
        onAdded={(f) => { setFriends(loadOfflineFriends()); setNotice(`${f.name} saved as an offline friend`); }}
        onRemove={(id) => { removeOfflineFriend(id); setFriends(loadOfflineFriends()); }} />
    </Page>
  );
}

/* ------------------------- friend codes (QR) ------------------------- */
function FriendCodes({ profile, friends, myPayload, onAdded, onRemove }: { profile: OfflineProfile; friends: OfflineFriend[]; myPayload: string; onAdded: (f: OfflineFriend) => void; onRemove: (id: string) => void }) {
  const [svg, setSvg] = useState("");
  const [paste, setPaste] = useState("");
  const [err, setErr] = useState("");
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    let live = true;
    QRCode.toString(myPayload, { type: "svg", margin: 1, width: 232, color: { dark: "#1B1430", light: "#FFFFFF" } })
      // Explicit (s: string): without the qrcode type declarations
      // this callback's parameter was implicitly any (TS7006) and
      // the whole client build failed — the annotation makes the
      // page build even if the types are ever missing again.
      .then((s: string) => { if (live) setSvg(s); })
      .catch(() => {});
    return () => { live = false; };
  }, [myPayload]);
  return (
    <section className="mt-10">
      <h2 className="font-display font-bold text-[19px]">Offline friends</h2>
      <p className="text-mist/60 text-sm mt-1">No servers, no PIN search — offline friends are added <strong className="text-mist/80">in person</strong>. Show your code to a friend, or paste theirs here. Codes are remembered on this phone only.</p>
      <div className="glass rounded-[26px] p-5 mt-4 flex flex-col items-center">
        <p className="text-sm text-mist/70">You are</p>
        <p className="font-display font-bold text-lg mt-0.5">{profile.name}</p>
        {svg
          ? <div className="mt-3 bg-white rounded-[18px] p-3 [&>svg]:block" dangerouslySetInnerHTML={{ __html: svg }} aria-label="Your offline friend QR code" />
          : <p className="text-mist/50 text-sm mt-3">Preparing your code…</p>}
        <p className="text-[13px] text-mist/55 mt-3">Fingerprint <span className="font-mono text-mist/80">{myFingerprint(profile)}</span> — read it aloud together if you want to be extra sure.</p>
        <button type="button" className="mt-2 min-h-[44px] px-4 rounded-full bg-cyanx/15 border border-cyanx/30 text-cyanx text-[13px] font-bold active:scale-95 transition-transform"
          onClick={async () => { try { await navigator.clipboard.writeText(myPayload); setCopied(true); setTimeout(() => setCopied(false), 1800); } catch { setErr("Copy didn't work here — long-press the code text below instead."); } }}>
          {copied ? "Copied" : "Copy my code"}
        </button>
        <p className="font-mono text-[10px] leading-relaxed text-mist/40 break-all mt-3 select-all">{myPayload}</p>
      </div>
      <form className="mt-4" onSubmit={(e) => {
        e.preventDefault();
        try {
          const payload = decodeFriendPayload(paste);
          if (payload.id === profile.id) { setErr("That's your own code."); return; }
          const f = addOfflineFriend(payload);
          setPaste(""); setErr("");
          onAdded(f);
        } catch (x) { setErr(x instanceof Error ? x.message : "That code didn't work."); }
      }}>
        <label className="block text-sm font-medium">Add a friend — paste their code
          <textarea value={paste} onChange={(e) => setPaste(e.target.value)} rows={3} spellCheck={false} placeholder="voxa-off:1:…" className="mt-1.5 w-full rounded-[18px] bg-white/5 border border-white/10 px-4 py-3 text-sm font-mono outline-none focus:border-cyanx/50" />
        </label>
        {err && <p role="alert" className="text-magenta text-sm mt-2">{err}</p>}
        <button type="submit" className="mt-3 w-full min-h-[50px] rounded-full bg-cyanx text-harbor font-bold active:scale-[0.98] transition-transform">Save friend</button>
      </form>
      {friends.length > 0 && (
        <div className="mt-4 space-y-2">
          {friends.map((f) => (
            <div key={f.id} className="glass rounded-[20px] p-3.5 flex items-center gap-3">
              <Avatar name={f.name} size={40} />
              <div className="flex-1 min-w-0"><p className="font-semibold truncate">{f.name}</p><p className="text-[12px] text-mist/50 font-mono">{f.fp}</p></div>
              <button type="button" onClick={() => onRemove(f.id)} className="text-magenta text-[13px] font-semibold min-h-[40px] px-2 active:scale-95 transition-transform">Remove</button>
            </div>
          ))}
        </div>
      )}
    </section>
  );
}

/* ------------------------- first-run profile ------------------------- */
function ProfileSetup({ onDone }: { onDone: (p: OfflineProfile) => void }) {
  const [name, setName] = useState("");
  const [avatar, setAvatar] = useState<string>("avatar:a1");
  const [err, setErr] = useState("");
  return (
    <Page>
      <Link to="/login" className="text-cyanx text-sm font-medium inline-flex items-center min-h-[48px]">← Back</Link>
      <motion.div initial={{ opacity: 0, y: 14 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.5, ease: [...EASE] }}>
        <h1 className="font-display text-[30px] leading-[1.08] font-bold tracking-tight">Offline · Nearby</h1>
        <p className="text-mist/70 text-sm mt-2">No account, no email, no internet. Pick the name nearby friends will see — it lives only on this phone.</p>
        <form className="mt-6 space-y-5" onSubmit={(e) => {
          e.preventDefault();
          if (!name.trim()) { setErr("Give yourself a name first."); return; }
          onDone(createOfflineProfile(name, avatar));
        }}>
          <label className="block text-sm font-medium">Your name
            <input value={name} onChange={(e) => setName(e.target.value)} maxLength={40} autoComplete="off" placeholder="e.g. Kabir" className="mt-1.5 w-full rounded-[18px] bg-white/5 border border-white/10 px-4 py-3.5 text-[15px] outline-none focus:border-cyanx/50" />
          </label>
          <div>
            <p className="text-sm font-medium mb-2">Pick a face</p>
            <div className="grid grid-cols-5 gap-2">
              {AVATAR_IDS.map((id) => {
                const ref = `avatar:${id}`;
                const src = avatarSrc(ref);
                return (
                  <button key={id} type="button" onClick={() => setAvatar(ref)} aria-pressed={avatar === ref} className={`rounded-full overflow-hidden ring-2 transition ${avatar === ref ? "ring-cyanx" : "ring-white/10"}`}>
                    {src ? <img src={src} alt="" className="w-full h-full object-cover" /> : <span className="block w-full aspect-square bg-white/10" />}
                  </button>
                );
              })}
            </div>
          </div>
          {err && <p role="alert" className="text-magenta text-sm">{err}</p>}
          <button type="submit" className="w-full min-h-[52px] rounded-full bg-cyanx text-harbor font-bold active:scale-[0.98] transition-transform">Start talking nearby</button>
        </form>
      </motion.div>
    </Page>
  );
}
