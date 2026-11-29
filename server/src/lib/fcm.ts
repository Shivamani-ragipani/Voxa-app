import jwt from "jsonwebtoken";
import { logger } from "./logger.js";
import { POKE_LABELS, type PokeVariant } from "@voxa/shared";
import { pushAllowed } from "./notifPrefs.js";

/**
 * FCM (Firebase Cloud Messaging) sender for pokes — HTTP v1 API with a
 * Google service account, no firebase-admin dependency.
 *
 * Configured entirely by env: FIREBASE_SERVICE_ACCOUNT_JSON holds the
 * service-account JSON (from Firebase Console → Project settings →
 * Service accounts). Until it's set, every push is skipped and logged
 * — the in-app WebSocket poke still works while the app is open.
 *
 * A poke push exists for the cases the socket can't cover: the
 * receiver's app is backgrounded, the screen is locked, or the app was
 * swiped away. The Android side registers on the high-importance
 * "voxa_alerts" channel so it can wake the phone.
 */
interface ServiceAccount { client_email: string; private_key: string; project_id: string }

let saCache: ServiceAccount | null | undefined;
function loadServiceAccount(): ServiceAccount | null {
  if (saCache !== undefined) return saCache;
  try {
    const raw = process.env.FIREBASE_SERVICE_ACCOUNT_JSON;
    saCache = raw ? (JSON.parse(raw) as ServiceAccount) : null;
  } catch { saCache = null; }
  if (!saCache) logger.warn("FIREBASE_SERVICE_ACCOUNT_JSON is not set (or not valid JSON): push notifications are disabled. In-app pokes still work while the app is open.");
  return saCache;
}

let tokenCache: { token: string; at: number } | null = null;
async function accessToken(sa: ServiceAccount): Promise<string> {
  if (tokenCache && Date.now() - tokenCache.at < 50 * 60_000) return tokenCache.token;
  const now = Math.floor(Date.now() / 1000);
  const assertion = jwt.sign(
    { iss: sa.client_email, scope: "https://www.googleapis.com/auth/firebase.messaging", aud: "https://oauth2.googleapis.com/token", iat: now, exp: now + 3600 },
    sa.private_key,
    { algorithm: "RS256" },
  );
  const r = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer", assertion }),
    signal: AbortSignal.timeout(10_000),
  });
  if (!r.ok) throw new Error(`OAuth token exchange failed: HTTP ${r.status}`);
  const body = (await r.json()) as { access_token: string };
  tokenCache = { token: body.access_token, at: Date.now() };
  return body.access_token;
}

function supaHeaders(): Record<string, string> | null {
  const url = process.env.SUPABASE_URL; const svc = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !svc) return null;
  // Same key-generation rule as the relay's pair lookup.
  return svc.startsWith("sb_secret_") || svc.startsWith("sb_publishable_") ? { apikey: svc } : { apikey: svc, Authorization: `Bearer ${svc}` };
}

async function fetchPushTokens(userId: string): Promise<string[]> {
  const url = process.env.SUPABASE_URL; const h = supaHeaders();
  if (!url || !h) return [];
  const r = await fetch(`${url}/rest/v1/push_tokens?user_id=eq.${encodeURIComponent(userId)}&select=token`, { headers: h, signal: AbortSignal.timeout(5_000) });
  if (!r.ok) { logger.warn({ status: r.status, to: userId }, "push token lookup failed"); return []; }
  const rows = (await r.json()) as { token: string }[];
  return rows.map((x) => x.token).filter(Boolean);
}

async function fetchDisplayName(userId: string): Promise<string> {
  const url = process.env.SUPABASE_URL; const h = supaHeaders();
  if (!url || !h) return "A friend";
  try {
    const r = await fetch(`${url}/rest/v1/profiles?id=eq.${encodeURIComponent(userId)}&select=display_name`, { headers: h, signal: AbortSignal.timeout(5_000) });
    if (!r.ok) return "A friend";
    const rows = (await r.json()) as { display_name: string }[];
    return rows[0]?.display_name ?? "A friend";
  } catch { return "A friend"; }
}

/** Fire-and-forget poke push; every outcome is logged. */
export async function pushPokeToUser(fromId: string, toId: string, variant?: string): Promise<void> {
  const gate = pushAllowed(toId, "poke");
  if (!gate.ok) { logger.info({ from: fromId, to: toId, push: "skipped", reason: gate.reason }, "poke push"); return; }
  const sa = loadServiceAccount();
  if (!sa) { logger.info({ from: fromId, to: toId, push: "skipped", reason: "fcm_not_configured" }, "poke push"); return; }
  try {
    const tokens = await fetchPushTokens(toId);
    if (tokens.length === 0) { logger.info({ from: fromId, to: toId, push: "skipped", reason: "no_tokens_registered" }, "poke push"); return; }
    const at = await accessToken(sa);
    const name = await fetchDisplayName(fromId);
    for (const token of tokens) {
      const r = await fetch(`https://fcm.googleapis.com/v1/projects/${sa.project_id}/messages:send`, {
        method: "POST",
        headers: { Authorization: `Bearer ${at}`, "Content-Type": "application/json" },
        body: JSON.stringify({
          message: {
            token,
            notification: { title: `${name} poked you 👋`, body: `“${POKE_LABELS[variant && variant in POKE_LABELS ? (variant as PokeVariant) : "hey"]}” — tap to poke back` },
            data: { friendId: fromId, kind: "poke", variant: variant ?? "hey" },
            android: { priority: "HIGH", collapse_key: `poke-${fromId}`, notification: { channel_id: "voxa_pokes", sound: "default", tag: `poke-${fromId}` } },
          },
        }),
        signal: AbortSignal.timeout(8_000),
      });
      logger.info({ from: fromId, to: toId, push: r.ok ? "sent" : "failed", status: r.status }, "poke push");
    }
  } catch (e) {
    logger.warn({ from: fromId, to: toId, push: "error", err: String(e) }, "poke push");
  }
}

export type TalkWakeStatus = "sent" | "no_tokens" | "not_configured" | "held_by_prefs" | "failed";

/** The talk WAKE message (1.7.0) — DATA-ONLY, high priority.
 *
 *  Why no `notification` payload: a notification message is
 *  displayed by the system tray and, when the app is killed, app
 *  code may never run. A DATA message is delivered to the app's
 *  FirebaseMessagingService (VoxaMessagingService natively), which
 *  starts the wake foreground service + full-screen intent; the app
 *  process comes up, signaling reconnects, the server announces the
 *  still-live session (talk-live), and audio plays — no tap. The
 *  native service itself posts the visible "X is talking" alert,
 *  so nothing about the user experience is lost.
 *  sess + ts ride along: stale wakes (>15 s) and wakes for ended
 *  sessions are ignored on the phone (checked natively and in JS). */
export function buildTalkWakeMessage(token: string, opts: { fromId: string; fromName: string; sess?: string; ts: number }): { token: string; data: Record<string, string>; android: { priority: string; collapse_key: string } } {
  return {
    token,
    data: { friendId: opts.fromId, fromName: opts.fromName, kind: "talk", wake: "1", sess: opts.sess ?? "", ts: String(opts.ts) },
    android: { priority: "HIGH", collapse_key: `talk-${opts.fromId}` },
  };
}

/** TALK wake; returns the outcome so the relay can receipt the
 *  sender (talk-wake) with an honest delivery status. */
export async function pushTalkToUser(fromId: string, toId: string, sess?: string): Promise<TalkWakeStatus> {
  const gate = pushAllowed(toId, "talk");
  if (!gate.ok) { logger.info({ from: fromId, to: toId, push: "skipped", reason: gate.reason }, "talk push"); return "held_by_prefs"; }
  const sa = loadServiceAccount();
  if (!sa) { logger.info({ from: fromId, to: toId, push: "skipped", reason: "fcm_not_configured" }, "talk push"); return "not_configured"; }
  try {
    const tokens = await fetchPushTokens(toId);
    if (tokens.length === 0) { logger.info({ from: fromId, to: toId, push: "skipped", reason: "no_tokens_registered" }, "talk push"); return "no_tokens"; }
    const at = await accessToken(sa);
    const name = await fetchDisplayName(fromId);
    let anyOk = false;
    for (const token of tokens) {
      const r = await fetch(`https://fcm.googleapis.com/v1/projects/${sa.project_id}/messages:send`, {
        method: "POST",
        headers: { Authorization: `Bearer ${at}`, "Content-Type": "application/json" },
        body: JSON.stringify({ message: buildTalkWakeMessage(token, { fromId, fromName: name, sess, ts: Date.now() }) }),
        signal: AbortSignal.timeout(8_000),
      });
      if (r.ok) anyOk = true;
      logger.info({ from: fromId, to: toId, push: r.ok ? "sent" : "failed", status: r.status }, "talk push");
    }
    return anyOk ? "sent" : "failed";
  } catch (e) {
    logger.warn({ from: fromId, to: toId, push: "error", err: String(e) }, "talk push");
    return "failed";
  }
}

/** Fire-and-forget SOCIAL push (friend request / acceptance), 1.5.0.
 *  Requests and acceptances happen client→Supabase, so the client
 *  reports them to the server (POST /api/social-push), which sends
 *  the push only when the recipient has no live socket — a friend
 *  who is in the app already sees it live and needs no notification. */
export async function pushSocialToUser(fromId: string, toId: string, kind: "request" | "accepted"): Promise<void> {
  const gate = pushAllowed(toId, "social");
  if (!gate.ok) { logger.info({ from: fromId, to: toId, kind, push: "skipped", reason: gate.reason }, "social push"); return; }
  const sa = loadServiceAccount();
  if (!sa) { logger.info({ from: fromId, to: toId, kind, push: "skipped", reason: "fcm_not_configured" }, "social push"); return; }
  try {
    const tokens = await fetchPushTokens(toId);
    if (tokens.length === 0) { logger.info({ from: fromId, to: toId, kind, push: "skipped", reason: "no_tokens_registered" }, "social push"); return; }
    const at = await accessToken(sa);
    const name = await fetchDisplayName(fromId);
    const title = kind === "request" ? `${name} wants to join your circle` : `${name} accepted your request`;
    const body = kind === "request" ? "Tap to see the request" : "You can talk now — say hi";
    for (const token of tokens) {
      const r = await fetch(`https://fcm.googleapis.com/v1/projects/${sa.project_id}/messages:send`, {
        method: "POST",
        headers: { Authorization: `Bearer ${at}`, "Content-Type": "application/json" },
        body: JSON.stringify({
          message: {
            token,
            notification: { title, body },
            data: { friendId: fromId, kind },
            android: { priority: "HIGH", collapse_key: `social-${fromId}`, notification: { channel_id: "voxa_social", sound: "default", tag: `social-${fromId}` } },
          },
        }),
        signal: AbortSignal.timeout(8_000),
      });
      logger.info({ from: fromId, to: toId, kind, push: r.ok ? "sent" : "failed", status: r.status }, "social push");
    }
  } catch (e) {
    logger.warn({ from: fromId, to: toId, kind, push: "error", err: String(e) }, "social push");
  }
}
