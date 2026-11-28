import "dotenv/config";
import express from "express";
import cors from "cors";
import helmet from "helmet";
import { api } from "./routes/api.js";
export function createApp(){
  const app = express();
  const origins = (process.env.CORS_ORIGINS ?? "http://localhost:5173").split(",");
  app.use(helmet());
  app.use(cors({ origin: origins, credentials: true }));
  app.use(express.json({ limit: "100kb" }));
  app.get("/health", (_req, res) => res.json({ ok: true, service: "voxa-server" }));
  app.use("/api", api);
  app.use((_req, res) => res.status(404).json({ error: "Not found" }));
  return app;
}
