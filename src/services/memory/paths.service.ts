// What a memory line names that's shaped like a path, and which of those are gone: the night shift's
// missing-path check on notes, and the rule engine's "its subject is gone" on rules (ruleopt.service.ts).

import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { isAbsolute, join } from "node:path";
import { linkRoot, loadLinks } from "../projects/links.service.js";

// What a memory line names that's shaped like a path (relative, absolute, or ~/…). A slash alone
// doesn't make one ("and/or", "CI/CD", "24/7", an API route): missingPaths decides which are real.
export function pathsInLine(text: string): string[] {
  const out: string[] = [];
  for (const m of String(text).matchAll(/(?:^|[\s`"'(])(~?\/?(?:[\w.+@-]+\/)+[\w.+@-]+)/g)) {
    const raw = m[1];
    if (!raw || /:\/\//.test(raw)) continue;
    out.push(raw.startsWith("~/") ? join(homedir(), raw.slice(2)) : raw);
  }
  return [...new Set(out)];
}
// Where a relative path in a note may start from: the camp itself, and every linked folder (a
// note about a linked repo names files as that repo has them).
function pathRoots(): string[] {
  try { return [process.cwd(), ...loadLinks().map(linkRoot)]; } catch { return [process.cwd()]; }
}
// Paths the line names that aren't on disk right now. One only counts when the folder it starts
// in is really there: then it's plainly a path, and what's missing is the rest of it. So "and/or"
// and "/api/chat" aren't paths (no folder "and", no "/api"), and a relative path is missing only
// when it's in neither the camp nor any linked folder that has its first folder.
export function missingPaths(text: string): string[] {
  const roots = pathRoots();
  return pathsInLine(text).filter((p) => {
    try {
      if (isAbsolute(p)) {
        const top = /^[\\/][^\\/]+/.exec(p)?.[0];
        return (top ? existsSync(top) : true) && !existsSync(p);
      }
      const head = p.split("/")[0];
      return roots.some((r) => existsSync(join(r, head))) && !roots.some((r) => existsSync(join(r, p)));
    } catch { return false; }
  });
}
