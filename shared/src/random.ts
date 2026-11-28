// Works in Node (server/tests) — browser build inlines via Vite alias to crypto.getRandomValues shim in client
export function randomBytes(n: number): Uint8Array {
  const g = globalThis as unknown as { crypto: Crypto };
  const arr = new Uint8Array(n);
  g.crypto.getRandomValues(arr);
  return arr;
}
