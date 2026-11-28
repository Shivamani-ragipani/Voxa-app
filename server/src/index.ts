import { createServer } from "node:http";
import { WebSocketServer, WebSocket } from "ws";
import { createApp } from "./app.js";
import { logger } from "./lib/logger.js";
import { store } from "./lib/store.js";
import { verifyToken } from "./middleware/auth.js";
import { canTalk, canPoke, type Friendship, type UserStatus } from "@voxa/shared";
import { pushPokeToUser } from "./lib/fcm.js";
const app = createApp();
const server = createServer(app);
const wss = new WebSocketServer({ server, path: "/signal", maxPayload: 64 * 1024 });
const peers = new Map<string, WebSocket>();
const ALLOWED = new Set(["offer","answer","ice","poke","talk-start","talk-end","ring-stop"]);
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
async function fetchPair(a: string, b: string): Promise<PairInfo> {
  const key = [a, b].sort().join(":");
  const hit = pairCache.get(key); if (hit && Date.now() - hit.at < 5_000) return hit.info;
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
    return r.info;
  }
  const f = store.getFriendship(a, b);
  const t = store.getProfile(b);
  const info: PairInfo = { friendship: (f as Friendship | undefined) ?? null, targetStatus: t?.status ?? "dnd", targetMutedSender: false };
  pairCache.set(key, { info, at: Date.now() });
  return info;
}
async function relayAllowed(a: string, b: string, type: string): Promise<{ ok: boolean; reason: string }> {
  const info = await fetchPair(a, b);
  if (type === "talk-end" || type === "ring-stop") return info.friendship?.status === "accepted" ? { ok: true, reason: "ok" } : { ok: false, reason: "not_friends" };
  const r = type === "poke"
    ? canPoke({ friendship: info.friendship, targetStatus: info.targetStatus })
    : canTalk({ friendship: info.friendship, targetStatus: info.targetStatus, muted: info.targetMutedSender });
  return { ok: r.ok, reason: r.reason ?? "ok" };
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
  let msgCount = 0; let windowStart = Date.now();
  ws.on("message", async (raw) => {
    const now = Date.now();
    if (now - windowStart > 10_000) { windowStart = now; msgCount = 0; }
    if (++msgCount > 200) { ws.close(4008, "Rate limited"); return; }
    try {
      const msg = JSON.parse(raw.toString()) as { to?: string; type?: string };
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
      if (!decision.ok) { logger.info({ from: userId, to: msg.to, type: msg.type, delivered: false, reason: decision.reason }, "signal dropped"); return; }
      const target = peers.get(msg.to);
      if (target && target.readyState === WebSocket.OPEN) { target.send(JSON.stringify({ ...msg, from: userId })); logger.info({ from: userId, to: msg.to, type: msg.type, delivered: true }, "signal relayed"); }
      else logger.info({ from: userId, to: msg.to, type: msg.type, delivered: false, reason: "target_offline" }, "signal dropped");
      // A poke must also reach a phone whose app is backgrounded or
      // closed — that's what FCM push is for (no-op until configured).
      if (msg.type === "poke") void pushPokeToUser(userId, msg.to, (msg as { variant?: string }).variant);
    } catch { /* ignore malformed */ }
  });
  ws.on("close", () => { if (peers.get(userId) === ws) peers.delete(userId); logger.info({ userId }, "signal disconnected"); });
});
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
