/** Small persisted user preferences (notification behaviour). */
const TALKS = "voxa:notif-talks";
const POKES = "voxa:notif-pokes";
function get(k: string): boolean { try { return localStorage.getItem(k) !== "0"; } catch { return true; } }
function set(k: string, v: boolean) { try { localStorage.setItem(k, v ? "1" : "0"); } catch { /* ignore */ } }
export const notifTalks = () => get(TALKS);
export const notifPokes = () => get(POKES);
export const setNotifTalks = (v: boolean) => set(TALKS, v);
export const setNotifPokes = (v: boolean) => set(POKES, v);
const LOUD = "voxa:always-loud";
/** "Always play loud": while a friend talks, raise playback volume to max. Default ON. */
export const alwaysLoud = () => get(LOUD);
export const setAlwaysLoud = (v: boolean) => set(LOUD, v);
const REQUESTS = "voxa:notif-requests";
export const notifRequests = () => get(REQUESTS);
export const setNotifRequests = (v: boolean) => set(REQUESTS, v);
const LISTENING = "voxa:keep-listening";
/** Keep the Listening foreground service running while the app is in
 *  the background, so talks play live with the screen off. Default ON. */
export const keepListening = () => get(LISTENING);
export const setKeepListening = (v: boolean) => set(LISTENING, v);
/** Quiet hours: pushes still arrive silently-checked by the server —
 *  it suppresses talk/poke/social pushes inside the window. Stored as
 *  local "HH:MM" strings; disabled when start == end. */
const QH_START = "voxa:quiet-start";
const QH_END = "voxa:quiet-end";
export function quietHours(): { start: string; end: string } {
  try { return { start: localStorage.getItem(QH_START) ?? "", end: localStorage.getItem(QH_END) ?? "" }; } catch { return { start: "", end: "" }; }
}
export function setQuietHours(start: string, end: string) {
  try { localStorage.setItem(QH_START, start); localStorage.setItem(QH_END, end); } catch { /* ignore */ }
}
/** The full notification-preference payload the server enforces. */
export function notifPrefsPayload() {
  const q = quietHours();
  return {
    talks: notifTalks(), pokes: notifPokes(), requests: notifRequests(),
    quietStart: q.start, quietEnd: q.end,
    tzOffsetMin: -new Date().getTimezoneOffset(),
  };
}
