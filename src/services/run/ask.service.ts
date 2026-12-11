// Every question the camp asks you goes through ask(): plan approvals, shell commands, new jobs.
// In the terminal it's a readline prompt; mission control swaps in a browser-backed asker.

import { emit, type AskKind } from "./events.service.js";
import { rl } from "./terminal.service.js";
import { currentExpeditionId, currentQuestId, currentSignal } from "./context.service.js";
import { CREW } from "../crew/crew.service.js";
import { explainAsk } from "./explain.service.js";
import { say } from "../crew/words.service.js";

// waiting: on a plan, the plans from its conversation already waiting to start.
// like: on a shell command, the pattern "Always allow commands like this" offers (shell.service.ts), if there is one.
// script: on a job, it carries a shell script, and a yes approves that script to run unattended (so only from this machine).
export type Question = { kind: AskKind; title: string; body: string; waiting?: { ask: string; held: string }[]; like?: string; script?: boolean };
// The answer that keeps a pattern: "like:" and then the pattern as you left it (you can change what was offered).
export const LIKE = "like:";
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
// before it declines those, so a question is either declined there or refused here.)
export async function ask(q: Question, asked?: (id: string) => void, settle?: (answer: string) => string): Promise<string> {
  if (currentSignal()?.aborted) return "n";
  const id = `ask_${++nextId}`;
  asked?.(id);
  emit({ type: "ask", id, ...q, questId: currentQuestId(), lead: CREW.quartermaster.name });
  explainAsk(id, q); // in plain words, if you turned that on: it joins the card when it's ready
  const given = (await asker({ ...q, id })).trim();
  const answer = settle ? settle(given) : given;
  emit({ type: "answered", id, answer });
  return answer;
}

// ---------- Approvals answered from the browser ----------
// Each remembers its expedition, so stopping one expedition only declines its own questions.
const pendingAsks = new Map<string, { q: Question; resolve: (answer: string) => void; expeditionId?: string }>();
// Mission control's asker: each question waits here until the page (or your phone) answers it.
export function askOnThePage() {
  setAsker((q) => new Promise((resolve) => pendingAsks.set(q.id, { q, resolve, expeditionId: currentExpeditionId() })));
}
// The questions still waiting for an answer, for the page's cards.
export const openAsks = () => [...pendingAsks.entries()].map(([id, { q }]) => ({ id, ...q }));
export const isWaiting = (id: string) => pendingAsks.has(id);
// Answer one. False: it isn't waiting any more (it was answered already, or its run was stopped).
export function answerAsk(id: string, answer: string): boolean {
  const pending = pendingAsks.get(id);
  if (!pending) return false;
  pendingAsks.delete(id);
  pending.resolve(answer);
  return true;
}
// An expedition was stopped: the approvals it's waiting on are answered with "no".
export function declineAsksOf(expeditionId: string) {
  for (const [askId, p] of pendingAsks) {
    if (p.expeditionId !== expeditionId) continue;
    pendingAsks.delete(askId);
    p.resolve("n");
  }
}
