import { httpBase } from "./config";
import { isDemo } from "./supabase";
import * as db from "./db";
import { prefetchIceConfig } from "./ice";

/**
 * App-open warm-up, run once per signed-in session:
 *  1. Refresh the Supabase session if it is close to expiring, so the
 *     first real action doesn't fail on a stale token.
 *  2. Ping the backend's /health. The free Render service sleeps when
 *     idle and takes a while to wake; doing this at app open means the
 *     wake-up cost is paid in the background, not by the first poke or
 *     the first talk's TURN-credentials call.
 *  3. Prefetch TURN credentials into the ICE cache so pressing the orb
 *     never waits on the network to start a session.
 * Everything is fire-and-forget and failure-tolerant.
 */
let warmed = false;
export function warmUp(): void {
  if (warmed || isDemo) return;
  warmed = true;
  void db.ensureFreshSession().catch(() => {});
  const base = httpBase();
  if (base) void fetch(`${base}/health`, { signal: AbortSignal.timeout(45_000) }).catch(() => {});
  prefetchIceConfig();
}
