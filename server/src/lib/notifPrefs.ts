/**
 * Per-user notification preferences, as last reported by the user's
 * app over the signaling socket ("notif-prefs"). The server enforces
 * them for FCM pushes: per-type toggles (talks / pokes / social) and
 * quiet hours in the USER's timezone (the client sends its UTC
 * offset). In-memory only: a reconnect re-sends them, and the safe
 * default when nothing is known is "send" — a missing preference
 * must never silently swallow a wake-up.
 */
export interface NotifPrefs {
  talks: boolean;
  pokes: boolean;
  requests: boolean;
  quietStart: string; // "HH:MM" local, "" = off
  quietEnd: string;
  tzOffsetMin: number; // minutes to ADD to UTC to get user local time
}

const prefs = new Map<string, NotifPrefs>();

export function setNotifPrefs(userId: string, p: Partial<NotifPrefs>): void {
  prefs.set(userId, {
    talks: p.talks !== false,
    pokes: p.pokes !== false,
    requests: p.requests !== false,
    quietStart: typeof p.quietStart === "string" ? p.quietStart : "",
    quietEnd: typeof p.quietEnd === "string" ? p.quietEnd : "",
    tzOffsetMin: typeof p.tzOffsetMin === "number" ? p.tzOffsetMin : 0,
  });
}

function toMin(hhmm: string): number | null {
  const m = /^(\d{1,2}):(\d{2})$/.exec(hhmm);
  if (!m) return null;
  return Number(m[1]) * 60 + Number(m[2]);
}

function inQuietHours(p: NotifPrefs, now: Date): boolean {
  const s = toMin(p.quietStart); const e = toMin(p.quietEnd);
  if (s === null || e === null || s === e) return false;
  const local = new Date(now.getTime() + p.tzOffsetMin * 60_000);
  const cur = local.getUTCHours() * 60 + local.getUTCMinutes();
  return s < e ? (cur >= s && cur < e) : (cur >= s || cur < e); // overnight window wraps
}

/** May the server send a push of this kind to this user right now? */
export function pushAllowed(userId: string, kind: "talk" | "poke" | "social", now: Date = new Date()): { ok: boolean; reason?: string } {
  const p = prefs.get(userId);
  if (!p) return { ok: true };
  if (kind === "talk" && !p.talks) return { ok: false, reason: "talks_off" };
  if (kind === "poke" && !p.pokes) return { ok: false, reason: "pokes_off" };
  if (kind === "social" && !p.requests) return { ok: false, reason: "requests_off" };
  if (inQuietHours(p, now)) return { ok: false, reason: "quiet_hours" };
  return { ok: true };
}
