// Lists what today's redaction and injection checks would catch in the memory already on disk:
// each crew member's memory, the note about you, every project's notes and survey, and the wiki.
// Those were written under older rules (utils/redact.ts, utils/injection.ts), so a token in a shape
// that wasn't known then, or a note with hidden characters, can still be sitting there. It only
// reads: nothing is changed. Each hit is printed with the file, the line and what it was, and the
// line as it would read redacted, so no secret is printed.
//
//   npx tsx scripts/redact-scan.ts [outpost folder …]
//
// With no folder: this checkout and every outpost in ~/Outposts.

import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { join, relative, resolve } from "node:path";
import { redact } from "../src/utils/redact.ts";
import { FLAG_SAYS, flagInjection } from "../src/utils/injection.ts";

const outposts = process.argv.slice(2).length
  ? process.argv.slice(2).map((p) => resolve(p))
  : [resolve("."), ...(() => { const d = join(homedir(), "Outposts"); return existsSync(d) ? readdirSync(d).map((n) => join(d, n)) : []; })()];

// Markdown files under a folder, at any depth (not backups: those are copies of what's listed).
function markdownUnder(dir: string): string[] {
  if (!existsSync(dir)) return [];
  return readdirSync(dir, { recursive: true, encoding: "utf8" }).map((f) => join(dir, f)).filter((f) => f.endsWith(".md") && statSync(f).isFile());
}
function memoryFiles(camp: string): string[] {
  const agents = join(camp, "agents"), projects = join(camp, "projects");
  return [
    join(camp, "about-you.md"),
    ...(existsSync(agents) ? readdirSync(agents).map((a) => join(agents, a, "memory.md")) : []),
    ...(existsSync(projects) ? readdirSync(projects).flatMap((p) => [join(projects, p, "notes.md"), join(projects, p, "brief.md")]) : []),
    ...markdownUnder(join(camp, "wiki")),
  ].filter((f) => existsSync(f));
}

const clip = (s: string, n = 160) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);
let hits = 0, files = 0;
for (const outpost of outposts) {
  const camp = join(outpost, "camp");
  if (!existsSync(camp)) continue;
  const list = memoryFiles(camp);
  files += list.length;
  const found: string[] = [];
  for (const file of list) {
    readFileSync(file, "utf8").split("\n").forEach((line, i) => {
      const out = redact(line);
      const kinds = out === line ? [] : [...new Set([...out.matchAll(/\[redacted:([a-z-]+)\]/g)].map((m) => m[1]))]
        .filter((k) => out.split(`[redacted:${k}]`).length > line.split(`[redacted:${k}]`).length);
      const flag = flagInjection(line);
      if (!kinds.length && !flag) return;
      hits++;
      const what = [...(kinds.length ? [`secret (${kinds.join(", ")})`] : []), ...(flag ? [`flag: ${FLAG_SAYS[flag]}`] : [])].join("; ");
      found.push(`  ${relative(outpost, file)}:${i + 1}  ${what}\n    ${clip(out.trim())}`);
    });
  }
  console.log(`${outpost}: ${list.length} files, ${found.length ? `${found.length} to look at` : "nothing found"}`);
  for (const f of found) console.log(f);
}
console.log(`\n${hits} line${hits === 1 ? "" : "s"} in ${files} files. Nothing was changed.`);
