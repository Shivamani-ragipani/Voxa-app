import { createHmac } from "node:crypto";
// coturn use-auth-secret: username = expiry, credential = base64(HMAC-SHA1(secret, username))
export function turnCredentials(userId: string, secret: string, ttl = 3600) {
  const expiry = Math.floor(Date.now() / 1000) + ttl;
  const username = `${expiry}:${userId}`;
  const credential = createHmac("sha1", secret).update(username).digest("base64");
  return { username, credential, ttl };
}
