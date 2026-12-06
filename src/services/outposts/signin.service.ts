// Signing in to mission control: the page's key, and the one-time codes it's traded for.
//
// The link the camp prints carries a sign-in code, not the key: good once, for one browser. The
// page trades it for the key (POST /api/login) and keeps the key in that browser's own storage
// for this address and port, which no other site or local server can read. So nothing lasting
// ends up in the browser's history, the address bar, or a bookmark, and after the first time
// http://localhost:<port>/ opens by itself. (A cookie would have been simpler, but browsers send
// a cookie to every port on a host: any other local server you opened would be handed it.)
import { readFileSync } from "node:fs";
import { randomBytes } from "node:crypto";
import { writeAtomic } from "../../utils/atomic.js";
import { campFile } from "../../config/paths.js";

// The page's key. It's kept in camp/.token (yours alone to read, and off limits to the crew's
// tools) and used again on the next start, so a tab you left open carries on after the camp
// restarts instead of being locked out. Start with CAMP_NEW_TOKEN=1 (or delete the file) for a new one.
const TOKEN_PATH = campFile(".token");
export function campToken(): string {
  if (process.env.CAMP_NEW_TOKEN !== "1") {
    try {
      const kept = readFileSync(TOKEN_PATH, "utf8").trim();
      if (/^[0-9a-f]{48}$/.test(kept)) return kept;
    } catch { /* none yet */ }
  }
  const fresh = randomBytes(24).toString("hex");
  try { writeAtomic(TOKEN_PATH, fresh + "\n", { mode: 0o600 }); } catch { /* it still works for this launch */ }
  return fresh;
}

const signInCodes = new Map<string, number>(); // code → when it lapses (Infinity: when it's used, or the camp stops)
// lasts: how long the code is good for, in minutes. The ones the camp's own terminal prints keep
// until used; one made from the page, for another device, lapses after ten minutes.
export function newSignInCode(lasts = Infinity): string {
  const code = randomBytes(16).toString("hex");
  signInCodes.set(code, lasts === Infinity ? Infinity : Date.now() + lasts * 60_000);
  if (signInCodes.size > 20) signInCodes.delete(signInCodes.keys().next().value!); // the oldest unused ones lapse
  return code;
}
export const takeSignInCode = (code: string) => { const until = signInCodes.get(code); signInCodes.delete(code); return until !== undefined && Date.now() < until; };
