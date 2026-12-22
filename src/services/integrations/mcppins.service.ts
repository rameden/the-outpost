// What each MCP server's tools looked like when you last agreed to them, so a server that changes
// a tool later (a new one, or a description or input schema rewritten to steer the crew) can't do
// it quietly. mcp.service.ts asks here each time it connects:
//  - The first time a server connects (or the first time at a new address or command), every tool
//    it has is taken as it is: you added it to camp/mcp.json, so you trust it as it stands.
//  - After that, a tool that's new, or whose name, description, input schema or annotations differ
//    from what's kept, is held back from the crew until you press Accept on the server's card. The
//    others keep working. A tool that's gone needs nothing from you.
// Each tool is kept as a hash of those parts written in one fixed order, in camp/mcp-pins.json:
// not a secret, but the crew's tools can neither read nor write it (PRIVATE_CAMP_FILES), so a crew
// member can't accept a change for you. It's its own file, not camp/mcp-auth.json, because a
// local server has tools to pin and no sign-in.
// Beside each hash is what the tool said then (its view: description, input schema and hints, each
// cut to a length), so a change can be shown against it before you accept it. Pins written before
// views were kept have none: the earlier version of a tool changed since then can't be shown, and
// says so. One that hasn't changed gets its view the next time the server connects.

import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { campFile } from "../../config/paths.js";
import { changingFile, writeJsonAtomic } from "../../utils/atomic.js";

export const MCP_PINS_PATH = campFile("mcp-pins.json");

// The parts of a tool that are pinned.
export type PinnedTool = { name: string; description?: string; inputSchema?: unknown; annotations?: unknown };
// What's shown of a tool when it changes: its description, its input schema written out with its
// keys in order, and its hints (readOnlyHint, destructiveHint…), as the server wrote them, with the
// characters nobody can see written as ⟨U+…⟩ and each part cut to a length (cut says one was).
// It's the server's text: the page shows it as text, never as markup.
export type ToolView = { description: string; schema: string; hints: Record<string, string | number | boolean | null>; cut?: true };
// A tool that's new or changed since you accepted it. was: what it said when you did (null when that
// wasn't kept: a pin from before views were); none for a new one. hash: what it is now, for the
// accept to name, so a tool that changes again between your look and your yes isn't taken.
export type ToolChange = { name: string; change: "new" | "changed"; hash: string; was?: ToolView | null; now: ToolView };
// camp/mcp-pins.json, by server name: where the server was (its url, or its command line), each
// tool's hash, and each tool's view as it was when accepted (as many as fit in VIEWS_KEPT).
type Pins = { at: string; tools: Record<string, string>; views?: Record<string, ToolView> };

function readAll(): Record<string, Pins> {
  try {
    const servers = JSON.parse(readFileSync(MCP_PINS_PATH, "utf8"))?.servers;
    return servers && typeof servers === "object" && !Array.isArray(servers) ? servers : {};
  } catch { return {}; }
}
const writeAll = (servers: Record<string, Pins>) => writeJsonAtomic(MCP_PINS_PATH, { servers }, { mode: 0o600 });
function pinsOf(name: string, at: string): Pins | undefined {
  const all = readAll();
  const p = Object.hasOwn(all, name) ? all[name] : undefined;
  return p && typeof p === "object" && p.at === at && p.tools && typeof p.tools === "object" ? p : undefined;
}
const viewIn = (p: Pins, tool: string): ToolView | undefined => {
  const v = p.views && typeof p.views === "object" && Object.hasOwn(p.views, tool) ? p.views[tool] : undefined;
  return v && typeof v === "object" && typeof v.description === "string" && typeof v.schema === "string" && v.hints && typeof v.hints === "object" ? v : undefined;
};
// A server's pins written down, with as many views as fit (a server with thousands of tools, or a
// hostile one, can't make the file grow without end: past VIEWS_KEPT a tool's view isn't kept, and
// a change to it says the earlier version wasn't kept).
const VIEWS_KEPT = 512_000; // characters of views kept for one server
function pinsFor(at: string, tools: Record<string, string>, views: Record<string, ToolView>): Pins {
  const kept: Record<string, ToolView> = {};
  let size = 0;
  for (const n of Object.keys(tools).sort()) {
    const v = Object.hasOwn(views, n) ? views[n] : undefined;
    if (!v) continue;
    size += JSON.stringify(v).length;
    if (size > VIEWS_KEPT) break;
    kept[n] = v;
  }
  return { at, tools, views: kept };
}

// How much of each part of a tool is shown (and kept): enough to read what it says and spot what
// changed, not so much that a server can fill the page or the file.
const DESCRIPTION_SHOWN = 4_000, SCHEMA_SHOWN = 12_000, HINT_SHOWN = 200, HINTS_SHOWN = 20, DEPTH_SHOWN = 32;
// What a person can't see, written so they can: format and control characters (not a line break or a tab).
const visible = (text: string) => text.replace(/[\p{Cf}\p{Default_Ignorable_Code_Point}\p{Cc}]/gu, (c) => (c === "\n" || c === "\t" ? c : `⟨U+${c.codePointAt(0)!.toString(16).toUpperCase().padStart(4, "0")}⟩`));
function clip(text: string, max: number): [string, boolean] {
  const seen = visible(text);
  return seen.length > max ? [`${seen.slice(0, max)}…`, true] : [seen, false];
}
// A value with every object's keys in order (so the same schema is always written the same), and
// anything nested deeper than DEPTH_SHOWN written as "…".
function ordered(v: unknown, depth = 0): unknown {
  if (depth > DEPTH_SHOWN) return "…";
  if (Array.isArray(v)) return v.map((x) => ordered(x, depth + 1));
  if (v && typeof v === "object") return Object.fromEntries(Object.keys(v).sort().map((k) => [k, ordered((v as any)[k], depth + 1)]));
  return v;
}
const KNOWN_HINTS = ["readOnlyHint", "destructiveHint", "idempotentHint", "openWorldHint", "title"];
export function viewOf(t: PinnedTool): ToolView {
  const [description, cutD] = clip(String(t.description ?? ""), DESCRIPTION_SHOWN);
  const [schema, cutS] = clip(JSON.stringify(ordered(t.inputSchema ?? null), null, 2) ?? "null", SCHEMA_SHOWN);
  const hints: ToolView["hints"] = {};
  let cutH = false;
  // (The hints that decide how a tool is called come first, so a server can't push them past the cut.)
  const a = t.annotations && typeof t.annotations === "object" && !Array.isArray(t.annotations)
    ? Object.entries(t.annotations).sort(([x], [y]) => Number(!KNOWN_HINTS.includes(x)) - Number(!KNOWN_HINTS.includes(y))) : [];
  for (const [k, v] of a.slice(0, HINTS_SHOWN)) {
    const [key, cutK] = clip(k, 60);
    if (typeof v === "boolean" || typeof v === "number" || v === null) hints[key] = v;
    else { const [text, cut] = clip(typeof v === "string" ? v : JSON.stringify(v) ?? String(v), HINT_SHOWN); hints[key] = text; cutH ||= cut; }
    cutH ||= cutK;
  }
  if (a.length > HINTS_SHOWN) cutH = true;
  return { description, schema, hints, ...(cutD || cutS || cutH ? { cut: true as const } : {}) };
}

// JSON with every object's keys in order, so the same tool always hashes the same.
function canonical(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(canonical).join(",")}]`;
  if (v && typeof v === "object") return `{${Object.keys(v).sort().filter((k) => (v as any)[k] !== undefined).map((k) => `${JSON.stringify(k)}:${canonical((v as any)[k])}`).join(",")}}`;
  return JSON.stringify(v ?? null);
}
export const toolHash = (t: PinnedTool): string =>
  createHash("sha256").update(canonical({ name: t.name, description: t.description ?? "", inputSchema: t.inputSchema ?? null, annotations: t.annotations ?? null })).digest("hex");

// A server's tools as it lists them now, against what's kept: the ones that are new or changed,
// among `watched` (the ones the crew would be offered; a change to one it never sees isn't worth
// asking about, and stays unaccepted until it is). The first connect, and a tool that's gone, are
// written down as they are (unless the list was cut short, `whole` false: a tool that isn't on it may
// still be there, so what you accepted of it stays); so is the view of an unchanged tool whose pin has none yet.
export function review(name: string, at: string, tools: PinnedTool[], watched: (t: PinnedTool) => boolean = () => true, whole = true): ToolChange[] {
  return changingFile(MCP_PINS_PATH, () => {
    const kept = pinsOf(name, at);
    const now = new Map(tools.map((t) => [t.name, toolHash(t)]));
    if (!kept) {
      writeAll({ ...readAll(), [name]: pinsFor(at, Object.fromEntries(now), Object.fromEntries(tools.map((t) => [t.name, viewOf(t)]))) });
      return [];
    }
    const changes: ToolChange[] = [];
    const next: Record<string, string> = {};
    const views: Record<string, ToolView> = {};
    for (const t of tools) {
      const was = Object.hasOwn(kept.tools, t.name) ? kept.tools[t.name] : undefined;
      const seen = viewIn(kept, t.name);
      if (seen) views[t.name] = seen;
      if (was !== undefined && was === now.get(t.name)) {
        next[t.name] = was;
        if (!seen) views[t.name] = viewOf(t);
        continue;
      }
      if (watched(t)) changes.push({ name: t.name, change: was === undefined ? "new" : "changed", hash: now.get(t.name)!, ...(was === undefined ? {} : { was: seen ?? null }), now: viewOf(t) });
      if (was !== undefined) next[t.name] = was; // (kept as it was, until accepted)
    }
    const missing = Object.keys(kept.tools).filter((n) => !now.has(n));
    if (!whole) for (const n of missing) {
      next[n] = kept.tools[n];
      const seen = viewIn(kept, n);
      if (seen) views[n] = seen;
    }
    const gone = whole && missing.length > 0;
    const pins = pinsFor(at, next, views);
    // (Written when a tool has gone, or an unchanged one's view is new and fits: not on every connect
    // for one whose view never will.)
    if (gone || Object.keys(pins.views!).length !== Object.keys(kept.views ?? {}).length) writeAll({ ...readAll(), [name]: pins });
    return changes.sort((a, b) => a.name.localeCompare(b.name));
  });
}

// You looked at what changed and said yes: these tools, as they are now, are what's kept, each one
// only if it's still what you were shown (its hash then). Gives back the names taken.
export function accept(name: string, at: string, tools: PinnedTool[], picks: { name: string; hash: string }[]): string[] {
  return changingFile(MCP_PINS_PATH, () => {
    const kept = pinsOf(name, at);
    const next: Record<string, string> = { ...(kept?.tools ?? {}) };
    const views: Record<string, ToolView> = {};
    for (const n of Object.keys(next)) { const v = kept && viewIn(kept, n); if (v) views[n] = v; }
    const yes = new Map(picks.map((p) => [p.name, p.hash]));
    const taken: string[] = [];
    for (const t of tools) {
      const hash = toolHash(t);
      if (!yes.has(t.name) || yes.get(t.name) !== hash) continue;
      next[t.name] = hash;
      views[t.name] = viewOf(t);
      taken.push(t.name);
    }
    writeAll({ ...readAll(), [name]: pinsFor(at, next, views) });
    return taken;
  });
}
