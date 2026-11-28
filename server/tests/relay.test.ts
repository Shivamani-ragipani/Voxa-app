import { describe, it, expect, beforeAll, afterAll } from "vitest";
import type { Server } from "node:http";
import WebSocket from "ws";
import { store } from "../src/lib/store.js";

// End-to-end relay simulation against the REAL signaling server
// (in-memory mode): two clients, the full talk message family, the
// allow-list, the friendship gate, and the peer-offline broadcast.
const A = "11111111-1111-4111-8111-111111111111";
const B = "22222222-2222-4222-8222-222222222222";
const C = "33333333-3333-4333-8333-333333333333"; // stranger

let server: Server;
let port = 0;

function connect(userId: string): Promise<WebSocket> {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(`ws://127.0.0.1:${port}/signal?userId=${userId}`);
    ws.on("open", () => resolve(ws));
    ws.on("error", reject);
  });
}
function collector(ws: WebSocket): string[] {
  const got: string[] = [];
  ws.on("message", (d) => got.push(d.toString()));
  return got;
}
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
async function until(fn: () => boolean, ms = 2_500): Promise<boolean> {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) { if (fn()) return true; await wait(40); }
  return fn();
}

beforeAll(async () => {
  delete process.env.SUPABASE_URL;
  delete process.env.SUPABASE_SERVICE_ROLE_KEY;
  store.reset();
  const mk = (id: string, name: string, pin: string) => store.upsertProfile({ id, displayName: name, pin, status: "online", mutedPeers: new Set<string>() });
  mk(A, "Asha", "AAAA2222"); mk(B, "Bala", "BBBB3333"); mk(C, "Cira", "CCCC4444");
  store.request(A, B); store.setStatus(A, B, "accepted");
  const mod = await import("../src/index.js");
  server = mod.server;
  await new Promise<void>((res) => server.listen(0, res));
  port = (server.address() as { port: number }).port;
});
afterAll(async () => { await new Promise<void>((res) => server.close(() => res())); });

describe("signaling relay — talk session family", () => {
  it("relays talk-start, talk-ping and talk-end between friends, with the session id intact", async () => {
    const a = await connect(A); const b = await connect(B);
    const gotB = collector(b);
    a.send(JSON.stringify({ to: B, type: "talk-start", sess: "sess-1" }));
    expect(await until(() => gotB.some((m) => m.includes('"talk-start"') && m.includes("sess-1")))).toBe(true);
    a.send(JSON.stringify({ to: B, type: "talk-ping", sess: "sess-1" }));
    expect(await until(() => gotB.some((m) => m.includes('"talk-ping"')))).toBe(true);
    a.send(JSON.stringify({ to: B, type: "talk-end", sess: "sess-1" }));
    expect(await until(() => gotB.some((m) => m.includes('"talk-end"')))).toBe(true);
    a.close(); b.close();
  });

  it("drops unknown message types and messages to non-friends", async () => {
    const a = await connect(A); const c = await connect(C);
    const gotC = collector(c);
    a.send(JSON.stringify({ to: C, type: "talk-start", sess: "x" })); // not friends → dropped
    a.send(JSON.stringify({ to: C, type: "bogus-type" }));           // not allow-listed → dropped
    await wait(600);
    expect(gotC).toHaveLength(0);
    a.close(); c.close();
  });

  it("server declares the session dead (talk-expired) when the sender disconnects mid-talk", async () => {
    const a = await connect(A); const b = await connect(B);
    const gotB = collector(b);
    a.send(JSON.stringify({ to: B, type: "talk-start", sess: "sess-doomed" }));
    expect(await until(() => gotB.some((m) => m.includes('"talk-start"')))).toBe(true);
    a.close(); // sender vanishes mid-talk: no talk-end will ever come
    expect(await until(() => gotB.some((m) => m.includes('"talk-expired"') && m.includes("sess-doomed")))).toBe(true);
    b.close();
  });

  it("broadcasts peer-offline to friends when a socket disconnects", async () => {
    const a = await connect(A); const b = await connect(B);
    const gotB = collector(b);
    await wait(150); // both registered
    a.close();
    expect(await until(() => gotB.some((m) => m.includes('"peer-offline"') && m.includes(A)))).toBe(true);
    b.close();
  });
});
