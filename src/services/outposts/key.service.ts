// The camp's key as this server holds it (kept between starts: campToken in signin.service.ts), and
// whether what a request gave is that key.

import { timingSafeEqual } from "node:crypto";
import { campToken } from "./signin.service.js";

export const TOKEN = campToken();

// Is this the camp's key? Compared in constant time, so how long a wrong one takes says nothing
// about how much of it was right.
const KEY = Buffer.from(TOKEN);
export function isKey(given: unknown): boolean {
  if (typeof given !== "string") return false;
  const g = Buffer.from(given);
  return g.length === KEY.length && timingSafeEqual(g, KEY);
}
