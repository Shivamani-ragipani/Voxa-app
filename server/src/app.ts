import "dotenv/config";
import express from "express";
import cors from "cors";
import helmet from "helmet";
import { api } from "./routes/api.js";
import { SERVER_VERSION } from "./version.js";
import { PROTOCOL_VERSION } from "@voxa/shared";
export function createApp(){
  const app = express();
  const origins = (process.env.CORS_ORIGINS ?? "http://localhost:5173").split(",").map((s) => s.trim()).filter(Boolean);
  app.use(helmet());
  app.use(cors({ origin: origins, credentials: true }));
  app.use(express.json({ limit: "100kb" }));
  // /health actually checks the database now (cached 15 s so health
  // probes don't hammer it): a green "ok" used to hide a dead relay —
  // the exact failure that silently ate every voice message in 1.3.5.
  // Still HTTP 200 when the DB is down, so the host doesn't restart-
  // loop the service; the truth is in the payload.
  let dbCache: { at: number; state: string } = { at: 0, state: "unknown" };
  app.get("/health", async (_req, res) => {
    const configured = !!(process.env.SUPABASE_URL && process.env.SUPABASE_SERVICE_ROLE_KEY);
    let db = configured ? dbCache.state : "unconfigured";
    if (configured && Date.now() - dbCache.at > 15_000) {
      try {
        const svc = process.env.SUPABASE_SERVICE_ROLE_KEY as string;
        const h: Record<string, string> = svc.startsWith("sb_secret_") || svc.startsWith("sb_publishable_")
          ? { apikey: svc }
          : { apikey: svc, Authorization: `Bearer ${svc}` };
        const r = await fetch(`${process.env.SUPABASE_URL}/rest/v1/profiles?select=id&limit=1`, { headers: h, signal: AbortSignal.timeout(2_500) });
        db = r.ok ? "up" : "down";
      } catch { db = "down"; }
      dbCache = { at: Date.now(), state: db };
    }
    res.json({ ok: true, service: "voxa-server", relay: configured ? "supabase" : "memory", db, serverVersion: SERVER_VERSION, protocol: PROTOCOL_VERSION });
  });
  // Feature flags + versions (moved here in 1.7.0): this route used
  // to be registered in index.ts AFTER createApp's 404 handler, so
  // it could never be reached — /api/flags silently 404'd and every
  // client fell back to defaults (which happened to match the
  // intended default, so nobody noticed until a test looked).
  app.get("/api/flags", (_req, res) => { res.json({ autoListen: process.env.VOXA_AUTO_LISTEN === "true", serverVersion: SERVER_VERSION, protocol: PROTOCOL_VERSION }); });
  app.use("/api", api);
  app.use((_req, res) => res.status(404).json({ error: "Not found" }));
  // Safety net: no async rejection or handler bug should ever crash the
  // process or leak a stack trace to a client.
  app.use((err: unknown, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
    console.error("Unhandled route error:", err instanceof Error ? err.message : err);
    if (!res.headersSent) res.status(500).json({ error: "Internal error" });
  });
  return app;
}
