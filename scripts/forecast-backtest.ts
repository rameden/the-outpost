// The plan forecast, tried on a real quest log: each quest forecast from only what was known when
// its plan was approved, and set beside what it then took and cost.
//
//   npm run forecast:backtest -- camp/quest-log.jsonl             Mae's log, from this checkout
//   npm run forecast:backtest -- ~/Outposts/work/camp/quest-log.jsonl   any other outpost's: the log's path is all it takes
//   npm run forecast:backtest -- <log> --json                     the numbers as JSON
//   npm run forecast:backtest -- <log> --range 0.6 --min 12 --last 30   what a change to the rule would do
//   npm run forecast:backtest -- <log> --history together         …and forecasting only from quests that went with others
//   npm run forecast:backtest -- <log> --boards <folder>          the saved plan boards to read (the runs folder beside the log, unless said)
//   npm run forecast:backtest -- <log> --feed <file>              the feed to read plans from (feed.jsonl beside the log, unless said)
//   npm run forecast:backtest -- <log> --threads <file>           the conversations' turns, for how each run began (threads.jsonl beside the log, unless said)
//
// What to read in it: the share inside the range, and in brackets what that share is good to. The
// range is meant to hold half; a score holds when all of what it's good to is at or over 35%, and
// one with too few behind it says so. The quests that went with others, and the whole plans, are
// where a plan card would show: read those before the pooled lines. The time comes first, and
// every cost is at API prices (on the Claude plan, not a bill).
//
// The feed is where a run's plan is kept (its `plan` events: the steps and what each waits for)
// and who was sent for each step (its `dispatch` events): from those two kinds of line and no
// other it scores who a step is for, and a plan's time by its own (after) markers. Only what the
// feed still holds: the older half of a long one is in camp/archive/feed, which this doesn't read.
//
// A ticket's Start step could show one number before anything has run: the Engineer's usual quest
// (it shows none: this score is why). It is scored beside the Engineer's first quest of every expedition, and apart for the expeditions a
// ticket started and for those that opened a conversation. Which those are comes from the
// conversations' turns (threads.jsonl): of each turn only its run, its conversation and whether
// what was asked is a ticket's brief are kept, and none of its words.
//
// It reads the log, the plan boards, the feed and the turns and writes nothing in any outpost: the code it loads keeps
// an outpost's records from the folder it runs in (a camp's own clock is counted by every process
// that loads it there), so it runs in a folder of its own, made for it and removed as it ends. It
// prints counts, shares and crew handles only: nothing of what was asked or answered, and nothing
// of a plan's words.
//
// Whose a line is: the handle in its run id; with none (a line from before runs were stamped), the
// name on it, as any theme pack names the camp's own crew, or as a stamped line of this log names
// someone you added. The work is in src/services/run/forecast.service.ts.

import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";

const args = process.argv.slice(2);
const flag = (name: string): number | undefined => {
  const at = args.indexOf(`--${name}`), n = at < 0 ? NaN : Number(args[at + 1]);
  if (at >= 0 && !Number.isFinite(n)) { console.error(`--${name} takes a number.`); process.exit(1); }
  return at < 0 ? undefined : n;
};
const said = (name: string): string | undefined => {
  const at = args.indexOf(`--${name}`), value = at < 0 ? undefined : args[at + 1];
  if (at >= 0 && (!value || value.startsWith("--"))) { console.error(`--${name} takes a value.`); process.exit(1); }
  return value;
};
const min = flag("min"), last = flag("last"), range = flag("range"), history = said("history"), boardsAt = said("boards"), feedAt = said("feed"), threadsAt = said("threads");
if (history !== undefined && history !== "all" && history !== "together") {
  console.error("--history takes all or together.");
  process.exit(1);
}
const taken = new Set(["min", "last", "range", "history", "boards", "feed", "threads"].flatMap((name) => { const at = args.indexOf(`--${name}`); return at < 0 ? [] : [at, at + 1]; }));
const given = args.find((a, i) => !a.startsWith("--") && !taken.has(i));
if (!given) {
  console.error("Which quest log? npm run forecast:backtest -- camp/quest-log.jsonl");
  process.exit(1);
}
const home = (p: string) => resolve(p.replace(/^~(?=\/|$)/, process.env.HOME ?? "~"));
const path = home(given);
if (!existsSync(path)) {
  console.error(`No quest log at ${path}.`);
  process.exit(1);
}
// (Absolute before the move below, as the log's path is.)
const boardsDir = boardsAt === undefined ? join(dirname(path), "runs") : home(boardsAt);
if (boardsAt !== undefined && !(existsSync(boardsDir) && statSync(boardsDir).isDirectory())) {
  console.error(`No folder of plan boards at ${boardsDir}.`);
  process.exit(1);
}
const feedPath = feedAt === undefined ? join(dirname(path), "feed.jsonl") : home(feedAt);
if (feedAt !== undefined && !(existsSync(feedPath) && statSync(feedPath).isFile())) {
  console.error(`No feed at ${feedPath}.`);
  process.exit(1);
}
const threadsPath = threadsAt === undefined ? join(dirname(path), "threads.jsonl") : home(threadsAt);
if (threadsAt !== undefined && !(existsSync(threadsPath) && statSync(threadsPath).isFile())) {
  console.error(`No conversations' turns at ${threadsPath}.`);
  process.exit(1);
}

// Loaded now, not at the top, and from a folder with nothing in it: an outpost's records are read
// and kept from the folder these load in, and this is no outpost's process.
const own = realpathSync.native(mkdtempSync(join(tmpdir(), "forecast-backtest-")));
mkdirSync(join(own, "camp"));
process.chdir(own);
const { backtest, boardOf, feedRuns, formatBacktest } = await import("../src/services/run/forecast.service.ts");
const { handleIn } = await import("../src/services/crew/badgecount.service.ts");
const { findCrew } = await import("../src/services/crew/crew.service.ts");
const { PACKS, PACK_CREW } = await import("../src/shared/packs.ts");
const { isTicketBrief } = await import("../src/shared/forecast.ts");
const { questCost } = await import("../src/stores/questlog.store.ts");
const { readJsonl } = await import("../src/utils/atomic.ts");
type Line = import("../src/stores/questlog.store.ts").QuestEntry;

process.on("exit", () => rmSync(own, { recursive: true, force: true })); // (after anything those modules do as the process goes)

// (By handle even for someone no longer in the crew: their history is as good a test as anyone's.)
const lines = readJsonl<Line>(path);
const stamped = new Map<string, string>(); // the name on a line → the handle in its run id
for (const q of lines) { const id = handleIn(q.run); if (id && q.kind === "quest" && !stamped.has(q.character)) stamped.set(q.character, id); }
const handleOf = (name: string) => findCrew(name)?.id ?? stamped.get(name);

// The saved plan boards (stores/planboard.store.ts: <conversation>_plan-board.json, and one moved
// aside as …_plan-board_<run>.json), read and never written. One that can't be read is left out.
const boards = (existsSync(boardsDir) ? readdirSync(boardsDir) : []).filter((name) => /_plan-board(_[^/]*)?\.json$/.test(name)).sort().flatMap((name) => {
  try { return boardOf(JSON.parse(readFileSync(join(boardsDir, name), "utf8")) as unknown, handleOf) ?? []; } catch { return []; }
});
// The feed's plans and who was sent for their steps: only those two kinds of line are read into
// anything (the rest of a feed is what was said and done), and a line that can't be read is passed over.
function* plansAndSends(file: string): Generator<unknown> {
  for (const raw of readFileSync(file, "utf8").split("\n")) {
    if (!raw.includes('"type":"plan"') && !raw.includes('"type":"dispatch"')) continue;
    try { yield JSON.parse(raw) as unknown; } catch { /* a line cut short */ }
  }
}
const plans = existsSync(feedPath) ? feedRuns(plansAndSends(feedPath), handleOf) : [];
// How each run began, from the conversations' turns (stores/threads.store.ts: one line a turn, with
// its run and its conversation): whether it opened its conversation, and whether what was asked is
// a ticket's brief. That yes or no is all of a turn's words that leaves this loop.
type RunStart = import("../src/services/run/forecast.service.ts").RunStart;
const starts: RunStart[] = [];
if (existsSync(threadsPath)) {
  // (A turn is on file as it starts and again as it ends: the first line of a run is its start.)
  const seen = new Set<string>(), had = new Set<string>();
  for (const raw of readFileSync(threadsPath, "utf8").split("\n")) {
    if (!raw.trim()) continue;
    let turn: unknown;
    try { turn = JSON.parse(raw); } catch { continue; } // (a line cut short)
    if (typeof turn !== "object" || turn === null) continue;
    const { thread, expedition, task } = turn as Record<string, unknown>;
    if (typeof thread !== "string" || typeof expedition !== "string" || had.has(expedition)) continue;
    had.add(expedition);
    starts.push({ run: expedition, opening: !seen.has(thread), ticket: typeof task === "string" && isTicketBrief(task) });
    seen.add(thread);
  }
}
// Whoever a step's words may name: the camp's own crew who are sent work, under every theme pack's
// name for them (the plan was written under the pack of its day), and anyone the log ties to a handle.
const crew = [
  ...PACKS.flatMap((pack) => PACK_CREW.filter((id) => id !== "quartermaster").map((id) => ({ id, name: pack.crew[id].name }))),
  ...[...stamped].map(([name, id]) => ({ id, name })),
];
const report = backtest(lines, {
  who: (q) => handleIn(q.run) ?? handleOf(q.character),
  cost: questCost, boards, plans, crew, starts,
  ...(min === undefined ? {} : { min }), ...(last === undefined ? {} : { last }), ...(range === undefined ? {} : { range }), ...(history === undefined ? {} : { history }),
});
console.log(args.includes("--json") ? JSON.stringify(report, null, 2) : formatBacktest(report));
process.exit(0); // (what the crew's modules opened as they loaded would keep this running)
