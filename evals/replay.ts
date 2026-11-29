// Plays a real run again on the code as it is now, and sets the two side by side.
//   npm run eval:replay                               list the cases made from real runs
//   npm run eval:replay -- <case id>                  play one again, with your crew as it's set up now
//   npm run eval:replay -- all                        every case, one after another
//   npm run eval:replay -- <case id> --model claude-haiku-5-5:low
//                                                     …with everyone on another model (":low" is the effort; leave it off to keep theirs)
//   npm run eval:replay -- <case id> --judge          also ask a judge whether it did what you said should have happened
//   npm run eval:replay -- <case id> --budget 5       stop it at $5 (otherwise: twice what the run cost, $0.50 at least; $2 when that isn't known)
// (The same with `npx tsx evals/replay.ts …`. The end of an id is enough when only one case has it.)
//
// A case is made from a run with "Make an eval" (src/services/reports/promote.service.ts) and lives in camp/evals/<id>/ in
// the folder you run this from: your outpost's, local to this machine. It holds real requests and
// real file contents, so what a replay writes goes beside it, camp/evals/<id>/replays/<time>.json,
// and never under evals/, which git tracks.
//
// The run itself is evals/case.ts, the same as every other eval: a throwaway camp seeded with the
// files as they were before the run, the request sent to whoever it went to, nobody there to
// approve anything.
//
// This spends real usage (your subscription, or API tokens): the request is run once per case,
// plus one small judge call with --judge.

import { spawn } from "node:child_process";
import { mkdirSync, readdirSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { BUILT_IN } from "../src/config/builtin.ts";
import { redactDeep } from "../src/utils/redact.ts";
import { appCommit } from "../src/services/outposts/version.service.ts";
import { CAPTURED, NOT_REPRODUCED, compareReplay, formatReplay, listCaptured, replayed, type ReplayResult, type Seed } from "./captured.ts";

const REPO = resolve(import.meta.dirname, "..");
const args = process.argv.slice(2);
const stop = (message: string): never => { console.error(message); process.exit(1); };

// A model can have colons of its own ("auto:economy", "<provider>:<model>"), so only a known
// effort at the very end is read as the effort (the same as --set in evals/run.ts).
const EFFORT = /:(low|medium|high|xhigh|max)$/;
let spec: string | undefined, budget: number | undefined, judged = false;
const wanted: string[] = [];
for (let i = 0; i < args.length; i++) {
  const a = args[i];
  if (a === "--judge") judged = true;
  else if (a === "--model") {
    spec = args[++i];
    if (!spec || spec.startsWith("--") || !spec.replace(EFFORT, "")) stop("Use --model <id>[:effort], e.g. --model claude-haiku-5-5:low");
  } else if (a === "--budget") {
    budget = Number(args[++i]);
    if (!(budget > 0)) stop("Use --budget <dollars>, e.g. --budget 5");
  } else if (a.startsWith("--")) stop(`There is no option ${a}. Options: --model <id>[:effort], --judge, --budget <dollars>.`);
  else wanted.push(a);
}

const { seeds, unreadable } = listCaptured();
const money = (n: number) => (n <= 0 ? "$0" : n < 0.01 ? "<$0.01" : `$${n.toFixed(2)}`);
const oneLine = (text: string, n: number) => { const t = text.replace(/\s+/g, " ").trim(); return t.length > n ? `${t.slice(0, n)}…` : t; };
const sentTo = (s: Seed) => (s.chat ? "a plain chat" : s.run.agent ? `@${s.run.agent}` : "the Quartermaster");
const replaysOf = (id: string) => { try { return readdirSync(join(CAPTURED, id, "replays")).filter((f) => f.endsWith(".json")).length; } catch { return 0; } };

// No case named: say what there is.
if (!wanted.length) {
  if (!seeds.length) console.log(`No cases here yet (${resolve(CAPTURED)}). Make one from a run with "Make an eval" in the page.`);
  for (const s of seeds) {
    const n = replaysOf(s.case.id);
    console.log(`${s.case.id}\n    ${oneLine(s.case.request, 90)}\n    ${String(s.case.requestedAt ?? "").slice(0, 10)} · to ${sentTo(s)} · ended "${s.case.original?.status}" · ${s.case.expect ? "says what should have happened" : "no expectation"} · ${n ? `played again ${n} time${n === 1 ? "" : "s"}` : "not played again yet"}`);
  }
  for (const u of unreadable) console.log(`(skipped) ${u}`);
  if (seeds.length) console.log(`\nPlay one again: npm run eval:replay -- <case id | all> [--model <id>] [--judge]`);
  process.exit(0);
}

// Which cases: all of them, or each one named (in full, or by an end of its id that only one has).
const chosen: Seed[] = [];
for (const name of wanted.includes("all") ? seeds.map((s) => s.case.id) : wanted) {
  const hits = seeds.filter((s) => s.case.id === name);
  const loose = hits.length ? hits : seeds.filter((s) => s.case.id.endsWith(name) || s.case.id.startsWith(name));
  if (loose.length !== 1) stop(loose.length ? `"${name}" could be ${loose.map((s) => s.case.id).join(" or ")}. Give more of the id.` : `No case called "${name}" in ${resolve(CAPTURED)}. Run this with no case to list them.`);
  if (!chosen.includes(loose[0])) chosen.push(loose[0]);
}
if (!chosen.length) stop(`No cases in ${resolve(CAPTURED)} yet.`);

// On the API runtime a replay needs a key; on the subscription runtime it uses Claude Code's login.
const { campRuntime } = await import("../src/services/outposts/settings.service.ts");
if (campRuntime() === "api" && !process.env.ANTHROPIC_API_KEY) stop("Set ANTHROPIC_API_KEY (or put it in .env) to replay on the API runtime.");

// --model puts everyone on it: the crew through their settings, and whoever the request went to
// through the model picked for the conversation (which is how a plain chat gets its model).
const model = spec?.replace(EFFORT, ""), effort = spec?.match(EFFORT)?.[1];
const set: Record<string, { model: string; effort?: string }> = model
  ? Object.fromEntries(BUILT_IN.map((who) => [who, { model, ...(effort ? { effort } : {}) }]))
  : {};

// Twice what the run cost the first time is enough to show it has got dearer, without letting a
// run that has lost its way spend freely.
function capFor(s: Seed): number {
  if (budget) return budget;
  if (Number(process.env.EVAL_CASE_BUDGET) > 0) return Number(process.env.EVAL_CASE_BUDGET);
  const was = s.case.original?.costUsd ?? 0;
  return was > 0 ? Math.max(0.5, Math.ceil(was * 200) / 100) : 2;
}

function play(s: Seed, cap: number): Promise<ReplayResult & { folder?: string; links?: Record<string, string>; notSeeded?: string[]; tokens?: unknown }> {
  return new Promise((ok) => {
    // tsx's own entry file, not node_modules/.bin/tsx: on Windows that one is a shell script node can't run.
    const child = spawn(process.execPath, [join(REPO, "node_modules/tsx/dist/cli.mjs"), join(REPO, "evals/case.ts"), s.case.id], {
      cwd: REPO,
      env: {
        ...process.env,
        EVAL_CAPTURED: resolve(CAPTURED, s.case.id),
        EVAL_SETTINGS: resolve("camp", "settings.json"), // this outpost's crew, wherever its folder is
        EVAL_SET: JSON.stringify(set),
        EVAL_MODEL: model ?? "",
        EVAL_CASE_BUDGET: String(cap),
        EVAL_NO_JUDGE: judged ? "" : "1",
      },
      stdio: ["ignore", "pipe", "pipe"],
    });
    let out = "", err = "";
    child.stdout.on("data", (d) => (out += d));
    child.stderr.on("data", (d) => (err += d));
    child.on("close", () => {
      const line = out.split("\n").find((l) => l.startsWith("@@RESULT@@"));
      ok(line ? JSON.parse(line.slice(10)) : { status: "crashed", reply: (err || out).slice(-800) });
    });
  });
}

const commit = appCommit();
console.log(`Playing ${chosen.length} real run${chosen.length === 1 ? "" : "s"} again on ${commit ?? "this code"}${model ? `, everyone on ${spec}` : ", with the crew as it's set up now"}${judged ? ", judged" : ""}…`);
let crashed = 0, ran = 0;
for (const s of chosen) {
  const c = s.case;
  console.log(`\n${c.id}\n  ${oneLine(c.request, 100)}\n  (${String(c.requestedAt ?? "").slice(0, 10)}, to ${sentTo(s)}${s.earlier.length ? `, a reply in a conversation of ${s.earlier.length + 1}` : ""})`);
  if (s.problems.length) { console.log(`  Not played: ${s.problems.join("; ")}.`); continue; }
  const cap = capFor(s);
  console.log(`  capped at ${money(cap)}…`);
  const at = new Date().toISOString();
  const r = await play(s, cap);
  if (r.status === "crashed") {
    crashed++;
    console.log(`  It crashed before there was a result, which says nothing about the crew:\n    ${String(r.reply ?? "").trim().split("\n").slice(-6).join("\n    ")}`);
    continue;
  }
  ran++;
  const now = replayed(r);
  const cmp = compareReplay(c, now);
  console.log(`\n${formatReplay(cmp.rows)}\n\n  ${cmp.line}`);
  if (r.models?.length) console.log(`  It ran on ${r.models.join(", ")}${c.original?.models?.length ? ` (the first time: ${c.original.models.join(", ")})` : ""}.`);
  if (r.notSeeded?.length) console.log(`  It started without ${r.notSeeded.length} file${r.notSeeded.length === 1 ? "" : "s"} the run had: ${r.notSeeded.slice(0, 3).join("; ")}${r.notSeeded.length > 3 ? "; …" : ""}`);
  if (r.declined?.length) console.log(`  It was told no ${r.declined.length} time${r.declined.length === 1 ? "" : "s"} (nobody is there to approve): ${r.declined.slice(0, 3).map((d) => oneLine(d.body || d.title, 60)).join("; ")}${r.declined.length > 3 ? "; …" : ""}`);
  for (const x of r.checks ?? []) if (!x.pass && x.name !== "finished" && x.name !== "does what was expected") console.log(`  ✗ ${x.name}${x.detail ? `: ${x.detail}` : ""}`);

  // Beside the case, in camp/ (never in the repo). Credentials that turned up in the answer or a
  // command are taken out, as they are in the case itself.
  const linked = Object.entries(r.links ?? {}); // each linked folder the run changed files in got a stand-in of its own
  const dir = join(CAPTURED, c.id, "replays");
  mkdirSync(dir, { recursive: true });
  const file = join(dir, `${at.replace(/[:.]/g, "-")}.json`);
  writeFileSync(file, JSON.stringify(redactDeep({
    case: c.id, at, commit: commit ?? null,
    model: spec ?? "as configured", set, models: r.models ?? [], runtime: campRuntime(), judged, budgetUsd: cap,
    original: { status: c.original.status, turns: c.original.turns, seconds: c.original.seconds, costUsd: c.original.costUsd, models: c.original.models ?? [], ...(c.original.commit ? { commit: c.original.commit } : {}) },
    replay: {
      ...now, ...(r.judgeCost ? { judgeCostUsd: r.judgeCost } : {}), ...(r.tokens ? { tokens: r.tokens } : {}),
      checks: r.checks ?? [], declined: r.declined ?? [], notSeeded: r.notSeeded ?? [], reply: r.answer ?? r.reply ?? "",
      ...(r.folder ? { folder: r.folder } : {}), ...(linked.length ? { links: r.links } : {}),
    },
    comparison: cmp,
    notReproduced: NOT_REPRODUCED,
  }), null, 2));
  console.log(`  Saved ${file}${r.folder ? `\n  What it left behind is in ${r.folder} (a temporary folder)${linked.map(([name, path]) => `, and links/${name} in ${path}`).join("")}.` : ""}`);
}
for (const u of wanted.includes("all") ? unreadable : []) console.log(`\n(skipped) ${u}`);
if (ran) console.log(`\n${NOT_REPRODUCED} One run each way: small differences are noise.`);
// Only a crash is a failure here: a replay that goes differently is a finding, not an error.
process.exit(crashed ? 1 : 0);
