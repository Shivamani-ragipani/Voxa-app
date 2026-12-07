import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { generatePin, isValidPin, POKE_LABELS, type UserStatus, type PokeVariant } from "@voxa/shared";
import { isDemo, supabase } from "../lib/supabase";
import * as db from "../lib/db";
import { closeSocket, ensureSocket, onSignal, sendSignal } from "../lib/signaling";
import { warmUp } from "../lib/warmup";
import { startRxEngine, resumeRxAudio, type RxTalk } from "../lib/rxEngine";
import { startTxPool, stopTxPool, syncPoolPeers } from "../lib/txPool";
import { notifPokes, keepListening } from "../lib/prefs";
import { reportSocialPush } from "../lib/socialPush";
import { audioRoute } from "../lib/audioRoute";
import { App as CapApp } from "@capacitor/app";
import { fetchFlags, autoListenEnabled } from "../lib/flags";
export interface Friend { id: string; name: string; photo?: string; status: UserStatus; muted: boolean; /** Real presence: their app heartbeated recently (v7 last_seen). */ online: boolean; }
export interface AppUser { id: string; name: string; email: string; pin: string; photo?: string; status: UserStatus; }
export interface IncomingPoke { fromId: string; fromName: string; label: string; at: number; }
interface Ctx { user: AppUser | null; friends: Friend[]; requests: Friend[]; outgoing: Friend[]; blocked: Friend[]; incomingPoke: IncomingPoke | null; rxTalk: RxTalk | null; rxAudioBlocked: boolean; resumeRxAudio: () => void; needsProfile: boolean; connState: "syncing" | "ready" | "error"; login: (email: string, name?: string) => string | null; register: (email: string, name?: string) => void; logout: () => void; setStatus: (s: UserStatus) => void; rotatePin: () => Promise<boolean>; updateProfile: (p: Partial<AppUser>) => void; addByPin: (pin: string, onRetrying?: () => void) => Promise<{ ok: boolean; msg: string; name?: string; photo?: string }>; accept: (id: string) => void; ignore: (id: string) => void; toggleMute: (id: string) => void; block: (id: string) => void; unblock: (id: string) => void; poke: (id: string, v: PokeVariant) => Promise<string>; deleteAccount: () => Promise<boolean>; restartVoiceEngines: () => void; }
const C = createContext<Ctx | null>(null);
const seedFriends: Friend[] = [
  { id: "f1", name: "Maya", status: "online", muted: false, online: true }, { id: "f2", name: "Arjun", status: "online", muted: false, online: true },
  { id: "f3", name: "Sana", status: "silent", muted: false, online: true }, { id: "f4", name: "Leo", status: "dnd", muted: false, online: false },
];
/** Read a key, migrating the pre-rename `orb:` prefix to `voxa:` on first read. */
function load<T>(k: string, fb: T): T {
  try {
    const v = localStorage.getItem(k);
    if (v) return JSON.parse(v) as T;
    const old = localStorage.getItem(k.replace(/^voxa:/, "orb:"));
    if (old) { localStorage.setItem(k, old); return JSON.parse(old) as T; }
  } catch { /* ignore */ }
  return fb;
}
function save(k: string, v: unknown) { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* ignore */ } }
const pokeLast = new Map<string, number>();
export function AppProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<AppUser | null>(() => load("voxa:user", null));
  const [friends, setFriends] = useState<Friend[]>(() => isDemo ? load("voxa:friends", seedFriends) : []);
  const [requests, setRequests] = useState<Friend[]>(() => isDemo ? load("voxa:requests", [{ id: "r1", name: "Priya", status: "online", muted: false, online: true }]) : []);
  const [outgoing, setOutgoing] = useState<Friend[]>([]);
  const [blocked, setBlocked] = useState<Friend[]>(() => isDemo ? load("voxa:blocked", []) : []);
  const [myBlocks, setMyBlocks] = useState<string[]>(() => load("voxa:myblocks", []));
  const [dbUid, setDbUid] = useState<string | null>(null);
  const [needsProfile, setNeedsProfile] = useState(false);
  const [connState, setConnState] = useState<"syncing" | "ready" | "error">(isDemo ? "ready" : "syncing");
  // Voice-engine epoch (1.8.0): Offline Mode takes over the shared
  // TX pool / RX engine while it is open (startRxEngine replaces
  // the running engine by design). Bumping the epoch when Offline
  // Mode closes re-runs the effects below so Online Mode's engines
  // come back exactly as they were.
  const [engineEpoch, setEngineEpoch] = useState(0);
  const [incomingPoke, setIncomingPoke] = useState<IncomingPoke | null>(null);
  const [rxTalk, setRxTalk] = useState<RxTalk | null>(null);
  const [rxAudioBlocked, setRxAudioBlocked] = useState(false);
  const syncingRef = useRef(false);
  const friendsRef = useRef<Friend[]>([]);
  useEffect(() => { friendsRef.current = friends; }, [friends]);
  const userRef = useRef<AppUser | null>(null);
  useEffect(() => { userRef.current = user; }, [user]);
  const lastSyncRef = useRef(0);

  useEffect(() => { save("voxa:user", user); }, [user]);
  useEffect(() => { if (isDemo) save("voxa:friends", friends); }, [friends]);
  useEffect(() => { if (isDemo) save("voxa:requests", requests); }, [requests]);
  useEffect(() => { if (isDemo) save("voxa:blocked", blocked); }, [blocked]);
  useEffect(() => { save("voxa:myblocks", myBlocks); }, [myBlocks]);

  /** Pull profile + friendships from Supabase and reconcile local state. */
  const syncFromDb = useCallback(async (currentUser: AppUser) => {
    if (syncingRef.current) return;
    syncingRef.current = true;
    try {
      const uid = await db.authUid();
      if (!uid) {
        // No confirmed user. Only treat this as signed-out when there is no
        // local session at all — a session that exists but can't be verified
        // right now (e.g. offline) keeps the user signed in and retries later.
        const { data: sess } = await supabase!.auth.getSession().catch(() => ({ data: { session: null } }));
        if (sess.session) { setConnState("error"); return; }
        // Session is gone (expired/revoked) but a stale local user remains:
        // sign out locally so the Guard routes to /login instead of
        // stranding the user on a dead Home.
        setDbUid(null); setUser(null); setFriends([]); setRequests([]); setOutgoing([]); setBlocked([]);
        return;
      }
      setDbUid(uid);
      const { profile: prof, created } = await db.bootstrapProfile(uid, currentUser.name);
      if (created) setNeedsProfile(true);
      setUser(u => u ? { ...u, id: uid, name: prof.display_name, pin: prof.pin, status: prof.status, photo: prof.photo_url ?? undefined } : u);
      setConnState("ready");
      const rows = await db.fetchFriendships(uid);
      const others = [...new Set(rows.map(r => r.requester_id === uid ? r.addressee_id : r.requester_id))];
      const profs = await db.fetchProfiles(others);
      const byId = new Map(profs.map(x => [x.id, x]));
      const toFriend = (r: db.DbFriendship): Friend => {
        const oid = r.requester_id === uid ? r.addressee_id : r.requester_id;
        const pr = byId.get(oid);
        // Presence: a friend is online only while their heartbeat is
        // fresh (< 75 s; the app beats every 30 s). A null last_seen
        // means their build predates v7 — keep the legacy behaviour
        // rather than wrongly showing them offline.
        const online = pr?.last_seen ? (Date.now() - new Date(pr.last_seen).getTime() < 75_000) : true;
        return { id: oid, name: pr?.display_name ?? "Friend", photo: pr?.photo_url ?? undefined, status: pr?.status ?? "online", muted: r.requester_id === uid ? r.muted_by_requester : r.muted_by_addressee, online };
      };
      const nextFriends = rows.filter(r => r.status === "accepted").map(toFriend);
      const nextRequests = rows.filter(r => r.status === "pending" && r.addressee_id === uid).map(toFriend);
      const nextOutgoing = rows.filter(r => r.status === "pending" && r.requester_id === uid).map(toFriend);
      setFriends(nextFriends);
      setRequests(nextRequests);
      setOutgoing(nextOutgoing);
      // Cache the circle so the next app open paints Home instantly
      // instead of waiting on the network (sync then refreshes it).
      save("voxa:cache:circle", { uid, friends: nextFriends, requests: nextRequests, outgoing: nextOutgoing });
      const mine = load<string[]>("voxa:myblocks", []);
      setBlocked(rows.filter(r => r.status === "blocked" && (r.blocked_by ? r.blocked_by === uid : mine.includes(r.requester_id === uid ? r.addressee_id : r.requester_id))).map(toFriend));
      lastSyncRef.current = Date.now();
    } catch { setConnState("error"); /* keep last known state; next focus retries */ } finally { syncingRef.current = false; }
  }, []);

  // Bootstrap sync on sign-in, then refresh when the app returns to the
  // foreground so new requests/friends appear without a relaunch.
  useEffect(() => {
    if (isDemo || !user) return;
    // Instant paint: hydrate the circle from the last sync's cache when
    // it belongs to this account; the sync below then refreshes it.
    const cache = load<{ uid: string; friends: Friend[]; requests: Friend[]; outgoing: Friend[] } | null>("voxa:cache:circle", null);
    if (cache && cache.uid === user.id) { setFriends(cache.friends); setRequests(cache.requests); setOutgoing(cache.outgoing); }
    void syncFromDb(user);
    // Presence heartbeat: stamp last_seen now, every 30 s while the app
    // is in the foreground, and whenever it returns to the foreground —
    // this is what makes "Online" mean actually-online (v7).
    void db.touchPresence(user.id);
    const beat = window.setInterval(() => { if (document.visibilityState === "visible") void db.touchPresence(user.id); }, 30_000);
    const onBeat = () => { if (document.visibilityState === "visible") void db.touchPresence(user.id); };
    document.addEventListener("visibilitychange", onBeat);
    const onFocus = () => { if (Date.now() - lastSyncRef.current > 5_000) void syncFromDb(user); };
    const onVis = () => { if (document.visibilityState === "visible") onFocus(); };
    window.addEventListener("focus", onFocus);
    document.addEventListener("visibilitychange", onVis);
    // Safety-net polling while the app is in the foreground: even if the
    // Realtime channel is unavailable on the project, a waiting request or
    // a fresh accept shows up within ~20 seconds without any restart.
    const iv = window.setInterval(() => {
      if (document.visibilityState === "visible" && Date.now() - lastSyncRef.current > 15_000) {
        const u = userRef.current; if (u) void syncFromDb(u);
      }
    }, 20_000);
    return () => { window.removeEventListener("focus", onFocus); document.removeEventListener("visibilitychange", onVis); document.removeEventListener("visibilitychange", onBeat); window.clearInterval(iv); window.clearInterval(beat); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user?.email]);

  // Live updates: a Realtime subscription on my friendships and on
  // profiles. This is what makes a friend request appear on the other
  // phone within a second or two (and an accept update the sender's
  // circle) while the app is open — previously the ONLY refresh triggers
  // were app launch and refocus, so a request that arrived while the
  // receiver was already in the app simply never appeared.
  useEffect(() => {
    if (isDemo || !supabase || !dbUid) return;
    let cancelled = false;
    let debounce: number | undefined;
    const kick = () => {
      window.clearTimeout(debounce);
      debounce = window.setTimeout(() => { const u = userRef.current; if (u && !cancelled) void syncFromDb(u); }, 350);
    };
    const sb = supabase;
    const ch = sb.channel(`voxa-sync-${dbUid}`)
      .on("postgres_changes", { event: "*", schema: "public", table: "friendships" }, kick)
      .on("postgres_changes", { event: "*", schema: "public", table: "profiles" }, kick)
      .subscribe();
    return () => { cancelled = true; window.clearTimeout(debounce); void sb.removeChannel(ch); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dbUid]);

  // Reconcile local auth state with the real Supabase session: a valid
  // session with no local user restores the user (profile sync then fills
  // in name/PIN); a SIGNED_OUT event clears the local user immediately.
  useEffect(() => {
    if (isDemo || !supabase) return;
    let live = true;
    void supabase.auth.getSession().then(({ data }) => {
      if (!live || !data.session) return;
      setUser(prev => prev ?? { id: data.session!.user.id, email: data.session!.user.email ?? "", name: (data.session!.user.user_metadata?.display_name as string | undefined) || (data.session!.user.email ?? "").split("@")[0] || "Friend", pin: generatePin(), status: "online" });
    }).catch(() => {});
    const { data: sub } = supabase.auth.onAuthStateChange((event) => {
      if (event === "SIGNED_OUT") { setDbUid(null); setUser(null); setFriends([]); setRequests([]); setOutgoing([]); setBlocked([]); }
    });
    return () => { live = false; sub.subscription.unsubscribe(); };
  }, []);

  // Incoming pokes arrive over the shared signaling socket while the app is open.
  // The socket authenticates with the Supabase token itself, so it does not
  // wait for the profile sync (dbUid) — a slow/failed sync must not mute pokes.
  useEffect(() => {
    if (isDemo || !user) return;
    warmUp();
    void ensureSocket(user.id).catch(() => {});
    const onBackendChanged = () => { void ensureSocket(user.id).catch(() => {}); };
    window.addEventListener("voxa:backend-changed", onBackendChanged);
    const off = onSignal((m) => {
      if (m.type !== "poke" || !m.from) return;
      const variant = (m.variant ?? "hey") as PokeVariant;
      const label = POKE_LABELS[variant] ?? POKE_LABELS.hey;
      if (!notifPokes()) return;
      const f = friendsRef.current.find(x => x.id === m.from);
      setIncomingPoke({ fromId: m.from, fromName: f?.name ?? "A friend", label, at: Date.now() });
      if ("vibrate" in navigator) navigator.vibrate([18, 40, 18]);
    });
    return () => { window.removeEventListener("voxa:backend-changed", onBackendChanged); off(); };
  }, [user?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!incomingPoke) return;
    const t = setTimeout(() => setIncomingPoke(p => (p && p.at === incomingPoke.at ? null : p)), 4200);
    return () => clearTimeout(t);
  }, [incomingPoke]);

  // Incoming-voice engine (1.3.4): runs at app level while signed in, so
  // a friend's talk is answered and heard on ANY screen — not only when
  // the receiver happens to be sitting on that friend's Talk screen.
  useEffect(() => {
    if (isDemo || !user) return;
    const stop = startRxEngine({
      myId: user.id,
      isFriend: (id) => friendsRef.current.some(f => f.id === id),
      nameOf: (id) => friendsRef.current.find(f => f.id === id)?.name ?? "A friend",
      onTalk: (t) => setRxTalk(t),
      onBlocked: (b) => setRxAudioBlocked(b),
    });
    return () => { stop(); setRxTalk(null); setRxAudioBlocked(false); };
  }, [user?.id, engineEpoch]); // eslint-disable-line react-hooks/exhaustive-deps

  // Warm transmit pool (1.4.0): keep a ready connection for every
  // online friend so a press sends audio at once. Starts with the
  // session; the peer set follows presence as friends sync.
  useEffect(() => {
    if (isDemo || !user) return;
    startTxPool(user.id);
    return () => { stopTxPool(); };
  }, [user?.id, engineEpoch]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (isDemo || !user) return;
    syncPoolPeers(friends.filter(f => f.online).map(f => f.id));
  }, [friends, user?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  // Listening foreground service (1.5.0, FLAG-GATED in 1.5.1):
  // background auto-play shipped as a regression risk, so it now
  // runs ONLY when the server flag VOXA_AUTO_LISTEN=true AND the
  // user's own "Keep listening" setting is on. Default (flag off):
  // the safe 1.4 behaviour — a talk to a backgrounded phone arrives
  // as a notification, one tap opens that friend's talk screen and
  // connects immediately. The flag is fetched at sign-in; until the
  // server answers, auto-listen stays OFF.
  useEffect(() => {
    if (isDemo || !user) return;
    void fetchFlags();
    let handle: { remove: () => Promise<void> } | undefined;
    void CapApp.addListener("appStateChange", ({ isActive }) => {
      if (!isActive && keepListening() && autoListenEnabled()) void audioRoute.startListening();
      else if (isActive) void audioRoute.stopListening();
    }).then((h) => { handle = h; }).catch(() => {});
    return () => { void handle?.remove().catch(() => {}); void audioRoute.stopListening(); };
  }, [user?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  const value = useMemo<Ctx>(() => ({
    user, friends, requests, outgoing, blocked, incomingPoke, rxTalk, rxAudioBlocked, resumeRxAudio: () => { resumeRxAudio(); setRxAudioBlocked(false); }, needsProfile, connState,
    restartVoiceEngines: () => setEngineEpoch((e) => e + 1),
    register: (email, name) => {
      const accounts = load<string[]>("voxa:accounts", []);
      if (!accounts.includes(email)) save("voxa:accounts", [...accounts, email]);
      setUser({ id: crypto.randomUUID(), email, name: name || email.split("@")[0] || "Friend", pin: generatePin(), status: "online" });
    },
    login: (email, name) => {
      // Production: a successful Supabase sign-in IS the login (works across
      // devices). The local accounts list only gates the offline demo.
      if (isDemo) {
        const accounts = load<string[]>("voxa:accounts", []);
        if (!accounts.includes(email)) return "No account for that email yet — sign up first, it takes a few seconds.";
      }
      const prev = load<AppUser | null>("voxa:user", null);
      setUser({ id: prev?.email === email ? prev.id : crypto.randomUUID(), email, name: name || (prev?.email === email ? prev.name : undefined) || email.split("@")[0] || "Friend", pin: prev?.email === email ? prev.pin : generatePin(), status: "online" });
      return null;
    },
    logout: () => {
      if (!isDemo) void db.signOutUser();
      closeSocket();
      setDbUid(null);
      setUser(null);
      if (!isDemo) { setFriends([]); setRequests([]); setOutgoing([]); setBlocked([]); }
    },
    setStatus: (s) => { setUser(u => u ? { ...u, status: s } : u); if (dbUid) void db.setMyStatus(dbUid, s).catch(() => {}); },
    rotatePin: async () => {
      if (!isDemo && !dbUid) return false;
      if (dbUid) {
        try { const pin = await db.rotateMyPin(dbUid); setUser(u => u ? { ...u, pin } : u); return true; } catch { return false; }
      }
      setUser(u => u ? { ...u, pin: generatePin() } : u);
      return true;
    },
    updateProfile: (p) => {
      if (p.name !== undefined) setNeedsProfile(false);
      setUser(u => u ? { ...u, ...p } : u);
      if (dbUid) {
        const patch: { display_name?: string; photo_url?: string | null } = {};
        if (p.name !== undefined) patch.display_name = p.name;
        if ("photo" in p) patch.photo_url = p.photo ?? null;
        if (Object.keys(patch).length) void db.updateMyProfile(dbUid, patch).catch(() => {});
      }
    },
    addByPin: async (pin, onRetrying) => {
      const clean = pin.trim().toUpperCase();
      if (!isValidPin(clean)) return { ok: false, msg: "That PIN isn't valid — 8 characters, letters and numbers only (no O, 0, I, 1 or L). Check it and try again." };
      if (user && clean === user.pin) return { ok: false, msg: "That's your own PIN — share it with a friend instead of adding yourself." };
      if (!isDemo) {
        if (!dbUid) return { ok: false, msg: "Your account isn't connected yet. If you just signed up, confirm your email and log in again — your PIN goes live once you're signed in." };
        // The db layer returns a typed outcome for every possibility, so
        // each situation gets its own honest message — never one generic
        // "check your connection" for everything.
        const out = await db.requestByPin(dbUid, clean, () => onRetrying?.());
        switch (out.kind) {
          case "sent": {
            // Refresh from the database so the Sent list carries the real
            // request (and the receiver's phone gets it via Realtime).
            const u = userRef.current; if (u) void syncFromDb(u);
            return { ok: true, msg: `Request sent to ${out.name}. They'll see it under Requests — and they'll appear in your circle the moment they accept.`, name: out.name, photo: out.photo };
          }
          case "not_found": return { ok: false, msg: "That PIN doesn't match anyone. Double-check the 8 characters and try again — PINs never use O, 0, I, 1 or L." };
          case "self": return { ok: false, msg: "That's your own PIN — share it with a friend instead of adding yourself." };
          case "already_friends": return { ok: false, msg: `You're already friends with ${out.name} — they're in your circle.` };
          case "already_sent": return { ok: false, msg: `Your request to ${out.name} is already out there — it stays live until they accept or ignore it.` };
          case "incoming": return { ok: false, msg: `${out.name} already sent YOU a request — open Requests to accept it.` };
          case "blocked": return { ok: false, msg: "That connection is blocked, so a request can't be sent. Unblock them in Settings first if that was a mistake." };
          case "failed":
            if (out.reason === "offline") return { ok: false, msg: "No internet — check your connection and try again." };
            if (out.reason === "auth") return { ok: false, msg: "Your session expired. Log out and back in, then try again." };
            return { ok: false, msg: "The server took too long to answer. Give it a few seconds and try again." };
        }
      }
      if (friends.some(f => f.id === clean)) return { ok: false, msg: "You already added that PIN." };
      // DEMO SIMULATION ONLY: the "friend" accepts after ~6s so the demo loop
      // can be seen end to end; in production the request waits in the other
      // person's Requests screen.
      const nf: Friend = { id: clean, name: "New friend", status: "online", muted: false, online: true };
      setTimeout(() => { setFriends(fs => fs.some(f => f.id === clean) ? fs : [...fs, nf]); }, 6000);
      return { ok: true, msg: "Request sent. If that PIN matches, they'll see it under Requests — you'll see them here once they accept." };
    },
    accept: (id) => {
      const r = requests.find(x => x.id === id);
      if (r) { setFriends(f => [...f, r]); setRequests(rs => rs.filter(x => x.id !== id)); }
      if (dbUid) void db.acceptFriend(dbUid, id).then(() => { void reportSocialPush(id, "accepted"); }).catch(() => { // revert on failure
        if (r) { setFriends(f => f.filter(x => x.id !== id)); setRequests(rs => rs.some(x => x.id === id) ? rs : [r, ...rs]); }
      });
    },
    ignore: (id) => {
      const r = requests.find(x => x.id === id);
      setRequests(rs => rs.filter(x => x.id !== id));
      if (dbUid) void db.ignoreFriend(dbUid, id).catch(() => { if (r) setRequests(rs => rs.some(x => x.id === id) ? rs : [r, ...rs]); });
    },
    toggleMute: (id) => {
      const f = friends.find(x => x.id === id);
      setFriends(fs => fs.map(x => x.id === id ? { ...x, muted: !x.muted } : x));
      if (dbUid && f) void db.setMuted(dbUid, id, !f.muted).catch(() => setFriends(fs => fs.map(x => x.id === id ? { ...x, muted: f.muted } : x)));
    },
    block: (id) => {
      const f = friends.find(x => x.id === id) ?? requests.find(x => x.id === id);
      if (f) { setBlocked(b => [...b, f]); setFriends(fs => fs.filter(x => x.id !== id)); setRequests(rs => rs.filter(x => x.id !== id)); }
      setMyBlocks(mb => mb.includes(id) ? mb : [...mb, id]);
      if (dbUid) void db.blockFriend(dbUid, id).catch(() => {});
    },
    unblock: (id) => {
      setBlocked(b => b.filter(x => x.id !== id));
      setMyBlocks(mb => mb.filter(x => x !== id));
      if (dbUid) void db.unblockFriend(dbUid, id).catch(() => {});
    },
    poke: async (id, v) => {
      const now = Date.now();
      const last = pokeLast.get(id) ?? 0;
      if (now - last < 10_000) return "Poke sent recently — give them a moment.";
      // Production: the poke actually travels over the signaling socket; the
      // server relays it only between accepted friends who aren't on DND.
      // Only claim success once the socket has accepted it; a failed send
      // does not consume the cooldown, so the user can retry immediately.
      if (!isDemo && user) {
        try { await sendSignal(user.id, { to: id, type: "poke", variant: v }); }
        catch { return "Couldn't send that poke — check your connection and try again."; }
      }
      pokeLast.set(id, now);
      return `Poke sent — "${POKE_LABELS[v]}"`;
    },
    deleteAccount: async () => {
      // The server-side delete must actually succeed before the UI claims
      // the account is gone; on failure nothing local is touched.
      if (!isDemo) { try { await db.deleteMyAccount(); } catch { return false; } }
      closeSocket();
      // Remove account data only — device-level settings (backend override,
      // permission primer, notification prefs) belong to the phone, not the
      // account, and survive for the next account on this device.
      try {
        for (const k of ["voxa:user", "voxa:accounts", "voxa:friends", "voxa:requests", "voxa:blocked", "voxa:myblocks"]) localStorage.removeItem(k);
      } catch { /* ignore */ }
      setDbUid(null); setUser(null); setFriends([]); setRequests([]); setOutgoing([]); setBlocked([]);
      return true;
    },
  }), [user, friends, requests, outgoing, blocked, dbUid, incomingPoke, rxTalk, rxAudioBlocked, needsProfile, connState]);
  return <C.Provider value={value}>{children}</C.Provider>;
}
export function useApp() { const v = useContext(C); if (!v) throw new Error("useApp outside provider"); return v; }
