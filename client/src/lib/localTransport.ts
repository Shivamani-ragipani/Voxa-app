import { LocalSignalingHub, type HubMsg } from "@voxa/shared";
import { wifiDirect } from "./wifiDirect";
import { injectSignal, setLocalTransport, type SignalMsg } from "./signaling";
import type { PluginListenerHandle } from "@capacitor/core";

/**
 * LocalTransport (Offline Mode, 1.8.0) — the second implementation
 * behind signaling.ts's transport interface.
 *
 * Design (chosen because it actually works on Android):
 * - The Wi-Fi Direct GROUP OWNER's app instance runs the shared
 *   LocalSignalingHub — the same session rules as the cloud relay,
 *   hosted locally. Its own signaling loops through the hub
 *   in-process; remote phones reach the hub over the native
 *   plugin's TCP line sockets (owner runs startServer()).
 * - A NON-owner phone sends every signaling message down its one
 *   socket to the owner, and injects whatever the owner sends back
 *   into the app's signal listeners. The hub stamps, registers
 *   talk sessions, expires them (1 s sweep), and notifies
 *   talk-expired — identical semantics to the cloud.
 * - Identity exchange rides the same socket: on connect, each
 *   phone sends hello-off {from, offName}; the owner answers with
 *   its own hello-off plus a peer-hello for every phone already in
 *   the group, and broadcasts the newcomer's peer-hello. The
 *   Offline screen listens for peer-hello / peer-left to build its
 *   people list and warm the TX pool.
 *
 * The voice engines never see any of this: they call
 * signaling.sendSignal / onSignal exactly as in Online Mode.
 */
export interface LocalPeer { id: string; name: string }

interface HelloMsg { type: string; from?: string; offName?: string }

class LocalTransportImpl {
  private hub: LocalSignalingHub | null = null;
  private myId = "";
  private myName = "";
  private owner = false;
  private ownerId = "";
  private handles: PluginListenerHandle[] = [];
  private sweepTimer: number | undefined;
  private connPeer = new Map<string, string>(); // connId -> profile id (owner side)
  private peerConn = new Map<string, string>(); // profile id -> connId (owner side)
  private peers = new Map<string, LocalPeer>();
  private peerListeners = new Set<(peers: LocalPeer[]) => void>();
  private leftListeners = new Set<(peerId: string) => void>();

  onPeers(fn: (peers: LocalPeer[]) => void): () => void { this.peerListeners.add(fn); return () => { this.peerListeners.delete(fn); }; }
  onPeerLeft(fn: (peerId: string) => void): () => void { this.leftListeners.add(fn); return () => { this.leftListeners.delete(fn); }; }
  private emitPeers(): void { const list = [...this.peers.values()]; this.peerListeners.forEach((f) => f(list)); }

  /** Called by the Offline screen once the Wi-Fi Direct group is
   *  formed and it knows whether this phone is the group owner. */
  async start(opts: { myId: string; myName: string; isOwner: boolean; ownerAddress: string }): Promise<void> {
    this.stop();
    this.myId = opts.myId;
    this.myName = opts.myName;
    this.owner = opts.isOwner;
    // Listeners FIRST: the native plugin drops events that arrive
    // with no listener attached, so a fast-connecting phone's
    // hello-off must never beat the owner's onLine registration.
    this.handles.push(await wifiDirect.onLine((connId, line) => { void this.onLine(connId, line); }));
    this.handles.push(await wifiDirect.onSocketOpen((connId) => { void this.onSocketOpen(connId); }));
    this.handles.push(await wifiDirect.onSocketClosed((connId) => this.onSocketClosed(connId)));
    if (this.owner) {
      this.hub = new LocalSignalingHub();
      this.ownerId = this.myId;
      // My own endpoint: hub deliveries to me are injected locally.
      this.hub.attach({ id: this.myId, deliver: (m) => injectSignal(m as SignalMsg) });
      await wifiDirect.startServer();
      this.sweepTimer = window.setInterval(() => this.hub?.sweep(Date.now()), 1_000);
    } else {
      await wifiDirect.connectToServer(opts.ownerAddress || "192.168.49.1");
    }
    // Install as the app's signaling transport.
    setLocalTransport((msg) => this.sendFromApp(msg));
  }

  private sendFromApp(msg: SignalMsg): void {
    const wire = { ...msg, from: this.myId } as HubMsg;
    if (this.owner && this.hub) {
      this.hub.receive(this.myId, wire, Date.now());
    } else {
      void wifiDirect.sendLine("owner", JSON.stringify(wire)).catch(() => {});
    }
  }

  private async onSocketOpen(connId: string): Promise<void> {
    if (!this.owner && connId === "owner") {
      // Introduce myself to the owner's hub.
      const hello: HelloMsg = { type: "hello-off", from: this.myId, offName: this.myName };
      await wifiDirect.sendLine("owner", JSON.stringify(hello)).catch(() => {});
    }
    // Owner side waits for the newcomer's hello-off line.
  }

  private async onLine(connId: string, line: string): Promise<void> {
    let msg: HubMsg & HelloMsg;
    try { msg = JSON.parse(line) as HubMsg & HelloMsg; } catch { return; }
    if (this.owner) {
      if (msg.type === "hello-off" && msg.from) {
        const peerId = msg.from;
        this.connPeer.set(connId, peerId);
        this.peerConn.set(peerId, connId);
        this.peers.set(peerId, { id: peerId, name: msg.offName ?? "A friend" });
        // Attach a hub endpoint whose deliveries write to this socket.
        this.hub?.attach({ id: peerId, deliver: (m) => { void wifiDirect.sendLine(connId, JSON.stringify(m)).catch(() => {}); } });
        // Greet: my own hello + peer-hello for me and everyone already here.
        await wifiDirect.sendLine(connId, JSON.stringify({ type: "hello-off", from: this.myId, offName: this.myName })).catch(() => {});
        await wifiDirect.sendLine(connId, JSON.stringify({ type: "peer-hello", from: this.myId, offName: this.myName })).catch(() => {});
        for (const p of this.peers.values()) {
          if (p.id !== peerId) await wifiDirect.sendLine(connId, JSON.stringify({ type: "peer-hello", from: p.id, offName: p.name })).catch(() => {});
        }
        // Tell everyone else (and my own UI) about the newcomer.
        injectSignal({ type: "peer-hello", from: peerId, offName: msg.offName });
        for (const [pid, cid] of this.peerConn) {
          if (pid !== peerId) void wifiDirect.sendLine(cid, JSON.stringify({ type: "peer-hello", from: peerId, offName: msg.offName })).catch(() => {});
        }
        this.emitPeers();
        return;
      }
      const peerId = this.connPeer.get(connId);
      if (peerId && this.hub) this.hub.receive(peerId, msg, Date.now());
      return;
    }
    // Non-owner: greetings update the people list; everything else
    // is signaling for the engines.
    if (msg.type === "hello-off" && msg.from) {
      this.ownerId = msg.from;
      this.peers.set(msg.from, { id: msg.from, name: msg.offName ?? "A friend" });
      this.emitPeers();
      return;
    }
    if (msg.type === "peer-hello" && msg.from) {
      this.peers.set(msg.from, { id: msg.from, name: msg.offName ?? "A friend" });
      injectSignal(msg as SignalMsg);
      this.emitPeers();
      return;
    }
    if (msg.type === "peer-left" && msg.from) {
      this.peers.delete(msg.from);
      injectSignal(msg as SignalMsg);
      this.leftListeners.forEach((f) => f(msg.from as string));
      this.emitPeers();
      return;
    }
    injectSignal(msg as SignalMsg);
  }

  private onSocketClosed(connId: string): void {
    if (this.owner) {
      const peerId = this.connPeer.get(connId);
      if (peerId) {
        this.connPeer.delete(connId);
        this.peerConn.delete(peerId);
        this.peers.delete(peerId);
        this.hub?.detach(peerId, Date.now());
        injectSignal({ type: "peer-left", from: peerId });
        for (const cid of this.peerConn.values()) {
          void wifiDirect.sendLine(cid, JSON.stringify({ type: "peer-left", from: peerId })).catch(() => {});
        }
        this.leftListeners.forEach((f) => f(peerId));
        this.emitPeers();
      }
      return;
    }
    if (connId === "owner" && this.ownerId) {
      const gone = this.ownerId;
      this.peers.clear();
      injectSignal({ type: "peer-left", from: gone });
      this.leftListeners.forEach((f) => f(gone));
      this.emitPeers();
    }
  }

  /** Sessions the owner hub currently holds for a user (late-join). */
  liveSessionsFor(userId: string): { id: string; from: string; to: string }[] {
    return this.hub ? this.hub.liveFor(userId) : [];
  }

  stop(): void {
    setLocalTransport(null);
    if (this.sweepTimer !== undefined) { window.clearInterval(this.sweepTimer); this.sweepTimer = undefined; }
    this.handles.forEach((h) => { void h.remove().catch(() => {}); });
    this.handles = [];
    this.hub = null;
    this.connPeer.clear();
    this.peerConn.clear();
    this.peers.clear();
    this.owner = false;
    this.ownerId = "";
  }
}

export const localTransport = new LocalTransportImpl();
