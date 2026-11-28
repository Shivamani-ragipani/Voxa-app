import type { Request, Response, NextFunction } from "express";
import jwt from "jsonwebtoken";
import { createPublicKey, type JsonWebKey } from "node:crypto";
export interface AuthedRequest extends Request { userId?: string }
// JWKS cache (Supabase signs with ES256 via JWKS — no shared secret needed)
let jwksCache: { keys: (JsonWebKey & { kid?: string })[]; at: number } | null = null;
async function fetchJwks(url: string) {
  if (jwksCache && Date.now() - jwksCache.at < 10 * 60_000) return jwksCache.keys;
  const r = await fetch(url); if (!r.ok) throw new Error("JWKS fetch failed");
  const body = (await r.json()) as { keys: (JsonWebKey & { kid?: string })[] };
  jwksCache = { keys: body.keys, at: Date.now() }; return body.keys;
}
export async function verifyToken(token: string): Promise<string | null> {
  const jwksUrl = process.env.SUPABASE_JWKS_URL; const secret = process.env.SUPABASE_JWT_SECRET;
  try {
    if (jwksUrl) {
      const keys = await fetchJwks(jwksUrl);
      const decoded = jwt.decode(token, { complete: true });
      const kid = decoded && typeof decoded === "object" ? (decoded.header as { kid?: string }).kid : undefined;
      const jwk = keys.find((k) => k.kid === kid) ?? keys[0]; if (!jwk) return null;
      const payload = jwt.verify(token, createPublicKey({ key: jwk, format: "jwk" }), { algorithms: ["ES256", "RS256"] }) as { sub: string };
      return payload.sub;
    }
    if (secret) { const payload = jwt.verify(token, secret, { algorithms: ["HS256"] }) as { sub: string }; return payload.sub; }
    if (process.env.NODE_ENV !== "production" && token.startsWith("dev:")) return token.slice(4);
  } catch { /* fall through */ }
  return null;
}
export function requireAuth(req: AuthedRequest, res: Response, next: NextFunction) {
  const header = req.headers.authorization;
  if (!header?.startsWith("Bearer ")) return res.status(401).json({ error: "Missing token" });
  const token = header.slice(7);
  const jwksUrl = process.env.SUPABASE_JWKS_URL;
  const secret = process.env.SUPABASE_JWT_SECRET;
  if (jwksUrl) {
    void (async () => {
      try {
        const keys = await fetchJwks(jwksUrl);
        const decoded = jwt.decode(token, { complete: true });
        const kid = decoded && typeof decoded === "object" ? (decoded.header as { kid?: string }).kid : undefined;
        const jwk = keys.find((k) => k.kid === kid) ?? keys[0];
        if (!jwk) return res.status(401).json({ error: "Unknown signing key" });
        const key = createPublicKey({ key: jwk, format: "jwk" });
        const payload = jwt.verify(token, key, { algorithms: ["ES256", "RS256"] }) as { sub: string };
        req.userId = payload.sub; return next();
      } catch { return res.status(401).json({ error: "Invalid token" }); }
    })();
    return;
  }
  if (!secret) {
    if (process.env.NODE_ENV !== "production" && token.startsWith("dev:")) { req.userId = token.slice(4); return next(); }
    return res.status(500).json({ error: "Auth not configured" });
  }
  try { const payload = jwt.verify(token, secret, { algorithms: ["HS256"] }) as { sub: string }; req.userId = payload.sub; return next(); }
  catch { return res.status(401).json({ error: "Invalid token" }); }
}
