import { wsBase } from "./config";
import { supabase, isDemo } from "./supabase";
import { diag } from "./diag";
import { notifPrefsPayload } from "./prefs";
import { APP_VERSION } from "./version";
import { PROTOCOL_VERSION } from "@voxa/shared";
// One shared signaling socket per signed-in user. The server routes messages
// to the user's most recent socket, so TX and RX must share a connection.
export interface SignalMsg { from?: string; to?: string; type: string; sdp?: RTCSessionDescriptionInit; candidate?: RTCIceCandidateInit; variant?: string; /** Talk-session id (talk-start / talk-ping / talk-end / talk-expired). */ sess?: string; /** Server stamp (epoch ms) on relayed messages, 1.5.1. */ ts?: number; /** Connection generation (1.6.0): offers/answers/candidates from an older generation of a peer connection are ignored. */ gen?: number; startedAt?: number; /** Handshake (1.7.0). */ appVersion?: string; protocol?: number; serverVersion?: string; compatible?: boolean; /** talk-wake delivery receipt status (1.7.0). */ status?: string; /** Offline Mode (1.8.0): display name carried by hello-off / peer-hello. */ offName?: string }
type Listener = (m: SignalMsg) => void;
let ws: WebSocket | null = null;
let connecting: Promise<WebSocket> | null = null;
let wantConnected = false;
let lastMyId: string | null = null;
let reconnectTimer: number | undefined;
let reconnectDelay = 1_000;
const listeners = new Set<Listener>();
export function onSignal(fn: Listener): () => void { listeners.add(fn); return () => { listeners.delete(fn); }; }

/**
 * Local transport (Offline Mode, 1.8.0). The voice engines
 * (txPool / rxEngine) talk to THIS module's interface in both
 * modes — that is the transport abstraction. Online, messages ride
 * the cloud WebSocket below. Offline, a local send function (the
 * Wi-Fi Direct signaling channel, see localTransport.ts) is
 * installed instead: sendSignal routes to it, ensureSocket
 * resolves immediately (there is no socket to open — the local
 * link is managed by the Offline screen), and incoming local
 * messages are injected into the same listener set, so the engines
 * cannot tell the two transports apart.
 */
let localSendFn: ((msg: SignalMsg) => void) | null = null;
export function setLocalTransport(fn: ((msg: SignalMsg) => void) | null): void { localSendFn = fn; }
export function localTransportActive(): boolean { return localSendFn !== null; }
export function injectSignal(m: SignalMsg): void {
  diag.log("rx", m.type);
  listeners.forEach((fn) => fn(m));
}
/**
 * Keep the socket alive while signed in. The 1.3.2 socket never
 * reconnected on its own: a network switch (Wi-Fi → mobile data) or a
 * backend restart silently killed it, and incoming pokes/talks were
 * lost until the next outgoing send happened to rebuild it. Now a
 * close schedules a reconnect with backoff, and regaining connectivity
 * or returning to the app reconnects immediately.
 */
function scheduleReconnect() {
  if (!wantConnected || !lastMyId || reconnectTimer !== undefined) return;
  reconnectTimer = window.setTimeout(() => {
    reconnectTimer = undefined;
    if (wantConnected && lastMyId) void ensureSocket(lastMyId).catch(() => scheduleReconnect());
  }, reconnectDelay);
  reconnectDelay = Math.min(reconnectDelay * 2, 20_000);
}
if (typeof window !== "undefined") {
  window.addEventListener("online", () => { reconnectDelay = 1_000; if (wantConnected && lastMyId && (!ws || ws.readyState !== WebSocket.OPEN)) void ensureSocket(lastMyId).catch(() => {}); });
  document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible" && wantConnected && lastMyId && (!ws || ws.readyState !== WebSocket.OPEN)) void ensureSocket(lastMyId).catch(() => {}); });
}
export async function ensureSocket(myId: string): Promise<WebSocket> {
  if (localSendFn) { lastMyId = myId; return null as unknown as WebSocket; }
  wantConnected = true;
  lastMyId = myId;
  if (ws && ws.readyState === WebSocket.OPEN) return ws;
  if (connecting) return connecting;
  connecting = (async () => {
    const base = wsBase();
    if (!base) throw new Error("Backend URL is not configured");
    let url: string;
    if (isDemo) { url = `${base}/signal?userId=${encodeURIComponent(myId)}`; }
    else {
      const { data } = await supabase!.auth.getSession();
      const token = data.session?.access_token;
      if (!token) throw new Error("Not signed in");
      url = `${base}/signal?token=${encodeURIComponent(token)}`;
    }
    const sock = new WebSocket(url);
    diag.setSig("connecting");
    sock.onmessage = (e) => { try { const m = JSON.parse(e.data as string) as SignalMsg; diag.log("rx", m.type); if (m.type === "welcome") { diag.setVersions({ server: m.serverVersion, serverProtocol: m.protocol, compatible: m.compatible }); if (m.compatible === false) console.warn(`[Voxa] VERSION MISMATCH: app ${APP_VERSION} (protocol ${PROTOCOL_VERSION}) vs server ${m.serverVersion ?? "?"} (protocol ${m.protocol ?? "?"}) — deploy the matching server/app.`); } listeners.forEach((fn) => fn(m)); } catch { /* ignore */ } };
    sock.onclose = () => { if (ws === sock) ws = null; diag.setSig("closed"); scheduleReconnect(); };
    await new Promise<void>((resolve, reject) => { sock.onopen = () => { reconnectDelay = 1_000; diag.setSig("open"); resolve(); }; sock.onerror = () => reject(new Error("Signaling connect failed")); });
    ws = sock; connecting = null;
    // Version handshake (1.7.0): announce this build + protocol; the
    // server's welcome (handled in onmessage) lands in diagnostics.
    diag.setVersions({ app: APP_VERSION, protocol: PROTOCOL_VERSION });
    try { sock.send(JSON.stringify({ type: "hello", appVersion: APP_VERSION, protocol: PROTOCOL_VERSION })); } catch { /* welcome just won't arrive */ }
    // Tell the server this phone's notification preferences so it can
    // honour per-type toggles and quiet hours for pushes.
    pushNotifPrefs();
    return sock;
  })();
  try { return await connecting; } catch (e) { connecting = null; scheduleReconnect(); throw e; }
}
/** Close the shared socket (logout, backend-URL change). Next sendSignal reconnects fresh. */
export function closeSocket(): void {
  wantConnected = false;
  lastMyId = null;
  window.clearTimeout(reconnectTimer);
  reconnectTimer = undefined;
  reconnectDelay = 1_000;
  try { ws?.close(); } catch { /* ignore */ }
  ws = null; connecting = null;
}
export async function sendSignal(myId: string, msg: SignalMsg): Promise<void> {
  if (localSendFn) {
    localSendFn({ ...msg, from: myId });
    diag.log("tx", msg.type);
    return;
  }
  const sock = await ensureSocket(myId);
  sock.send(JSON.stringify(msg));
  diag.log("tx", msg.type);
}

/** Send the current notification preferences to the server (on socket
 *  open and whenever a Settings toggle changes). Server-enforced for
 *  FCM pushes: per-type toggles + quiet hours. */
export function pushNotifPrefs(): void {
  if (ws && ws.readyState === WebSocket.OPEN) {
    try { ws.send(JSON.stringify({ type: "notif-prefs", prefs: notifPrefsPayload() })); } catch { /* next open retries */ }
  }
}
