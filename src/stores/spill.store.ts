// Tool output too long to hand to the model whole. It used to be cut at the cap and the rest was
// gone; now the whole of it goes to a file in camp/spill/, and the model gets the start, the end
// and the path, which it can page through with read_file. One call can't flood the context, and
// nothing is lost. Used by both runtimes. Old spill files are removed after SPILL_KEEP_DAYS.

import { mkdirSync, readdirSync, rmSync, statSync } from "node:fs";
import { randomBytes } from "node:crypto";
import { writeAtomic } from "../utils/atomic.js";
import { archiveFile } from "./archive.store.js";
import type { ToolOutput } from "../tools/tools.tool.js";
import { MAX_TOOL_OUTPUT, clipOutput } from "../utils/tool-output.js";
import { safeName } from "../utils/paths.js";
import { DAY_MS as DAY } from "../utils/time.js";
import { oncePerCamp } from "../utils/throttle.js";
import { campDir } from "../config/paths.js";
import { noteSpilled } from "../services/run/webaccess.service.js";

export const SPILL_DIR = campDir("spill");
export const SPILL_KEEP_DAYS = 7; // as long as a task can be picked up again from its saved transcript (runstore.store.ts)
const HEAD = 8_000; // what the model sees of a spilled output: its start…
const TAIL = 2_000; // …and its end (where a command's verdict usually is)
const SWEEP_EVERY = 6 * 3_600_000;

const safe = (s: string) => safeName(s, 40, "tool");
// Whose spill file this is (camp/spill/<agent>__<id>.txt): the file tools let only that agent read it.
export const spillOwner = (name: string): string | null => name.match(/^(.+?)__[\w-]+\.txt$/)?.[1] ?? null;

// Footer written by spillText: lets compaction recognize an already-spilled preview and shrink
// the stub without losing the path to the full original output on disk.
const SPILL_FOOTER_RE = /\n\n\[This output was ([\d,]+) characters \(([\d,]+) lines\): too long to show whole, so you have its start and its end\. All of it is saved at (camp\/spill\/[^\s:\]]+\.txt): page through it with read_file \(offset and limit\), or grep it for what you need\.\]$/;

export function existingSpill(text: string): { path: string; chars: number; lines: number } | null {
  const m = SPILL_FOOTER_RE.exec(text);
  if (!m) return null;
  const chars = Number(m[1].replace(/,/g, ""));
  const lines = Number(m[2].replace(/,/g, ""));
  return { path: m[3], chars: Number.isFinite(chars) ? chars : text.length, lines: Number.isFinite(lines) ? lines : 1 };
}

// Write full tool output to camp/spill/<who>__<id>.txt and return its relative path, or null if
// disk storage isn't available.
export function saveSpill(text: string, who: string): string | null {
  try {
    mkdirSync(SPILL_DIR, { recursive: true });
    const name = `${safe(who)}__${Date.now().toString(36)}-${randomBytes(4).toString("hex")}.txt`;
    const path = `${SPILL_DIR}/${name}`;
    writeAtomic(path, text);
    noteSpilled(name); // (the run that set it aside can read it back, whatever else here is held from it: webaccess.service.ts)
    sweep();
    return path;
  } catch {
    return null;
  }
}

function spillText(text: string, who: string): string {
  const path = saveSpill(text, who);
  if (!path) return clipOutput(text); // nowhere to put it (a full disk, a read-only folder): cut, as before
  const lines = text.split("\n").length;
  return `${text.slice(0, HEAD)}\n\n…[${(text.length - HEAD - TAIL).toLocaleString()} characters left out here]…\n\n${text.slice(-TAIL)}\n\n` +
    `[This output was ${text.length.toLocaleString()} characters (${lines.toLocaleString()} lines): too long to show whole, so you have its start and its end. ` +
    `All of it is saved at ${path}: page through it with read_file (offset and limit), or grep it for what you need.]`;
}

// A tool's output as the model gets it: whole if it fits, else a preview and where the rest is.
export function spillOutput<T extends ToolOutput>(out: T, who: string): T {
  if (typeof out === "string") return (out.length > MAX_TOOL_OUTPUT ? spillText(out, who) : out) as T;
  if (!Array.isArray(out) || !out.some((b: any) => b?.type === "text" && typeof b.text === "string" && b.text.length > MAX_TOOL_OUTPUT)) return out;
  return out.map((b: any) => (b?.type === "text" && typeof b.text === "string" && b.text.length > MAX_TOOL_OUTPUT ? { ...b, text: spillText(b.text, who) } : b)) as T;
}

// Move spill files older than the keeping time to the archive (camp/archive/spill/, gzipped): a
// run's trace has the cut-down output the model saw, and this is the whole of it.
export function pruneSpill(now = Date.now()): { files: number; bytes: number } {
  const gone = { files: 0, bytes: 0 };
  let names: string[];
  try { names = readdirSync(SPILL_DIR); } catch { return gone; }
  for (const name of names) {
    const path = `${SPILL_DIR}/${name}`;
    try {
      const st = statSync(path);
      if (!st.isFile() || now - st.mtimeMs < SPILL_KEEP_DAYS * DAY) continue;
      archiveFile("spill", path) ?? rmSync(path);
      gone.files++;
      gone.bytes += st.size;
    } catch { /* gone meanwhile */ }
  }
  return gone;
}
const sweepDue = oncePerCamp(SWEEP_EVERY); // kept for each camp folder
function sweep(now = Date.now()) {
  if (!sweepDue(now)) return;
  try { pruneSpill(now); } catch { /* an old file left lying is no loss */ }
}
