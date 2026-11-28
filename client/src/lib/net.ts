/**
 * Small network-resilience helpers for the Supabase data layer.
 *
 * The failure that shipped in 1.3.2: any transient error on the PIN-request
 * path (a stale access token right after app launch, a one-second network
 * blip, a slow first response) failed the whole action instantly with one
 * generic message, because nothing anywhere retried and the RPC's error was
 * never even read. These helpers classify errors, retry only the transient
 * kinds with backoff, and let the UI say what actually happened.
 */
export type NetKind = "offline" | "timeout" | "auth" | "server" | "fatal";

export function netKind(e: unknown): NetKind {
  const obj = (e ?? {}) as { message?: unknown; code?: unknown; name?: unknown };
  const m = `${obj.name ?? ""} ${obj.code ?? ""} ${obj.message ?? (e instanceof Error ? e.message : String(e ?? ""))}`;
  if (/JWT|PGRST30[12]|not signed in/i.test(m)) return "auth";
  if (/abort|timeout|timed out|deadline/i.test(m)) return "timeout";
  if (/failed to fetch|network|load failed|fetch error|connection|unreachable|socket/i.test(m)) return "offline";
  if (/\b5\d\d\b|internal server|bad gateway|service unavailable|overloaded/i.test(m)) return "server";
  return "fatal";
}

export const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/**
 * Run `fn`, retrying transient failures (offline / timeout / stale-auth /
 * 5xx) with growing backoff. `beforeRetry` runs before each retry — the
 * data layer uses it to refresh an expired session when the failure was
 * an auth error. Non-transient errors throw immediately.
 */
export async function retryTransient<T>(
  fn: () => Promise<T>,
  opts?: { tries?: number; baseMs?: number; onRetry?: (attempt: number, kind: NetKind) => void; beforeRetry?: (kind: NetKind) => Promise<void> },
): Promise<T> {
  const tries = opts?.tries ?? 3;
  const base = opts?.baseMs ?? 900;
  let lastErr: unknown;
  for (let attempt = 1; attempt <= tries; attempt++) {
    try {
      return await fn();
    } catch (e) {
      lastErr = e;
      const kind = netKind(e);
      if (kind === "fatal" || attempt === tries) throw e;
      opts?.onRetry?.(attempt, kind);
      if (opts?.beforeRetry) await opts.beforeRetry(kind).catch(() => {});
      await sleep(base * attempt + Math.random() * 250);
    }
  }
  throw lastErr;
}

/** An AbortController that fires after `ms` — one attempt's time budget. */
export function timeoutSignal(ms: number): { signal: AbortSignal; cancel: () => void } {
  const ac = new AbortController();
  const t = setTimeout(() => ac.abort(new Error("Request timed out")), ms);
  return { signal: ac.signal, cancel: () => clearTimeout(t) };
}
