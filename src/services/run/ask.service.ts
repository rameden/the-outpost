// Every question the camp asks you goes through ask(): plan approvals, shell commands, new jobs.
// In the terminal it's a readline prompt; mission control swaps in a browser-backed asker.

import { emit, type AskKind } from "./events.service.js";
import { rl } from "./terminal.service.js";
import { currentCallGone, currentExpeditionId, currentQuestId, currentSignal } from "./context.service.js";
import { CREW } from "../crew/crew.service.js";
import { explainAsk } from "./explain.service.js";
import { say } from "../crew/words.service.js";
import { campClosing } from "./oplog.service.js";
import { lapsedRun } from "./kept.service.js";
import { DAY_MS } from "../../utils/time.js";
import type { AskEnd } from "../../shared/askend.js";
import type { StepEstimate } from "../../shared/forecast.js";

// waiting: on a plan, the plans from its conversation already waiting to start.
// like: on a shell command, the pattern "Always allow commands like this" offers (shell.service.ts), if there is one.
// standing: a yes keeps commands the camp will go on running by itself, without asking again (a job's
// script, a new project's setup and checks), so it's taken only from this machine. Said as what a yes
// from away would do ("A job with a script is approved"), for the refusal and the phone's note.
// estimates: on a plan, the times its card shows beside the Engineer's steps (forecast.service.ts, stepEstimates).
export type Question = { kind: AskKind; title: string; body: string; waiting?: { ask: string; held: string }[]; like?: string; standing?: string; estimates?: StepEstimate[] };
// The answer that keeps a pattern: "like:" and then the pattern as you left it (you can change what was offered).
export const LIKE = "like:";

// What an answer from off this machine may not do, said as what's refused (what) and what can still
// be done instead (still). The one rule for every way in from away: the page opened on another
// machine (POST /api/answer, run.routes.ts) and a phone's button (phone.service.ts) both ask it of the
// card as it waits here, so no kind of ask is refused through one and let through the other. From
// away the rules only get stricter:
//  - a pattern ("like:…"), or "always" on a shell command, is a new line on the allow-list;
//  - a yes to a standing question keeps commands the camp then runs by itself, without asking: a
//    job's script, run unattended and outside the sandbox (jobs.service.ts), or a new project's
//    setup and checks (newproject.service.ts). Whoever asks marks it; the only answer it takes
//    from away is a no.
export function refusedFromAway(q: Pick<Question, "kind" | "standing">, answer: string): { what: string; still: string } | null {
  const said = answer.trim().toLowerCase();
  // A standing question first: it takes no yes of any sort, so "run it this once" isn't on offer.
  if (q.standing && !["n", "no", ""].includes(said)) return { what: q.standing, still: "From here you can decline it." };
  if (said.startsWith(LIKE) || (q.kind === "shell" && (said === "a" || said === "always"))) return { what: "A pattern is added to the allow-list", still: "From here you can run the command this once, or decline it." };
  return null;
}

// What a voice may answer (Velocity, velocity.service.ts): the other rule for an answer that doesn't
// come as a click on the card, kept beside the one for answers from away so there is one place
// that says it. A spoken yes is one misheard word from a yes you didn't mean, so it only ever
// reaches the two kinds of card where a wrong yes starts nothing that can't be stopped:
//  - a plan (approve it, or not) and a question (a choice, or your own words);
//  - and of those, only the kinds the setting lets it (Settings → Velocity: allowed).
// Everything else stays a click, whatever the setting and whatever is asked for: a shell command, a
// connector's write (tool), a post or a description under your name, a job, the browser, anything
// standing, and any answer that keeps a pattern or says "always". That holds for a no as well as a
// yes: a card a voice may not answer, it may not answer either way.
// Said as what's refused (what) and what to do instead (still), as refusedFromAway says it.
export const VOICE_KINDS = ["plan", "question"] as const satisfies readonly AskKind[];
export type VoiceKind = (typeof VOICE_KINDS)[number];
const KIND_WORDS: Record<AskKind, string> = {
  plan: "A plan", shell: "A shell command", job: "A new job", tool: "A connector's write", browser: "Working a site in the browser",
  question: "A question", post: "A post under your name", describe: "A description under your name",
};
export function refusedByVoice(q: Pick<Question, "kind" | "standing">, answer: string, allowed: readonly string[]): { what: string; still: string } | null {
  const said = answer.trim().toLowerCase();
  const click = "Answer it with a click on its card.";
  if (said.startsWith(LIKE) || said === "a" || said === "always") return { what: "An \"always allow\" is never given by voice", still: click };
  if (q.standing) return { what: `${q.standing}, which is never answered by voice`, still: click };
  if (!(VOICE_KINDS as readonly string[]).includes(q.kind)) return { what: `${KIND_WORDS[q.kind] ?? "That card"} is never answered by voice`, still: click };
  if (!allowed.includes(q.kind)) return { what: `${KIND_WORDS[q.kind]} isn't answered by voice here (Settings → Velocity)`, still: click };
  return null;
}

type Asker = (q: Question & { id: string }) => Promise<string>;

const CLI_PROMPTS: Record<AskKind, string> = {
  plan: "\n   Approve? [Enter = go, n = stop, or type changes] ",
  shell: "   Run it? [y/N, a = always allow this exact command] ",
  job: "   Schedule it? [y/N] ",
  tool: "   Allow it? [y/N] ",
  browser: "   Allow it on this site for this task? [y/N] ",
  question: "   Your answer: ",
  post: "   Post it as you? [y/N, or type what to change] ",
  describe: "   Update it as you? [y/N, or type what to change] ",
};

// Parallel quests can ask at the same time; the terminal takes their questions one at a time.
let terminalQueue: Promise<unknown> = Promise.resolve();
const cliAsker: Asker = (q) => {
  const next = terminalQueue.then(async () => {
    console.log(`\n${say(q.title)}\n${q.body.replace(/^/gm, "   ")}`);
    if (q.kind !== "shell" || !q.like) return rl.question(CLI_PROMPTS[q.kind]);
    const said = await rl.question(`   Run it? [y/N, a = always allow this exact command, l = always allow commands like: ${q.like}] `);
    return /^(l|like)$/i.test(said.trim()) ? LIKE + q.like : said;
  });
  terminalQueue = next.catch(() => {});
  return next;
};

let asker: Asker = cliAsker;
export function setAsker(a: Asker) {
  asker = a;
}

// Starts from the clock so ids stay unique across restarts (the saved feed holds old ones).
let nextId = Date.now();

// asked: told the question's id as it goes out (a plan held for later remembers which card it was).
// settle: has the last word on the answer before it's recorded (a pattern that can't be kept becomes a plain yes).
// A run you've stopped asks nothing more: the answer is "no" at once, as the questions it was
// already waiting on were given (declineAsksOf), and no card goes up. (Stop aborts the run's signal
// before it declines those, so a question is either declined there or refused here.) The same
// goes for a call that's gone (askingFor, context.service.ts): a CLI's call that it exited, crashed
// or gave up on, or whose run has ended. Nothing is asked for it, and what it asked is withdrawn:
// the card comes down, it's answered "no", and a yes that comes later runs nothing.
// The "answered" event says why the card ended (AskEnd): you, or the run stopped, the outpost
// closing, what asked it gone, or nobody answering it in time (CARD_LIMIT_MS), so neither the page
// nor the phone shows a withdrawal as your no. A card that lapsed ends its run too (onCardLapsed),
// before the "n" gets back to whatever asked, so the run never carries on with it as if it were yours.
export async function ask(q: Question, asked?: (id: string) => void, settle?: (answer: string) => string): Promise<string> {
  const run = currentSignal(), call = currentCallGone();
  const ends: [AbortSignal, () => Withdrawn][] = [];
  if (run) ends.push([run, () => runEnd(run)]);
  if (call) ends.push([call, () => "gone"]);
  if (ends.some(([s]) => s.aborted)) return "n";
  const id = `ask_${++nextId}`, expedition = currentExpeditionId();
  asked?.(id);
  emit({ type: "ask", id, ...q, questId: currentQuestId(), lead: CREW.quartermaster.name });
  explainAsk(id, q); // in plain words, if you turned that on: it joins the card when it's ready
  let off = () => {};
  // Whichever comes first ends it: an answer, or one of the ends, and that one is why (a stopped
  // run's call goes after its run, so that's "stopped"). A card on the page that's withdrawn has
  // its why kept by withdraw(); one asked in the terminal is let go of here.
  const withdrawn = new Promise<{ why: Withdrawn }>((ok) => {
    const ons = ends.map(([s, end]) => [s, () => { const why = end(); withdraw(id, why); ok({ why }); }] as const);
    for (const [s, on] of ons) s.addEventListener("abort", on, { once: true });
    off = () => { for (const [s, on] of ons) s.removeEventListener("abort", on); };
  });
  let ended: string | { why: Withdrawn };
  try { ended = await (ends.length ? Promise.race([asker({ ...q, id }), withdrawn]) : asker({ ...q, id })); }
  finally { off(); }
  const given = typeof ended === "string" ? ended.trim() : "n";
  const answer = settle ? settle(given) : given;
  const why = typeof ended === "string" ? closed.get(id) ?? "you" : ended.why;
  emit({ type: "answered", id, answer, why });
  if (why === "lapsed" && expedition) lapsed?.(expedition);
  return answer;
}
type Withdrawn = Exclude<AskEnd, "you">;
// A run's signal is aborted by Stop, by the outpost closing (closeQueue marks that first), or by a
// card of its own lapsing (the queue marks the signal first: kept.service.ts, cardLapsed).
const runEnd = (signal?: AbortSignal): Withdrawn => (lapsedRun(signal) ? "lapsed" : campClosing() ? "closed" : "stopped");
// What ends a run whose card lapsed: set by the queue (queue.service.ts), which this file can't import.
let lapsed: ((expedition: string) => void) | null = null;
export const onCardLapsed = (fn: typeof lapsed) => { lapsed = fn; };

// ---------- Approvals answered from the browser ----------
// How long a card on the page waits for an answer: a day, so one left over lunch or overnight is
// still there when you come back, and one nobody is coming back to doesn't hold its run's parallel
// place for ever. Then it lapses: it comes down answered "n", says so ("lapsed", not your no), its
// notification on the phone is replaced, and its run ends there, waiting on you (onCardLapsed).
// Wall time, not the process's: each card's due time is a clock time, looked at once a minute, so
// a laptop that sleeps through it finds the card lapsed when it wakes. A restart closes the card
// anyway ("closed"); a run picked up after it asks again and that card gets a day of its own.
// Kept in code, not a setting. A card asked in the terminal has no limit: the terminal camp runs
// one thing at a time, holds no place another run waits for, and its prompt can't be taken back.
export const CARD_LIMIT_MS = DAY_MS;
const LAPSE_CHECK_MS = 60_000;
// Each remembers its expedition, so stopping one expedition only declines its own questions, and
// when it lapses (due: the clock time it does).
const pendingAsks = new Map<string, { q: Question; resolve: (answer: string) => void; expeditionId?: string; due: number }>();
// Mission control's asker: each question waits here until the page (or your phone) answers it.
export function askOnThePage() {
  setAsker((q) => new Promise((resolve) => {
    pendingAsks.set(q.id, { q, resolve, expeditionId: currentExpeditionId(), due: Date.now() + CARD_LIMIT_MS });
    tick();
  }));
}
// The once-a-minute look at the cards' due times, only while there are cards. It doesn't keep the
// process up (unref): an outpost closing doesn't wait a minute for it.
let ticking: ReturnType<typeof setInterval> | null = null;
function tick() {
  if (pendingAsks.size && !ticking) { ticking = setInterval(lapseDue, LAPSE_CHECK_MS); ticking.unref?.(); }
  if (!pendingAsks.size && ticking) { clearInterval(ticking); ticking = null; }
}
function lapseDue() {
  const now = Date.now();
  for (const [id, p] of pendingAsks) if (now >= p.due) withdraw(id, "lapsed");
  tick();
}
// The questions still waiting for an answer, for the page's cards.
export const openAsks = () => [...pendingAsks.entries()].map(([id, { q }]) => ({ id, ...q }));
export const isWaiting = (id: string) => pendingAsks.has(id);
// The run a waiting question belongs to, if it was asked from one.
export const askRun = (id: string): string | undefined => pendingAsks.get(id)?.expeditionId;
// How the questions that closed lately closed, so a late answer can be told which (a few hundred
// are kept: an answer comes within minutes of its card closing, or not at all).
const closed = new Map<string, AskEnd>();
const noteClosed = (id: string, how: AskEnd) => {
  closed.set(id, how);
  if (closed.size > 500) closed.delete(closed.keys().next().value!);
};
// Whether a question that isn't waiting any more was withdrawn (its run stopped or ended, or the
// call that asked it is gone) rather than answered.
export const wasWithdrawn = (id: string) => (closed.get(id) ?? "you") !== "you";
// Answer one. False: it isn't waiting any more (it was answered already, or withdrawn).
export function answerAsk(id: string, answer: string): boolean {
  const pending = pendingAsks.get(id);
  if (!pending) return false;
  pendingAsks.delete(id);
  noteClosed(id, "you");
  pending.resolve(answer);
  tick();
  return true;
}
// Nobody is waiting for this question's answer any more: it's taken down, answered "no", and why is kept.
function withdraw(id: string, why: Withdrawn) {
  const pending = pendingAsks.get(id);
  if (!pending) return;
  pendingAsks.delete(id);
  noteClosed(id, why);
  pending.resolve("n");
  tick();
}
// An expedition was stopped, the outpost is closing, or a card of the expedition's lapsed: the
// approvals it's waiting on are answered with "no", and say which (why).
export function declineAsksOf(expeditionId: string, why: Withdrawn = runEnd()) {
  for (const [askId, p] of pendingAsks) if (p.expeditionId === expeditionId) withdraw(askId, why);
}
