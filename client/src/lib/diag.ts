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
};

export const diag = {
  setSig(s: DiagSnapshot["sig"]) { state.sig = s; },
  log(dir: "tx" | "rx", type: string) {
    const counts = dir === "tx" ? state.countsTx : state.countsRx;
    counts[type] = (counts[type] ?? 0) + 1;
    state.events = [...state.events.slice(-11), { at: Date.now(), dir, type }];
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
  setAudioEl(s: string) { state.audioEl = s; },
  setRoute(s: string) { state.route = s; },
  snapshot(): DiagSnapshot { return { ...state, events: [...state.events], countsTx: { ...state.countsTx }, countsRx: { ...state.countsRx }, iceUrls: [...state.iceUrls] }; },
};
