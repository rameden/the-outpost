// A SHA-256 hash as hex, which several parts of the camp had each written out for themselves.
import { createHash } from "node:crypto";

// The SHA-256 of text (as UTF-8) or bytes, as 64 hex characters, or only the first length of them.
export const sha256 = (data: string | Buffer, length?: number) => {
  const hex = createHash("sha256").update(data).digest("hex");
  return length === undefined ? hex : hex.slice(0, length);
};
