// Which way a model took its tools the last time it refused another, kept in
// camp/cache/tool-routes.json so a start of the server doesn't pay for the same refusals again.
// "none": on chat completions with its reasoning off; "effort": there at an effort level;
// "responses": its calls with tools go through the Responses API; "responses-only": every call
// does. It's a cache: delete the file and each model is asked the first way again. One that
// can't be read is taken as empty, and written over by the next route learned.

import { mkdirSync, readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { campDir } from "../config/paths.js";
import { writeJsonAtomic } from "../utils/atomic.js";

export type ToolRoute = "none" | "effort" | "responses" | "responses-only";
const ROUTES: readonly string[] = ["none", "effort", "responses", "responses-only"];

export const toolRoutesPath = (): string => campDir("cache", "tool-routes.json");

// Read once for each outpost folder the process works in (tests move between them).
const held = new Map<string, Map<string, ToolRoute>>();
function routes(): Map<string, ToolRoute> {
  const at = resolve(toolRoutesPath());
  let known = held.get(at);
  if (known) return known;
  known = new Map();
  try {
    const kept = JSON.parse(readFileSync(at, "utf8"));
    if (kept && typeof kept === "object" && !Array.isArray(kept)) {
      for (const [model, way] of Object.entries(kept)) if (ROUTES.includes(way as string)) known.set(model, way as ToolRoute);
    }
  } catch { /* none kept yet, or unreadable: nothing is known */ }
  held.set(at, known);
  return known;
}

// model: "<provider>:<model id>".
export const toolRoute = (model: string): ToolRoute | undefined => routes().get(model);

export function rememberToolRoute(model: string, way: ToolRoute): void {
  const known = routes();
  if (known.get(model) === way) return;
  known.set(model, way);
  try {
    mkdirSync(dirname(toolRoutesPath()), { recursive: true });
    writeJsonAtomic(toolRoutesPath(), Object.fromEntries([...known].sort(([a], [b]) => a.localeCompare(b))));
  } catch { /* not kept: it's still known until the server stops */ }
}

// For tests: what's on disk is read again.
export const forgetToolRoutes = (): void => held.clear();
