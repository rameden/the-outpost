// Runs the rule engine (src/services/memory/rules.service.ts, then ruleopt.service.ts) once by hand, in an
// outpost's folder: the first run, which doubles as the migration of the rules repeated across today's
// notes, or a look at what a night would find. The night shift runs it on its own with 3 model calls and
// 5 proposals; here those are --calls and --most.
//
//   npx tsx scripts/rule-engine.ts [outpost folder] [--dry-run] [--calls 12] [--most 12]
//
// --dry-run: drafts with the model and prints how many of each outcome it would propose, and at which
// automation level, and proposes, remembers and clears nothing (the embedder may still keep vectors for
// lines it hadn't seen). Without it, each proposal goes through the levels: a lossless merge or drop is
// made on its own (undoable for 7 days), a strong rule add is held 24 hours for your veto, the rest wait
// in the Memory panel's inbox; and retired rules past their week in the archive are cleared. Drafts are
// checked with the lossless check (lossless.service.ts). Prints counts only, never the memory's words.

import { resolve } from "node:path";

const args = process.argv.slice(2);
const flag = (name: string) => { const at = args.indexOf(name); return at >= 0 ? Number(args[at + 1]) : undefined; };
const folder = args.find((a, i) => !a.startsWith("--") && !["--calls", "--most"].includes(args[i - 1] ?? ""));
process.chdir(resolve(folder ?? "."));
const { runRuleEngine } = await import("../src/services/memory/ruleopt.service.ts");

const dry = args.includes("--dry-run");
const all = await runRuleEngine({ calls: flag("--calls") ?? 12, most: flag("--most") ?? 12, ...(dry ? { propose: false as const } : {}) });
const r = all.find, s = all.shape, x = all.expiry;
const count = (kind: string) => r.outcomes.filter((o) => o.kind === kind).length;
const kinds = (m: Partial<Record<string, number>>) => Object.entries(m).map(([k, v]) => `${k} ${v}`).join(", ") || "none";
const found: Record<string, number> = {};
for (const o of s.outcomes) found[o.kind] = (found[o.kind] ?? 0) + 1;
console.log([
  `Archive: ${x.expired} ${dry ? "would be cleared" : "cleared"} to a tombstone, ${x.waiting} still in their week (${x.reused} used again since), ${x.restored} back with their project, ${x.held} held by the levels.`,
  `Find: ${r.pieces} pieces (${r.byMeaning ? "by meaning and words" : "by words alone: the embedder is off"}), ${r.groups} groups, ${r.candidates} candidates, ${r.calls} model calls.`,
  `Skipped: ${Object.entries(r.skipped).map(([k, v]) => `${k} ${v}`).join(", ")}. Not one thing: ${r.notOne}; facts, not a rule: ${r.facts}; a rule says it already: ${r.said}; unusable drafts: ${r.failed}; lost something: ${r.lossy}.`,
  `${dry ? "Would propose" : "Found"}: ${count("rule")} rules (${r.outcomes.filter((o) => o.kind === "rule" && o.strong).length} strong, ${r.outcomes.filter((o) => o.kind === "rule" && o.skill).length} with a skill), ${count("merge")} merges, ${count("drop")} drops.`,
  ...(dry ? [] : [`Proposed: ${r.proposed.rule} rules, ${r.proposed.merge} merges, ${r.proposed.drop} drops; held: ${r.held}.`]),
  `By level${dry ? ", as it would be now" : ""}: ${r.levels[1]} made on their own, ${r.levels[2]} held 24 hours for a veto, ${r.levels[3]} asking.`,
  `Optimize and retire: ${s.items} for the model (${s.asked} asked, ${s.waiting} left for another night), ${s.direct} moves with no model, ${s.calls} model calls; skipped by the model ${s.skipped}, unusable ${s.failed}, lost something ${s.lossy}.`,
  `  found: ${kinds(found)}.`,
  `  ${dry ? "would propose" : "proposed"}: ${kinds(s.proposed)}${dry ? "" : `; held: ${s.held}`}.`,
  `  by level${dry ? ", as it would be now" : ""}: ${s.levels[1]} made on their own, ${s.levels[2]} held 24 hours for a veto, ${s.levels[3]} asking.`,
  `All: ${all.calls} model calls.`,
].join("\n"));
process.exit(0);
