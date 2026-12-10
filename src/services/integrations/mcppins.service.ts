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

import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { campFile } from "../../config/paths.js";
import { writeJsonAtomic } from "../../utils/atomic.js";

export const MCP_PINS_PATH = campFile("mcp-pins.json");

// The parts of a tool that are pinned.
export type PinnedTool = { name: string; description?: string; inputSchema?: unknown; annotations?: unknown };
export type ToolChange = { name: string; change: "new" | "changed" };
// camp/mcp-pins.json, by server name: where the server was (its url, or its command line) and each tool's hash.
type Pins = { at: string; tools: Record<string, string> };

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
// written down as they are.
export function review(name: string, at: string, tools: PinnedTool[], watched: (t: PinnedTool) => boolean = () => true): ToolChange[] {
  const kept = pinsOf(name, at);
  const now = new Map(tools.map((t) => [t.name, toolHash(t)]));
  if (!kept) {
    writeAll({ ...readAll(), [name]: { at, tools: Object.fromEntries(now) } });
    return [];
  }
  const changes: ToolChange[] = [];
  const next: Record<string, string> = {};
  for (const t of tools) {
    const was = Object.hasOwn(kept.tools, t.name) ? kept.tools[t.name] : undefined;
    if (was !== undefined && was === now.get(t.name)) { next[t.name] = was; continue; }
    if (watched(t)) changes.push({ name: t.name, change: was === undefined ? "new" : "changed" });
    if (was !== undefined) next[t.name] = was; // (kept as it was, until accepted)
  }
  const gone = Object.keys(kept.tools).some((n) => !now.has(n));
  if (gone) writeAll({ ...readAll(), [name]: { at, tools: next } });
  return changes.sort((a, b) => a.name.localeCompare(b.name));
}

// You looked at what changed and said yes: these tools, as they are now, are what's kept.
export function accept(name: string, at: string, tools: PinnedTool[], names: Iterable<string>) {
  const kept = pinsOf(name, at)?.tools ?? {};
  const next: Record<string, string> = { ...kept };
  const yes = new Set(names);
  for (const t of tools) if (yes.has(t.name)) next[t.name] = toolHash(t);
  writeAll({ ...readAll(), [name]: { at, tools: next } });
}
