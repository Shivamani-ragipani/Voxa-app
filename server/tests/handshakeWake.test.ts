import { describe, it, expect, beforeAll, afterAll } from "vitest";
import WebSocket from "ws";
import type { Server } from "node:http";
import { buildTalkWakeMessage } from "../src/lib/fcm.js";
import { SERVER_VERSION } from "../src/version.js";
import { PROTOCOL_VERSION } from "@voxa/shared";

/**
 * Step 0 + Bug 2 reproductions (1.7.0):
 *  - Version handshake: the app announces its version + protocol on
 *    connect; the server answers with its own and flags a mismatch.
 *    (A 1.6 app against a pre-1.6 Render deploy — or the reverse —
 *    produces exactly the "peer-online never arrives, Retry forever"
 *    symptoms, and until now nothing anywhere showed it.)
 *  - The talk wake push must be a DATA-ONLY high-priority FCM
 *    message: a `notification` payload is displayed by the system
 *    and does NOT reliably run app code on a killed/backgrounded
 *    phone; a data message with wake=1 is what the native
 *    VoxaMessagingService acts on.
 */

process.env.NODE_ENV = "test";
const A = "66666666-6666-4666-8666-666666666666";
let server: Server; let port = 0;

beforeAll(async () => {
  delete process.env.SUPABASE_URL;
  delete process.env.SUPABASE_SERVICE_ROLE_KEY;
  const { store } = await import("../src/lib/store.js");
  store.reset();
  store.upsertProfile({ id: A, displayName: "Asha", pin: "AAAA2222", status: "online", mutedPeers: new Set<string>() });
  const mod = await import("../src/index.js");
  server = mod.server;
  await new Promise<void>((res) => server.listen(0, res));
  port = (server.address() as { port: number }).port;
});
afterAll(async () => { await new Promise<void>((res) => server.close(() => res())); });

function connectHello(protocol: number): Promise<{ welcome: Record<string, unknown> }> {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(`ws://127.0.0.1:${port}/signal?userId=${A}`);
    const to = setTimeout(() => reject(new Error("no welcome within 3s")), 3_000);
    ws.on("open", () => ws.send(JSON.stringify({ type: "hello", appVersion: "0.0.0-test", protocol })));
    ws.on("message", (d) => {
      try {
        const m = JSON.parse(d.toString()) as Record<string, unknown>;
        if (m.type === "welcome") { clearTimeout(to); ws.close(); resolve({ welcome: m }); }
      } catch { /* keep waiting */ }
    });
    ws.on("error", reject);
  });
}

describe("version handshake", () => {
  it("server answers hello with its version + protocol, compatible when they match", async () => {
    const { welcome } = await connectHello(PROTOCOL_VERSION);
    expect(welcome.serverVersion).toBe(SERVER_VERSION);
    expect(welcome.protocol).toBe(PROTOCOL_VERSION);
    expect(welcome.compatible).toBe(true);
  });
  it("a mismatched protocol is flagged, not silently accepted", async () => {
    const { welcome } = await connectHello(999);
    expect(welcome.compatible).toBe(false);
    expect(welcome.protocol).toBe(PROTOCOL_VERSION);
  });
  it("/api/flags exposes the running server version (how Kabir verifies Render)", async () => {
    const r = await fetch(`http://127.0.0.1:${port}/api/flags`);
    const j = (await r.json()) as Record<string, unknown>;
    expect(j.serverVersion).toBe(SERVER_VERSION);
    expect(j.protocol).toBe(PROTOCOL_VERSION);
  });
});

describe("talk wake push — data-only, high priority", () => {
  it("builds a data-only wake message (no notification payload to just display)", () => {
    const msg = buildTalkWakeMessage("tok123", { fromId: "u1", fromName: "Vani", sess: "s1", ts: 42 });
    expect(msg.notification).toBeUndefined();
    expect(msg.data.kind).toBe("talk");
    expect(msg.data.wake).toBe("1");
    expect(msg.data.friendId).toBe("u1");
    expect(msg.data.sess).toBe("s1");
    expect(msg.android.priority).toBe("HIGH");
    expect(msg.token).toBe("tok123");
  });
});
