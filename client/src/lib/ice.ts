import { httpBase } from "./config";
import { supabase, isDemo } from "./supabase";
import { diag } from "./diag";

/**
 * ICE/TURN configuration with a warm cache.
 *
 * The 1.3.2 voice path fetched TURN credentials from the backend on EVERY
 * press of the orb, with a 4-second timeout. When the free backend was
 * asleep, every first talk either stalled for the full timeout or fell
 * back to STUN-only (which fails outright on many mobile networks).
 * Now the credentials are fetched once when the app opens (warm-up) and
 * cached; a press reads the cache and starts immediately. A stale cache
 * is still better than none, so it is used while a refresh runs.
 */
const STUN_ONLY: RTCConfiguration = { iceServers: [{ urls: "stun:stun.l.google.com:19302" }] };
const FRESH_MS = 30 * 60_000; // credentials live far longer; 30 min is a safe reuse window
let cached: { cfg: RTCConfiguration; at: number } | null = null;
let inflight: Promise<RTCConfiguration> | null = null;

async function fetchIceConfig(timeoutMs: number): Promise<RTCConfiguration> {
  const headers: Record<string, string> = {};
  if (!isDemo) {
    const { data } = await supabase!.auth.getSession();
    if (data.session) headers.Authorization = `Bearer ${data.session.access_token}`;
  }
  const r = await fetch(`${httpBase()}/api/turn-credentials`, { headers, signal: AbortSignal.timeout(timeoutMs) });
  if (!r.ok) throw new Error(`TURN credentials HTTP ${r.status}`);
  return (await r.json()) as RTCConfiguration;
}

/** Fire-and-forget warm-up fetch (app open). Safe to call repeatedly. */
export function prefetchIceConfig(): void {
  if (cached && Date.now() - cached.at < FRESH_MS) return;
  if (inflight) return;
  inflight = fetchIceConfig(20_000)
    .then((cfg) => { cached = { cfg, at: Date.now() }; diag.setIce(cfg); return cfg; })
    .catch(() => STUN_ONLY)
    .finally(() => { inflight = null; });
  void inflight;
}

/** The config a voice session should use right now — cache first. */
export async function getIceConfig(): Promise<RTCConfiguration> {
  if (cached) {
    if (Date.now() - cached.at >= FRESH_MS) prefetchIceConfig(); // refresh behind the scenes
    diag.setIce(cached.cfg);
    return cached.cfg;
  }
  if (inflight) { const cfg = await inflight; diag.setIce(cfg); return cfg; }
  try {
    const cfg = await fetchIceConfig(4_000);
    cached = { cfg, at: Date.now() };
    diag.setIce(cfg);
    return cfg;
  } catch {
    diag.setIce(STUN_ONLY);
    return STUN_ONLY;
  }
}
