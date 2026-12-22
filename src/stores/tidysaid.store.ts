// What the daily clean-ups have already said they can't do, so each says it once and not every day.
//
//   camp/tidy-said.json   { uploads?: "why", reports?: "why" }
//
// A clean-up's reason stays here for as long as it stands. Once that clean-up can do its work again it
// goes, and the same reason coming back is news again.
import { readJsonFile, writeJsonAtomic } from "../utils/atomic.js";
import { campFile } from "../config/paths.js";

const PATH = campFile("tidy-said.json");
export type Tidy = "uploads" | "reports";

// Whether this reason is news. No reason: there's nothing in its way (any more).
export function newlyStuck(tidy: Tidy, why?: string): boolean {
  const raw = readJsonFile(PATH, null) as any;
  const said: Partial<Record<Tidy, string>> = raw && typeof raw === "object" && !Array.isArray(raw) ? raw : {};
  if (said[tidy] === why) return false;
  const { [tidy]: _, ...rest } = said;
  writeJsonAtomic(PATH, why ? { ...rest, [tidy]: why } : rest);
  return !!why;
}
