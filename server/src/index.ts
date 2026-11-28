import { createServer } from "node:http";
import { WebSocketServer, WebSocket } from "ws";
import { createApp } from "./app.js";
import { logger } from "./lib/logger.js";
import { store } from "./lib/store.js";
import { verifyToken } from "./middleware/auth.js";
import { canTalk, canPoke, type Friendship, type UserStatus } from "@voxa/shared";
const app = createApp();
const server = createServer(app);
const wss = new WebSocketServer({ server, path: "/signal", maxPayload: 64 * 1024 });
const peers = new Map<string, WebSocket>();
const ALLOWED = new Set(["offer","answer","ice","poke","talk-start","talk-end","ring-stop"]);
interface PairInfo { friendship: Friendship | null; targetStatus: UserStatus; targetMutedSender: boolean; }
const pairCache = new Map<string, { info: PairInfo; at: number }>();
async function fetchPair(a: string, b: string): Promise<PairInfo> {
  const key = [a, b].sort().join(":");
  const hit = pairCache.get(key); if (hit && Date.now() - hit.at < 5_000) return hit.info;
  const supaUrl = process.env.SUPABASE_URL; const svc = process.env.SUPABASE_SERVICE_ROLE_KEY;
  let info: PairInfo = { friendship: null, targetStatus: "dnd", targetMutedSender: false };
  if (supaUrl && svc) {
    try {
      const h = { apikey: svc, Authorization: `Bearer ${svc}` };
      const fq = `${supaUrl}/rest/v1/friendships?or=(and(requester_id.eq.${a},addressee_id.eq.${b}),and(requester_id.eq.${b},addressee_id.eq.${a}))&select=*&limit=1`;
      const fr = await fetch(fq, { headers: h });
      const frows = fr.ok ? (await fr.json()) as Friendship[] : [];
      const f = frows[0] ?? null;
      let targetStatus: UserStatus = "dnd";
      const pr = await fetch(`${supaUrl}/rest/v1/profiles?id=eq.${b}&select=status`, { headers: h });
      if (pr.ok) { const prows = (await pr.json()) as { status: UserStatus }[]; if (prows[0]) targetStatus = prows[0].status; }
      const targetMutedSender = f ? (f.requester_id === b ? f.muted_by_requester : f.muted_by_addressee) : false;
      info = { friendship: f, targetStatus, targetMutedSender };
    } catch { /* fail closed: info stays not-friends/dnd */ }
  } else {
    const f = store.getFriendship(a, b);
    const t = store.getProfile(b);
    info = { friendship: (f as Friendship | undefined) ?? null, targetStatus: t?.status ?? "dnd", targetMutedSender: false };
  }
  pairCache.set(key, { info, at: Date.now() });
  return info;
}
async function relayAllowed(a: string, b: string, type: string): Promise<boolean> {
  const info = await fetchPair(a, b);
  if (type === "talk-end" || type === "ring-stop") return info.friendship?.status === "accepted";
  if (type === "poke") return canPoke({ friendship: info.friendship, targetStatus: info.targetStatus }).ok;
  return canTalk({ friendship: info.friendship, targetStatus: info.targetStatus, muted: info.targetMutedSender }).ok;
}
wss.on("connection", async (ws, req) => {
  const url = new URL(req.url ?? "", "http://localhost");
  let userId = url.searchParams.get("userId");
  const token = url.searchParams.get("token");
  if (token) userId = await verifyToken(token);
  else if (process.env.NODE_ENV === "production") userId = null;
  if (!userId) { ws.close(4001, "Unauthorized"); return; }
  peers.set(userId, ws);
  let msgCount = 0; let windowStart = Date.now();
  ws.on("message", async (raw) => {
    const now = Date.now();
    if (now - windowStart > 10_000) { windowStart = now; msgCount = 0; }
    if (++msgCount > 200) { ws.close(4008, "Rate limited"); return; }
    try {
      const msg = JSON.parse(raw.toString()) as { to?: string; type?: string };
      if (!msg.to || !msg.type || !ALLOWED.has(msg.type)) return;
      // Relay only what the pair's real state allows: accepted friends,
      // target not on DND, target hasn't muted the sender; pokes use canPoke.
      if (!(await relayAllowed(userId, msg.to, msg.type))) return;
      const target = peers.get(msg.to);
      if (target && target.readyState === WebSocket.OPEN) target.send(JSON.stringify({ ...msg, from: userId }));
    } catch { /* ignore malformed */ }
  });
  ws.on("close", () => { if (peers.get(userId) === ws) peers.delete(userId); });
});
const port = Number(process.env.PORT ?? 8787);
if (process.env.NODE_ENV !== "test") server.listen(port, () => logger.info({ port }, "Voxa server listening"));
export { app, server };
