// Backend (signaling + TURN) configuration.
// Priority: in-app override (Settings -> Backend URL) > build-time env > none.
// There is deliberately NO localhost fallback: a release build that has no
// backend configured says so, instead of silently calling a developer machine.
const KEY = "voxa:backendUrl";
export function getBackendUrl(): string {
  try { const v = localStorage.getItem(KEY); if (v) return v.replace(/\/$/, ""); } catch { /* ignore */ }
  return ((import.meta.env.VITE_BACKEND_URL as string | undefined) ?? "").replace(/\/$/, "");
}
export function setBackendUrl(v: string) {
  const clean = v.trim().replace(/\/$/, "");
  try { if (clean) localStorage.setItem(KEY, clean); else localStorage.removeItem(KEY); } catch { /* ignore */ }
  // Let long-lived listeners (the shared signaling socket) reconnect
  // against the new backend without waiting for an app relaunch.
  try { window.dispatchEvent(new Event("voxa:backend-changed")); } catch { /* ignore */ }
}
export function httpBase(): string { return getBackendUrl(); }
export function wsBase(): string {
  const b = getBackendUrl();
  return b ? b.replace(/^http/, "ws") : "";
}
export function backendConfigured(): boolean { return getBackendUrl().length > 0; }
