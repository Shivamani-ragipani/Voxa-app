import { Router } from "express";
import rateLimit from "express-rate-limit";
import { z } from "zod";
import { requireAuth, type AuthedRequest } from "../middleware/auth.js";
import { turnCredentials } from "../lib/turn.js";
import { store } from "../lib/store.js";
import { canTalk, canPoke, isValidPin, POKE_VARIANTS, type UserStatus } from "@voxa/shared";
export const api = Router();
export const pinLimiter = rateLimit({ windowMs: 60_000, limit: 10, standardHeaders: true, legacyHeaders: false, message: { message: "If that PIN matches a friend, they'll appear here." } });
export const pokeLimiter = rateLimit({ windowMs: 60_000, limit: 30, standardHeaders: true, legacyHeaders: false, message: { error: "Too many pokes — give it a minute." } });
// TURN credentials are minted per signed-in user: cap per account (not per
// IP — behind Render's proxy every user would otherwise share one bucket).
export const turnLimiter = rateLimit({ windowMs: 60_000, limit: 60, standardHeaders: true, legacyHeaders: false, keyGenerator: (req) => (req as AuthedRequest).userId ?? "anon", message: { error: "Too many credential requests — give it a minute." } });
const GENERIC_PIN_RESPONSE = { message: "If that PIN matches a friend, they'll appear here." };
const profileSchema = z.object({ displayName: z.string().min(1).max(40), pin: z.string().refine(isValidPin, "Invalid PIN"), status: z.enum(["online","silent","dnd"]).default("online") });
api.post("/profile", requireAuth, (req: AuthedRequest, res) => {
  const parsed = profileSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: "Invalid profile" });
  const clash = store.findByPin(parsed.data.pin);
  if (clash && clash.id !== req.userId) return res.status(409).json({ error: "PIN already in use" });
  const existing = req.userId ? store.getProfile(req.userId) : undefined;
  store.upsertProfile({ id: req.userId ?? "", displayName: parsed.data.displayName, pin: parsed.data.pin, status: parsed.data.status as UserStatus, mutedPeers: existing?.mutedPeers ?? new Set() });
  return res.json({ ok: true });
});
const pinSchema = z.object({ pin: z.string().length(8) });
api.post("/friends/lookup", requireAuth, pinLimiter, (req: AuthedRequest, res) => {
  const parsed = pinSchema.safeParse(req.body);
  if (!parsed.success || !req.userId) return res.json(GENERIC_PIN_RESPONSE);
  const target = store.findByPin(parsed.data.pin.toUpperCase());
  // Enumeration-safe: identical response either way; a request is created only when the PIN is real and not your own.
  if (target && target.id !== req.userId) store.request(req.userId, target.id);
  return res.json(GENERIC_PIN_RESPONSE);
});
const acceptSchema = z.object({ otherId: z.string().min(1) });
api.post("/friends/accept", requireAuth, (req: AuthedRequest, res) => {
  const parsed = acceptSchema.safeParse(req.body);
  if (!parsed.success || !req.userId) return res.status(400).json({ error: "Invalid request" });
  const f = store.getFriendship(req.userId, parsed.data.otherId);
  if (!f || f.addressee_id !== req.userId) return res.status(404).json({ error: "No pending request" });
  store.setStatus(req.userId, parsed.data.otherId, "accepted");
  return res.json({ ok: true });
});
api.post("/friends/block", requireAuth, (req: AuthedRequest, res) => {
  const parsed = acceptSchema.safeParse(req.body);
  if (!parsed.success || !req.userId) return res.status(400).json({ error: "Invalid request" });
  store.setStatus(req.userId, parsed.data.otherId, "blocked");
  return res.json({ ok: true });
});
// Cloudflare TURN (his own free account): the backend exchanges the long-term
// TURN key for short-lived credentials, so the secret never reaches the app.
// Credentials are cached for 6h (they live 24h). Any failure falls back
// gracefully — a call then tries the remaining modes, then STUN-only.
let cfCache: { iceServers: unknown[]; at: number } | null = null;
async function cloudflareIceServers(): Promise<unknown[] | null> {
  const keyId = process.env.CLOUDFLARE_TURN_KEY_ID ?? "";
  const token = process.env.CLOUDFLARE_TURN_API_TOKEN ?? "";
  if (!keyId || !token) return null;
  if (cfCache && Date.now() - cfCache.at < 6 * 3600_000) return cfCache.iceServers;
  try {
    const r = await fetch(`https://rtc.live.cloudflare.com/v1/turn/keys/${keyId}/credentials/generate-ice-servers`, {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify({ ttl: 86400 }),
      signal: AbortSignal.timeout(4_000),
    });
    if (!r.ok) return null;
    const data = (await r.json()) as { iceServers?: unknown[] };
    if (!data.iceServers?.length) return null;
    cfCache = { iceServers: data.iceServers, at: Date.now() };
    return data.iceServers;
  } catch { return null; }
}
api.get("/turn-credentials", requireAuth, turnLimiter, async (req: AuthedRequest, res) => {
  const stun = { urls: "stun:stun.l.google.com:19302" };
  const cf = await cloudflareIceServers();
  if (cf) return res.json({ iceServers: [stun, ...cf] });
  const secret = process.env.TURN_SECRET ?? "";
  const urls = (process.env.TURN_URLS ?? "").split(",").map(u => u.trim()).filter(Boolean);
  if (urls.length === 0) return res.json({ iceServers: [stun] });
  // Free static-credential TURN (e.g. Metered Open Relay): no coturn server to run.
  const staticUser = process.env.TURN_STATIC_USERNAME ?? "";
  const staticCred = process.env.TURN_STATIC_CREDENTIAL ?? "";
  if (staticUser && staticCred) return res.json({ iceServers: [stun, { urls, username: staticUser, credential: staticCred }] });
  if (!secret) return res.json({ iceServers: [stun] });
  const c = turnCredentials(req.userId ?? "anon", secret, Number(process.env.TURN_TTL_SECONDS ?? 3600));
  return res.json({ iceServers: [stun, { urls, username: c.username, credential: c.credential }] });
});
const pokeLog: { from: string; to: string; at: number }[] = [];
const pokeSchema = z.object({ toId: z.string().min(1), variant: z.enum(POKE_VARIANTS) });
api.post("/pokes", requireAuth, pokeLimiter, (req: AuthedRequest, res) => {
  const parsed = pokeSchema.safeParse(req.body);
  if (!parsed.success || !req.userId) return res.status(400).json({ error: "Invalid poke" });
  const target = store.getProfile(parsed.data.toId);
  const check = canPoke({ friendship: store.getFriendship(req.userId, parsed.data.toId), targetStatus: target?.status ?? "dnd" });
  if (!check.ok) return res.status(403).json({ error: "Cannot poke this person", reason: check.reason });
  const recent = pokeLog.filter((p) => p.from === req.userId && p.to === parsed.data.toId && Date.now() - p.at < 30_000);
  if (recent.length >= 3) return res.status(429).json({ error: "Poke cooldown — try again in a bit." });
  pokeLog.push({ from: req.userId, to: parsed.data.toId, at: Date.now() });
  return res.json({ ok: true, variant: parsed.data.variant });
});
const talkSchema = z.object({ toId: z.string().min(1) });
api.post("/talk/authorize", requireAuth, (req: AuthedRequest, res) => {
  const parsed = talkSchema.safeParse(req.body);
  if (!parsed.success || !req.userId) return res.status(400).json({ error: "Invalid request" });
  const me = store.getProfile(req.userId); const target = store.getProfile(parsed.data.toId);
  const result = canTalk({ friendship: store.getFriendship(req.userId, parsed.data.toId), targetStatus: target?.status ?? "dnd", muted: me?.mutedPeers.has(parsed.data.toId) ?? false });
  return res.json(result);
});
