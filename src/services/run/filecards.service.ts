// The feed's cards for what a tool call made: a file write_file wrote, a picture a command made.
import { existsSync, readdirSync, statSync } from "node:fs";
import { isAbsolute, resolve } from "node:path";
import { CAMP_ROOT, campPath, displayPath, shellDir, type Tool } from "../../tools/tools.tool.js";
import { outputsDir } from "../../config/paths.js";
import { emit } from "./events.service.js";

// write_file, made to say what it made: once a file is written, the feed gets a card for it (the
// same in both runtimes, since they share these handlers). Edits to a file that's already there
// are left to "View changes"; a write that was refused, or left the file as it was, says nothing.
export function announcingFiles(t: Tool, self: string, me: { who: string; emoji: string; depth: number; questId?: string }): Tool {
  const run = t.run;
  if (run && "name" in t.def && (t.def.name === "bash" || t.def.name === "browser_screenshot" || t.def.name === "generate_image")) return announcingPictures(t, self, me);
  if (!run || !("name" in t.def) || t.def.name !== "write_file") return t;
  return {
    ...t,
    run: async (input: any) => {
      let abs: string | null = null;
      try { abs = campPath(String(input?.path ?? ""), "write", self); } catch { /* the tool itself says why */ }
      const was = abs && existsSync(abs) ? statSync(abs) : null;
      const out = await run(input);
      const now = abs && existsSync(abs) ? statSync(abs) : null;
      if (abs && now?.isFile() && (!was || now.mtimeMs !== was.mtimeMs || now.size !== was.size)) {
        emit({ type: "file", ...me, path: displayPath(abs), change: was ? "updated" : "created", bytes: now.size });
      }
      return out;
    },
  };
}

// A picture a command made (a screenshot, a chart), browser_screenshot took or generate_image drew, is announced the same way, so the feed shows it
// the moment it's taken instead of leaving it to be found in a folder. What counts: an image that
// is new or changed after the command, in this crew member's outputs folder, or at a path the
// command or its output names inside a linked folder. A handful at most per command. Not what a
// checkout brought in: a folder under the outputs that holds .git is only looked in for a picture
// the command or its output names, and a command that turned up more new pictures than it may
// show (a clone, an unpack, a copy) shows none of those it didn't name.
const PICTURE = /\.(?:png|jpe?g|gif|webp)$/i;
const NAMED_PICTURE = /[^\s"'`<>|;=()]+\.(?:png|jpe?g|gif|webp)\b/gi;
const SHOWN_FROM = /^(?:camp\/agents\/[^/]+\/outputs|links\/[^/]+)\/./; // where the page can open a file from
const LOOK_PAST = new Set(["node_modules", ".git", "dist", "build", ".venv", ".cache"]);
const MAX_PICTURES = 6;
function picturesIn(dir: string, found: string[] = [], depth = 0): string[] {
  let entries: import("node:fs").Dirent[] = [];
  try { entries = readdirSync(dir, { withFileTypes: true }); } catch { return found; }
  for (const e of entries) {
    if (found.length >= 500) break;
    if (e.isDirectory()) {
      const sub = resolve(dir, e.name);
      if (depth < 5 && !LOOK_PAST.has(e.name) && !existsSync(resolve(sub, ".git"))) picturesIn(sub, found, depth + 1);
    }
    else if (e.isFile() && PICTURE.test(e.name)) found.push(resolve(dir, e.name));
  }
  return found;
}
const namedPictures = (text: string, dir: string): string[] =>
  [...new Set(text.slice(0, 20_000).match(NAMED_PICTURE) ?? [])].slice(0, 40).map((p) => (isAbsolute(p) ? resolve(p) : resolve(dir, p)));
function announcingPictures(t: Tool, self: string, me: { who: string; emoji: string; depth: number; questId?: string }): Tool {
  const run = t.run!;
  return {
    ...t,
    run: async (input: any, ctx) => {
      const outputs = resolve(CAMP_ROOT, outputsDir(self));
      let dir = CAMP_ROOT;
      try { dir = shellDir(input?.cwd, self); } catch { /* the tool itself says why */ }
      const command = String(input?.command ?? "");
      const stamp = (abs: string) => { try { const s = statSync(abs); return s.isFile() ? { key: `${s.mtimeMs}:${s.size}`, bytes: s.size, at: s.mtimeMs } : null; } catch { return null; } };
      const before = new Map<string, string>();
      for (const abs of [...picturesIn(outputs), ...namedPictures(command, dir)]) { const s = stamp(abs); if (s) before.set(abs, s.key); }
      const from = Date.now();
      const out = await run(input, ctx);
      try {
        const found = picturesIn(outputs);
        const named = new Set([...namedPictures(command, dir), ...namedPictures(resultText(out), dir)]);
        const looked = new Set([...found, ...namedPictures(command, dir)]); // where a file that wasn't there before is new
        const changed = [...new Set([...looked, ...named])].flatMap((abs) => {
          const s = stamp(abs), was = before.get(abs);
          if (!s || !s.bytes || was === s.key) return [];
          if (!was && !looked.has(abs) && s.at < from) return []; // only its output names it, and it's older than the command
          const path = displayPath(abs);
          return SHOWN_FROM.test(path) ? [{ abs, path, was, bytes: s.bytes }] : [];
        });
        const unnamed = changed.filter((c) => !named.has(c.abs)).length;
        const shown = unnamed > MAX_PICTURES ? changed.filter((c) => named.has(c.abs)) : changed;
        for (const c of shown.slice(0, MAX_PICTURES)) emit({ type: "file", ...me, path: c.path, change: c.was ? "updated" : "created", bytes: c.bytes });
      } catch { /* a picture that can't be found is only not shown */ }
      return out;
    },
  };
}

export const resultText = (c: unknown): string =>
  typeof c === "string" ? c : Array.isArray(c) ? c.map((b: any) => (b?.type === "text" ? String(b.text) : "")).join("\n") : "";
