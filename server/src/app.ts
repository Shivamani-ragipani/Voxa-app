import "dotenv/config";
import express from "express";
import cors from "cors";
import helmet from "helmet";
import { api } from "./routes/api.js";
export function createApp(){
  const app = express();
  const origins = (process.env.CORS_ORIGINS ?? "http://localhost:5173").split(",").map((s) => s.trim()).filter(Boolean);
  app.use(helmet());
  app.use(cors({ origin: origins, credentials: true }));
  app.use(express.json({ limit: "100kb" }));
  app.get("/health", (_req, res) => res.json({ ok: true, service: "voxa-server", relay: process.env.SUPABASE_URL && process.env.SUPABASE_SERVICE_ROLE_KEY ? "supabase" : "memory" }));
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
