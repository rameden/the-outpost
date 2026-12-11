// The eval runner. Runs each case in its own process and throwaway camp, against the real API.
//   npm run eval                                  every case, with your current model settings
//   npm run eval -- scout-local-lookup            just these cases
//   npm run eval -- --set scout=claude-haiku-5-5:low --set artificer=claude-sonnet-5-5
//                                                 try other models without changing your settings
//   npm run eval -- --set scout=auto:economy      or let Auto pick, with a preference
//   npm run eval -- --list                        show the cases
//   npm run eval -- --dry                         check every case is well formed and rehearse the loop cases' rules, calling no model (CI runs this)
//   npm run eval -- --no-judge                    skip the Claude-judged checks
//   npm run eval -- --trials 3                    run each case this many times (pass rate, and the middle cost)
//   npm run eval -- --codemap off                 run with code intelligence off (CAMP_CODEMAP=off), to set beside a run with it on
//   npm run eval -- --lsp on                      have the language servers check each edit in the cases that take it (evals/lsp.ts); off by default, as in the camp
//   npm run eval -- --compare                     then compare with evals/baseline.json, and exit 1 only on a clear regression
//   npm run eval -- --compare other.json          compare with another baseline file
//   npm run eval -- --write-baseline              then save this run as evals/baseline.json (commit it)
//   npm run eval -- --compare-only <results.json> compare a saved run with the baseline, running nothing (no model, no key)
// Results are printed and saved to evals/results/<time>.json (local, gitignored), with the commit they ran on. See evals/README.md.
// A real run made into a case (camp/evals/, never in the repo) is played again with evals/replay.ts, not here.
// This spends real usage (your subscription, or API tokens): each case is capped at $2 (EVAL_CASE_BUDGET).

import { spawn, spawnSync } from "node:child_process";
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { isAbsolute, join, relative, resolve } from "node:path";
import { CASES, LOOP, caseProblems, loopGaps, rehearsalProblems } from "./cases.ts";
import { CODE_CASES } from "./code.ts";
import { appCommit } from "../src/services/outposts/version.service.ts";
import { RECHECK, baselineFrom, baselineProblems, compare, emptyBaseline, formatComparison, markdownComparison, needsRecheck, summarise, summaryOf, type Baseline, type Comparison } from "./compare.ts";

const REPO = resolve(import.meta.dirname, "..");
const args = process.argv.slice(2);

if (args.includes("--list")) {
  for (const c of CASES) console.log(`${c.id.padEnd(24)} ${c.agent ? `@${c.agent}` : "expedition"}  ${c.about}`);
  process.exit(0);
}

// A model can have colons of its own ("auto:economy", "<provider>:<model>"), so only a known
// effort at the very end is read as the effort.
const EFFORT = /:(low|medium|high|xhigh|max)$/;
const set: Record<string, { model: string; effort?: string }> = {};
const taken = new Set<number>(); // the arguments that are a flag's value, not a case id
const value = (i: number) => { taken.add(i + 1); return args[i + 1] ?? ""; };
// --compare and --write-baseline take a file only when the next argument is one (a .json name).
const fileAfter = (i: number, fallback: string) => resolve(args[i + 1]?.endsWith(".json") ? value(i) : fallback);
const BASELINE = join(REPO, "evals/baseline.json");
let trials = 1, compareWith = "", writeTo = "", compareOnly = "", codemap: "on" | "off" = "on", lsp: "on" | "off" = "off";
for (let i = 0; i < args.length; i++) {
  if (args[i] === "--set") {
    const [agent, spec = ""] = value(i).split(/=(.*)/s);
    const effort = spec.match(EFFORT)?.[1];
    const model = effort ? spec.slice(0, -effort.length - 1) : spec;
    if (!agent || !model) throw new Error("Use --set agent=model[:effort], e.g. --set scout=claude-haiku-5-5:low");
    set[agent] = { model, ...(effort ? { effort } : {}) };
  }
  if (args[i] === "--trials") {
    trials = Number(value(i));
    if (!Number.isInteger(trials) || trials < 1 || trials > 20) throw new Error("Use --trials with a whole number from 1 to 20, e.g. --trials 3");
  }
  if (args[i] === "--codemap") {
    const v = value(i);
    if (v !== "on" && v !== "off") throw new Error("Use --codemap on or --codemap off");
    codemap = v;
  }
  if (args[i] === "--lsp") {
    const v = value(i);
    if (v !== "on" && v !== "off") throw new Error("Use --lsp on or --lsp off");
    lsp = v;
  }
  if (args[i] === "--compare") compareWith = fileAfter(i, BASELINE);
  if (args[i] === "--write-baseline") writeTo = fileAfter(i, BASELINE);
  if (args[i] === "--compare-only") {
    compareOnly = value(i);
    if (!compareOnly.endsWith(".json")) throw new Error("Use --compare-only with a saved run, e.g. --compare-only evals/results/<time>.json");
    compareWith ||= BASELINE;
  }
}
// The baseline is the camp as it ships: a run with code intelligence off is set beside one with it on, not recorded.
if (codemap === "off" && writeTo) throw new Error("--write-baseline records the camp as it ships: leave out --codemap off.");
if (lsp === "on" && writeTo) throw new Error("--write-baseline records the camp as it ships, where the language servers are off: leave out --lsp on.");
const wanted = args.filter((a, i) => !a.startsWith("--") && !taken.has(i));
const unknown = wanted.filter((id) => !CASES.some((c) => c.id === id));
const cases = wanted.length ? CASES.filter((c) => wanted.includes(c.id)) : CASES;
// A file's name as shown: from the repo's top with forward slashes, or in full when it's elsewhere.
const shown = (file: string) => {
  const within = relative(REPO, file);
  return within.startsWith("..") || isAbsolute(within) ? file : within.replaceAll("\\", "/");
};

/** The baseline in a file, and what's wrong with it. A file that isn't there is an empty baseline. */
function readBaseline(file: string): { baseline: Baseline; problems: string[] } {
  if (!existsSync(file)) return { baseline: emptyBaseline(), problems: [] };
  let b: any;
  try { b = JSON.parse(readFileSync(file, "utf8")); } catch (e: any) { return { baseline: emptyBaseline(), problems: [`${shown(file)} is not JSON: ${e.message}`] }; }
  const problems = baselineProblems(b, CASES.map((c) => c.id));
  return { baseline: problems.length ? emptyBaseline() : b, problems };
}

// Offline: load every case and check it's well formed, with no model, key or camp needed. The
// loop cases are also rehearsed: each one's rules are run over a made-up good run (which must
// pass) and made-up bad runs (which must not), so a rule that can't fail, or can't pass, shows here.
// The baseline is read too, so a line for a case that's gone, or a hand-edit gone wrong, shows.
if (args.includes("--dry")) {
  const shape = caseProblems(CASES);
  const base = readBaseline(compareWith || BASELINE);
  const problems = [...shape, ...loopGaps(CASES).map((part) => `no case covers this part of the loop: ${part}`),
    ...(shape.length ? [] : await rehearsalProblems(CASES)), ...base.problems, ...unknown.map((id) => `${id}: no such case`)];
  for (const p of problems) console.log(`  ✗ ${p}`);
  if (problems.length) console.log(`${problems.length} problem${problems.length === 1 ? "" : "s"} in the eval cases.`);
  else {
    const loop = CASES.filter((c) => c.rehearsal && c.covers);
    const others = CASES.filter((c) => c.rehearsal && !c.covers);
    const runs = (list: typeof CASES) => list.reduce((n, c) => n + 1 + c.rehearsal!.bad.length, 0);
    const recorded = Object.keys(base.baseline.cases).length;
    console.log(`${cases.length} eval case${cases.length === 1 ? "" : "s"} well formed${Object.keys(set).length ? `, with ${JSON.stringify(set)}` : ""}. Nothing was run.`);
    console.log(`${loop.length} loop cases rehearsed (${runs(loop)} made-up runs), covering ${LOOP.length} of ${LOOP.length} parts of the loop: ${LOOP.join(", ")}.`);
    if (others.length) console.log(`${others.length} other case${others.length === 1 ? "" : "s"} rehearsed (${runs(others)} made-up runs): ${others.map((c) => c.id).join(", ")}.`);
    console.log(recorded ? `Baseline: ${recorded} of ${CASES.length} cases, recorded ${base.baseline.at!.slice(0, 10)}.` : "Baseline: nothing recorded yet.");
  }
  process.exit(problems.length ? 1 : 0);
}
if (unknown.length) throw new Error(`No case called ${unknown.join(", ")}. Try --list.`);
if (!cases.length) throw new Error(`No matching cases. Try --list.`);

/** Print the comparison, put it in the job summary when there is one (GitHub Actions), and say
 * whether the run should fail: only a clear regression does. */
function report(c: Comparison, file: string): boolean {
  console.log(`\n${formatComparison(c, shown(file))}`);
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, markdownComparison(c) + "\n");
  return c.regressions.length > 0;
}
function baselineOrStop(file: string): Baseline {
  const { baseline, problems } = readBaseline(file);
  if (problems.length) throw new Error(`${shown(file)} can't be used:\n  ${problems.join("\n  ")}`);
  return baseline;
}

// Compare a run that was already made: nothing is run, so no model, key or camp is needed.
if (compareOnly) {
  const saved = JSON.parse(readFileSync(resolve(compareOnly), "utf8"));
  const c = compare(baselineOrStop(compareWith), summaryOf(saved), { claude: saved.claude });
  process.exit(report(c, compareWith) ? 1 : 0);
}
const baseline = compareWith ? baselineOrStop(compareWith) : null;

// On the API runtime evals need a key; on the subscription runtime they use Claude Code's login.
const { campRuntime } = await import("../src/services/outposts/settings.service.ts");
if (campRuntime() === "api" && !process.env.ANTHROPIC_API_KEY) throw new Error("Set ANTHROPIC_API_KEY (or put it in .env) to run evals on the API runtime.");
// On the subscription runtime the crew runs through whichever `claude` CLI is on PATH (or
// CLAUDE_CODE_EXECUTABLE), which isn't pinned: its version goes in the results and the baseline,
// so two runs that differ by the CLI alone can be told apart. null when it can't be read.
async function claudeVersion(): Promise<string | null> {
  const { claudeExecutable } = await import("../src/providers/claude-code.provider.ts");
  const out = spawnSync(claudeExecutable(), ["--version"], { encoding: "utf8", timeout: 30_000 });
  return (out.status === 0 && out.stdout?.trim().split("\n")[0]) || null;
}
const claude = campRuntime() === "claude-code" ? await claudeVersion() : null;

function runCase(id: string): Promise<any> {
  return new Promise((ok) => {
    // tsx's own entry file, not node_modules/.bin/tsx: on Windows that one is a shell script node can't run.
    const child = spawn(process.execPath, [join(REPO, "node_modules/tsx/dist/cli.mjs"), join(REPO, "evals/case.ts"), id], {
      cwd: REPO,
      env: { ...process.env, EVAL_SET: JSON.stringify(set), ...(args.includes("--no-judge") ? { EVAL_NO_JUDGE: "1" } : {}), ...(codemap === "off" ? { CAMP_CODEMAP: "off" } : {}), EVAL_LSP: lsp },
      stdio: ["ignore", "pipe", "pipe"],
    });
    let out = "", err = "";
    child.stdout.on("data", (d) => (out += d));
    child.stderr.on("data", (d) => (err += d));
    child.on("close", () => {
      const line = out.split("\n").find((l) => l.startsWith("@@RESULT@@"));
      ok(line ? JSON.parse(line.slice(10)) : { id, pass: false, status: "crashed", seconds: 0, cost: 0, checks: [], reply: (err || out).slice(-800) });
    });
  });
}

// The measures (evals/measures.ts) of one trial, in a few words.
const looked = (r: any) => {
  const m = r.measures;
  if (!m) return "";
  const parts = [`${r.turns ?? 0} turns`, m.toolsBeforeEdit === null ? `${m.toolCalls} tool calls, no edit` : `${m.toolsBeforeEdit} tool calls (${m.readsBeforeEdit} reads) before the first edit`];
  if (m.sentBack) parts.push(`sent back ${m.sentBack}×`);
  if (m.lspReports) parts.push(`language server flagged ${m.lspReports}×`);
  if (m.crewSent) parts.push(`${m.crewSent} crew sent`);
  if (m.refused) parts.push(`${m.refused} shell command${m.refused === 1 ? "" : "s"} refused`);
  return `  · ${parts.join(" · ")}`;
};
const money = (n: number) => (n < 0.01 ? "<$0.01" : `$${n.toFixed(2)}`);
const wide = Math.max(24, ...cases.map((c) => c.id.length));
console.log(`Running ${cases.length} eval case${cases.length === 1 ? "" : "s"}${trials > 1 ? `, ${trials} times each,` : ""}${Object.keys(set).length ? ` with ${JSON.stringify(set)}` : ""}${codemap === "off" ? " with code intelligence off" : ""}${lsp === "on" ? " with the language servers on" : ""}${claude ? ` through claude ${claude}` : ""}…\n`);
const results: any[] = [];
async function trial(id: string, n: number, label = n === 1 ? id : `  (${n})`) {
  process.stdout.write(`  ${label.padEnd(wide)} `);
  const r = { ...(await runCase(id)), trial: n };
  results.push(r);
  const passed = r.checks.filter((x: any) => x.pass).length;
  console.log(`${r.pass ? "PASS" : "FAIL"}  ${String(passed).padStart(1)}/${r.checks.length} checks  ${money(r.cost).padStart(6)}  ${r.seconds}s${looked(r)}`);
  for (const x of r.checks) if (!x.pass) console.log(`      ${x.required ? "✗" : "·"} ${x.name}${x.detail ? `: ${x.detail}` : ""}`);
  // What the stand-in for the user said no to: often why a run that should have passed stopped short.
  if (!r.pass) for (const d of r.declined ?? []) console.log(`      said no to (${d.kind}): ${(d.kind === "shell" ? d.body : d.title).split("\n")[0].slice(0, 160)}`);
  if (r.status === "crashed" || r.status === "error") console.log(`      ${r.reply.split("\n").slice(-3).join("\n      ")}`);
}
for (const c of cases) {
  for (let n = 1; n <= trials; n++) await trial(c.id, n);
  // One bad run isn't a regression. A case that failed, and passes in the baseline, is run again
  // (up to RECHECK trials in all) before anything is said about it.
  if (baseline) for (let n = trials + 1; n <= RECHECK && needsRecheck(baseline.cases[c.id], summarise(results.filter((r) => r.id === c.id))[c.id]); n++) await trial(c.id, n, `  (${n}, checking again)`);
}

const at = new Date().toISOString();
const summary = summarise(results);
const total = results.reduce((s, r) => s + r.cost, 0);
const passed = Object.values(summary).filter((s) => s.passRate === 1).length;
const models = [...new Set(results.flatMap((r) => r.models ?? []))].sort();
// The code-intelligence cases' measures, one line each: what the repo map is meant to move.
const coded = cases.filter((c) => CODE_CASES.includes(c) && summary[c.id]);
if (coded.length) {
  console.log(`\nCode intelligence ${codemap}${lsp === "on" ? ", language servers on" : ""}: pass rate · median tokens in · turns · tool calls before the first edit · sent back`);
  for (const c of coded) {
    const s = summary[c.id], m = s.measures ?? {};
    console.log(`  ${c.id.padEnd(wide)} ${Math.round(s.passRate * 100)}% · ${s.tokens.in} · ${m.turns ?? "–"} · ${m.toolsBeforeEdit ?? "–"} · ${m.sentBack ?? 0}`);
  }
}
const refused = results.reduce((n, r) => n + (r.measures?.refused ?? 0), 0);
console.log(`\n${passed}/${cases.length} passed${results.length > cases.length ? " every time" : ""} · ${money(total)} · models: ${models.join(", ") || "n/a"}${refused ? ` · ${refused} shell command${refused === 1 ? "" : "s"} refused in all` : ""}`);
const dir = process.env.EVAL_RESULTS_DIR ? resolve(process.env.EVAL_RESULTS_DIR) : join(REPO, "evals/results");
mkdirSync(dir, { recursive: true });
const file = join(dir, `${at.replace(/[:.]/g, "-")}.json`);
// (commit: the build of the app these results are for, with a mark when it had uncommitted edits,
// so two saved runs can be put beside the change in the code between them.)
writeFileSync(file, JSON.stringify({ at, commit: appCommit() ?? null, ...(claude ? { claude } : {}), set, codemap, lsp, trials, passed, total: cases.length, cost: total, cases: summary, results }, null, 2));
console.log(`Saved ${shown(file)}`);

// A failed case shows as a failed run (in CI too), unless there is a baseline to compare with:
// then only a clear regression against it does.
let failed = passed !== cases.length;
if (baseline) {
  const c = compare(baseline, summary, { claude });
  const regressed = report(c, compareWith);
  if (!c.empty) failed = regressed;
}
if (writeTo) {
  const crashed = [...new Set(results.filter((r) => r.status === "crashed").map((r) => r.id))];
  if (crashed.length) {
    console.log(`\nNo baseline written: ${crashed.join(", ")} crashed, which says nothing about the crew. Fix that and run again.`);
    failed = true;
  } else {
    // Some of the cases: the others keep the lines they had.
    const keep = wanted.length ? readBaseline(writeTo).baseline : undefined;
    const commit = (process.env.GITHUB_SHA ?? spawnSync("git", ["rev-parse", "HEAD"], { cwd: REPO, encoding: "utf8" }).stdout ?? "").trim().slice(0, 7);
    writeFileSync(writeTo, JSON.stringify(baselineFrom(summary, { at, commit, runtime: campRuntime(), ...(claude ? { claude } : {}), set }, keep), null, 2) + "\n");
    console.log(`\nWrote ${shown(writeTo)}: ${Object.keys(summary).length} case${Object.keys(summary).length === 1 ? "" : "s"}${keep ? " (the others are as they were)" : ""}. Commit it to make it the baseline.`);
  }
}
process.exitCode = failed ? 1 : 0;
