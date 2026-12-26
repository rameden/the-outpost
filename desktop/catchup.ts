// Keeping this machine's checkout caught up while the app is in remote mode (remote.ts).
//
// Main only moves through a chart's Updates panel, and in remote mode the chart is another
// machine's: nothing here ever looks at main, so the checkout falls behind, and with it the shell
// the app runs (built from this checkout) while the pages it shows are the other machine's new
// ones. So in remote mode the app runs the checkout's own `npm run catch-up`
// (scripts/catch-up.ts; its rules and what it answers are in
// src/services/outposts/catchup.service.ts) as a child process: as it starts, when remote mode is
// turned on, and once a day while it stays open. Outpost → Catch Up This Checkout runs it by hand.
//
// The app only ever asks for the plain catch-up: never --switch (it doesn't change the checkout's
// branch; when the branch is merged it says so and names the command) and never --anyway (work
// going in an outpost here is left to finish).
//
// These are the rules: when to look, what's run, how its answer is read, and the words for the log
// and the box. Nothing here imports Electron, so `node --test` runs it (desktop/catchup.test.ts).
// main.ts runs the command and shows the box.

import type { Stop } from "./quitting.ts";
import type { Found } from "./remote.ts";

// ---------- When to look ----------

export const LOOK_EVERY = 24 * 60 * 60_000; // once a day while the app stays open
export const TICK_EVERY = 15 * 60_000;      // how often the app asks whether a day has gone by (a clock that slept is still read right)
// How long the command gets. On main it's an update: packages installed and the shell and the page
// built, which is minutes on a slow day.
export const CATCH_UP_WAIT = 20 * 60_000;

// A look that got no answer from the remote is tried again sooner than a day on: at the next tick,
// then after twice as long each time it misses again, up to this. A machine opened before its
// network is up catches up minutes later; one offline all day asks a handful of times.
export const RETRY_CAP = 4 * 60 * 60_000;
// How long after a look began the next one is due: `misses` is how many in a row got no answer.
export const waitAfter = (misses: number): number => (misses > 0 ? Math.min(TICK_EVERY * 2 ** (misses - 1), RETRY_CAP) : LOOK_EVERY);

export type Why = "start" | "turned-on" | "tick" | "hand";

// Whether this machine has a chart of its own to go by: one the app holds (it started it, or took
// it over), or this checkout's own answering on the chart's port. In remote mode that one is never
// taken over, only waited out (remote.ts chartPlan), so the app holds nothing while it's up with
// its outposts: it counts all the same, and its Updates is the way.
export const ownChartHere = (s: { held: boolean; onPort: Found }): boolean => s.held || s.onPort === "ours";

// Whether to run the command now. Never two at once. Never with remote mode off: a chart on this
// machine has its own Updates panel. Unasked, not while the app still holds a chart of its own
// either (ownChartHere: remote mode turned on, and this machine's chart up until the app starts
// again, or still up from before the app was opened): that chart's Updates is still the way.
// `last` is when the last look began, null when there's been none; `misses`, how many looks in a
// row got no answer (waitAfter).
export function looksNow(s: { why: Why; remote: boolean; ownChart: boolean; running: boolean; last: number | null; misses: number; now: number }): boolean {
  if (s.running || !s.remote) return false;
  if (s.why === "hand") return true;
  if (s.ownChart) return false;
  if (s.why === "tick") return s.last === null || s.now - s.last >= waitAfter(s.misses);
  return true;
}

// Whether to only look instead (--dry-run: nothing moves), so the menu's line has something to
// say where the app doesn't catch up unasked: remote mode on with its own chart still up.
export function onlyLooksNow(s: Parameters<typeof looksNow>[0]): boolean {
  if (s.running || !s.remote || !s.ownChart || s.why === "hand") return false;
  return s.why !== "tick" || s.last === null || s.now - s.last >= waitAfter(s.misses);
}

// ---------- What's run ----------

// The script `npm run catch-up` runs, by its path from the checkout, and what it's given. The app
// runs it as it runs the checkout's other scripts (node.ts), which is the same command without
// npm's own lines in front of the answer.
export const SCRIPT = "scripts/catch-up.ts";
export const catchUpArgs = (onlyLook = false): string[] => (onlyLook ? ["--json", "--dry-run"] : ["--json"]);
// What to run to put a checkout on a merged branch back on main: said, never run.
export const SWITCH_COMMAND = "npm run catch-up -- --switch";

// ---------- Its answer ----------

// The refusals the command knows (Reason in catchup.service.ts; the test holds this list to it).
export const REASONS = ["no-upstream", "fetch-failed", "diverged", "update-under-way", "work-going", "not-clean", "main-elsewhere", "detached", "failed"] as const;
export type Reason = (typeof REASONS)[number];

// What the command answered, as much of it as the app goes by (CaughtUp in catchup.service.ts).
export type CaughtUp = {
  ok: boolean; dryRun: boolean;
  branch: string; upstream: string; behind: number;
  moved: number; changed: "nothing" | "ref" | "files"; worktree?: string;
  merged: boolean;
  did: string[];
  refused?: { reason: Reason | "unknown"; why: string };
};
// The answer, or that there wasn't one: the command didn't start, was stopped, or printed no object.
export type Outcome = { kind: "answered"; r: CaughtUp } | { kind: "broken"; why: string };

const text = (v: unknown, max = 600) => (typeof v === "string" ? v.slice(0, max) : "");
const count = (v: unknown) => (typeof v === "number" && Number.isInteger(v) && v >= 0 ? v : 0);

// The object in one line of what was printed, kept only where it's what was asked for.
function answerIn(line: string): CaughtUp | null {
  let raw: unknown;
  try { raw = JSON.parse(line); } catch { return null; }
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const o = raw as Record<string, unknown>;
  if (typeof o.ok !== "boolean") return null;
  const refused = o.refused && typeof o.refused === "object" ? o.refused as Record<string, unknown> : null;
  if (!o.ok && !refused) return null; // a no with no reason isn't an answer
  const reason = (REASONS as readonly string[]).includes(String(refused?.reason)) ? refused?.reason as Reason : "unknown";
  const changed = o.changed === "ref" || o.changed === "files" ? o.changed : "nothing";
  const worktree = text(o.worktree);
  return {
    ok: o.ok, dryRun: o.dryRun === true,
    branch: text(o.branch, 200), upstream: text(o.upstream, 200), behind: count(o.behind),
    moved: count(o.moved), changed, ...(worktree ? { worktree } : {}),
    merged: o.merged === true,
    did: Array.isArray(o.did) ? o.did.filter((d): d is string => typeof d === "string").slice(0, 20).map((d) => text(d)) : [],
    ...(!o.ok && refused ? { refused: { reason, why: text(refused.why, 1200) } } : {}),
  };
}

const lastLines = (s: string, n = 4) => s.split("\n").map((l) => l.trim()).filter(Boolean).slice(-n).join("\n");

// Read what the command printed. Its answer is one JSON object on a line of its own, the last
// thing it prints; whatever came before (a warning from Node, a build's lines) is passed over. The
// exit code is only gone by when there's no answer: a refusal ends with 1 and still says why.
export function readAnswer(run: { out: string; code: number | null; err?: string; late?: boolean }): Outcome {
  const lines = run.out.split("\n").map((l) => l.trim()).filter((l) => l.startsWith("{"));
  for (const line of lines.reverse()) {
    const r = answerIn(line);
    if (r) return { kind: "answered", r };
  }
  if (run.late) return { kind: "broken", why: `It was still going after ${Math.round(CATCH_UP_WAIT / 60_000)} minutes, and was stopped.` };
  const said = lastLines(`${run.out}\n${run.err ?? ""}`);
  const how = run.code === null ? "It didn't run" : run.code === 0 ? "It finished without saying what it did" : `It stopped with ${run.code} and no answer`;
  return { kind: "broken", why: said ? `${how}:\n${said}` : `${how}.` };
}

// Whether the look got an answer from the remote: where main stands against it. Not when the
// remote couldn't be reached, when an update had the checkout (nothing was asked), or when the
// command didn't run to its end. Those are tried again sooner (waitAfter).
export function gotAnswer(o: Outcome): boolean {
  if (o.kind === "broken") return false;
  const reason = o.r.refused?.reason;
  return o.r.ok || (reason !== "fetch-failed" && reason !== "update-under-way");
}
// Said under such an outcome, so the box and the log say when the next try is.
export const TRIED_AGAIN = "It's tried again within minutes, and then less often for as long as this lasts.";

// Whether the checkout's own files changed, so the shell may be behind it now. Another worktree's
// files changing (main checked out there) is nothing to the shell here.
export const filesMoved = (o: Outcome): boolean => o.kind === "answered" && o.r.changed === "files" && !o.r.worktree;

// ---------- The words ----------

const commits = (n: number) => `${n} ${n === 1 ? "commit" : "commits"}`;
const HEADLINE: Record<Reason | "unknown", string> = {
  "no-upstream": "Main here follows no branch anywhere else",
  "fetch-failed": "The remote couldn't be reached",
  "diverged": "Main here has commits of its own",
  "update-under-way": "An update of this checkout is under way",
  "work-going": "Work is going in an outpost here",
  "not-clean": "Main's worktree has edits that aren't committed",
  "main-elsewhere": "Main is checked out in another worktree",
  "detached": "This checkout is on no branch",
  "failed": "The catch-up failed",
  "unknown": "This checkout wasn't caught up",
};
// What to say under the headline when the command gave no reason of its own.
const FALLBACK: Record<Reason | "unknown", string> = {
  "no-upstream": "There's nowhere to catch main up from.",
  "fetch-failed": "Nothing was moved.",
  "diverged": "It can't just move forward. Sort that out in a terminal first.",
  "update-under-way": "Wait for it to finish, then catch up again.",
  "work-going": "Nothing was moved while it's going.",
  "not-clean": "Commit or undo them there first.",
  "main-elsewhere": "Nothing was moved.",
  "detached": "Nothing was moved.",
  "failed": "Nothing more was said.",
  "unknown": "The command gave a reason this app doesn't know.",
};
// The app never passes these, so its words don't send you looking for them in the menu.
const inTerminal = (why: string) => why.replace(/Nothing would be moved without --anyway\./, "Nothing was moved: it's tried again tomorrow, or run npm run catch-up -- --anyway in a terminal.");

// The checkout is on a branch that's merged (or gone from its remote) with nothing uncommitted.
// The app never switches branch itself: it names the command.
export function mergedLine(r: Pick<CaughtUp, "branch">): string {
  return `This checkout is on ${r.branch || "a branch"}, which is merged or gone from its remote. To put it on main, run: ${SWITCH_COMMAND}`;
}

// What happened, for the box: a line and what's under it.
export function boxOf(o: Outcome): { message: string; detail: string } {
  if (o.kind === "broken") return { message: "The catch-up didn't run to its end", detail: `${o.why}\n\n${TRIED_AGAIN}` };
  const { r } = o;
  if (!r.ok) {
    const reason = r.refused?.reason ?? "unknown";
    return { message: HEADLINE[reason], detail: `${inTerminal(r.refused?.why || FALLBACK[reason])}${gotAnswer(o) ? "" : `\n\n${TRIED_AGAIN}`}` };
  }
  const from = r.upstream || "its upstream";
  const merged = r.merged ? `\n\n${mergedLine(r)}` : "";
  if (!r.moved || r.changed === "nothing") return { message: "This checkout is up to date", detail: `Main is up to date with ${from}.${merged}` };
  const message = `Main moved forward ${commits(r.moved)}`;
  if (r.changed === "ref") return { message, detail: `Only main's ref moved: this checkout is on ${r.branch || "no branch"}, so no file changed.${merged}` };
  const where = r.worktree ? `The files of the worktree at ${r.worktree} changed, where main is checked out. This checkout's didn't.` : "This checkout's files changed with it.";
  return { message, detail: `${where}${merged}` };
}

const WHEN: Record<Why, string> = { start: "as the app started", "turned-on": "as remote mode was turned on", tick: "a day on", hand: "from the menu" };

// The same for the log: one entry, with what the command said it did under it.
export function logOf(o: Outcome, why: Why): string {
  const box = boxOf(o);
  const head = `Catching up the checkout (${WHEN[why]}): ${box.message}.`;
  if (o.kind === "broken") return `${head}\n${o.why}\n${TRIED_AGAIN}`;
  const under = o.r.ok ? [...o.r.did, ...(o.r.merged && !o.r.did.some((d) => d.includes(SWITCH_COMMAND)) ? [mergedLine(o.r)] : [])] : [o.r.refused?.why || FALLBACK[o.r.refused?.reason ?? "unknown"], ...(gotAnswer(o) ? [] : [TRIED_AGAIN])];
  return [head, ...under].join("\n");
}

// ---------- The menu's line ----------

// The last answer the app holds, and when it came.
export type Status = { outcome: Outcome; at: number } | null;

const two = (n: number) => String(n).padStart(2, "0");
// A moment as the log writes one (log.ts): the clock in 24 hours, and on another day the date
// before it, month first.
export function checkedAt(at: number, now: number): string {
  const d = new Date(at), n = new Date(now);
  const clock = `${two(d.getHours())}:${two(d.getMinutes())}`;
  const today = d.getFullYear() === n.getFullYear() && d.getMonth() === n.getMonth() && d.getDate() === n.getDate();
  return today ? clock : `${two(d.getMonth() + 1)}/${two(d.getDate())} ${clock}`;
}

const short = (s: string, max = 40) => (s.length > max ? `${s.slice(0, max - 1)}…` : s);
const lower = (s: string) => s.charAt(0).toLowerCase() + s.slice(1);

// Where this machine's checkout stands, for the line above Catch Up This Checkout: how far main
// is behind now (after a real run, what's left; after a look, all of it), the branch when it isn't
// main, and when that was found. A refusal or a failure says which, in a few words.
export function statusLine(s: Status, now: number): string {
  const lead = "This checkout:";
  if (!s) return `${lead} not checked yet`;
  const when = `checked ${checkedAt(s.at, now)}`;
  if (s.outcome.kind === "broken") return `${lead} the look didn't run to its end, ${when}`;
  const { r } = s.outcome;
  const behind = r.dryRun ? r.behind : Math.max(0, r.behind - r.moved);
  const far = behind ? `${commits(behind)} behind main` : "up to date with main";
  const on = r.branch && r.branch !== "main" ? `, on ${short(r.branch)}${r.merged ? " (merged)" : ""}` : "";
  if (!r.ok) {
    const reason = lower(HEADLINE[r.refused?.reason ?? "unknown"]);
    return `${lead} ${behind ? `${commits(behind)} behind main, ` : ""}${reason}, ${when}`;
  }
  return `${lead} ${far}${on}, ${when}`;
}

// The same for the log, after a look that moved nothing.
export const lookedLine = (s: Status, why: Why, now: number): string => `Looked at the checkout (${WHEN[why]}), moving nothing. ${statusLine(s, now)}.`;

// Said by hand while one is still going.
export const UNDER_WAY = { message: "A catch-up is under way", detail: "It can take a few minutes when packages are installed and the app is built. What it did is in the log (View → Show Log)." };

// ---------- The shell afterwards ----------

// The checkout's files changed, and the shell built from them isn't the one running. Whether the
// app starts again on the new one by itself, asks, or leaves it for the next start.
//   by hand            ask: you're there, and a restart asks first about any run it would cut off.
//   a chart of its own started again only when the chart says no run is going in what a quit
//                      would stop (quitting.ts); when it can't say (`stops` null), not.
//   another machine's  a quit stops nothing there, so nothing is cut off; but not while one of the
//                      app's windows is in front, where you may be in the middle of something.
export type ShellPlan = "restart" | "ask" | "next-start";
export function shellPlan(s: { byHand: boolean; ownChart: boolean; stops: Stop[] | null; inFront: boolean }): { plan: ShellPlan; why: string } {
  if (s.byHand) return { plan: "ask", why: "" };
  if (s.ownChart) {
    if (!s.stops) return { plan: "next-start", why: "the star chart didn't say whether a run is going" };
    if (s.stops.some((x) => x.runs > 0)) return { plan: "next-start", why: "a run is going that a restart would cut off" };
  }
  if (s.inFront) return { plan: "next-start", why: "one of its windows is in front" };
  return { plan: "restart", why: "" };
}

export const SHELL_WORDS = {
  restarting: "The checkout's files changed and the app's shell was built again. Nothing is going that a restart would cut off, so the app is starting again on the new shell.",
  nextStart: (why: string) => `The checkout's files changed and the app's shell was built again. The app isn't starting again by itself (${why}): the new shell is used from the next start.`,
  notBuilt: "The checkout's files changed and the app's shell didn't build, so the app carries on with the one it has. It's built again at the next start.",
  ask: "The app's shell was built again from the new files. Restart to use it; otherwise it's used from the next start.",
  askNotBuilt: "The app's shell didn't build from the new files (the log says why), so the app carries on with the one it has. It's built again at the next start.",
} as const;
