/**
 * Voice pipeline diagnostics — the data behind the hidden debug panel
 * (long-press the friend header on the Talk screen).
 *
 * Every stage of a talk reports here: signaling socket state and the
 * last offer/answer/ICE events in each direction, which ICE servers the
 * app actually received (URLs + whether a username/credential were
 * present — never the values), both peer connections' states, the
 * selected candidate pair type from getStats, mic level, and whether
 * remote audio bytes are actually arriving. When a talk fails, this is
 * what shows exactly where it stopped.
 */
export interface PcDiag { ice: string; conn: string; pair: string; }
export interface DiagSnapshot {
  sig: "open" | "connecting" | "closed";
  events: { at: number; dir: "tx" | "rx"; type: string }[];
  countsTx: Record<string, number>;
  countsRx: Record<string, number>;
  iceUrls: string[];
  iceHasUser: boolean;
  iceHasCred: boolean;
  txPc: PcDiag | null;
  rxPc: PcDiag | null;
  micLevel: number;
  rxBytes: number;
  rxPackets: number;
  audioEl: string;
  route: string;
  /** Wall-clock marks (epoch ms) for the most recent talk chain:
   *  press → offer → answer → ICE connected → first audio heard.
   *  The debug panel turns these into the before/after latency proof. */
  timeline: Record<string, number>;
  /** Live RX talk session (1.5.1): id, peer, heartbeat (signal) age,
   *  and whether real audio packets have been seen. signalAgeMs -1
   *  means "no session object" while a peer is active. */
  rxSession: { id: string; peer: string; signalAgeMs: number; packetsSeen: boolean } | null;
  /** Latency/quality from inbound-rtp + candidate-pair stats (1.6.0). */
  rxNet: { rttMs?: number; jitterMs?: number; lost: number; jbMs?: number };
  /** Bytes/packets I have SENT (TX direction), from outbound-rtp. */
  txMedia: { bytes: number; packets: number };
  /** Version handshake (1.7.0): app vs server vs protocol. */
  versions: { app: string; server?: string; protocol: number; serverProtocol?: number; compatible?: boolean };
}

const state: DiagSnapshot = {
  sig: "closed",
  events: [],
  countsTx: {},
  countsRx: {},
  iceUrls: [],
  iceHasUser: false,
  iceHasCred: false,
  txPc: null,
  rxPc: null,
  micLevel: 0,
  rxBytes: 0,
  rxPackets: 0,
  audioEl: "—",
  route: "—",
  timeline: {},
  rxSession: null,
  rxNet: { lost: 0 },
  txMedia: { bytes: 0, packets: 0 },
  versions: { app: "?", protocol: 0 },
};

export const diag = {
  setSig(s: DiagSnapshot["sig"]) { state.sig = s; },
  log(dir: "tx" | "rx", type: string) {
    const counts = dir === "tx" ? state.countsTx : state.countsRx;
    counts[type] = (counts[type] ?? 0) + 1;
    // Smoothness (1.8.1): this used to spread-copy the whole 200
    // event array on EVERY log (every ICE candidate, every signal).
    // Push + shift is the same 200-event window without the copy.
    state.events.push({ at: Date.now(), dir, type });
    if (state.events.length > 200) state.events.shift();
  },
  /** Full diagnostics dump for the panel's Copy button (1.6.0):
   *  last 200 events with timestamps, session + ICE state, net
   *  stats and the connect timeline — paste-able to support. */
  dump(): string {
    const s = this.snapshot();
    const lines = [
      `Voxa diagnostics · ${new Date().toISOString()}`,
      `signaling: ${s.sig} · tx: ${JSON.stringify(s.countsTx)} · rx: ${JSON.stringify(s.countsRx)}`,
      `txPc: ${s.txPc ? `${s.txPc.ice}/${s.txPc.conn} pair=${s.txPc.pair}` : "—"} · rxPc: ${s.rxPc ? `${s.rxPc.ice}/${s.rxPc.conn} pair=${s.rxPc.pair}` : "—"}`,
      `versions: app=${s.versions.app} server=${s.versions.server ?? "?"} protocol app=${s.versions.protocol} server=${s.versions.serverProtocol ?? "?"} compatible=${s.versions.compatible ?? "?"}`,
      `txMedia: packets=${s.txMedia.packets} bytes=${s.txMedia.bytes}`,
      `rxNet: rtt=${s.rxNet.rttMs ?? "—"}ms jitter=${s.rxNet.jitterMs ?? "—"}ms lost=${s.rxNet.lost} jitterBuffer=${s.rxNet.jbMs ?? "—"}ms`,
      `rxSession: ${s.rxSession ? `${s.rxSession.id} peer=${s.rxSession.peer} heartbeatAge=${s.rxSession.signalAgeMs}ms audio=${s.rxSession.packetsSeen}` : "none"} · packets=${s.rxPackets} bytes=${s.rxBytes} · player=${s.audioEl} · route=${s.route}`,
      `timeline: ${JSON.stringify(s.timeline)}`,
      "events (oldest → newest):",
      ...s.events.map((e) => `${new Date(e.at).toISOString()} ${e.dir} ${e.type}`),
    ];
    return lines.join("\n");
  },
  setIce(cfg: RTCConfiguration | null) {
    if (!cfg) return;
    const servers = (cfg.iceServers ?? []) as RTCIceServer[];
    state.iceUrls = servers.flatMap((s) => (Array.isArray(s.urls) ? s.urls : [s.urls]));
    const turn = servers.find((s) => state.iceUrls.some((u) => String(u).startsWith("turn")));
    state.iceHasUser = Boolean(turn?.username);
    state.iceHasCred = Boolean(turn?.credential);
  },
  setTxPc(p: PcDiag | null) { state.txPc = p; },
  setRxPc(p: PcDiag | null) { state.rxPc = p; },
  setMicLevel(v: number) { state.micLevel = v; },
  setRxMedia(bytes: number, packets: number) { state.rxBytes = bytes; state.rxPackets = packets; },
  setRxSession(s: DiagSnapshot["rxSession"]) { state.rxSession = s; },
  setRxNet(n: DiagSnapshot["rxNet"]) { state.rxNet = n; },
  setTxMedia(bytes: number, packets: number) { state.txMedia = { bytes, packets }; },
  setVersions(v: Partial<DiagSnapshot["versions"]>) { state.versions = { ...state.versions, ...v }; },
  setAudioEl(s: string) { state.audioEl = s; },
  setRoute(s: string) { state.route = s; },
  /** Stamp a point in the talk chain (e.g. "press", "offer", "answer",
   *  "ice", "talkRx", "firstAudio"). Later stamps overwrite earlier. */
  mark(name: string) { state.timeline[name] = Date.now(); },
  snapshot(): DiagSnapshot { return { ...state, events: [...state.events], countsTx: { ...state.countsTx }, countsRx: { ...state.countsRx }, iceUrls: [...state.iceUrls], timeline: { ...state.timeline } }; },
};
