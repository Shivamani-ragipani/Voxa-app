import { describe, it, expect, beforeAll, afterAll } from "vitest";
import WebSocket from "ws";
import type { Server } from "node:http";

/**
 * Chaos harness (1.6.0): two simulated clients against the REAL
 * signaling server, with the abuses the brief demands — duplicated
 * messages, a late end for an old session, a sender killed mid-talk,
 * a receiver reconnecting mid-talk (late join), and a reconnect
 * announcement (peer-online, the Bug B fix). Asserts the observable
 * talk-state timeline on the receiving client.
 */

process.env.NODE_ENV = "test";

const A = "44444444-4444-4444-8444-444444444444"; const B = "55555555-5555-4555-8555-555555555555";
let server: Server; let port = 0;

async function connect(id: string): Promise<WebSocket> {
  const ws = new WebSocket(`ws://127.0.0.1:${port}/signal?userId=${id}`);
  await new Promise<void>((res, rej) => { ws.on("open", () => res()); ws.on("error", rej); });
  return ws;
}
function collector(ws: WebSocket): string[] {
  const out: string[] = [];
  ws.on("message", (d) => out.push(d.toString()));
  return out;
}
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
async function until(fn: () => boolean, ms = 4_000): Promise<boolean> {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) { if (fn()) return true; await wait(40); }
  return fn();
}
const send = (ws: WebSocket, m: object) => ws.send(JSON.stringify(m));

beforeAll(async () => {
  delete process.env.SUPABASE_URL;
  delete process.env.SUPABASE_SERVICE_ROLE_KEY;
  const { store } = await import("../src/lib/store.js");
  store.reset();
  const mk = (id: string, name: string, pin: string) => store.upsertProfile({ id, displayName: name, pin, status: "online", mutedPeers: new Set<string>() });
  mk(A, "Asha", "AAAA2222"); mk(B, "Bala", "BBBB3333");
  store.request(A, B); store.setStatus(A, B, "accepted");
  const mod = await import("../src/index.js");
  server = mod.server;
  await new Promise<void>((res) => server.listen(0, res));
  port = (server.address() as { port: number }).port;
});
afterAll(async () => { await new Promise<void>((res) => server.close(() => res())); });

describe("chaos: mangled talk signaling against the real server", () => {
  it("duplicates + a late end for an old session do not kill the live one", async () => {
    const a = await connect(A); const b = await connect(B);
    const gotB = collector(b);
    send(a, { to: B, type: "talk-start", sess: "c1" });
    send(a, { to: B, type: "talk-start", sess: "c1" }); // duplicate
    send(a, { to: B, type: "talk-start", sess: "c2" });  // re-press: new session
    send(a, { to: B, type: "talk-end", sess: "c1" });    // LATE end for the old session
    send(a, { to: B, type: "talk-ping", sess: "c2" });
    expect(await until(() => gotB.some((m) => m.includes('"talk-ping"') && m.includes("c2")))).toBe(true);
    // The server registry must hold c2, not the killed c1: killing
    // the sender now must expire c2 specifically.
    a.close();
    expect(await until(() => gotB.some((m) => m.includes('"talk-expired"') && m.includes("c2")))).toBe(true);
    expect(gotB.some((m) => m.includes('"talk-expired"') && m.includes('"c1"'))).toBe(false);
    b.close();
  });

  it("reconnect announcements: peer-online to friends; a talk addressed to a reconnected SENDER late-joins", async () => {
    const a = await connect(A); const b1 = await connect(B);
    const gotA = collector(a);
    // B talks TO A. A's app dies mid-talk and reopens: the server
    // must (a) tell B that A is back (peer-online → B rebuilds its
    // connection to A), and (b) tell A's fresh socket about the
    // still-live session (talk-live → late join). Note the correct
    // semantics: if the RECEIVER dies, the session A→B is over —
    // its audience is gone — and the sender is told talk-expired
    // (covered by the first chaos test + relay tests).
    send(b1, { to: A, type: "talk-start", sess: "live-1" });
    expect(await until(() => gotA.some((m) => m.includes('"talk-start"') && m.includes("live-1")))).toBe(true);
    // Keep the session's heartbeat alive across the reconnect (the
    // sender's app does this every 2 s while transmitting).
    const beat = setInterval(() => { try { send(b1, { to: A, type: "talk-ping", sess: "live-1" }); } catch { /* closed */ } }, 700);
    a.close();
    // Wait until the server has actually processed the disconnect
    // (peer-offline reaches B) before reconnecting — otherwise the
    // new socket can win the race and the close of the old one is
    // mistaken for the new socket dying.
    const gotBEarly = collector(b1);
    expect(await until(() => gotBEarly.some((m) => m.includes('"peer-offline"') && m.includes(A)))).toBe(true);
    const a2 = await connect(A);
    const gotA2 = collector(a2);
    expect(await until(() => gotA2.some((m) => m.includes('"talk-live"') && m.includes("live-1")))).toBe(true);
    // gotBEarly has been collecting on b1 since before the reconnect,
    // so the peer-online broadcast (fired at connect) is already in it.
    expect(gotBEarly.some((m) => m.includes('"peer-online"') && m.includes(A))).toBe(true);
    send(b1, { to: A, type: "talk-end", sess: "live-1" });
    clearInterval(beat);
    a2.close(); b1.close();
  });

  it("both press at once: sessions in opposite directions coexist; one ending doesn't kill the other", async () => {
    const a = await connect(A); const b = await connect(B);
    const gotA = collector(a); const gotB = collector(b);
    // Simultaneous talk-starts in both directions (the talk-back /
    // cut-in case): sessions are keyed by from→to, so A→B and B→A
    // are independent — neither start clobbers the other.
    send(a, { to: B, type: "talk-start", sess: "ab-1" });
    send(b, { to: A, type: "talk-start", sess: "ba-1" });
    expect(await until(() => gotB.some((m) => m.includes('"talk-start"') && m.includes("ab-1")))).toBe(true);
    expect(await until(() => gotA.some((m) => m.includes('"talk-start"') && m.includes("ba-1")))).toBe(true);
    const { serverSessions } = await import("../src/index.js");
    expect(serverSessions.forUser(B).map((s) => s.id)).toContain("ab-1");
    expect(serverSessions.forUser(A).map((s) => s.id)).toContain("ba-1");
    send(a, { to: B, type: "talk-end", sess: "ab-1" });
    await wait(150);
    expect(serverSessions.forUser(B)).toHaveLength(0);
    expect(serverSessions.forUser(A).map((s) => s.id)).toContain("ba-1"); // the talk-back survives
    send(b, { to: A, type: "talk-end", sess: "ba-1" });
    a.close(); b.close();
  });

  it("server restart of a socket (terminate) still runs cleanup: peer-offline reaches friends", async () => {
    const a = await connect(A); const b = await connect(B);
    const gotB = collector(b);
    await wait(150);
    a.terminate(); // hard kill, no close handshake
    expect(await until(() => gotB.some((m) => m.includes('"peer-offline"') && m.includes(A)))).toBe(true);
    b.close();
  });
});
