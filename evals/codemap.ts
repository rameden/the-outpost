// The repo map, offline: does a map of the large repo (code-repos.ts), drawn for a task and held
// to a budget, show the definitions that task needs? Thirty tasks with labelled targets
// (codemap-tasks.ts). A target counts as shown when the map, cut to the budget, has its file's
// path and its name as a word. Recall is the share of targets shown, overall and by kind of task
// (named, described, indirect), and a task is whole when all of its targets are.
//
// It measures whatever ranking is passed in: a Ranker gets the repo on disk (a git repo, so
// `git ls-files -s` works), its files, the task and the budget, and returns the map as text.
// Two rankings: `repoMap`, the repo map in the prompt (C2, src/services/code/repomap.service.ts),
// held to a floor in `npm test` (tests/integration/codemap-evals.test.ts); and `byName`, the
// baseline: C1's tags (tags.service.ts), with each definition scored by how many of its name's
// words the task has. byName is what a crew member gets from `symbols` with the task's words, and
// it can't see a step past a name, so it misses the indirect tasks by design. No floor on it.
//
// Nothing here calls a model.
//
//   npm run eval:codemap                    recall for each ranking, by kind, and the tasks it missed
//   npm run eval:codemap -- --budget 12000  with another budget (characters; the plan's is 6000)
//   npm run eval:codemap -- --json          the scores as JSON
//   npm run eval:codemap -- --meaning       also the repo map with search by meaning (C5; fetches
//                                           and runs the local embedding model, as the memory does)

import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { largeRepo } from "./code-repos.ts";
import { MAP_TASKS, type MapTask, type Target } from "./codemap-tasks.ts";

/** The plan's budget for the map: 6,000 characters (~1.5k tokens). */
export const BUDGET = 6000;

export type MapInput = { root: string; files: string[]; task: string; budget: number };
export type Ranker = (input: MapInput) => Promise<string>;
export type Recall = { targets: number; shown: number; recall: number; whole: number; tasks: number };
export type MapScore = { ranker: string; budget: number; all: Recall; byKind: Record<MapTask["kind"], Recall>; missed: { id: string; missing: string[] }[]; longest: number; mean: number };

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
/** Is this target in the map? Its file's path and its name as a whole word, anywhere in it. */
export const shows = (map: string, t: Target) => map.includes(t.file) && new RegExp(`\\b${escape(t.name)}\\b`).test(map);

function recallOf(rows: { targets: Target[]; shown: boolean[] }[]): Recall {
  const targets = rows.reduce((n, r) => n + r.targets.length, 0), shown = rows.reduce((n, r) => n + r.shown.filter(Boolean).length, 0);
  const r2 = (x: number) => Math.round(x * 1000) / 1000;
  return { targets, shown, recall: targets ? r2(shown / targets) : 0, whole: rows.filter((r) => r.shown.every(Boolean)).length, tasks: rows.length };
}

/** The large repo, written to a fresh folder and committed (a map built from git's blobs needs a commit). */
export function layOutRepo(): { root: string; files: string[]; done: () => void } {
  const root = mkdtempSync(join(tmpdir(), "codemap-eval-"));
  const files = largeRepo();
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), text);
  }
  const git = (...args: string[]) => execFileSync("git", ["-c", "user.name=eval", "-c", "user.email=eval@example.invalid", ...args], { cwd: root, stdio: "ignore" });
  git("init", "-q"); git("add", "-A"); git("commit", "-q", "-m", "The repo as the eval starts");
  return { root, files: Object.keys(files).sort(), done: () => rmSync(root, { recursive: true, force: true }) };
}

/** Scores a ranking over every task. A map longer than the budget is cut to it before it's read. */
export async function scoreRanker(rank: Ranker, opts: { name?: string; budget?: number; tasks?: MapTask[] } = {}): Promise<MapScore> {
  const budget = opts.budget ?? BUDGET, tasks = opts.tasks ?? MAP_TASKS;
  const repo = layOutRepo();
  try {
    const rows: (MapTask & { shown: boolean[] })[] = [];
    let longest = 0, total = 0;
    for (const t of tasks) {
      const full = await rank({ root: repo.root, files: repo.files, task: t.task, budget });
      longest = Math.max(longest, full.length);
      total += Math.min(full.length, budget);
      const map = full.slice(0, budget);
      rows.push({ ...t, shown: t.targets.map((x) => shows(map, x)) });
    }
    const of = (kind: MapTask["kind"]) => recallOf(rows.filter((r) => r.kind === kind));
    return {
      ranker: opts.name ?? (rank.name || "ranker"), budget, all: recallOf(rows),
      byKind: { named: of("named"), described: of("described"), indirect: of("indirect") },
      missed: rows.filter((r) => !r.shown.every(Boolean)).map((r) => ({ id: r.id, missing: r.targets.filter((_, i) => !r.shown[i]).map((x) => `${x.file}: ${x.name}`) })),
      longest, mean: Math.round(total / Math.max(tasks.length, 1)),
    };
  } finally { repo.done(); }
}

// ---------- The baseline: C1's tags, matched by name ----------
/** A name or a sentence as lower-case word stems: `drainWarehouseQueue` and "draining the warehouse queue" share drain, wareh, queue. */
export function stems(text: string): string[] {
  return text.replace(/([a-z0-9])([A-Z])/g, "$1 $2").toLowerCase().split(/[^a-z0-9]+/)
    .filter((w) => w.length >= 3).map((w) => w.slice(0, 5));
}

/** Definitions whose names share the most words with the task, as `path: name` lines, to the budget. */
export async function byName(input: MapInput): Promise<string> {
  const defs = await definitionsIn(input.root, input.files);
  const words = new Set(stems(input.task));
  const scored = defs.map((d) => {
    const parts = stems(d.name);
    const score = parts.filter((p) => words.has(p)).length / Math.max(parts.length, 1) + (input.task.includes(d.name) ? 2 : 0);
    return { ...d, score };
  }).filter((d) => d.score > 0).sort((a, b) => b.score - a.score || a.file.localeCompare(b.file) || a.name.localeCompare(b.name));
  let out = "";
  for (const d of scored) {
    const line = `${d.file}: ${d.name}\n`;
    if (out.length + line.length > input.budget) break;
    out += line;
  }
  return out;
}
const parsed = new Map<string, { file: string; name: string }[]>();
async function definitionsIn(root: string, files: string[]) {
  let defs = parsed.get(root);
  if (defs) return defs;
  const { readFileSync } = await import("node:fs");
  const { extractTags } = await import("../src/services/code/tags.service.ts");
  defs = [];
  for (const file of files) {
    const tags = await extractTags(file, readFileSync(join(root, file), "utf8"));
    for (const t of tags ?? []) if (t.def) defs.push({ file, name: t.name });
  }
  parsed.set(root, defs);
  return defs;
}

// ---------- The repo map ----------
/** The repo map (repomap.service.ts) for the task, as the prompt would have it for one folder. */
export async function repoMap(input: MapInput): Promise<string> {
  process.env.CAMP_CODE_INDEX ??= "memory"; // the eval's repo is a temp folder: its tags aren't worth a file in the camp's cache
  const { mapOf, storeFor } = await import("../src/services/code/repomap.service.ts");
  return (await mapOf(input.root, input.task, input.budget, { store: storeFor(input.root), meaning: false })).text;
}

/** The repo map with search by meaning on (C5, codemeaning.service.ts): needs the local embedding model. */
export async function repoMapByMeaning(input: MapInput): Promise<string> {
  process.env.CAMP_CODE_INDEX ??= "memory";
  const { mapOf, storeFor } = await import("../src/services/code/repomap.service.ts");
  return (await mapOf(input.root, input.task, input.budget, { store: storeFor(input.root), meaning: true })).text;
}

// ---------- From the command line ----------
const pct = (x: number) => `${Math.round(x * 100)}%`;
export function formatScore(s: MapScore): string {
  const line = (label: string, r: Recall) => `  ${label.padEnd(10)} ${pct(r.recall).padStart(4)} of ${String(r.targets).padStart(2)} targets · ${r.whole}/${r.tasks} tasks whole`;
  return [
    `Repo map recall, ${s.ranker}, within ${s.budget} characters (the longest map was ${s.longest}, the mean ${s.mean}):`,
    line("all", s.all), line("named", s.byKind.named), line("described", s.byKind.described), line("indirect", s.byKind.indirect),
    ...(s.missed.length ? ["Missed:", ...s.missed.map((m) => `  ${m.id}: ${m.missing.join(", ")}`)] : []),
  ].join("\n");
}

if (process.argv[1] && /[\\/]evals[\\/]codemap\.ts$/.test(process.argv[1])) {
  const args = process.argv.slice(2);
  const at = args.indexOf("--budget");
  const budget = at >= 0 ? Number(args[at + 1]) : BUDGET;
  if (!Number.isInteger(budget) || budget < 100) throw new Error("Use --budget with a number of characters, e.g. --budget 6000");
  const scores = [await scoreRanker(repoMap, { name: "repoMap (C2)", budget })];
  if (args.includes("--meaning")) scores.push(await scoreRanker(repoMapByMeaning, { name: "repoMap + meaning (C5)", budget }));
  scores.push(await scoreRanker(byName, { name: "byName (C1's tags)", budget }));
  console.log(args.includes("--json") ? JSON.stringify(scores, null, 2) : scores.map(formatScore).join("\n\n"));
  process.exit(0); // the tags service's imports leave a prompt open on stdin
}
