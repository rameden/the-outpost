// What a plan will probably cost and how long it will probably take, worked out from the quest log:
// for each step, what the crew member it names usually costs and takes, and for the plan a total.
// No model is asked anything. scripts/forecast-backtest.ts says how good the numbers are on a real
// log, and only what held up there is shown, in two places and as a time:
//   - a ticket's Start step (GET /api/forecast, `memberUsual`): what one quest of the Engineer's
//     usually takes, when the Engineer or the lead is picked. With the lead picked there is no plan
//     yet, so it's said as that and never as the ticket's total.
//   - a plan's approval card (`stepEstimates`, on the ask): a time on each step that is the
//     Engineer's, and no total (a plan's time didn't hold up).
// Nobody else's time is shown: only the Engineer has history enough for the backtest to say it holds.
//
// How the log is read:
//   - A step is a dispatch, so only a crew member's dispatched quests count (kind "quest"), never a
//     lead's own run, a Velocity turn or one of the camp's small jobs.
//   - Whose a line is goes by the handle in its run id where it has one, else by the name on it,
//     found as it is now (the caller's `who`): the log keeps the name of the day, so going by the
//     name alone would split one member's history at every rename or change of theme.
//   - A quest sent back to fix a failed check is a line each time, with the same quest id: those are
//     one quest here, their seconds and costs added up.
//   - A quest you stopped, or whose run broke, is left out: neither says what the work takes.
//   - What counts for a step: that member's quests in the same project, the last LAST_QUESTS of
//     them; all their quests when the project has fewer than MIN_QUESTS; and no number at all when
//     that is under MIN_QUESTS too.
//   - A quest that ran on a runner's own sign-in has no dollar cost: it counts for time only. One on
//     the Claude plan keeps Claude Code's figure at API prices, which is an estimate and is said so.
//   - A quest that went alone (a chat with one crew member, a plan of one step) is history like
//     any other, though a plan card only shows for two steps or more: the backtest scores the
//     quests that went with others apart, and `history: "together"` tries leaving the rest out.
//
// The time comes first wherever this is said (forecastLine, the backtest): it's what you wait. A
// cost is always at API prices, and says so: on the Claude plan it's what the work would have
// cost there and not a bill, and on most outposts that's nearly every line.
//
// The numbers: the middle is the median, and low to high is the range the middle RANGE of that
// member's quests fall in, placed so that a new quest like the past ones lands inside it RANGE of
// the time however few there are (quantiles at (n + 1)p, not np).
//
// What the time is: a log line's seconds are from a run's start to its end by the clock, so they
// include any time it waited on an approval card. The log doesn't say how long that was, so it
// can't be taken out: a member who is often left waiting has a later middle and a wider range, and
// the total is how long the crew are out, not how long they work. The total is theirs alone: the
// lead's own turns, the checks between runs and a wait for a free place aren't in it.
//
// Pure down to the last section (it takes lines and returns numbers, so tests and the backtest run
// it on any log); `forecast` at the end reads the outpost's own.

import { allQuests, questCost, type QuestEntry } from "../../stores/questlog.store.js";
import { subscriptionOf } from "../../shared/runners.js";
import { oneWord } from "../../utils/text.js";
import { handleIn, type Who } from "../crew/badgecount.service.js";
import { whoseLine } from "../crew/crewbadges.service.js";
import { CREW, namesMember, takesQuests, type Identity } from "../crew/crew.service.js";
import { w } from "../crew/words.service.js";
import { planSteps, type PlanStepLine } from "./plans.service.js";
import { AT_API_PRICES, about, clock, money, type StepEstimate, type TimeEstimate } from "../../shared/forecast.js";
export { AT_API_PRICES };

export const MIN_QUESTS = 8;   // fewer past quests than this, and there is no number
export const LAST_QUESTS = 50; // only the most recent count
export const RANGE = 0.5;      // the share of quests low to high is meant to hold

// A quest log line, as far as this reads it (stores/questlog.store.ts, QuestEntry).
export type PastLine = {
  time: string; kind: string; character: string; status: string; seconds?: number;
  project?: string; expedition?: string; quest?: string; run?: string; runtime?: string;
};
// What a line cost in dollars (questCost, for the outpost's own log). Not asked of a runner's line.
export type CostOf<L> = (line: L) => number;

// One quest as it's counted: every run of it together.
export type PastQuest = {
  who: string;       // the crew member, by handle
  start: number;     // when its first run started (ms)
  end: number;       // when its last run ended (ms): it wasn't on the log before then
  project: string;   // "general" when it was filed under none
  expedition?: string;
  seconds: number;
  usd?: number;      // none: a run of it was on a runner's own sign-in, which has no dollar cost
  estimate: boolean; // part of usd is Claude Code's figure at API prices (a run on the Claude plan)
  runs: number;      // 1, and one more for each time it was sent back
  // How many quests its expedition sent out, this one and any that were stopped or broke included.
  // 1: it went alone (a chat with them, a plan of one step, a line that names no expedition).
  sent: number;
  // When the first of those started (ms). A plan is approved before any of its quests go, so only
  // what had ended by then was known when the forecast would have been made.
  first: number;
};

const NOT_THE_WORK = new Set(["stopped", "error"]);

// The quests in a log, oldest first, each with its send-backs added in.
export const pastQuests = <L extends PastLine>(lines: readonly L[], o: { who: Who; cost: CostOf<L> }): PastQuest[] => readLog(lines, o).quests;
// …and how many expeditions sent two or more, whether or not any quest of theirs counts (sent: how
// many each sent, stopped and broken ones included).
function readLog<L extends PastLine>(lines: readonly L[], o: { who: Who; cost: CostOf<L> }): { quests: PastQuest[]; sentSeveral: number; sent: Map<string, number> } {
  const quests = new Map<string, { quest: PastQuest; status: string }>();
  const out = new Map<string, { sent: number; first: number }>(); // by expedition
  let loose = 0;
  for (const line of lines) {
    if (line.kind !== "quest") continue;
    const who = o.who(line), start = Date.parse(line.time);
    if (!who || !Number.isFinite(start)) continue;
    const seconds = Math.max(0, Number(line.seconds) || 0), end = start + seconds * 1000;
    const usd = subscriptionOf(line.runtime) ? undefined : Math.max(0, Number(o.cost(line)) || 0);
    const estimate = line.runtime === "claude-code";
    // (A line from before runs were stamped has no quest id: it's a quest of its own.)
    const key = line.expedition && line.quest ? `${line.expedition}|${line.quest}|${who}` : `|${loose++}`;
    const had = quests.get(key);
    if (line.expedition) {
      const e = out.get(line.expedition) ?? { sent: 0, first: start };
      out.set(line.expedition, { sent: e.sent + (had ? 0 : 1), first: Math.min(e.first, start) });
    }
    if (!had) {
      quests.set(key, { status: line.status, quest: { who, start, end, project: line.project || "general", ...(line.expedition ? { expedition: line.expedition } : {}), seconds, ...(usd === undefined ? {} : { usd }), estimate, runs: 1, sent: 1, first: start } });
      continue;
    }
    const q = had.quest;
    had.status = line.status;
    q.start = Math.min(q.start, start); q.end = Math.max(q.end, end);
    q.seconds += seconds; q.runs++; q.estimate ||= estimate;
    if (usd === undefined || q.usd === undefined) delete q.usd; else q.usd += usd;
  }
  const counted = [...quests.values()].filter((x) => !NOT_THE_WORK.has(x.status)).map((x) => {
    const e = x.quest.expedition === undefined ? undefined : out.get(x.quest.expedition);
    return e ? { ...x.quest, sent: e.sent, first: e.first } : { ...x.quest, first: x.quest.start };
  }).sort((a, b) => a.start - b.start);
  return { quests: counted, sentSeveral: [...out.values()].filter((e) => e.sent >= 2).length, sent: new Map([...out].map(([id, e]) => [id, e.sent])) };
}

// ---------- The usual: a middle and a range ----------
export type Usual = { mid: number; low: number; high: number };

// The value a share p of a sorted list falls under, at (n + 1)p: the place where a new value like
// the ones in the list has that chance of falling under it, so a range between two of them holds
// what it says it holds for a short list as well as a long one.
function placed(sorted: readonly number[], p: number): number {
  const h = Math.min(sorted.length, Math.max(1, (sorted.length + 1) * p));
  const under = Math.floor(h), part = h - under;
  return sorted[under - 1] + (part ? part * (sorted[under] - sorted[under - 1]) : 0);
}
// The middle of some values and the range the middle `range` of them fall in. None for no values.
export function usual(values: readonly number[], range = RANGE): Usual | undefined {
  const sorted = values.filter(Number.isFinite).sort((a, b) => a - b);
  if (!sorted.length) return undefined;
  const side = (1 - Math.min(1, Math.max(0, range))) / 2;
  return { mid: placed(sorted, 0.5), low: placed(sorted, side), high: placed(sorted, 1 - side) };
}

// ---------- One crew member ----------
// Which past quests are history. "all": every one of that member's. "together": only those that
// went out with others (sent two or more), which is what a plan's step is; their chats and plans
// of one step are left out. "all" unless said: the backtest says what the other would do.
export type History = "all" | "together";
export type Tuning = { min?: number; last?: number; range?: number; history?: History }; // MIN_QUESTS, LAST_QUESTS, RANGE and "all" unless said
export type CostUsual = Usual & {
  quests: number;    // how many of the quests had a dollar cost
  estimate: boolean; // some of those were on the Claude plan: the figure is at API prices, not a bill
};
export type MemberForecast =
  | { status: "short"; have: number; need: number } // not enough history: `have` quests, and it takes `need`
  | {
      status: "usual";
      from: "project" | "all"; // that project's quests, or all of theirs
      quests: number;          // how many it's worked out from
      seconds: Usual;
      cost?: CostUsual;        // none: too few of those quests had a dollar cost (they ran on a runner)
    };

// What a crew member's quest usually takes and costs, from their past ones (pastQuests' order).
// before: only quests that had ended by then count (the backtest's "what was known that day").
export function memberForecast(past: readonly PastQuest[], who: string, o: { project?: string; before?: number } & Tuning = {}): MemberForecast {
  const need = Math.max(1, o.min ?? MIN_QUESTS), last = Math.max(need, o.last ?? LAST_QUESTS), project = o.project || "general";
  const theirs = past.filter((q) => q.who === who && (o.before === undefined || q.end <= o.before) && (o.history !== "together" || q.sent >= 2));
  const here = theirs.filter((q) => q.project === project);
  const from = here.length >= need ? "project" : "all";
  const pool = (from === "project" ? here : theirs).slice(-last);
  const seconds = pool.length >= need ? usual(pool.map((q) => q.seconds), o.range) : undefined;
  if (!seconds) return { status: "short", have: pool.length, need };
  const priced = pool.flatMap((q) => (q.usd === undefined ? [] : [{ usd: q.usd, estimate: q.estimate }]));
  const usd = priced.length >= need ? usual(priced.map((q) => q.usd), o.range) : undefined;
  return { status: "usual", from, quests: pool.length, seconds, ...(usd ? { cost: { ...usd, quests: priced.length, estimate: priced.some((q) => q.estimate) } } : {}) };
}

// ---------- A plan ----------
type Named = Pick<Identity, "id" | "name">;

// The crew members a step names (namesMember), in the order it names them. aside: named only as
// who the work is for or goes to ("for the Warden to review", "hand it to the Scribe") or as whose
// something is ("the Scout's map"), never plainly. A crew member listed under two names (one for
// each theme pack, as the backtest lists them) is one crew member.
export type NamedIn = { id: string; at: number; aside: boolean };
const HANDED = /(?:^| )(?:for|to)(?: the)?$/;
export function namedIn(text: string, crew: readonly Named[]): NamedIn[] {
  const flat = ` ${text.toLowerCase().replace(/[^a-z0-9]+/g, " ")} `;
  const found = new Map<string, NamedIn>();
  for (const c of crew) {
    if (!namesMember(text, c)) continue;
    const forms = new Set([c.id, oneWord(c.name), c.name.toLowerCase().split(/[^a-z0-9]+/).filter(Boolean).join(" ")].filter(Boolean));
    for (const form of forms) {
      for (let at = flat.indexOf(` ${form} `); at >= 0; at = flat.indexOf(` ${form} `, at + 1)) {
        const aside = HANDED.test(flat.slice(0, at)) || flat.startsWith(" s ", at + form.length + 1);
        const had = found.get(c.id);
        // (A plain mention comes before one aside, wherever it is; of two alike, the earlier.)
        if (!had || (had.aside && !aside) || (had.aside === aside && at < had.at)) found.set(c.id, { id: c.id, at, aside });
      }
    }
  }
  return [...found.values()].sort((a, b) => a.at - b.at);
}

// Who a step is for: the crew member it names, and when it names several, the first it names
// plainly: "Artificer builds it for the Warden to review" and "For the Warden to review: Artificer
// builds it" are both the Artificer's, and so is "From the Scout's map, the Artificer builds it".
// One who is only ever named aside is still the step's when nobody else is named.
// (The first named, whichever way, was the rule before: a step led with who it is for went to them.
// The backtest counts both against who really did each step, where a plan board was saved.)
export function stepMember(text: string, crew: readonly Named[]): string | undefined {
  const named = namedIn(text, crew);
  return (named.find((m) => !m.aside) ?? named[0])?.id;
}

export type StepForecast = { n: number } & (
  | { status: "nobody" }             // the step names no one in the crew
  | ({ who: string } & MemberForecast)
);
export type PlanForecast = {
  steps: StepForecast[];
  timed: number;       // how many steps have a time: `seconds` is short by the rest
  costed: number;      // how many have a cost: `usd` is short by the rest
  // How long the crew are out: the longest chain of steps that wait for each other, by time (a
  // step with no time counts for none, and still passes on what it waited for). None: no step has one.
  seconds?: Usual;
  chain: number[];     // the steps of that chain, by their middles
  // What the steps cost together, at API prices. Low and high are every step at its own low and
  // high at once, so the range is as wide as it can be: steps of one plan tend to run long or
  // short together. estimate: some of it is what Claude plan runs would have cost, not a bill.
  usd?: Usual & { estimate: boolean };
};

// When the last of some steps is back, counted from the start of the first, at every step's low,
// middle and high, and the chain of waiting steps that is longest by its middles. A step with no
// time of its own counts for none, and still passes on what it waited for.
// (Only steps above it count in "after", as planSteps reads them, so one pass in order does.)
type Back = Usual & { chain: number[] };
type Waiting = { n: number; after?: readonly number[]; own?: Usual };
function chained(steps: readonly Waiting[]): { seconds: Usual; chain: number[] } | undefined {
  const back = new Map<number, Back>();
  let longest: Back | undefined;
  for (const s of steps) {
    const waits = (s.after ?? []).flatMap((p) => back.get(p) ?? []);
    const at = (k: keyof Usual) => Math.max(0, ...waits.map((w) => w[k])) + (s.own?.[k] ?? 0);
    const latest = waits.reduce<Back | undefined>((a, b) => (!a || b.mid > a.mid ? b : a), undefined);
    const mine: Back = { mid: at("mid"), low: at("low"), high: at("high"), chain: [...(latest?.chain ?? []), s.n] };
    back.set(s.n, mine);
    if (!longest || mine.mid > longest.mid) longest = mine;
  }
  const last = (k: keyof Usual) => Math.max(0, ...[...back.values()].map((b) => b[k]));
  return longest && { seconds: { mid: longest.mid, low: last("low"), high: last("high") }, chain: longest.chain };
}

// before: only quests that had ended by then count, as for memberForecast.
// sent: who each step went to, where that's known (the backtest, with hindsight): a step it has
// nobody for is nobody's, and no step's words are read.
export function planForecast(steps: readonly PlanStepLine[], past: readonly PastQuest[], o: { crew: readonly Named[]; project?: string; before?: number; sent?: (n: number) => string | undefined } & Tuning): PlanForecast {
  const each = steps.map((s): StepForecast => {
    const who = o.sent ? o.sent(s.n) : stepMember(s.text, o.crew);
    return who ? { n: s.n, who, ...memberForecast(past, who, o) } : { n: s.n, status: "nobody" };
  });
  const timed = each.flatMap((f) => (f.status === "usual" ? [f] : [])), costs = timed.flatMap((f) => f.cost ?? []);
  const whole = timed.length ? chained(steps.map((s) => ({ n: s.n, after: s.after, own: timed.find((f) => f.n === s.n)?.seconds }))) : undefined;
  const sum = (k: keyof Usual) => costs.reduce((a, c) => a + c[k], 0);
  return {
    steps: each, timed: timed.length, costed: costs.length,
    ...(whole ? { seconds: whole.seconds } : {}),
    chain: whole?.chain ?? [],
    ...(costs.length ? { usd: { mid: sum("mid"), low: sum("low"), high: sum("high"), estimate: costs.some((c) => c.estimate) } } : {}),
  };
}

// A forecast in a line of words, as anything that shows one says it: the time first, then the cost,
// which is always said to be at API prices and, where some of it is a Claude plan figure, not a bill.
// (The words themselves are shared/forecast.ts's, which the page says them with too.)
export function forecastLine(f: PlanForecast): string {
  const time = f.seconds ? about(f.seconds, clock) : "", cost = f.usd ? `${about(f.usd, money)} ${AT_API_PRICES}${f.usd.estimate ? ", not a bill" : ""}` : "";
  if (!time && !cost) return "no estimate yet";
  const all = f.steps.length, short = f.timed < all || f.costed < all;
  return [time, cost].filter(Boolean).join(" · ") + (short ? ` (a time for ${f.timed} of ${all} steps, a cost for ${f.costed})` : "");
}

// ---------- The backtest ----------
// How good the numbers would have been: each quest in a log, oldest first, forecast from only what
// was known when its plan was approved (the quests that had ended before the first quest of its
// expedition started, so a later step is never forecast from its own plan's earlier steps), and
// set beside what it then took and cost. Counts and shares only: nothing of what was asked or
// answered (scripts/forecast-backtest.ts prints it).
export type Score = {
  n: number;      // how many were forecast and set beside what happened
  inside: number; // the share that fell within low to high (RANGE of them, if the numbers are good)
  // What that share is good to, 19 times in 20: where it falls when the log is drawn again by its
  // expeditions (quests of one expedition run long or short together, so they're drawn together),
  // and never narrower than n quests each on their own would give (Wilson's interval).
  lo: number; hi: number;
  below: number;  // the share under low
  above: number;  // …over high
  over: number;   // the share over the middle (half, if the middle is)
  factor: number; // how far out the middle usually is, as a multiple: 1.5 is half as much again, or a third less
  off: number;    // …and in its own unit (seconds or dollars): the median distance from the middle
  wide: number;   // how wide the range usually is: high as a multiple of low (a range that holds half by being very wide says little)
};
type Pair = { actual: number; usual: Usual; group: string }; // group: what it's drawn again with (its expedition)
const median = (values: number[]) => usual(values, 0)?.mid ?? 0;
const within = (p: Pair) => p.actual >= p.usual.low && p.actual <= p.usual.high;

// One thing that came out right or didn't (a quest inside its range, a step put to who did it),
// and what it's drawn again with (its expedition).
type Hit = { group: string; hit: boolean };
export const RESAMPLES = 2000;
function goodTo(hits: readonly Hit[]): { lo: number; hi: number } {
  const n = hits.length, k = hits.filter((h) => h.hit).length, z = 1.96;
  if (!n) return { lo: 0, hi: 1 };
  const centre = (k + (z * z) / 2) / (n + z * z), half = (z / (n + z * z)) * Math.sqrt((k * (n - k)) / n + (z * z) / 4);
  const groups = new Map<string, { all: number; inside: number }>();
  for (const h of hits) {
    const g = groups.get(h.group) ?? { all: 0, inside: 0 };
    groups.set(h.group, { all: g.all + 1, inside: g.inside + (h.hit ? 1 : 0) });
  }
  const each = [...groups.values()];
  // (The same draws every time, from a small generator with a seed: a report run twice says the same.)
  let seed = 0x2f6e2b1;
  const random = () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const shares = Array.from({ length: RESAMPLES }, () => {
    let all = 0, inside = 0;
    for (let i = 0; i < each.length; i++) { const g = each[Math.floor(random() * each.length)]; all += g.all; inside += g.inside; }
    return inside / all;
  }).sort((a, b) => a - b);
  return { lo: Math.max(0, Math.min(centre - half, shares[Math.floor(RESAMPLES * 0.025)])), hi: Math.min(1, Math.max(centre + half, shares[Math.ceil(RESAMPLES * 0.975) - 1])) };
}
function score(pairs: readonly Pair[]): Score {
  const n = pairs.length, share = (is: (p: Pair) => boolean) => (n ? pairs.filter(is).length / n : 0);
  return {
    n, inside: share(within), ...goodTo(pairs.map((p) => ({ group: p.group, hit: within(p) }))),
    below: share((p) => p.actual < p.usual.low), above: share((p) => p.actual > p.usual.high), over: share((p) => p.actual > p.usual.mid),
    factor: median(pairs.filter((p) => p.actual > 0 && p.usual.mid > 0).map((p) => Math.max(p.actual, p.usual.mid) / Math.min(p.actual, p.usual.mid))),
    off: median(pairs.map((p) => Math.abs(p.actual - p.usual.mid))),
    wide: median(pairs.filter((p) => p.usual.low > 0).map((p) => p.usual.high / p.usual.low)),
  };
}
// A share of things that came out right, and what it's good to (as for a Score's inside).
export type Share = { n: number; right: number; share: number; lo: number; hi: number };
function shareOf(hits: readonly Hit[]): Share {
  const right = hits.filter((h) => h.hit).length;
  return { n: hits.length, right, share: hits.length ? right / hits.length : 0, ...goodTo(hits) };
}

// A plan board as the backtest reads one (stores/planboard.store.ts keeps one only for a run that
// broke off or that you stopped): its run, its plan's steps, and who came back from which, by
// handle. Nothing else of it is kept here, and nothing of a step's words is ever reported.
export type Board = { run: string; steps: PlanStepLine[]; back: { n: number; who: string; finished: boolean }[] };
const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
// A saved board's file as that; nothing when it doesn't read as one. who: the handle of the name
// on a step that came back (the name of the day, as on a log line); a step by nobody known is left out.
// A plan's steps as a file keeps them (a board's, a feed's `plan` event's); nothing when one of
// them doesn't read as a step.
function stepsOf(list: unknown): PlanStepLine[] | undefined {
  if (!Array.isArray(list)) return undefined;
  const steps: PlanStepLine[] = [];
  for (const s of list) {
    if (!isRecord(s) || typeof s.n !== "number" || !Number.isInteger(s.n) || typeof s.text !== "string") return undefined;
    const after = Array.isArray(s.after) ? s.after.filter((n): n is number => typeof n === "number" && Number.isInteger(n)) : [];
    steps.push({ n: s.n, text: s.text, ...(after.length ? { after } : {}) });
  }
  return steps;
}
export function boardOf(saved: unknown, who: (name: string) => string | undefined): Board | undefined {
  if (!isRecord(saved) || saved.v !== 1 || typeof saved.run !== "string" || !Array.isArray(saved.done)) return undefined;
  const steps = stepsOf(saved.steps);
  if (!steps) return undefined;
  const back: Board["back"] = [];
  const came = (list: unknown, finished: boolean) => {
    for (const d of Array.isArray(list) ? list : []) {
      if (!isRecord(d) || typeof d.n !== "number" || typeof d.who !== "string") continue;
      const id = who(d.who);
      if (id) back.push({ n: d.n, who: id, finished });
    }
  };
  came(saved.done, true);
  came(saved.unfinished, false);
  return { run: saved.run, steps, back };
}

// A run's plan as the feed has it (events.service.ts): each `plan` event is the plan as it stood
// from then on, its steps and what each waits for; each `dispatch` is someone sent, and for which
// step when the lead said. A board is kept only for a run that broke off; the feed has every run's.
// Nothing else of an event is kept here, and nothing of a step's words is ever reported.
export type FeedRun = {
  run: string; // the expedition's id, as on its quests' lines in the log
  // at: its place in the feed. picked: it stood with steps already finished or back unfinished (a
  // run picked up part-way, whose crew are out for the rest of the plan only).
  plans: { at: number; steps: PlanStepLine[]; picked: boolean }[];
  // who: by handle; none when the name on it is nobody known. helper: sent by a crew member, or to
  // a panel's seat, not by the lead for a step.
  sent: { at: number; step?: number; who?: string; helper: boolean }[];
};
// The feed's events as those, in the feed's order; only runs with a plan (one is sent for two
// steps or more). who: the handle of the name on a dispatch (the name of the day, as on a log
// line). Anything that doesn't read as a plan or a dispatch of some run is passed over.
export function feedRuns(events: Iterable<unknown>, who: (name: string) => string | undefined): FeedRun[] {
  const runs = new Map<string, FeedRun>();
  const of = (id: string) => { const had = runs.get(id) ?? { run: id, plans: [], sent: [] }; runs.set(id, had); return had; };
  let at = 0;
  for (const e of events) {
    at++;
    if (!isRecord(e) || typeof e.expeditionId !== "string" || !e.expeditionId) continue;
    if (e.type === "plan") {
      const steps = stepsOf(e.steps);
      const some = (list: unknown) => Array.isArray(list) && list.length > 0;
      if (steps?.length) of(e.expeditionId).plans.push({ at, steps, picked: some(e.done) || some(e.unfinished) });
    } else if (e.type === "dispatch" && typeof e.who === "string") {
      const step = typeof e.step === "number" && Number.isInteger(e.step) ? e.step : undefined, id = who(e.who);
      of(e.expeditionId).sent.push({ at, ...(step === undefined ? {} : { step }), ...(id ? { who: id } : {}), helper: e.helperOf !== undefined || e.seat !== undefined });
    }
  }
  return [...runs.values()].filter((r) => r.plans.length);
}
const alike = (a: readonly PlanStepLine[], b: readonly PlanStepLine[]) =>
  a.length === b.length && a.every((s, i) => s.n === b[i].n && s.text === b[i].text && (s.after ?? []).join() === (b[i].after ?? []).join());

type Sliced = { quests: number; time: Score; cost: Score };
export type BacktestReport = {
  tuning: Required<Tuning>;
  lines: number;                          // lines read
  questLines: number;                     // of those, a crew member's dispatched quests
  byHandle: number; byName: number;       // …whose crew member was found by the handle in the run id, or only by the name on the line
  nobody: number;                         // …and that named no one who could be found
  renamed: number;                        // crew members whose lines carry more than one name: history a count by name would have split
  quests: number;                         // quests counted, send-backs added in and stopped or broken ones left out
  sentBack: number;                       // of those, sent back at least once
  short: number;                          // quests with too little history before them for any number
  fromProject: number; fromAll: number;   // forecast from their project's quests, or from all of that member's
  noCost: number;                         // forecast for time only: the quest or its history ran on a runner
  estimates: number;                      // costs set beside a forecast that are Claude Code's figure at API prices, not a bill
  time: Score; cost: Score;
  // The same, apart. together: quests whose expedition sent two or more, which is where a plan card
  // shows. alone: the rest (a chat with one crew member, a plan of one step, a line with no expedition).
  together: Sliced; alone: Sliced;
  // timeTogether: that member's quests that went with others.
  members: { who: string; quests: number; time: Score; cost: Score; timeTogether: Score }[];
  // Whole plans: expeditions that sent two or more quests, none of them stopped or broken, every
  // one forecast. What they took is how long the crew were out: the first quest's start to the last
  // one's end, with the lead's turns and any wait between quests in it (no forecast has those).
  plans: {
    expeditions: number; // expeditions that sent two or more quests
    broken: number;      // …left out: a quest of theirs (or every one) was stopped or broke, so what they took isn't what the plan takes
    short: number;       // …left out: a quest of theirs had too little history for a number
    unpriced: number;    // …scored for time and not for cost: a quest of theirs, or its history, had no dollar cost
    // The log doesn't keep which steps waited for which, so the time is forecast three ways:
    atOnce: Score;       // every step out together: the longest step (the least a plan's forecast can be)
    inTurn: Score;       // one after another: the steps added up (the most)
    asWent: Score;       // in the order they really went (a quest that started after another had ended waited for it): hindsight on the order, none on the times
    // Whatever the order: a plan's range lies between atOnce's low and inTurn's high, so it holds
    // no more than `inside` of them. below: took less than atOnce's low; above: more than inTurn's high.
    bound: { inside: number; below: number; above: number };
    cost: Score;         // their costs together, beside the steps' middles, lows and highs added up (planForecast's usd)
  };
  // Saved plan boards, where any were given: whether a step's words say who did it, and the time by
  // the plan's own (after) markers.
  boards: {
    read: number;        // boards given
    steps: number;       // steps on them that someone known came back from, finished or not
    named: number;       // …whose words name anyone in the crew
    right: number;       // …and stepMember says who did it
    firstNamed: number;  // …as the rule before had it: the first named, plainly or aside
    whole: number;       // boards of two or more steps, every one finished and its quests on the log
    time: Score;         // their plan forecast (planForecast's seconds) beside how long the crew were out
  };
  // The feed's plans, where its runs were given: the same two questions, asked of every run that
  // had a plan and not only of the ones that broke off.
  feed: {
    read: number;        // expeditions with a plan in the feed
    // Who a step is for: what its words say (stepMember) beside who was sent for it.
    steps: number;       // steps of those plans someone known was sent for, each once, by who was sent first
    named: number;       // …whose words name anyone in the crew
    who: Share;          // …and stepMember says who was sent
    firstNamed: Share;   // …as the rule before had it: the first named, plainly or aside
    twice: number;       // steps someone else was sent for as well, later (counted by the first)
    loose: number;       // sends in those expeditions that are no step's: no step number, a step the plan doesn't have, a helper's
    unknown: number;     // …and for a step, by a name that is nobody known
    // Steps nobody was sent for by their number, in plans that ran with no quest stopped or broken
    // (the lead's own, mostly: a last step that says what was done), and how many of those name a
    // crew member all the same: a card would have put that member's time on a step nobody did.
    idle: number; idleNamed: number;
    // …so, in those plans, of every step someone was sent for or whose words name a crew member:
    // how many went to the member its words name. A named step nobody did counts as wrong.
    whoRan: Share;
    // The plan's time: planForecast's seconds, by the plan's own (after) markers, beside how long
    // the crew were out. Scored: a plan that went as it was written. Left out, each under the first
    // of these that is so:
    left: {
      noLog: number;     // none of its quests is on the log (its lines name no expedition, or it never sent anyone)
      changed: number;   // the plan was changed as it ran: no one plan is what the crew were out for
      picked: number;    // picked up part-way: the crew were out for the rest of it only
      broken: number;    // a quest of its was stopped or broke
      unsent: number;    // a step whose words name a crew member never went by its number
      unnamed: number;   // a step that went names nobody: no time for it
      short: number;     // a step that went is for someone with too little history
    };
    marked: number;      // scored plans with an (after) marker (without one, every step is forecast as out together)
    time: Score;
    atOnce: Score;       // the same plans with every step out together, and…
    inTurn: Score;       // …one after another: what the markers add is the difference
    asSent: Score;       // the same plans by their markers, each step's time that of who was really sent for it (hindsight on who, none on the times)
    // Every plan the card would have put a time on, as it would have said it, the ones with a step
    // that never went or that has no time included (only changed, picked up, broken and not on the log left out).
    shown: Score;
  };
  // What a ticket's Start step shows: one crew member's usual quest (the Engineer's, unless said)
  // as it stood when an expedition began, beside what their first quest of it then took. Every
  // expedition with a quest of theirs is one, whatever started it: the log keeps no ticket.
  starts: {
    who: string;         // whose, by handle
    expeditions: number; // expeditions with a counted quest of theirs (a line that names no expedition is in none)
    short: number;       // …left out: too little history when it began for any number
    first: Score;        // their first quest of each
    led: Score;          // …where the lead ran the expedition (the Start step with the lead picked: a plan, then whoever it sends)
    direct: Score;       // …where it went straight to them (the Start step with them picked)
    every: Score;        // every quest of theirs in those expeditions, beside that one number
    // Where the conversations' turns were given (RunStart), the same first quests, of only:
    marked: number;      // (how many of the expeditions the turns say anything of)
    tickets: Score;      // …expeditions started from a ticket, told by the brief its Start step drafts
    opening: Score;      // …and the first expedition of a conversation (a ticket's start always is one)
  };
};

// How a run started, as far as a conversation's turns say (the backtest's `starts`): whether what
// was asked is a ticket's brief (shared/forecast.ts, isTicketBrief), and whether it was the first
// turn of its conversation. Nothing of what was asked is kept.
export type RunStart = { run: string; ticket: boolean; opening: boolean };

export function backtest<L extends PastLine>(lines: readonly L[], o: { who: Who; cost: CostOf<L>; boards?: readonly Board[]; plans?: readonly FeedRun[]; crew?: readonly Named[]; starts?: readonly RunStart[]; start?: string } & Tuning): BacktestReport {
  const tuning = { min: o.min ?? MIN_QUESTS, last: o.last ?? LAST_QUESTS, range: o.range ?? RANGE, history: o.history ?? "all" };
  const names = new Map<string, Set<string>>();
  let questLines = 0, byHandle = 0, byName = 0, nobody = 0;
  for (const line of lines) {
    if (line.kind !== "quest") continue;
    questLines++;
    const who = o.who(line);
    if (!who) { nobody++; continue; }
    if (handleIn(line.run)) byHandle++; else byName++;
    names.set(who, (names.get(who) ?? new Set<string>()).add(line.character));
  }
  const { quests: past, sentSeveral, sent } = readLog(lines, o);
  type Pairs = { quests: number; time: Pair[]; cost: Pair[] };
  const pairs = (): Pairs => ({ quests: 0, time: [], cost: [] });
  const all = pairs(), together = pairs(), alone = pairs();
  const members = new Map<string, Pairs & { timeTogether: Pair[] }>();
  const made = new Map<PastQuest, MemberForecast>();
  const byRun = new Map<string, PastQuest[]>();
  let short = 0, fromProject = 0, fromAll = 0, noCost = 0, estimates = 0, loose = 0;
  for (const q of past) {
    const m = members.get(q.who) ?? { ...pairs(), timeTogether: [] };
    members.set(q.who, m);
    const slice = q.sent >= 2 ? together : alone;
    all.quests++; m.quests++; slice.quests++;
    if (q.expedition) byRun.set(q.expedition, [...(byRun.get(q.expedition) ?? []), q]);
    const f = memberForecast(past, q.who, { project: q.project, before: q.first, ...tuning });
    made.set(q, f);
    if (f.status === "short") { short++; continue; }
    if (f.from === "project") fromProject++; else fromAll++;
    const group = q.expedition ?? `|${loose++}`;
    const t = { actual: q.seconds, usual: f.seconds, group };
    all.time.push(t); m.time.push(t); slice.time.push(t);
    if (q.sent >= 2) m.timeTogether.push(t);
    if (!f.cost || q.usd === undefined) { noCost++; continue; }
    const c = { actual: q.usd, usual: f.cost, group };
    all.cost.push(c); m.cost.push(c); slice.cost.push(c);
    if (q.estimate) estimates++;
  }

  // Whole plans (the quests of each are in the order they started, as `past` is).
  const atOnce: Pair[] = [], inTurn: Pair[] = [], asWent: Pair[] = [], planCost: Pair[] = [];
  const bound = { inside: 0, below: 0, above: 0 };
  let whole = 0, shortPlans = 0, unpriced = 0;
  const outFor = (quests: readonly PastQuest[]) => (Math.max(...quests.map((q) => q.end)) - Math.min(...quests.map((q) => q.start))) / 1000;
  for (const [id, quests] of byRun) {
    if (quests[0].sent < 2 || quests.length < quests[0].sent) continue; // (went alone, or a quest of its was stopped or broke)
    whole++;
    const usuals = quests.flatMap((q) => { const f = made.get(q); return f?.status === "usual" ? [f] : []; });
    if (usuals.length < quests.length) { shortPlans++; continue; }
    const steps = usuals.map((f, n) => ({ n, own: f.seconds }));
    const once = chained(steps)?.seconds;
    const turn = chained(steps.map((s) => ({ ...s, after: s.n ? [s.n - 1] : [] })))?.seconds;
    const went = chained(steps.map((s) => ({ ...s, after: quests.flatMap((p, j) => (j < s.n && p.end <= quests[s.n].start ? [j] : [])) })))?.seconds;
    if (!once || !turn || !went) continue;
    const actual = outFor(quests);
    atOnce.push({ actual, usual: once, group: id }); inTurn.push({ actual, usual: turn, group: id }); asWent.push({ actual, usual: went, group: id });
    if (actual < once.low) bound.below++; else if (actual > turn.high) bound.above++; else bound.inside++;
    const costs = usuals.flatMap((f) => f.cost ?? []), spent = quests.flatMap((q) => q.usd ?? []);
    if (costs.length < quests.length || spent.length < quests.length) { unpriced++; continue; }
    const sum = (k: keyof Usual) => costs.reduce((a, c) => a + c[k], 0);
    planCost.push({ actual: spent.reduce((a, b) => a + b, 0), usual: { mid: sum("mid"), low: sum("low"), high: sum("high") }, group: id });
  }
  const of = (n: number) => (atOnce.length ? n / atOnce.length : 0);

  // Saved boards: who the step's words say, beside who came back from it; and the plan's time.
  const crew = o.crew ?? [];
  const told = { steps: 0, named: 0, right: 0, firstNamed: 0, whole: 0 };
  const boardTime: Pair[] = [];
  for (const b of o.boards ?? []) {
    for (const d of b.back) {
      const step = b.steps.find((s) => s.n === d.n);
      if (!step) continue;
      const named = namedIn(step.text, crew);
      told.steps++;
      if (named.length) told.named++;
      if (stepMember(step.text, crew) === d.who) told.right++;
      if (named[0]?.id === d.who) told.firstNamed++;
    }
    const quests = byRun.get(b.run) ?? [];
    const finished = b.steps.length >= 2 && b.steps.every((s) => b.back.some((d) => d.n === s.n && d.finished));
    if (!finished || quests.length < b.steps.length || quests.length < quests[0].sent) continue;
    told.whole++;
    const f = planForecast(b.steps, past, { crew, project: quests[0].project, before: quests[0].first, ...tuning });
    if (f.seconds && f.timed === b.steps.length) boardTime.push({ actual: outFor(quests), usual: f.seconds, group: b.run });
  }

  // The feed's plans: who a step's words say beside who was sent for it, and the plan's time.
  const fed = { steps: 0, named: 0, twice: 0, loose: 0, unknown: 0, idle: 0, idleNamed: 0, marked: 0 };
  const left = { noLog: 0, changed: 0, picked: 0, broken: 0, unsent: 0, unnamed: 0, short: 0 };
  const whoNow: Hit[] = [], whoBefore: Hit[] = [], whoRan: Hit[] = [];
  const fedTime: Pair[] = [], fedOnce: Pair[] = [], fedTurn: Pair[] = [], fedSent: Pair[] = [], fedShown: Pair[] = [];
  for (const run of o.plans ?? []) {
    // (A plan that stands again as it was is the same plan: a step of it is one step.)
    const same = run.plans.map((p, i) => run.plans.findIndex((q, j) => j <= i && alike(q.steps, p.steps)));
    const went = new Map<string, { step: PlanStepLine; who?: string; twice: boolean }>(); // by plan and step: who was sent first
    for (const d of run.sent) {
      let stood = -1;
      for (let i = 0; i < run.plans.length && run.plans[i].at < d.at; i++) stood = same[i];
      const step = d.helper || d.step === undefined ? undefined : run.plans[stood]?.steps.find((s) => s.n === d.step);
      if (!step) { fed.loose++; continue; }
      if (!d.who) fed.unknown++;
      const had = went.get(`${stood}:${step.n}`);
      if (!had) went.set(`${stood}:${step.n}`, { step, ...(d.who ? { who: d.who } : {}), twice: false });
      else if (!had.who && d.who) had.who = d.who;
      else if (d.who && had.who !== d.who && !had.twice) { had.twice = true; fed.twice++; }
    }
    for (const g of went.values()) {
      if (!g.who) continue;
      const named = namedIn(g.step.text, crew);
      fed.steps++;
      if (named.length) fed.named++;
      whoNow.push({ group: run.run, hit: stepMember(g.step.text, crew) === g.who });
      whoBefore.push({ group: run.run, hit: named[0]?.id === g.who });
    }

    const quests = byRun.get(run.run) ?? [], plan = run.plans[0];
    if (!sent.has(run.run)) { left.noLog++; continue; }
    if (same.some((i) => i !== 0)) { left.changed++; continue; }
    if (run.plans.some((p) => p.picked)) { left.picked++; continue; }
    if (!quests.length || quests.length < quests[0].sent) { left.broken++; continue; }
    const by = { crew, project: quests[0].project, before: quests[0].first, ...tuning };
    const f = planForecast(plan.steps, past, by), actual = outFor(quests);
    if (f.seconds) fedShown.push({ actual, usual: f.seconds, group: run.run });
    for (const s of f.steps) {
      const g = went.get(`0:${s.n}`);
      if (g?.who) whoRan.push({ group: run.run, hit: s.status !== "nobody" && s.who === g.who });
      if (g) continue;
      fed.idle++;
      if (s.status !== "nobody") { fed.idleNamed++; whoRan.push({ group: run.run, hit: false }); }
    }
    const gone = f.steps.filter((s) => went.has(`0:${s.n}`));
    if (!gone.length || f.steps.some((s) => s.status !== "nobody" && !went.has(`0:${s.n}`))) { left.unsent++; continue; }
    if (gone.some((s) => s.status === "nobody")) { left.unnamed++; continue; }
    if (gone.some((s) => s.status === "short")) { left.short++; continue; }
    const timed = f.steps.flatMap((s) => (s.status === "usual" ? [{ n: s.n, own: s.seconds }] : []));
    const once = chained(timed)?.seconds, turn = chained(timed.map((s, i) => ({ ...s, after: i ? [timed[i - 1].n] : [] })))?.seconds;
    if (!f.seconds || !once || !turn) continue;
    if (plan.steps.some((s) => s.after?.length)) fed.marked++;
    fedTime.push({ actual, usual: f.seconds, group: run.run }); fedOnce.push({ actual, usual: once, group: run.run }); fedTurn.push({ actual, usual: turn, group: run.run });
    const real = planForecast(plan.steps, past, { ...by, sent: (n) => went.get(`0:${n}`)?.who });
    if (real.seconds && real.timed === gone.length) fedSent.push({ actual, usual: real.seconds, group: run.run });
  }

  // A ticket's Start step: the one number it would have shown as each expedition began (its lead's
  // line, where it has one, starts before any of its quests), beside that member's first quest.
  const starter = o.start ?? CREW.artificer.id;
  const began = new Map<string, number>(), ledRuns = new Set<string>();
  for (const line of lines) {
    if (!line.expedition || (line.kind !== "expedition" && line.kind !== "quest")) continue;
    if (line.kind === "expedition") ledRuns.add(line.expedition);
    const at = Date.parse(line.time);
    if (Number.isFinite(at)) began.set(line.expedition, Math.min(began.get(line.expedition) ?? at, at));
  }
  const marks = new Map((o.starts ?? []).map((s) => [s.run, s]));
  const st = { first: [] as Pair[], led: [] as Pair[], direct: [] as Pair[], every: [] as Pair[], tickets: [] as Pair[], opening: [] as Pair[] };
  let startRuns = 0, startShort = 0, startMarked = 0;
  for (const [id, quests] of byRun) {
    const theirs = quests.filter((q) => q.who === starter); // (in the order they started, as `past` is)
    if (!theirs.length) continue;
    startRuns++;
    const mark = marks.get(id);
    if (mark) startMarked++;
    const f = memberForecast(past, starter, { project: theirs[0].project, before: Math.min(began.get(id) ?? theirs[0].first, theirs[0].first), ...tuning });
    if (f.status === "short") { startShort++; continue; }
    const pair = (q: PastQuest): Pair => ({ actual: q.seconds, usual: f.seconds, group: id });
    const first = pair(theirs[0]);
    st.first.push(first);
    (ledRuns.has(id) ? st.led : st.direct).push(first);
    if (mark?.ticket) st.tickets.push(first);
    if (mark?.opening) st.opening.push(first);
    for (const q of theirs) st.every.push(pair(q));
  }

  const sliced = (p: Pairs): Sliced => ({ quests: p.quests, time: score(p.time), cost: score(p.cost) });
  return {
    tuning, lines: lines.length, questLines, byHandle, byName, nobody,
    renamed: [...names.values()].filter((s) => s.size > 1).length,
    quests: past.length, sentBack: past.filter((q) => q.runs > 1).length,
    short, fromProject, fromAll, noCost, estimates, time: score(all.time), cost: score(all.cost),
    together: sliced(together), alone: sliced(alone),
    members: [...members].map(([who, m]) => ({ who, quests: m.quests, time: score(m.time), cost: score(m.cost), timeTogether: score(m.timeTogether) })).sort((a, b) => b.quests - a.quests || a.who.localeCompare(b.who)),
    plans: {
      expeditions: sentSeveral, broken: sentSeveral - whole, short: shortPlans, unpriced, atOnce: score(atOnce), inTurn: score(inTurn), asWent: score(asWent),
      bound: { inside: of(bound.inside), below: of(bound.below), above: of(bound.above) }, cost: score(planCost),
    },
    boards: { read: o.boards?.length ?? 0, ...told, time: score(boardTime) },
    feed: {
      read: o.plans?.length ?? 0, steps: fed.steps, named: fed.named, who: shareOf(whoNow), firstNamed: shareOf(whoBefore), twice: fed.twice, loose: fed.loose, unknown: fed.unknown, idle: fed.idle, idleNamed: fed.idleNamed, whoRan: shareOf(whoRan),
      left, marked: fed.marked, time: score(fedTime), atOnce: score(fedOnce), inTurn: score(fedTurn), asSent: score(fedSent), shown: score(fedShown),
    },
    starts: {
      who: starter, expeditions: startRuns, short: startShort, first: score(st.first), led: score(st.led), direct: score(st.direct), every: score(st.every),
      marked: startMarked, tickets: score(st.tickets), opening: score(st.opening),
    },
  };
}

const pct = (share: number) => `${Math.round(share * 100)}%`;
const count = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString("en-US")} ${n === 1 ? one : many}`;
// What a score comes to, in a word, going by the range it's good to and not by the share alone.
// HOLDS: a range meant for half that holds under this share (and the same part of any other range)
// is no use as it is. A score holds when all of what it's good to is at or over that; when only
// part of it is, there are too few to say, and nothing is claimed of it either way.
export const HOLDS = 0.35;
const floorOf = (range: number) => HOLDS * (range / RANGE);
export const holds = (s: Score, range = RANGE): boolean => s.n > 0 && s.lo >= floorOf(range);
export const verdict = (s: Score, range = RANGE): string =>
  !s.n ? "nothing to go by"
    : s.hi < floorOf(range) ? "too narrow: widen the range, or show no number"
    : s.lo < floorOf(range) ? "too few to say"
    : s.hi < range ? "holds, a little narrow"
    : s.lo > range ? "holds, wider than it needs to be"
    : "holds, about right";
// Who a step is for is another kind of share: how often the step's words say who was sent. A step
// put to the wrong crew member shows someone else's numbers, so it holds when all of what the
// share is good to is at or over four steps in five, and is said not to when none of it is.
export const WHO_HOLDS = 0.8;
export const whoVerdict = (s: Share): string =>
  !s.n ? "nothing to go by" : s.lo >= WHO_HOLDS ? "holds" : s.hi < WHO_HOLDS ? "doesn't hold" : "too few to say";

export function formatBacktest(r: BacktestReport): string {
  const range = r.tuning.range, COST = `cost ${AT_API_PRICES}`;
  // (The pack's words for them, as everything the camp writes has them.)
  const quest = w("quest"), quests = w("quests"), Quests = w("Quests"), expedition = w("expedition"), expeditions = w("expeditions"), member = `${w("crew")} member`;
  const line = (label: string, s: Score, unit: (n: number) => string) =>
    `  ${label.padEnd(19)} ${String(s.n).padStart(4)} forecast` + (s.n
      ? `   ${pct(s.inside).padStart(4)} inside (${pct(s.lo)}–${pct(s.hi)}; ${pct(s.below)} under, ${pct(s.above)} over)   ${pct(s.over).padStart(4)} over the middle   middle out by ×${s.factor.toFixed(2)}, ${unit(s.off)}   range ×${s.wide.toFixed(1)} wide`
      : "") + `   → ${verdict(s, range)}`;
  const p = r.plans, b = r.boards, f = r.feed, l = f.left, st = r.starts;
  const who = (label: string, s: Share) => `  ${label}: ${s.right} of ${s.n} (${pct(s.share)}; ${pct(s.lo)}–${pct(s.hi)})   → ${whoVerdict(s)}`;
  const leftOut = [
    [l.noLog, `with no ${quest} on the log`], [l.changed, "whose plan was changed as it ran"], [l.picked, "picked up part-way"], [l.broken, `with a ${quest} that was stopped or broke`],
    [l.unsent, `with a step for a ${member} that never went by its number`], [l.unnamed, "with a step that went and names nobody"], [l.short, "with a step for someone with too little history"],
  ] as const;
  const fromFeed = !f.read ? ["The feed's plans: none read."] : [
    `The feed's plans: ${count(f.read, expedition, expeditions)} with a plan of two or more steps (every run's plan is in the feed, and who was sent for each step).`,
    `  Who a step is for, of the ${count(f.steps, "step")} someone was sent for (each once, by who went first; it holds at ${pct(WHO_HOLDS)} or over):`,
    who("  by the step's words", f.who), who("  by the first named, the rule before", f.firstNamed),
    `    ${f.steps - f.named} name nobody; for ${f.twice} someone else went as well, later. Sends left out: ${f.loose} that are no step's (no step number, or a helper's), ${f.unknown} by a name nobody known has.`,
    `    Nobody was sent by its number for ${count(f.idle, "step")} of the plans that ran with nothing stopped or broken; ${f.idleNamed} of those name a ${member}, so a card would have put a time on a step nobody did.`,
    who("  with those counted as wrong, in those plans", f.whoRan),
    `  The plan's time, by its own (after) markers, beside how long the ${w("crew")} were out: ${count(f.time.n, "plan")} that went as written. Left out: ${leftOut.map(([n, why]) => `${n} ${why}`).join(", ")}.`,
    line("time, by (after)", f.time, clock), line("…all at once", f.atOnce, clock), line("…one by one", f.inTurn, clock), line("…by who went", f.asSent, clock),
    `  (${f.marked} of the ${f.time.n} have an (after) marker: without one, by (after) is all at once. By who went: each step's time that of who was really sent, which is hindsight.)`,
    line("time, as shown", f.shown, clock),
    "  (as shown: every plan a card would have put a time on, those with a step that never went or that has no time included)",
  ];
  const out = [
    `Forecast backtest: ${count(r.lines, "line")}, ${count(r.questLines, `${quest} line`)}, ${count(r.quests, quest, quests)} counted (${r.sentBack} sent back at least once).`,
    `Each is forecast from what was known when its plan was approved: the ${quests} that had ended before the first ${quest} of its ${expedition} started. At least ${r.tuning.min}, the last ${r.tuning.last}, with a range meant to hold ${pct(range)}; history: ${r.tuning.history === "together" ? `only ${quests} that went with others` : `all of that member's ${quests}`}.`,
    `In brackets after each share inside: what it's good to, 19 times in 20 (the log drawn again by its ${expeditions}). A score "holds" only when all of that is at or over ${pct(floorOf(range))}.`,
    "",
    `Whose the lines are: ${r.byHandle} by the handle in the run id, ${r.byName} by the name on the line, ${r.nobody} nobody's. ${count(r.renamed, member)} went by more than one name.`,
    `Forecast: ${r.fromProject} from the same project, ${r.fromAll} from all of that member's ${quests}; ${r.short} had too little history. ${r.noCost} have a time and no cost (a runner).`,
    `Every cost is ${AT_API_PRICES}: ${r.estimates} of the ${r.cost.n} set beside a forecast are Claude plan figures, which are what the work would have cost there and not a bill.`,
    "",
    `All ${quests}:`,
    line("time", r.time, clock), line(COST, r.cost, money),
    "",
    `${Quests} that went with others (their ${expedition} sent two or more, which is where a plan card shows): ${r.together.quests}`,
    line("time", r.together.time, clock), line(COST, r.together.cost, money),
    "",
    `${Quests} that went alone (a chat with one ${member}, a plan of one step): ${r.alone.quests}`,
    line("time", r.alone.time, clock), line(COST, r.alone.cost, money),
    "",
    `Whole plans: ${count(p.expeditions, expedition, expeditions)} sent two or more ${quests}. Left out: ${p.broken} with a ${quest} that was stopped or broke, ${p.short} with a ${quest} that had too little history. ${p.unpriced} have a time and no cost.`,
    `The time is set beside how long the ${w("crew")} were out (the first ${quest}'s start to the last one's end: the lead's turns and any wait between ${quests} are in that, and in no forecast).`,
    "The log doesn't keep which steps waited for which, so it is forecast three ways:",
    line("time, all at once", p.atOnce, clock), line("time, one by one", p.inTurn, clock), line("time, as they went", p.asWent, clock),
    `  (as they went: in the order the ${quests} really went, which is hindsight on the order and none on the times)`,
    ...(p.atOnce.n ? [`  Whatever the order, a plan's range holds at most ${pct(p.bound.inside)} of them: ${pct(p.bound.below)} took less than the longest step's low, ${pct(p.bound.above)} more than every step's high added up.`] : []),
    line(COST, p.cost, money),
    "",
    `Saved plan boards: ${b.read} read (one is kept only for a run that broke off or that you stopped).`,
    ...(b.steps ? [`  Who a step is for: ${b.right} of ${b.steps} steps that came back are right by the step's words (${b.firstNamed} by the first named, the rule before); ${b.steps - b.named} name nobody.`] : ["  No step on them came back: nothing to check who a step is for against."]),
    `  ${count(b.whole, "board")} with every step finished.`,
    line("time, by (after)", b.time, clock),
    "",
    ...fromFeed,
    "",
    `A ticket's Start step: @${st.who}'s usual ${quest} as it stood when each ${expedition} began, beside what their first ${quest} of it then took.`,
    `  ${count(st.expeditions, expedition, expeditions)} with a ${quest} of theirs (whatever started it: the log keeps no ticket); ${st.short} had too little history when they began.`,
    line("time, first", st.first, clock), line("…the lead ran it", st.led, clock), line("…straight to them", st.direct, clock), line("time, every one", st.every, clock),
    `  (the lead ran it: the Start step with the lead picked, where it stands for each ${quest} and not for the ticket. Every one: all their ${quests} of those ${expeditions}, beside that one number.)`,
    ...(st.marked ? [
      `  By how each began, where a conversation's turns say (${st.marked} of the ${st.expeditions}):`,
      line("…from a ticket", st.tickets, clock), line("…opening a chat", st.opening, clock),
      "  (from a ticket: what was asked is the brief a ticket's Start step drafts. Opening a chat: the first turn of its conversation, as a ticket's start always is.)",
    ] : ["  How each began (from a ticket, or opening a conversation): no conversation's turns were read."]),
    "",
    `By ${member}:`,
  ];
  for (const m of r.members) {
    out.push(`@${m.who}: ${count(m.quests, quest, quests)}`);
    if (!m.time.n) { out.push("  never enough history for a number"); continue; }
    out.push(line("time", m.time, clock), line("time, with others", m.timeTogether, clock), line(COST, m.cost, money));
  }
  return out.join("\n");
}

// ---------- The outpost's own log ----------
// Everyone a plan step can be for: the crew who are sent work, not the lead who writes the plan.
const sendable = (): Identity[] => Object.values(CREW).filter((c) => takesQuests(c.id) && c.id !== CREW.quartermaster.id);

// A plan (as the lead wrote it, or its steps) forecast from this outpost's quest log.
type Own = { project?: string; all?: readonly QuestEntry[] };
const ownPast = (o: Own) => pastQuests(o.all ?? allQuests(), { who: whoseLine, cost: questCost });
export function forecast(plan: string | readonly PlanStepLine[], o: Own = {}): PlanForecast {
  const steps = typeof plan === "string" ? planSteps(plan) : plan;
  return planForecast(steps, ownPast(o), { crew: sendable(), project: o.project });
}

// ---------- What's shown ----------
// The one crew member whose time is shown anywhere: the backtest holds for the Engineer's quests
// and has too few of anyone else's to say.
export const SHOWN_FOR = CREW.artificer.id;

// A member's forecast as the page is given it: the time alone (no cost is shown yet). Nothing for
// too little history. from: "project" only for a project you named: work filed under none is
// counted together as one, and the page says "in this project" of nothing there.
const shownAs = (f: MemberForecast, project: string | undefined): TimeEstimate | undefined => (f.status !== "usual" ? undefined
  : { seconds: f.seconds, quests: f.quests, from: f.from === "project" && !!project && project !== "general" ? "project" : "all" });

// What one quest of a crew member's usually takes, from this outpost's log, for a ticket's Start
// step. Nothing for anyone but the Engineer, and nothing when there's too little history.
export function memberUsual(who: string, o: Own = {}): TimeEstimate | undefined {
  return who === SHOWN_FOR ? shownAs(memberForecast(ownPast(o), who, { project: o.project }), o.project) : undefined;
}

// The times a plan's approval card shows: one for each step that is the Engineer's and has
// history enough, by its step number. No other step has one, and there is no total.
export function stepEstimates(plan: string | readonly PlanStepLine[], o: Own = {}): StepEstimate[] {
  return forecast(plan, o).steps.flatMap((s) => {
    const shown = s.status === "usual" && s.who === SHOWN_FOR ? shownAs(s, o.project) : undefined;
    return shown ? [{ n: s.n, ...shown }] : [];
  });
}
