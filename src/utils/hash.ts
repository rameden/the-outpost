// A SHA-256 hash as hex, which several parts of the camp had each written out for themselves.
import { createHash, timingSafeEqual } from "node:crypto";

// Whether what was given is the secret (a key, a token). Compared in constant time, so how long
// a wrong one takes says nothing about how much of it was right.
export function sameSecret(given: unknown, secret: string): boolean {
  if (typeof given !== "string") return false;
  const g = Buffer.from(given), s = Buffer.from(secret);
  return g.length === s.length && timingSafeEqual(g, s);
}

// The SHA-256 of text (as UTF-8) or bytes, as 64 hex characters, or only the first length of them.
export const sha256 = (data: string | Buffer, length?: number) => {
  const hex = createHash("sha256").update(data).digest("hex");
  return length === undefined ? hex : hex.slice(0, length);
};
