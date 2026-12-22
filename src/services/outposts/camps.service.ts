// Where the other outposts on this machine keep their camp/ folder, and whether a path is in one.
//
// An outpost's camp/ holds its model keys (providers.json), connector settings, every conversation
// and run, its browser's cookies and its key. This outpost's own is guarded file by file
// (campRules in tools.tool.ts); another's is off limits whole, for reading and for writing, however
// it is reached: a folder linked here can be another outpost's, or hold one. The file tools, the
// git tool, the code tools and search, the Files page and the shell sandbox all go by this file.
//
// Outposts live in ~/Outposts/<name>/ (outpostsHome()), in the code's own folder, whose camp/ is the
// star chart's too (scripts/launch.ts), and in the worktrees kept in ~/Outposts/.branches. Those are
// known by place, so one made later is covered as well. One kept anywhere else (another checkout of
// the code, linked) is known by what is in its camp/, and so is a copy of a camp/ (camp.bak,
// "camp copy", camp-2026-12-01), this outpost's own included.
//
// What isn't known: a camp/ with none of the MARKS in it, a copy under a name that doesn't start with
// camp, and one file copied, or hard-linked, somewhere else by itself.
import { lstatSync, readdirSync, realpathSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import { CAMP, CODE_ROOT, outpostDir } from "../../config/paths.js";
import { outpostsHome } from "../../config/outpost.js";

const real = (p: string) => { try { return realpathSync.native(p); } catch { return p; } };

export type OtherCamps = { homes: string[]; code: string[]; own: string };
// home, code, here: named only by tests.
export function otherCamps(o: { home?: string; code?: string; here?: string } = {}): OtherCamps {
  const both = (p: string) => [...new Set([p, real(p)])];
  const own = real(o.here ?? process.cwd());
  const code = o.code ?? CODE_ROOT;
  return { homes: both(o.home ?? outpostsHome()), code: real(code) === own ? [] : both(code), own };
}

// What an outpost's camp/ has in it. A project's own folder called camp has none of these, and
// reads like any other.
export const MARKS = [".token", ".server.json", ".chart-key", "outpost.json", "crew.json", "providers.json"];
// camp, and what a copy of it is called: camp and something that isn't a letter. Not campaign.
export const campName = (name: string) => /^camp(?![a-z])/i.test(name);
export function looksLikeCamp(dir: string): boolean {
  if (!campName(basename(dir))) return false;
  try { return readdirSync(dir).some((name) => MARKS.includes(name.toLowerCase())); }
  // Not there (or a file) is not a camp. There and not ours to list: taken for one.
  catch (e: any) { return e?.code !== "ENOENT" && e?.code !== "ENOTDIR"; }
}

// The other outpost's camp/ that `path` is, or is in; undefined when it's in none. By the path as it
// stands: a caller that follows symlinks asks about where they lead as well.
export function otherCampOf(path: string, camps?: OtherCamps): string | undefined {
  const parts = resolve(path).split("/");
  for (let i = 1; i < parts.length; i++) {
    if (!campName(parts[i])) continue;
    const itself = parts[i].toLowerCase() === CAMP; // and not a copy
    const dir = parts.slice(0, i + 1).join("/");
    const outpost = dirname(dir);
    if (itself && !camps && outpost === outpostDir()) continue; // this outpost's own, as nearly every path asked about is
    const c = (camps ??= otherCamps());
    const at = real(outpost);
    if (itself && at === c.own) continue;
    if (!itself && at === c.own) { if (looksLikeCamp(dir)) return dir; continue; }
    const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase(); // a disk that ignores case opens either
    const inHome = [outpost, at].some((o) => c.homes.some((h) => same(dirname(o), h) || same(dirname(o), join(h, ".branches"))));
    if (inHome || [outpost, at].some((o) => c.code.some((root) => same(o, root))) || looksLikeCamp(dir)) return dir;
  }
  return undefined;
}

// The other outposts' camps in a folder, or in several: at its top, and in what it holds, a few folders
// down (the worktrees in a checkout's .claude/worktrees). For what can't ask about each path as it
// comes: the shell sandbox and git, which are told the places before they start. Four folders down,
// and at most 4,000 folders looked in (`most`), so a command doesn't wait on it: docs/safety.md says so.
const DEEP = 4, MOST_FOLDERS = 4000;
export function campsIn(root: string | string[], camps: OtherCamps = otherCamps(), most = MOST_FOLDERS): string[] {
  const found: string[] = [];
  let seen = 0;
  // Level by level, so where a folder is too big to look all through, the nearest are the ones found.
  for (let level = [root].flat(), depth = 1; level.length && depth <= DEEP; depth++) {
    const next: string[] = [];
    for (const dir of level) {
      if (++seen > most) return found;
      let names: string[];
      try { names = readdirSync(dir, { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => e.name); } catch { continue; }
      for (const name of names) {
        const path = join(dir, name);
        if (campName(name)) { if (otherCampOf(path, camps)) { found.push(path); continue; } if (name.toLowerCase() === CAMP && real(dir) === camps.own) continue; }
        if (name !== "node_modules" && name !== ".git") next.push(path);
      }
    }
    level = next;
  }
  return found;
}

// Every other outpost's folder there is now, for a sandbox that hides places rather than patterns.
export function otherOutposts(c: OtherCamps): string[] {
  const dirs = (h: string) => { try { return readdirSync(h).map((name) => join(h, name)).filter((d) => lstatSync(d).isDirectory()); } catch { return []; } };
  const homes = c.homes.flatMap((h) => [...dirs(h).filter((d) => !basename(d).startsWith(".")), ...dirs(join(h, ".branches"))]);
  return [...new Set([...homes, ...c.code])].filter((dir) => { try { return realpathSync.native(dir) !== c.own; } catch { return c.code.includes(dir); } });
}
