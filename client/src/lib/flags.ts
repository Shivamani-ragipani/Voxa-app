import { httpBase } from "./config";
import { isDemo } from "./supabase";

/**
 * Server feature flags (1.5.1). Background AUTO-LISTEN — the
 * foreground service that keeps the app alive to play talks without
 * a tap — ships OFF and is controlled from the server
 * (VOXA_AUTO_LISTEN=true on Render), so it can be enabled later
 * without rebuilding the app. Safe defaults everywhere: demo mode,
 * no backend, a failed fetch, or a slow fetch all mean OFF, and the
 * cached value starts at OFF on every cold start until the server
 * says otherwise.
 */
let autoListen = false;
let fetched = false;

export function autoListenEnabled(): boolean { return autoListen; }
export function flagsFetched(): boolean { return fetched; }

export async function fetchFlags(): Promise<void> {
  if (isDemo) { fetched = true; return; }
  try {
    const base = httpBase();
    if (!base) { fetched = true; return; }
    const r = await fetch(`${base}/api/flags`, { signal: AbortSignal.timeout(5_000) });
    if (r.ok) {
      const j = (await r.json()) as { autoListen?: boolean };
      autoListen = j.autoListen === true;
    }
  } catch { /* stays OFF — the safe default */ }
  fetched = true;
}
