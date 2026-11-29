import { useEffect, useState, type ReactNode } from "react";
import { motion, AnimatePresence } from "framer-motion";
import { diag, type DiagSnapshot } from "../lib/diag";

/**
 * Hidden voice-pipeline diagnostics. Long-press the friend's name
 * card on the Talk screen to open. Shows every stage a talk passes
 * through — signaling, ICE config, both peer connections, candidate
 * pair, mic, remote-audio arrival, audio route — so a failure points
 * at its own stage instead of hiding behind "Connecting…".
 * Credential VALUES are never shown, only whether they were present.
 */
function Row({ k, v }: { k: string; v: string }) {
  return <div className="flex gap-2 py-[3px] border-b border-white/5 last:border-0"><span className="text-mist/50 shrink-0 w-[118px]">{k}</span><span className="text-mist break-all">{v}</span></div>;
}
function Section({ title, children }: { title: string; children: ReactNode }) {
  return <div className="mt-3"><p className="text-[11px] font-bold tracking-wide text-cyanx uppercase">{title}</p><div className="mt-1">{children}</div></div>;
}

export default function DebugPanel({ open, onClose, friendName }: { open: boolean; onClose: () => void; friendName: string }) {
  const [copied, setCopied] = useState(false);
  const [snap, setSnap] = useState<DiagSnapshot>(() => diag.snapshot());
  useEffect(() => {
    if (!open) return;
    setSnap(diag.snapshot());
    const t = window.setInterval(() => setSnap(diag.snapshot()), 500);
    return () => window.clearInterval(t);
  }, [open ]);
  const counts = (c: Record<string, number>) => Object.entries(c).map(([k, v]) => `${k}×${v}`).join("  ") || "none yet";
  return (
    <AnimatePresence>
      {open && (
        <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm flex items-end sm:items-center justify-center p-3" onClick={onClose}>
          <motion.div initial={{ y: 24, opacity: 0 }} animate={{ y: 0, opacity: 1 }} exit={{ y: 24, opacity: 0 }} transition={{ duration: 0.25 }} className="glass-deep rounded-[24px] w-full max-w-[440px] max-h-[82vh] overflow-y-auto p-4 text-[12px] leading-relaxed" onClick={(e) => e.stopPropagation()}>
            <div className="flex items-center justify-between gap-2">
              <p className="font-display font-bold text-[15px]">Voice diagnostics · {friendName}</p>
              <div className="flex gap-2 shrink-0">
                <button type="button" onClick={() => { void navigator.clipboard?.writeText(diag.dump()).catch(() => {}); setCopied(true); window.setTimeout(() => setCopied(false), 1600); }} className="min-h-[40px] px-3 rounded-full bg-cyanx/25 text-sm font-semibold active:scale-95 transition-transform">{copied ? "Copied ✓" : "Copy diagnostics"}</button>
                <button type="button" onClick={onClose} className="min-h-[40px] px-3 rounded-full bg-white/10 text-sm font-semibold active:scale-95 transition-transform">Close</button>
              </div>
            </div>
            <Section title="Versions (app vs server)">
              <Row k="App" v={snap.versions.app} />
              <Row k="Server" v={snap.versions.server ?? "no answer yet (old server?)"} />
              <Row k="Protocol" v={`app ${snap.versions.protocol} · server ${snap.versions.serverProtocol ?? "?"}`} />
              <Row k="Match" v={snap.versions.compatible === undefined ? "unknown — handshake not answered" : snap.versions.compatible ? "✓ same release family" : "⚠ MISMATCH — deploy the matching server/app"} />
            </Section>
            <Section title="Signaling">
              <Row k="Socket" v={snap.sig} />
              <Row k="Sent by me" v={counts(snap.countsTx)} />
              <Row k="Received" v={counts(snap.countsRx)} />
              <Row k="Last events" v={snap.events.slice(-5).map((e) => `${e.dir === "tx" ? "→" : "←"} ${e.type}`).join("  ") || "none yet"} />
            </Section>
            <Section title="Last talk timeline">
              {(() => { const t = snap.timeline; const d = (a?: number, b?: number) => (a !== undefined && b !== undefined && b >= a) ? `${b - a} ms` : "—";
                return <>
                  <Row k="Press → offer sent" v={d(t.press, t.offer)} />
                  <Row k="Offer → answer" v={d(t.offer, t.answer)} />
                  <Row k="Answer → ICE connected" v={d(t.answer, t.ice)} />
                  <Row k="Press → connected (total)" v={d(t.press, t.ice)} />
                  <Row k="Friend's talk → first audio heard" v={d(t.talkRx, t.firstAudio)} />
                </>; })()}
            </Section>
            <Section title="ICE servers (from backend)">
              <Row k="URLs" v={snap.iceUrls.join(", ") || "not fetched yet"} />
              <Row k="TURN username" v={snap.iceUrls.some((u) => u.startsWith("turn")) ? (snap.iceHasUser ? "present" : "MISSING") : "no TURN server"} />
              <Row k="TURN credential" v={snap.iceUrls.some((u) => u.startsWith("turn")) ? (snap.iceHasCred ? "present" : "MISSING") : "no TURN server"} />
            </Section>
            <Section title="My connection (sending)">
              <Row k="ICE / conn" v={snap.txPc ? `${snap.txPc.ice} / ${snap.txPc.conn}` : "no session yet (open this screen, then hold)"} />
              <Row k="Candidate pair" v={snap.txPc?.pair ?? "—"} />
              <Row k="Audio sent" v={snap.txMedia.packets > 0 ? `${snap.txMedia.packets} packets · ${(snap.txMedia.bytes / 1024).toFixed(1)} KB` : "nothing sent yet"} />
              <Row k="Mic level" v={snap.micLevel > 0.03 ? `moving (${snap.micLevel.toFixed(2)})` : "silent / not transmitting"} />
            </Section>
            <Section title="Their connection (receiving)">
              <Row k="ICE / conn" v={snap.rxPc ? `${snap.rxPc.ice} / ${snap.rxPc.conn}` : "no incoming session"} />
              <Row k="Candidate pair" v={snap.rxPc?.pair ?? "—"} />
              <Row k="Audio arriving" v={snap.rxPackets > 0 ? `${snap.rxPackets} packets · ${(snap.rxBytes / 1024).toFixed(1)} KB` : "no packets yet"} />
              <Row k="Talk session" v={snap.rxSession ? `${snap.rxSession.id} · heartbeat ${snap.rxSession.signalAgeMs < 0 ? "—" : `${(snap.rxSession.signalAgeMs / 1000).toFixed(1)}s ago`} · audio ${snap.rxSession.packetsSeen ? "flowing" : "none yet"}` : "none"} />
              <Row k="Round-trip" v={snap.rxNet.rttMs !== undefined ? `${snap.rxNet.rttMs} ms` : "—"} />
              <Row k="Jitter / buffer" v={`${snap.rxNet.jitterMs !== undefined ? `${snap.rxNet.jitterMs} ms` : "—"} / ${snap.rxNet.jbMs !== undefined ? `${snap.rxNet.jbMs} ms` : "—"}`} />
              <Row k="Packets lost" v={String(snap.rxNet.lost)} />
              <Row k="Player" v={snap.audioEl} />
            </Section>
            <Section title="Audio route (Android)">
              <Row k="State" v={snap.route} />
            </Section>
            <p className="mt-3 text-mist/50">How to read it: if the other phone never shows an incoming session, the offer isn't arriving (signaling). If ICE stays on "checking" with pair host/host on the same Wi-Fi, the local network is blocking it. If packets arrive but the player says BLOCKED, tap anywhere once — Android wants one tap before sound. Pair "relay" means the TURN server is carrying the voice.</p>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
