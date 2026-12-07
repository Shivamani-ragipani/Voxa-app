import { Capacitor, registerPlugin, type PluginListenerHandle } from "@capacitor/core";

/**
 * Typed JS bridge to the native WifiDirectPlugin (Android,
 * WifiP2pManager). WebView JS cannot reach Wi-Fi Direct APIs —
 * this wrapper is the only door. On web/dev every call is a safe
 * no-op and isWifiDirectAvailable() is false, so the Offline
 * screen can show its honest "open Voxa on Android" state.
 */
export interface P2pPeer { name: string; address: string; status: number }
export interface P2pConnInfo { groupFormed: boolean; isGroupOwner: boolean; ownerAddress: string }

interface WifiDirectNative {
  requestPermissions(): Promise<{ requested: number }>;
  startDiscovery(): Promise<void>;
  stopDiscovery(): Promise<void>;
  connect(o: { address: string }): Promise<void>;
  disconnect(): Promise<void>;
  startServer(): Promise<void>;
  connectToServer(o: { host: string }): Promise<void>;
  sendLine(o: { connId: string; line: string }): Promise<void>;
  stopSockets(): Promise<void>;
  addListener(event: "peersChanged", fn: (e: { peersJson: string }) => void): Promise<PluginListenerHandle>;
  addListener(event: "connectionChanged", fn: (e: P2pConnInfo) => void): Promise<PluginListenerHandle>;
  addListener(event: "lineReceived", fn: (e: { connId: string; line: string }) => void): Promise<PluginListenerHandle>;
  addListener(event: "socketOpen", fn: (e: { connId: string }) => void): Promise<PluginListenerHandle>;
  addListener(event: "socketClosed", fn: (e: { connId: string }) => void): Promise<PluginListenerHandle>;
}

const native = registerPlugin<WifiDirectNative>("WifiDirect");
export const isWifiDirectAvailable = (): boolean => Capacitor.isNativePlatform();

export const wifiDirect = {
  async requestPermissions(): Promise<void> {
    if (!isWifiDirectAvailable()) return;
    try { await native.requestPermissions(); } catch { /* asked again on failure paths */ }
  },
  async startDiscovery(): Promise<void> { if (isWifiDirectAvailable()) await native.startDiscovery(); },
  async stopDiscovery(): Promise<void> { if (isWifiDirectAvailable()) { try { await native.stopDiscovery(); } catch { /* ignore */ } } },
  async connect(address: string): Promise<void> { if (isWifiDirectAvailable()) await native.connect({ address }); },
  async disconnect(): Promise<void> { if (isWifiDirectAvailable()) { try { await native.disconnect(); } catch { /* ignore */ } } },
  async startServer(): Promise<void> { if (isWifiDirectAvailable()) await native.startServer(); },
  async connectToServer(host: string): Promise<void> { if (isWifiDirectAvailable()) await native.connectToServer({ host }); },
  async sendLine(connId: string, line: string): Promise<void> { if (isWifiDirectAvailable()) await native.sendLine({ connId, line }); },
  async stopSockets(): Promise<void> { if (isWifiDirectAvailable()) { try { await native.stopSockets(); } catch { /* ignore */ } } },
  onPeers(fn: (peers: P2pPeer[]) => void): Promise<PluginListenerHandle> {
    return native.addListener("peersChanged", (e) => {
      try { fn(JSON.parse(e.peersJson) as P2pPeer[]); } catch { fn([]); }
    });
  },
  onConnection(fn: (info: P2pConnInfo) => void): Promise<PluginListenerHandle> {
    return native.addListener("connectionChanged", fn);
  },
  onLine(fn: (connId: string, line: string) => void): Promise<PluginListenerHandle> {
    return native.addListener("lineReceived", (e) => fn(e.connId, e.line));
  },
  onSocketOpen(fn: (connId: string) => void): Promise<PluginListenerHandle> {
    return native.addListener("socketOpen", (e) => fn(e.connId));
  },
  onSocketClosed(fn: (connId: string) => void): Promise<PluginListenerHandle> {
    return native.addListener("socketClosed", (e) => fn(e.connId));
  },
};
