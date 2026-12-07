import { httpBase } from "./config";
import { supabase, isDemo } from "./supabase";
import { diag } from "./diag";
import { iceConfigForMode } from "@voxa/shared";

/**
 * Offline Mode ICE switch (1.8.0): while Offline Mode is active,
 * getIceConfig returns host-candidates-only (iceServers: []) via
 * the shared, unit-tested iceConfigForMode rule — no STUN/TURN
 * fetch, no network wait. Online behaviour is untouched.
 */
let offlineIce = false;
export function setOfflineIceMode(on: boolean): void { offlineIce = on; }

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
/**
 * Candidate pool (1.7.1): pre-gather 4 ICE candidates so nomination
 * doesn't wait on gathering when an offer is created. The transport
 * policy stays the default ("all"): WebRTC's built-in priority is
 * host > srflx > relay, so on the same Wi-Fi the direct host pair
 * wins whenever it connects — TURN is only ever the fallback when
 * the direct path fails (AP-isolated/guest networks), never the
 * first choice. Nothing here filters candidates.
 */
const POOL: Partial<RTCConfiguration> = { iceCandidatePoolSize: 4 };
const STUN_ONLY: RTCConfiguration = { iceServers: [{ urls: "stun:stun.l.google.com:19302" }], ...POOL };
const FRESH_MS = 30 * 60_000; // credentials live far longer; 30 min is a safe reuse window
const LS_KEY = "voxa:ice";
let cached: { cfg: RTCConfiguration; at: number } | null = null;
let inflight: Promise<RTCConfiguration> | null = null;
// Persisted cache: the config survives app restarts, so the first Talk
// screen of a cold launch never waits on the network at all. (The
// ExpressTURN credentials in use are a fixed pair — they do not
// rotate — and even for rotating schemes the background refresh below
// replaces the config within seconds of app open.)
try { const raw = localStorage.getItem(LS_KEY); if (raw) { const parsed = JSON.parse(raw) as { cfg: RTCConfiguration; at: number }; parsed.cfg = { ...parsed.cfg, ...POOL }; cached = parsed; } } catch { /* ignore */ }
function persist(cfg: RTCConfiguration): void { try { localStorage.setItem(LS_KEY, JSON.stringify({ cfg, at: Date.now() })); } catch { /* ignore */ } }

async function fetchIceConfig(timeoutMs: number): Promise<RTCConfiguration> {
  const headers: Record<string, string> = {};
  if (!isDemo) {
    const { data } = await supabase!.auth.getSession();
    if (data.session) headers.Authorization = `Bearer ${data.session.access_token}`;
  }
  const r = await fetch(`${httpBase()}/api/turn-credentials`, { headers, signal: AbortSignal.timeout(timeoutMs) });
  if (!r.ok) throw new Error(`TURN credentials HTTP ${r.status}`);
  return { ...((await r.json()) as RTCConfiguration), ...POOL };
}

/** Fire-and-forget warm-up fetch (app open). Safe to call repeatedly. */
export function prefetchIceConfig(): void {
  if (cached && Date.now() - cached.at < FRESH_MS) return;
  if (inflight) return;
  inflight = fetchIceConfig(20_000)
    .then((cfg) => { cached = { cfg, at: Date.now() }; persist(cfg); diag.setIce(cfg); return cfg; })
    .catch(() => cached?.cfg ?? STUN_ONLY)
    .finally(() => { inflight = null; });
  void inflight;
}

/** The config a voice session should use right now — cache first, and
 *  NEVER blocked for long: an in-flight prefetch against a sleeping
 *  backend used to hold prepare() for its full 20 s timeout, which was
 *  most of the "Connecting… for a looong time" users felt. Now an
 *  uncached caller waits at most ~1.5 s for the fetch, then starts
 *  with STUN (fine on the same Wi-Fi) while the fetch finishes in the
 *  background and refreshes the cache for the next session. */
export async function getIceConfig(): Promise<RTCConfiguration> {
  if (offlineIce) return iceConfigForMode("offline", STUN_ONLY) as RTCConfiguration;
  if (cached) {
    if (Date.now() - cached.at >= FRESH_MS) prefetchIceConfig(); // refresh behind the scenes
    diag.setIce(cached.cfg);
    return cached.cfg;
  }
  if (inflight) {
    const raced = await Promise.race([
      inflight,
      new Promise<null>((res) => window.setTimeout(() => res(null), 1_500)),
    ]);
    if (raced) { diag.setIce(raced); return raced; }
    diag.setIce(STUN_ONLY);
    return STUN_ONLY;
  }
  try {
    const cfg = await fetchIceConfig(4_000);
    cached = { cfg, at: Date.now() };
    persist(cfg);
    diag.setIce(cfg);
    return cfg;
  } catch {
    diag.setIce(STUN_ONLY);
    return STUN_ONLY;
  }
}
