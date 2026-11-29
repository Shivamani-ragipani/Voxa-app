import { createServer } from "node:http";
import { WebSocketServer, WebSocket } from "ws";
import { createApp } from "./app.js";
import { logger } from "./lib/logger.js";
import { store } from "./lib/store.js";
import { verifyToken } from "./middleware/auth.js";
import { canTalk, canPoke, PROTOCOL_VERSION, type Friendship, type UserStatus } from "@voxa/shared";
import { SERVER_VERSION } from "./version.js";
import { pushPokeToUser, pushTalkToUser, pushSocialToUser } from "./lib/fcm.js";
import { setNotifPrefs, type NotifPrefs } from "./lib/notifPrefs.js";
import { ServerTalkSessions } from "./lib/serverTalkSessions.js";
const app = createApp();
const server = createServer(app);
const wss = new WebSocketServer({ server, path: "/signal", maxPayload: 64 * 1024 });
const peers = new Map<string, WebSocket>();
const talkPushAt = new Map<string, number>();
/** On disconnect, notify the user's accepted friends (server→client
 *  "peer-offline") so stuck talk states clear at once. One PostgREST
 *  query per disconnect — a rare event, kept off the hot path. */
async function broadcastPeerStatus(userId: string, kind: "peer-offline" | "peer-online"): Promise<void> {
  try {
    const supaUrl = process.env.SUPABASE_URL; const svc = process.env.SUPABASE_SERVICE_ROLE_KEY;
    if (!supaUrl || !svc) {
      // In-memory mode (dev/tests): same behaviour from the local store.
      for (const friendId of store.friendIdsOf(userId)) {
        const sock = peers.get(friendId);
        if (sock && sock.readyState === WebSocket.OPEN) sock.send(JSON.stringify({ type: kind, from: userId }));
      }
      return;
    }
    const h: Record<string, string> = svc.startsWith("sb_secret_") || svc.startsWith("sb_publishable_")
      ? { apikey: svc }
      : { apikey: svc, Authorization: `Bearer ${svc}` };
    const e = encodeURIComponent(userId);
    const r = await fetch(`${supaUrl}/rest/v1/friendships?or=(requester_id.eq.${e},addressee_id.eq.${e})&status=eq.accepted&select=requester_id,addressee_id`, { headers: h, signal: AbortSignal.timeout(3_000) });
    if (!r.ok) return;
    const rows = (await r.json()) as { requester_id: string; addressee_id: string }[];
    for (const row of rows) {
      const friendId = row.requester_id === userId ? row.addressee_id : row.requester_id;
      const sock = peers.get(friendId);
      if (sock && sock.readyState === WebSocket.OPEN) sock.send(JSON.stringify({ type: kind, from: userId }));
    }
  } catch { /* best-effort */ }
}
const broadcastPeerOffline = (userId: string) => broadcastPeerStatus(userId, "peer-offline");
const broadcastPeerOnline = (userId: string) => broadcastPeerStatus(userId, "peer-online");
const ALLOWED = new Set(["offer","answer","ice","poke","talk-start","talk-ping","talk-end","ring-stop"]);
interface PairInfo { friendship: Friendship | null; targetStatus: UserStatus; targetMutedSender: boolean; }
const pairCache = new Map<string, { info: PairInfo; at: number }>();
async function lookupPair(a: string, b: string, supaUrl: string, svc: string): Promise<{ info: PairInfo; ok: boolean }> {
  // One attempt at the pair's real state. `ok` is false when the lookup
  // itself failed (network, timeout, non-2xx) — as opposed to succeeding
  // and finding "not friends", which is a legitimate ok:true answer.
  try {
    // Header shape matters by key generation: a legacy service-role JWT
    // must travel as the Bearer token (PostgREST takes the role from
    // it), but an sb_secret_ key is NOT a JWT — mirroring it into
    // Authorization makes PostgREST try (and fail) to parse it as one
    // and reject the whole request with 401. Send sb_secret_ keys in
    // the apikey header only.
    const h: Record<string, string> = svc.startsWith("sb_secret_") || svc.startsWith("sb_publishable_")
      ? { apikey: svc }
      : { apikey: svc, Authorization: `Bearer ${svc}` };
    const ea = encodeURIComponent(a); const eb = encodeURIComponent(b);
    const fq = `${supaUrl}/rest/v1/friendships?or=(and(requester_id.eq.${ea},addressee_id.eq.${eb}),and(requester_id.eq.${eb},addressee_id.eq.${ea}))&select=*&limit=1`;
    const fr = await fetch(fq, { headers: h, signal: AbortSignal.timeout(3_000) });
    if (!fr.ok) { logger.warn({ status: fr.status, pair: `${a.slice(0, 8)}…${b.slice(0, 8)}` }, "pair lookup failed (friendships query) — check SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY on the server"); return { info: { friendship: null, targetStatus: "dnd", targetMutedSender: false }, ok: false }; }
    const frows = (await fr.json()) as Friendship[];
    const f = frows[0] ?? null;
    let targetStatus: UserStatus = "dnd";
    const pr = await fetch(`${supaUrl}/rest/v1/profiles?id=eq.${eb}&select=status`, { headers: h, signal: AbortSignal.timeout(3_000) });
    if (pr.ok) { const prows = (await pr.json()) as { status: UserStatus }[]; if (prows[0]) targetStatus = prows[0].status; }
    const targetMutedSender = f ? (f.requester_id === b ? f.muted_by_requester : f.muted_by_addressee) : false;
    return { info: { friendship: f, targetStatus, targetMutedSender }, ok: true };
  } catch (e) {
    logger.warn({ err: String(e) }, "pair lookup threw (network/timeout reaching Supabase from the server)");
    return { info: { friendship: null, targetStatus: "dnd", targetMutedSender: false }, ok: false };
  }
}
interface PairResult { info: PairInfo; cacheHit: boolean; ms: number; }
async function fetchPair(a: string, b: string): Promise<PairResult> {
  const key = [a, b].sort().join(":");
  // 30 s success cache (was 5 s): during a talk, a pair exchanges
  // dozens of messages (offer, ICE, heartbeats every 2 s) and each
  // uncached check costs two Supabase round trips. Friendship state
  // changes rarely; a block/mute lands within 30 s at worst.
  const hit = pairCache.get(key); if (hit && Date.now() - hit.at < 30_000) return { info: hit.info, cacheHit: true, ms: 0 };
  const t0 = Date.now();
  const supaUrl = process.env.SUPABASE_URL; const svc = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (supaUrl && svc) {
    // A failed lookup must never poison the cache: the old code cached
    // the fail-closed "not friends / dnd" result for 5 s, so one slow
    // Supabase response (e.g. just after the server woke) silently ate
    // the offer, the answer, or the ICE that followed it — and a lost
    // answer is never resent, leaving the caller on "Connecting…".
    // Now: retry once after a short pause, cache only real answers,
    // and still fail closed (drop the message) if both attempts fail.
    let r = await lookupPair(a, b, supaUrl, svc);
    if (!r.ok) { await new Promise((res) => setTimeout(res, 350)); r = await lookupPair(a, b, supaUrl, svc); }
    if (r.ok) pairCache.set(key, { info: r.info, at: Date.now() });
    return { info: r.info, cacheHit: false, ms: Date.now() - t0 };
  }
  const f = store.getFriendship(a, b);
  const t = store.getProfile(b);
  const info: PairInfo = { friendship: (f as Friendship | undefined) ?? null, targetStatus: t?.status ?? "dnd", targetMutedSender: false };
  pairCache.set(key, { info, at: Date.now() });
  return { info, cacheHit: false, ms: Date.now() - t0 };
}
async function relayAllowed(a: string, b: string, type: string): Promise<{ ok: boolean; reason: string; cacheHit: boolean; ms: number }> {
  const { info, cacheHit, ms } = await fetchPair(a, b);
  if (type === "talk-end" || type === "ring-stop") return info.friendship?.status === "accepted" ? { ok: true, reason: "ok", cacheHit, ms } : { ok: false, reason: "not_friends", cacheHit, ms };
  const r = type === "poke"
    ? canPoke({ friendship: info.friendship, targetStatus: info.targetStatus })
    : canTalk({ friendship: info.friendship, targetStatus: info.targetStatus, muted: info.targetMutedSender });
  return { ok: r.ok, reason: r.reason ?? "ok", cacheHit, ms };
}
wss.on("connection", async (ws, req) => {
  const url = new URL(req.url ?? "", "http://localhost");
  let userId = url.searchParams.get("userId");
  const token = url.searchParams.get("token");
  if (token) userId = await verifyToken(token);
  else if (process.env.NODE_ENV === "production") userId = null;
  if (!userId) { ws.close(4001, "Unauthorized"); return; }
  // One live socket per user: a reconnect replaces (and closes) the old one
  // instead of leaving a stale peer registered.
  const previous = peers.get(userId);
  if (previous && previous !== ws) { try { previous.close(4002, "Replaced by a newer connection"); } catch { /* already gone */ } }
  peers.set(userId, ws);
  logger.info({ userId }, "signal connected");
  // Bug B fix (1.6.0): a (re)connecting user is announced to their
  // friends (peer-online) so warm pool connections TO them get
  // rebuilt at once — previously only disconnects were announced,
  // and a reopened app left its friends' connections pointing at a
  // dead receiver until a slow ICE timeout noticed. The connecting
  // user also gets LATE JOIN: any live talk session addressed to
  // them right now is announced (talk-live) so they join it instead
  // of missing it.
  void broadcastPeerOnline(userId);
  // Late-join announcements are deferred ~600 ms: ws.send() during
  // the connection event can be silently dropped by some ws stacks
  // before the socket's send machinery settles (proven in the chaos
  // harness: the same send inside setTimeout always lands). A talk
  // session lives for seconds, so 600 ms costs nothing.
  const lateJoin = setTimeout(() => {
    if (ws.readyState !== WebSocket.OPEN) return;
    for (const s of serverSessions.forUser(userId)) {
      try { ws.send(JSON.stringify({ type: "talk-live", from: s.from, sess: s.id, ts: Date.now(), startedAt: s.startedAt })); } catch { /* gone */ }
    }
  }, 600);
  lateJoin.unref?.();
  ws.on("close", () => clearTimeout(lateJoin));
  // Socket keepalive: ping every 25 s; a socket that misses a pong
  // cycle is terminated so its close handler runs the cleanup
  // (peer-offline + session drop) instead of lingering as a ghost.
  let alive = true;
  ws.on("pong", () => { alive = true; });
  const ka = setInterval(() => {
    if (!alive) { try { ws.terminate(); } catch { /* noop */ } return; }
    alive = false;
    try { ws.ping(); } catch { /* noop */ }
  }, 25_000);
  ws.on("close", () => clearInterval(ka));
  let msgCount = 0; let windowStart = Date.now();
  ws.on("message", async (raw) => {
    const now = Date.now();
    if (now - windowStart > 10_000) { windowStart = now; msgCount = 0; }
    if (++msgCount > 200) { ws.close(4008, "Rate limited"); return; }
    try {
      const msg = JSON.parse(raw.toString()) as { to?: string; type?: string; prefs?: Partial<NotifPrefs>; sess?: string; appVersion?: string; protocol?: number };
      // Version handshake (1.7.0, Step 0): the app announces its
      // version + signaling protocol; the server answers with its
      // own and an explicit compatibility flag. A new app against an
      // old deployed server (peer-online/wake semantics missing) —
      // or the reverse — produced EXACTLY the "Retry forever" and
      // "only a notification arrives" symptoms, and until now
      // nothing anywhere surfaced it. Mismatch is logged loudly and
      // shown in the app's debug panel; it is never fatal, because
      // every message generation stays backward compatible.
      if (msg.type === "hello") {
        const compatible = msg.protocol === PROTOCOL_VERSION;
        if (!compatible) logger.warn({ userId, appVersion: msg.appVersion ?? "?", appProtocol: msg.protocol ?? null, serverVersion: SERVER_VERSION, serverProtocol: PROTOCOL_VERSION }, "VERSION MISMATCH: app and server are from different releases — deploy the matching side");
        else logger.info({ userId, appVersion: msg.appVersion ?? "?", protocol: msg.protocol }, "version handshake ok");
        try { ws.send(JSON.stringify({ type: "welcome", serverVersion: SERVER_VERSION, protocol: PROTOCOL_VERSION, compatible })); } catch { /* gone */ }
        return;
      }
      // Client→server control message (not relayed): notification
      // preferences the push senders must honour.
      if (msg.type === "notif-prefs") { if (msg.prefs) setNotifPrefs(userId, msg.prefs); return; }
      if (!msg.to || !msg.type || !ALLOWED.has(msg.type)) return;
      // In Supabase mode the target id is interpolated into a PostgREST
      // filter executed with the service-role key: it must be a plain UUID,
      // never arbitrary filter syntax.
      if (process.env.SUPABASE_URL && process.env.SUPABASE_SERVICE_ROLE_KEY && !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(msg.to)) return;
      // Relay only what the pair's real state allows: accepted friends,
      // target not on DND, target hasn't muted the sender; pokes use canPoke.
      // Every decision is logged: a silent drop here was invisible for
      // weeks and looked exactly like an app bug on the phones.
      const decision = await relayAllowed(userId, msg.to, msg.type);
      const pairMeta = decision.cacheHit ? { pairCache: "hit" } : { pairCache: "miss", pairMs: decision.ms };
      if (!decision.ok) { logger.info({ from: userId, to: msg.to, type: msg.type, delivered: false, reason: decision.reason, ...pairMeta }, "signal dropped"); return; }
      // Server-owned talk sessions (1.5.1): the server opens the
      // session on talk-start, refreshes it ONLY on talk-ping
      // heartbeats, and closes it on talk-end — stamping its own
      // timestamp on relayed talk messages so receivers can judge
      // freshness. Expiry/disconnect are enforced by the sweeper
      // and the close handler below (talk-expired broadcasts).
      if (msg.type === "talk-start") serverSessions.start(userId, msg.to, msg.sess ?? "", Date.now());
      else if (msg.type === "talk-ping") serverSessions.ping(userId, msg.to, msg.sess, Date.now());
      else if (msg.type === "talk-end") serverSessions.end(userId, msg.to, msg.sess);
      const target = peers.get(msg.to);
      if (target && target.readyState === WebSocket.OPEN) { target.send(JSON.stringify({ ...msg, from: userId, ts: Date.now() })); logger.info({ from: userId, to: msg.to, type: msg.type, sess: msg.sess ?? null, delivered: true, ...pairMeta }, "signal relayed"); }
      else logger.info({ from: userId, to: msg.to, type: msg.type, delivered: false, reason: "target_offline", ...pairMeta }, "signal dropped");
      // A poke must also reach a phone whose app is backgrounded or
      // closed — that's what FCM push is for (no-op until configured).
      if (msg.type === "poke") void pushPokeToUser(userId, msg.to, (msg as { variant?: string }).variant);
      // A talk aimed at a phone with no live socket gets an FCM wake:
      // the notification brings the user into the app, whose engines
      // then connect within a couple of seconds. Rate-limited per
      // pair so repeated presses can't spam it.
      if (msg.type === "talk-start" && (!target || target.readyState !== WebSocket.OPEN)) {
        const k = `${userId}:${msg.to}`;
        const last = talkPushAt.get(k) ?? 0;
        if (Date.now() - last > 30_000) {
          talkPushAt.set(k, Date.now());
          // The sender gets an honest delivery receipt (talk-wake):
          // "sent" = a data-only wake push is on its way to their
          // phone; anything else says why no wake could be sent.
          void pushTalkToUser(userId, msg.to, msg.sess).then((status) => {
            try { ws.send(JSON.stringify({ type: "talk-wake", to: msg.to, sess: msg.sess ?? null, status })); } catch { /* gone */ }
          });
        }
      }
    } catch { /* ignore malformed */ }
  });
  ws.on("close", () => {
    if (peers.get(userId) === ws) {
      peers.delete(userId);
      // Any talk session involving this user dies with their socket:
      // tell the other party explicitly (talk-expired) so their UI
      // clears now, not at some local timeout.
      for (const s of serverSessions.dropUser(userId)) {
        const other = s.from === userId ? s.to : s.from;
        const sock = peers.get(other);
        if (sock && sock.readyState === WebSocket.OPEN) { try { sock.send(JSON.stringify({ type: "talk-expired", from: userId, sess: s.id, ts: Date.now() })); } catch { /* gone */ } }
        logger.info({ sess: s.id, from: s.from, to: s.to, reason: "peer_disconnected" }, "talk session expired");
      }
      // Tell their friends immediately: receivers clear any "X is
      // talking" state and senders stop expecting an answer, instead
      // of waiting for heartbeat timeouts. Fire-and-forget.
      void broadcastPeerOffline(userId);
    }
    logger.info({ userId }, "signal disconnected");
  });
});
// Social pushes (1.5.0): friend requests and acceptances are created
// client→Supabase, so the acting client reports them here. The push is
// sent only when the pair state proves the claim (a pending request
// FROM the caller, or an accepted friendship the caller just joined)
// and the recipient has no live socket — in-app users see it live.
app.post("/api/social-push", async (req, res) => {
  try {
    const auth = req.header("authorization") ?? "";
    const token = auth.startsWith("Bearer ") ? auth.slice(7) : "";
    const me = token ? await verifyToken(token) : null;
    const { to, kind } = (req.body ?? {}) as { to?: string; kind?: string };
    if (!me || !to || (kind !== "request" && kind !== "accepted")) { res.status(400).json({ error: "bad request" }); return; }
    if (process.env.SUPABASE_URL && process.env.SUPABASE_SERVICE_ROLE_KEY && !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(to)) { res.status(400).json({ error: "bad target" }); return; }
    const target = peers.get(to);
    if (target && target.readyState === WebSocket.OPEN) { res.json({ sent: false, reason: "recipient_online" }); return; }
    const { info } = await fetchPair(me, to);
    const f = info.friendship;
    const legit = !!f && (kind === "request"
      ? f.status === "pending" && f.requester_id === me
      : f.status === "accepted" && f.addressee_id === me);
    if (!legit) { res.status(403).json({ error: "pair state does not match" }); return; }
    void pushSocialToUser(me, to, kind);
    res.json({ sent: true });
  } catch { res.status(500).json({ error: "social push failed" }); }
});
// Server talk-session registry (1.5.1) + its heartbeat sweeper:
// every second, sessions whose sender stopped pinging are declared
// dead and the receiver is told (talk-expired). This is the
// server-side guarantee behind "the state can never stick".
// NOTE: declared at module level AFTER wss handlers reference it —
// safe because handlers only run on connections, which happen after
// module evaluation completes.
const serverSessions = new ServerTalkSessions();
export { serverSessions };
const sessionSweeper = setInterval(() => {
  for (const s of serverSessions.sweepExpired(Date.now())) {
    const sock = peers.get(s.to);
    if (sock && sock.readyState === WebSocket.OPEN) { try { sock.send(JSON.stringify({ type: "talk-expired", from: s.from, sess: s.id, ts: Date.now() })); } catch { /* gone */ } }
    logger.info({ sess: s.id, from: s.from, to: s.to, reason: "heartbeat_timeout" }, "talk session expired");
  }
}, 1_000);
sessionSweeper.unref?.();
// Feature flags live in app.ts (createApp) — a route registered
// here, after createApp's 404 handler, would never be reached
// (exactly what silently broke /api/flags until 1.7.0's test).
const port = Number(process.env.PORT ?? 8787);
// Graceful shutdown: on redeploy/restart, close sockets and the HTTP server
// cleanly instead of hard-killing every live connection mid-flight.
for (const sig of ["SIGTERM", "SIGINT"] as const) {
  process.on(sig, () => {
    logger.info({ sig }, "Voxa server shutting down");
    for (const ws of peers.values()) { try { ws.close(1001, "Server restarting"); } catch { /* ignore */ } }
    wss.close();
    server.close(() => process.exit(0));
    setTimeout(() => process.exit(0), 5_000).unref();
  });
}
if (process.env.NODE_ENV !== "test") server.listen(port, () => {
  logger.info({ port }, "Voxa server listening");
  // Fail LOUD, not silent: without Supabase env the relay falls back to the
  // empty in-memory store and drops every talk/poke while /health stays
  // green. /health also reports this as relay:"memory".
  if (process.env.NODE_ENV === "production" && !(process.env.SUPABASE_URL && process.env.SUPABASE_SERVICE_ROLE_KEY)) {
    logger.warn("SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY are not set: the signaling relay cannot see real friendships and will drop ALL talks and pokes. Set both env vars.");
  }
});
export { app, server };
