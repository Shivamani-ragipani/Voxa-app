import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { createServer, type Server } from "node:http";
import { createApp } from "../src/app.js";
import { store } from "../src/lib/store.js";
let base = ""; let server: Server;
const H = (u: string) => ({ Authorization: `Bearer dev:${u}`, "Content-Type": "application/json" });
async function call(method: string, path: string, user: string, body?: unknown){ const r = await fetch(`${base}${path}`, { method, headers: H(user), body: body ? JSON.stringify(body) : undefined }); return { status: r.status, json: await r.json().catch(()=>({})) }; }
beforeAll(async () => { store.reset(); server = createServer(createApp()); await new Promise<void>((res)=>server.listen(0, res)); const addr = server.address() as { port: number }; base = `http://127.0.0.1:${addr.port}`; });
afterAll(async () => { await new Promise<void>((res)=>server.close(()=>res())); });
describe("Voxa API end-to-end", () => {
  it("health is ok", async () => { const r = await fetch(`${base}/health`); expect(r.status).toBe(200); expect((await r.json()).ok).toBe(true); });
  it("rejects unauthenticated calls", async () => { const r = await fetch(`${base}/api/turn-credentials`); expect(r.status).toBe(401); });
  it("creates profiles and rejects a duplicate PIN", async () => {
    expect((await call("POST","/api/profile","alice",{displayName:"Alice",pin:"ACEG2345",status:"online"})).status).toBe(200);
    expect((await call("POST","/api/profile","bob",{displayName:"Bob",pin:"BUDX5678",status:"online"})).status).toBe(200);
    expect((await call("POST","/api/profile","carol",{displayName:"Carol",pin:"ACEG2345"})).status).toBe(409);
    expect((await call("POST","/api/profile","carol",{displayName:"Carol",pin:"BAD PIN!"})).status).toBe(400);
  });
  it("PIN lookup is enumeration-safe (identical response, real or fake)", async () => {
    const real = await call("POST","/api/friends/lookup","alice",{pin:"BUDX5678"});
    const fake = await call("POST","/api/friends/lookup","alice",{pin:"ZZZZ9999"});
    expect(real.json).toEqual(fake.json);
  });
  it("strangers cannot talk or poke", async () => {
    // alice->bob is only pending at this point
    const t = await call("POST","/api/talk/authorize","alice",{toId:"bob"}); expect(t.json.ok).toBe(false);
    const p = await call("POST","/api/pokes","alice",{toId:"bob",variant:"hey"}); expect(p.status).toBe(403);
  });
  it("after accept, talk is authorised and pokes work with a cooldown", async () => {
    expect((await call("POST","/api/friends/accept","bob",{otherId:"alice"})).status).toBe(200);
    const t = await call("POST","/api/talk/authorize","alice",{toId:"bob"}); expect(t.json.ok).toBe(true);
    for (let i=0;i<3;i++) expect((await call("POST","/api/pokes","alice",{toId:"bob",variant:"buzz"})).status).toBe(200);
    expect((await call("POST","/api/pokes","alice",{toId:"bob",variant:"buzz"})).status).toBe(429);
  });
  it("DND blocks talk, and blocking ends everything", async () => {
    await call("POST","/api/profile","bob",{displayName:"Bob",pin:"BUDX5678",status:"dnd"});
    const t = await call("POST","/api/talk/authorize","alice",{toId:"bob"}); expect(t.json.ok).toBe(false); expect(t.json.reason).toBe("dnd");
    await call("POST","/api/profile","bob",{displayName:"Bob",pin:"BUDX5678",status:"online"});
    await call("POST","/api/friends/block","bob",{otherId:"alice"});
    const t2 = await call("POST","/api/talk/authorize","alice",{toId:"bob"}); expect(t2.json.ok).toBe(false); expect(t2.json.reason).toBe("blocked");
  });
  it("TURN credentials fall back to STUN when no secret is configured", async () => {
    const r = await call("GET","/api/turn-credentials","alice"); expect(r.status).toBe(200); expect(JSON.stringify(r.json)).toContain("stun.l.google.com");
  });
  it("unknown routes 404 as JSON", async () => { const r = await fetch(`${base}/api/nope`, { headers: H("alice") }); expect(r.status).toBe(404); });
});
