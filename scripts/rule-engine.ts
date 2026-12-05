// Runs the rule engine (src/services/memory/rules.service.ts) once by hand, in an outpost's folder:
// the first run, which doubles as the migration of the rules repeated across today's notes, or a look
// at what a night would find. The night shift runs it on its own with 3 model calls and 5 proposals;
// here those are --calls and --most.
//
//   npx tsx scripts/rule-engine.ts [outpost folder] [--dry-run] [--calls 12] [--most 12]
//
// --dry-run: drafts with the model and prints how many of each outcome it would propose, and proposes
// and remembers nothing (the embedder may still keep vectors for lines it hadn't seen). Without it, the
// proposals wait in the Memory panel's inbox. Prints counts only, never the memory's words.

import { resolve } from "node:path";

const args = process.argv.slice(2);
const flag = (name: string) => { const at = args.indexOf(name); return at >= 0 ? Number(args[at + 1]) : undefined; };
const folder = args.find((a, i) => !a.startsWith("--") && !["--calls", "--most"].includes(args[i - 1] ?? ""));
process.chdir(resolve(folder ?? "."));
const { runEngine } = await import("../src/services/memory/rules.service.ts");

const dry = args.includes("--dry-run");
const r = await runEngine({ calls: flag("--calls") ?? 12, most: flag("--most") ?? 12, ...(dry ? { propose: false as const } : {}) });
const count = (kind: string) => r.outcomes.filter((o) => o.kind === kind).length;
console.log([
  `${r.pieces} pieces (${r.byMeaning ? "by meaning and words" : "by words alone: the embedder is off"}), ${r.groups} groups, ${r.candidates} candidates, ${r.calls} model calls.`,
  `Skipped: ${Object.entries(r.skipped).map(([k, v]) => `${k} ${v}`).join(", ")}. Not one thing: ${r.notOne}; facts, not a rule: ${r.facts}; a rule says it already: ${r.said}; unusable drafts: ${r.failed}; lost something: ${r.lossy}.`,
  `${dry ? "Would propose" : "Found"}: ${count("rule")} rules (${r.outcomes.filter((o) => o.kind === "rule" && o.strong).length} strong, ${r.outcomes.filter((o) => o.kind === "rule" && o.skill).length} with a skill), ${count("merge")} merges, ${count("drop")} drops.`,
  ...(dry ? [] : [`Proposed: ${r.proposed.rule} rules, ${r.proposed.merge} merges, ${r.proposed.drop} drops; held: ${r.held}.`]),
].join("\n"));
process.exit(0);
