import { wsBase } from "./config";
import { supabase, isDemo } from "./supabase";
// One shared signaling socket per signed-in user. The server routes messages
// to the user's most recent socket, so TX and RX must share a connection.
export interface SignalMsg { from?: string; to?: string; type: string; sdp?: RTCSessionDescriptionInit; candidate?: RTCIceCandidateInit; variant?: string }
type Listener = (m: SignalMsg) => void;
let ws: WebSocket | null = null;
let connecting: Promise<WebSocket> | null = null;
const listeners = new Set<Listener>();
export function onSignal(fn: Listener): () => void { listeners.add(fn); return () => { listeners.delete(fn); }; }
export async function ensureSocket(myId: string): Promise<WebSocket> {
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
    sock.onmessage = (e) => { try { const m = JSON.parse(e.data as string) as SignalMsg; listeners.forEach((fn) => fn(m)); } catch { /* ignore */ } };
    sock.onclose = () => { if (ws === sock) ws = null; };
    await new Promise<void>((resolve, reject) => { sock.onopen = () => resolve(); sock.onerror = () => reject(new Error("Signaling connect failed")); });
    ws = sock; connecting = null;
    return sock;
  })();
  try { return await connecting; } catch (e) { connecting = null; throw e; }
}
/** Close the shared socket (logout, backend-URL change). Next sendSignal reconnects fresh. */
export function closeSocket(): void {
  try { ws?.close(); } catch { /* ignore */ }
  ws = null; connecting = null;
}
export async function sendSignal(myId: string, msg: SignalMsg): Promise<void> {
  const sock = await ensureSocket(myId);
  sock.send(JSON.stringify(msg));
}
