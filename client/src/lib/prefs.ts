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
