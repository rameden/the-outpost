// Headless: one request, start to finish, with nobody at the keyboard. For scripts, CI, and
// GitHub Actions.
//
//   npm run headless -- "Fix the failing date test in links/web"
//   npm run headless -- --json --approve-plan --project web --worktree web "…"
//   npm run headless -- --agent scribe "Tidy the README"
//   echo "…" | npm run headless -- --json -
//
// Flags:
//   --json            print one JSON object at the end (status, the report, cost, files changed, worktrees)
//                     instead of the report as text. Progress always goes to stderr.
//   --approve-plan    approve the Quartermaster's plan (otherwise it's declined, and the run ends
//                     with the plan as its report: useful for "what would you do?")
//   --project <id>    file it under that project: its folders, notes and defaults apply
//   --worktree <link> work in a new worktree and branch of that linked repository (repeatable)
//   --agent <name>    send it straight to one crew member instead of the Quartermaster
//   --quiet           no progress on stderr
//
// The bench profile, for one benchmark task inside its own throwaway container (bench.service.ts):
//   --bench               its own throwaway camp, every shell command run without asking, the API
//                         runtime, and the plan approved. Refuses to start outside a container
//                         (no /.dockerenv, and OUTPOST_BENCH_CONTAINER=1 not set).
//   --link <dir>          the task's folder, linked for writing (the home folder too, here)
//   --cmd-timeout <s>     how long one shell command may run, in seconds (otherwise 120)
//   --budget <usd>        stop the run when it has spent this much
//   --model <id>          the model the whole crew runs on (otherwise each one's default)
//   --trajectory <file>   write what it did there, as an ATIF trajectory (Harbor's format)
// With --agent artificer it's the Artificer alone; without --agent, the whole crew.
//   echo "…" | npm run headless -- --bench --json --link "$PWD" --trajectory /logs/trajectory.json -
//
// Nothing else is approved for you. Shell commands still need approval, so they're declined
// here unless the shell sandbox is on (then sandboxed commands run as usual) or they're on your
// allow list. Connector writes and new scheduled jobs are declined. Every decline is listed in
// the output so you can see what it wanted.
//
// Exit codes: 0 finished, 1 failed or refused, 2 stopped short (budget, turn limit, cut off, Ctrl+C), 130 ended at once by a second Ctrl+C.

// The camp's code is loaded when a run starts, not here: a bench run has to move into its own camp
// first, and the camp's folder is fixed when that code loads (see bench.service.ts).
import { randomUUID } from "node:crypto";
import type { AgentResult } from "./services/run/agent.service.js";
import type { WorkspaceChoice } from "./services/projects/repos.service.js";
import { benchPreface, enterBench, setUpBench, writeTrajectory } from "./services/run/bench.service.js";

export type HeadlessArgs = {
  task: string; json: boolean; approvePlan: boolean; project?: string; worktrees: string[]; agent?: string; quiet: boolean;
  bench?: boolean; link?: string; cmdTimeoutSec?: number; budgetUsd?: number; trajectory?: string; model?: string;
};

const positive = (flag: string, v: string) => { const n = Number(v); if (!(n > 0)) throw new Error(`${flag} needs a number above 0.`); return n; };
const BENCH_FLAGS = [["link", "--link"], ["trajectory", "--trajectory"], ["cmdTimeoutSec", "--cmd-timeout"], ["budgetUsd", "--budget"], ["model", "--model"]] as const;

export function parseArgs(argv: string[]): HeadlessArgs | { error: string } {
  const out: HeadlessArgs = { task: "", json: false, approvePlan: false, worktrees: [], quiet: false };
  const words: string[] = [];
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    const value = () => { const v = argv[++i]; if (v === undefined || v.startsWith("--")) throw new Error(`${a} needs a value.`); return v; };
    try {
      if (a === "--json") out.json = true;
      else if (a === "--approve-plan") out.approvePlan = true;
      else if (a === "--quiet") out.quiet = true;
      else if (a === "--project") out.project = value();
      else if (a === "--worktree") out.worktrees.push(value());
      else if (a === "--agent") out.agent = value();
      else if (a === "--bench") out.bench = true;
      else if (a === "--link") out.link = value();
      else if (a === "--trajectory") out.trajectory = value();
      else if (a === "--model") out.model = value();
      else if (a === "--cmd-timeout") out.cmdTimeoutSec = positive(a, value());
      else if (a === "--budget") out.budgetUsd = positive(a, value());
      else if (a.startsWith("--")) return { error: `Unknown flag ${a}.` };
      else words.push(a);
    } catch (e: any) { return { error: e.message }; }
  }
  const benchOnly = BENCH_FLAGS.find(([k]) => out[k] !== undefined);
  if (benchOnly && !out.bench) return { error: `${benchOnly[1]} goes with --bench.` };
  if (out.bench && out.worktrees.length) return { error: "--bench works in the --link folder itself, not in a --worktree." };
  if (out.bench) out.approvePlan = true; // nobody is there to approve it
  out.task = words.join(" ").trim();
  return out;
}

export type HeadlessResult = {
  id: string; status: AgentResult["status"] | "error"; text: string; costUsd: number; // a model whose price isn't known counts as nothing
  changed: { path: string; change: string }[];
  // changed, commits: null, with why in unknown, when git gave no answer about that worktree.
  worktrees: { link: string; path: string; branch: string; changed: number | null; commits: number | null; unknown?: string }[];
  declined: { kind: string; body: string }[];
};

export const exitCode = (status: HeadlessResult["status"]) =>
  status === "done" ? 0 : status === "error" || status === "refused" ? 1 : 2;

// The run itself, without touching stdin, stdout or the process (so it can be tested). A bench run
// has to be in its own camp already (enterBench, before anything loaded the camp's code).
export async function runHeadless(a: HeadlessArgs, signal?: AbortSignal): Promise<HeadlessResult> {
  const { setAsker } = await import("./services/run/ask.service.js");
  const { findCrew } = await import("./services/crew/crew.service.js");
  const { w } = await import("./services/crew/words.service.js");
  const { runDirect, runExpedition } = await import("./services/run/quartermaster.service.js");
  const { prepareWorkspaces, workspaceStatus } = await import("./services/projects/repos.service.js");
  const { changedFiles } = await import("./services/run/checkpoints.service.js");
  const { getProject } = await import("./services/projects/conversations.service.js");
  const { costKept } = await import("./services/run/costs.service.js");
  const { questsSpendOf } = await import("./stores/questlog.store.js");
  const { isPaused, pausedNote } = await import("./stores/pause.store.js");
  const declined: HeadlessResult["declined"] = [];
  // Nobody is at the keyboard, so it's unattended, as a trigger's run is: the folder's checks run in
  // the sandbox and what needs a yes is refused. Two things stay its own. The plan is still put to the
  // asker below, since without --approve-plan nothing goes out; and what it was refused is listed.
  // A bench run isn't: it's a throwaway camp in a container of its own, set to run everything as it is.
  const alone = a.bench ? {} : { unattended: true, headless: { declined: (kind: string, body: string) => { declined.push({ kind, body: body.slice(0, 2000) }); } } };
  setAsker(async (q) => {
    if (q.kind === "plan" && a.approvePlan) return "";
    declined.push({ kind: q.kind, body: q.body.slice(0, 2000) });
    return q.kind === "plan" ? "n" : q.kind === "question" ? "Nobody is at the keyboard (a headless run). Make the most reasonable choice and say which you made." : "n";
  });
  const id = randomUUID();
  // Everything is paused (pause.store.ts): a run from the command line is a new run like any other.
  if (isPaused()) return { id, status: "error", text: pausedNote(), costUsd: 0, changed: [], worktrees: [], declined };
  if (a.project && !getProject(a.project)) throw new Error(`No project named "${a.project}".`);
  let task = a.task;
  if (a.bench) {
    const link = await setUpBench(a);
    if (link && a.link) task = benchPreface(link, a.link) + task;
  }
  const choices: Record<string, WorkspaceChoice> = Object.fromEntries(a.worktrees.map((l) => [l, { mode: "new" as const }]));
  const workspaces = a.worktrees.length ? await prepareWorkspaces(choices, task, id) : undefined;
  const where = { ...(a.project ? { project: a.project } : {}), ...(workspaces ? { links: Object.keys(workspaces) } : {}) };
  const round = (n: number) => Math.round(n * 10_000) / 10_000;
  let result: AgentResult | null;
  try {
    if (a.agent) {
      const who = findCrew(a.agent);
      if (!who) throw new Error(`No ${w("crew")} member called "${a.agent}".`);
      result = await runDirect(who.id, task, "direct", undefined, signal, id, undefined, { workspaces, ...where, ...alone });
    } else {
      result = await runExpedition(task, { signal, id, workspaces, ...where, ...alone });
    }
  } catch (e: any) {
    if (a.trajectory) writeTrajectory(a.trajectory, id);
    return { id, status: "error", text: e.message, costUsd: round(questsSpendOf(id).usd), changed: [], worktrees: [], declined };
  }
  if (a.trajectory) writeTrajectory(a.trajectory, id);
  if (!result) throw new Error("Nothing ran.");
  const worktrees = await Promise.all(Object.values(workspaces ?? {}).map(async (w) => {
    const at = { link: w.link, path: w.path, branch: w.branch };
    // The run is over and its work is there: a git that gives no answer costs the counts, not the report.
    try { const s = await workspaceStatus(w); return { ...at, changed: s.changed, commits: s.commits }; }
    catch (e: any) { return { ...at, changed: null, commits: null, unknown: e.message as string }; }
  }));
  return {
    id, status: result.status, text: result.text, costUsd: round(costKept(result).costUsd + questsSpendOf(id).usd),
    changed: changedFiles(id), worktrees, declined,
  };
}

async function readStdin(): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const c of process.stdin) chunks.push(c as Buffer);
  return Buffer.concat(chunks).toString("utf8");
}

async function main() {
  const parsed = parseArgs(process.argv.slice(2));
  if ("error" in parsed) { console.error(parsed.error); process.exit(1); }
  const a = parsed;
  if (a.task === "-") a.task = (await readStdin()).trim();
  if (!a.task) { console.error('Say what to do: npm run headless -- "…" (or pipe it in with -).'); process.exit(1); }
  // A bench run moves into its own throwaway camp before the camp's code loads (or refuses, outside a container).
  if (a.bench) {
    try { const camp = enterBench(a); if (!a.quiet) console.error(`This run's own folder: ${camp}`); }
    catch (e: any) { console.error(e.message); process.exit(1); }
  }
  const { rl } = await import("./tools/tools.tool.js");
  const { attachConsole } = await import("./services/run/events.service.js");
  const { CREW } = await import("./services/crew/crew.service.js");
  const { say, w } = await import("./services/crew/words.service.js");
  const { onPress } = await import("./utils/signals.js");
  const { youStopped } = await import("./services/run/kept.service.js");
  const { clearRecordOnExit } = await import("./services/run/procs.service.js");
  const { finishIndex } = await import("./services/memory/searchindex.service.js");
  const { holdLater } = await import("./utils/later.js");
  holdLater(); // (an update may move the checkout while this run is going)
  clearRecordOnExit();
  // Progress on stderr, so stdout is only the answer (written with process.stdout below).
  console.log = (...args: unknown[]) => console.error(...args);
  if (!a.quiet) attachConsole(() => ({ lead: CREW.quartermaster.name, back: w("back"), say }));
  const controller = new AbortController();
  // The first Ctrl+C stops the run; one after that ends the process.
  // (Said to be yours, as Stop on the page is: what the run leaves is a stopped run's, kept.service.ts.)
  const press = onPress(["SIGINT"], () => {
    console.error(`\n🛑 Stopping the ${w("expedition")}… (Ctrl+C again to end it now)`);
    youStopped(controller.signal);
    controller.abort();
  }, () => process.exit(130));
  // With a terminal at both ends there is no signal: readline reads Ctrl+C as a key, which goes by the
  // same rule here in place of the terminal's own (terminal.service.ts).
  rl.removeAllListeners("SIGINT").on("SIGINT", () => press("SIGINT"));
  // (What stops it before it starts, a project or a --link folder that isn't there, is said in a line.)
  const r = await runHeadless(a, controller.signal).catch((e: Error) => { console.error(e.message); process.exit(1); });
  if (a.json) process.stdout.write(JSON.stringify(r, null, 2) + "\n");
  else {
    process.stdout.write(r.text.trim() + "\n");
    if (r.declined.length) process.stderr.write(`\nDeclined (nobody here to approve): ${r.declined.map((d) => `${d.kind}: ${d.body.split("\n")[0]}`).join("; ")}\n`);
  }
  // The answer is out. An index a search in this run started building is finished first, or no run shorter
  // than the build would ever leave one (Ctrl+C goes without it).
  await finishIndex(controller.signal);
  rl.close();
  process.exit(exitCode(r.status));
}

if (process.argv[1] && /headless\.(ts|js|mjs)$/.test(process.argv[1])) void main();
