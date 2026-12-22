// The tools Velocity's crew member works the app with: app_command, app_go, app_ask_crew,
// app_answer and app_say. They are all the Outrider has (config/roster.ts), and each is an action in
// Outpost's own interface: nothing here reads a file, runs a command or reaches the web.
//
// A Velocity turn (services/run/velocity.service.ts) is one model reply that ends at one tool call.
// The tool's own answer is the line the bar shows, so every line is written here, from what the
// tool did, and never by the model (app_say is the one that carries the model's words, cut to a line).
//
// Where each tool acts:
//  - Going somewhere (a command, a conversation, a setting, a card) is carried out in the page that
//    heard the ask, so the tool answers with an action for that page to run (PageAction).
//  - A send, a steer, a stop and an answer are done here, through the same code the page's own
//    routes use (send.service.ts), handed to the turn as its hands.
//
// What the model can't decide, whatever it asks for:
//  - With read-back on, a send, a steer and an answer do nothing by themselves. They leave a
//    read-back (the exact words about to go) that waits for your yes: carryOutReadBack does it then.
//    Stop acts at once either way.
//  - Which cards a voice may answer is refusedByVoice (ask.service.ts), asked again at the moment
//    of answering: a shell command, a connector's write, a post and any "always allow" are refused,
//    the card is brought up, and the line says it needs a click.
//
// No imports from the run loop: the roster loads this file, and the run loop loads the roster.

import { AsyncLocalStorage } from "node:async_hooks";
import type { Tool } from "./tools.tool.js";
import { refusedByVoice, type Question } from "../services/run/ask.service.js";
import { VOICE_COMMANDS } from "../shared/velocity.js";
import { findCommand } from "../shared/commands.js";
import { say, w } from "../services/crew/words.service.js";

// ---------- What the tools are told of the app ----------

// The page that heard the ask, as it says it is: its view, and which panes are open.
export type PageNow = {
  view: string;                      // "conversation", "today", "orbit", "settings"… as the page names it
  conversation?: string;             // the conversation on screen (its thread id)
  project?: string;                  // the project a new conversation would be filed under
  section?: string;                  // Settings' section, when that's the view
  panes: Record<string, boolean>;    // files, terminal, history, notes, browser, focus: true = open
};
export type AppCard = { id: string; kind: Question["kind"]; title: string; body: string; standing?: string; run?: string; conversation?: string };
export type AppState = {
  page: PageNow;
  paused: boolean;
  crew: Member[];                                                                    // who can be sent work
  outrider?: Member;                                                                 // Velocity's own crew member, who never is
  running: { id: string; conversation?: string; title: string; task: string }[];     // runs going now
  cards: AppCard[];                                                                  // cards that wait on you, oldest first
  conversations: { id: string; title: string; project: string; with: string; updated: string; lastRun?: string }[]; // newest first
  projects: { id: string; name: string }[];
  tickets: { key: string; title: string; status: string }[];
  sections: { id: string; label: string }[];                                         // Settings' sections
};

// Someone in the crew as the turn knows them: called is their name as a sentence says it ("the
// Scout", "Santa"), and aliases every other name they answer to (other packs', lower case).
export type Member = { id: string; name: string; called?: string; aliases?: readonly string[] };
const calledOf = (m: Pick<Member, "name" | "called">) => m.called ?? `the ${m.name}`;

// What the tools do things with: the page's own routes' code, given by the turn.
export type Hands = {
  send(o: { text: string; replyTo?: string; project?: string }): Promise<{ ok: true; run: string; thread: string; isNew: boolean } | { ok: false; why: string }>;
  steer(run: string, text: string): { carried?: boolean } | void; // throws with the line to show. carried: the run reads nothing more, so it waits behind it as a reply
  stop(run?: string): string[];                // throws when nothing is running
  answer(card: string, said: string): void;    // throws when the card no longer waits
  files(name: string): string[];               // files found by name, best first
};

// ---------- What a tool answers with ----------

// An action for the page that heard the ask to carry out, in order. Each names the control it
// uses, which is what the page rings.
export type PageAction =
  | { do: "command"; name: string; arg: string; want?: "show" | "hide" }   // useCommands' command(name, arg); want: leave a pane that's already so
  | { do: "go"; to: "conversation" | "project" | "ticket" | "setting" | "file" | "card"; id: string; title: string };
// What was done here, on the server, so the page can ring the control it would have used.
export type Did = { what: "sent" | "steered" | "stopped" | "answered"; run?: string; conversation?: string; card?: string };
// A send, a steer or an answer that waits for your yes: the exact words, and what kind of thing it is.
export type ReadBack = {
  id: string;
  kind: "send" | "steer" | "answer";
  title: string;        // "Send this to the Quartermaster", "Say this to the work that's going", "Answer the plan"
  words: string;        // what goes on a yes: the message, or "Approve", "Deny", or your answer to a question
  canChange: boolean;   // whether the words may be replaced: a message, or a question's answer; never an approve or a deny
  to?: { id: string; name: string; called?: string };                    // send: who it goes to
  run?: string;                                                          // steer: the run it's said to
  conversation?: string;                                                 // send: the conversation it carries on (none: a new one)
  card?: { id: string; kind: Question["kind"]; title: string };          // answer: the card
  answer?: "approve" | "deny" | "say";                                   // answer: which
};
// What the read-back keeps beside what the page is shown: enough to carry it out.
export type Pending = ReadBack & { replyTo?: string; project?: string };

export type Outcome = {
  // done: it acted. said: a line and nothing else. confirm: a read-back waits. refused: it needs a click.
  status: "done" | "said" | "confirm" | "refused";
  line: string;
  tool: string;
  actions: PageAction[];
  did?: Did;
  readBack?: Pending;
};

// One turn, as its tools see it. A turn takes one tool call: the first.
export type VelocityTurn = {
  id: string;
  said: string;                 // what the user said (or typed): who it names is checked against it
  state: AppState;
  hands: Hands;
  readBack: boolean;            // the setting, read once as the turn starts
  spokenYes: readonly string[]; // the kinds of card a spoken yes may answer here
  signal?: AbortSignal;         // the turn was cancelled: nothing more is done
  called?: boolean;
  outcome?: Outcome;
  onOutcome?: () => void;
};
export const velocityTurn = new AsyncLocalStorage<VelocityTurn>();

// ---------- Small things ----------

// A line for the bar: one line, not long.
export const oneLine = (s: unknown, max = 220): string => {
  const t = String(s ?? "").replace(/\s+/g, " ").trim();
  return t.length > max ? `${t.slice(0, max - 1).trimEnd()}…` : t;
};
const MAX_WORDS = 4000; // a message by voice is a sentence or two
const wordsOf = (s: unknown) => String(s ?? "").replace(/[ \t]+/g, " ").trim().slice(0, MAX_WORDS);
// Words read back as a question: "review it." asks "review it?", not "review it.?".
const asking = (words: string) => `${words.replace(/[\s.!?…]+$/, "")}?`;
const said = (line: string, tool: string): Outcome => ({ status: "said", line, tool, actions: [] });
// What's passed on, without the words that only said where to pass it: "ask the crew to review it"
// sends "review it". A model told to leave them out still keeps them now and then.
const LEAD_IN = /^(?:(?:please|ok|okay|and|so|now)[,\s]+)*(?:(?:can|could|would) you\s+)?(?:(?:ask|tell|get|have|let)\s+(?:the\s+)?(?:crew|team|quartermaster|them|him|her|everyone|everybody|[a-z]+(?:\s[a-z]+)?)\s+(?:to\s+|that\s+)?|send\s+(?:this|that|it)?\s*to\s+(?:the\s+)?[a-z]+(?:\s[a-z]+)?\s*[:,]\s*)/i;
export function passOn(words: string, crew: readonly Member[]): string {
  const m = LEAD_IN.exec(words);
  if (!m) return words;
  // A lead-in names who it's for: the crew, them, or someone in it. Anything else stays as said ("ask Jira to…" is the request).
  const who = m[0].replace(/^(?:(?:please|ok|okay|and|so|now)[,\s]+)*(?:(?:can|could|would) you\s+)?(?:ask|tell|get|have|let|send\s+(?:this|that|it)?\s*to)\s+(?:the\s+)?/i, "").replace(/\s*(?:to|that|[:,])\s*$/i, "").trim().toLowerCase();
  const generic = ["crew", "team", "quartermaster", "them", "him", "her", "everyone", "everybody"];
  if (!generic.includes(who) && !crew.some((c) => c.name.toLowerCase() === who || c.id === who || !!c.aliases?.includes(who))) return words;
  const rest = words.slice(m[0].length).trim();
  return rest ? rest[0].toLowerCase() + rest.slice(1) : words;
}

// Finding something by what it was called: the share of the words asked for that its name has
// ("the launch plan" finds "Launch plan for January"). More than half of them, so one word of two
// isn't enough ("lab assistant" isn't the Lab Lead); the first of equals (lists come newest first).
const SMALL_WORDS = new Set(["the", "a", "an", "my", "our", "your", "about", "on", "of", "for", "to", "in", "with", "and", "that", "this", "conversation", "chat", "one"]);
const terms = (s: string) => s.normalize("NFKC").toLowerCase().replace(/['’]/g, "").replace(/[^a-z0-9]+/g, " ").trim().split(" ").filter(Boolean);
const alike = (a: string, b: string) => a === b || (a.length >= 4 && b.length >= 4 && (a.startsWith(b) || b.startsWith(a)));
export function nearest<T>(name: string, items: readonly T[], called: (item: T) => string[]): T | undefined {
  const all = terms(name);
  const wanted = all.filter((t) => !SMALL_WORDS.has(t));
  const ask = wanted.length ? wanted : all;
  if (!ask.length) return undefined;
  let best: T | undefined, most = 0;
  for (const item of items) {
    const has = called(item).map(terms);
    const score = Math.max(0, ...has.map((words) => ask.filter((t) => words.some((x) => alike(t, x))).length / ask.length));
    if (score > most) { most = score; best = item; }
  }
  return most > 0.5 ? best : undefined;
}

// Whether what was said names someone: their id, their name or another they answer to, as whole
// words, or with an s on the end ("the scouts", "Scout's" once the apostrophe has gone).
export function namedIn(said: string, m: Member): boolean {
  const heard = ` ${terms(said).join(" ")} `;
  return [m.id, m.name, ...(m.aliases ?? [])].some((n) => {
    const t = terms(n).join(" ");
    return !!t && (heard.includes(` ${t} `) || heard.includes(` ${t}s `));
  });
}

// ---------- app_command ----------

// The page's commands the Outrider may run: the ones a known phrase may (VOICE_COMMANDS, velocity.ts),
// and of the ones kept from the matcher, the one that is the agent's to put: a question on the side
// (btw), which reads and changes nothing. The rest of KEPT_FROM_VOICE stays out: a goal and a PR
// study start work (app_ask_crew sends, and is read back), and a setting is a click.
export const AGENT_COMMANDS: readonly string[] = [...VOICE_COMMANDS, "btw"];
const PANES = new Set(["files", "terminal", "history", "notes", "browser", "focus"]);
const PANE_WORDS: Record<string, string> = { files: "The files", terminal: "The terminal", history: "The workspace", notes: "Your notes", browser: "The browser", focus: "The side panes" };

function appCommand(turn: VelocityTurn, input: any): Outcome {
  const tool = "app_command";
  const name = String(input?.name ?? "").trim().toLowerCase().replace(/^\//, "");
  const arg = wordsOf(input?.arg).slice(0, 500);
  const known = AGENT_COMMANDS.includes(name) ? findCommand(name, "ui") : undefined;
  if (!known) return said(`There's no such place as "${oneLine(name, 40)}".`, tool);
  if (name === "btw" && !arg) return said("Ask something on the side: say what you want to know.", tool);
  if (name === "settings" && arg) {
    const section = turn.state.sections.find((s) => s.id === arg.toLowerCase()) ?? nearest(arg, turn.state.sections, (s) => [s.id, s.label]);
    if (!section) return said(`Settings has no "${oneLine(arg, 40)}" section.`, tool);
    return { status: "done", tool, line: `Settings, on ${section.label}.`, actions: [{ do: "command", name, arg: section.id }] };
  }
  const want = PANES.has(name) && (input?.want === "show" || input?.want === "hide") ? (input.want as "show" | "hide") : undefined;
  if (want && name !== "focus") {
    const open = turn.state.page.panes[name];
    // (focus closes the side panes, so "hide" is its doing and "show" its undoing: the page knows which it is.)
    if (open === (want === "show")) return said(`${PANE_WORDS[name]} ${name === "files" || name === "notes" ? "are" : "is"} already ${open ? "showing" : "closed"}.`, tool);
  }
  const line = want ? `${want === "show" ? "Showing" : "Closing"} ${PANE_WORDS[name].replace(/^[A-Z]/, (c) => c.toLowerCase())}.`
    : name === "btw" ? "Asked on the side."
    : `${say(known.brief ?? known.name)}.`;
  return { status: "done", tool, line, actions: [{ do: "command", name, arg, ...(want ? { want } : {}) }] };
}

// ---------- app_go ----------

const KIND_OF_CARD: Record<string, string> = { plan: "a plan", shell: "a shell command", job: "a new job", tool: "a connector's write", browser: "a site to work in the browser", question: "a question", post: "a post under your name", describe: "a description under your name" };
const cardWord = (c: Pick<AppCard, "kind">) => KIND_OF_CARD[c.kind] ?? "a card";
const listed = (list: string[]) => (list.length <= 1 ? list.join("") : `${list.slice(0, -1).join(", ")} and ${list[list.length - 1]}`);
const cardAction = (c: AppCard): PageAction => ({ do: "go", to: "card", id: c.id, title: oneLine(c.title, 80) });
// The card meant: by its id, by its kind ("the shell command"), or the only one there is.
function findCard(turn: VelocityTurn, id: unknown, name?: unknown): AppCard | undefined {
  const cards = turn.state.cards;
  const byId = cards.find((c) => c.id === String(id ?? ""));
  if (byId) return byId;
  const asked = `${String(id ?? "")} ${String(name ?? "")}`.toLowerCase();
  const kinds: [RegExp, string[]][] = [[/plan/, ["plan"]], [/shell|command|bash/, ["shell"]], [/question|ask/, ["question"]], [/post|comment/, ["post"]], [/descri/, ["describe"]], [/job|schedule/, ["job"]], [/connector|tool|write/, ["tool"]], [/browser|site/, ["browser"]]];
  for (const [re, ks] of kinds) if (re.test(asked)) { const c = cards.find((x) => ks.includes(x.kind)); if (c) return c; }
  return undefined;
}

function appGo(turn: VelocityTurn, input: any): Outcome {
  const tool = "app_go";
  const kind = String(input?.kind ?? "").trim().toLowerCase();
  const id = String(input?.id ?? "").trim(), name = wordsOf(input?.name).slice(0, 200);
  const s = turn.state;
  const none = (what: string) => said(name || id ? `There's no ${what} called "${oneLine(name || id, 60)}".` : `Which ${what}?`, tool);
  if (kind === "conversation") {
    const c = s.conversations.find((x) => x.id === id) ?? (name ? nearest(name, s.conversations, (x) => [x.title]) : undefined);
    if (!c) return name || id ? said(`There's no conversation about "${oneLine(name || id, 60)}".`, tool) : none("conversation");
    return { status: "done", tool, line: `Opened "${oneLine(c.title, 80)}".`, actions: [{ do: "go", to: "conversation", id: c.id, title: oneLine(c.title, 80) }] };
  }
  if (kind === "project") {
    const p = s.projects.find((x) => x.id === id) ?? (name ? nearest(name, s.projects, (x) => [x.name, x.id]) : undefined);
    if (!p) return none("project");
    return { status: "done", tool, line: `Opened the project ${oneLine(p.name, 80)}.`, actions: [{ do: "go", to: "project", id: p.id, title: oneLine(p.name, 80) }] };
  }
  if (kind === "ticket") {
    const key = (id || name).toUpperCase().replace(/\s+/g, "");
    const t = s.tickets.find((x) => x.key === key) ?? (name ? nearest(name, s.tickets, (x) => [x.title, x.key]) : undefined);
    if (!t) return none("ticket");
    return { status: "done", tool, line: `Opened ${t.key}: ${oneLine(t.title, 80)}.`, actions: [{ do: "go", to: "ticket", id: t.key, title: oneLine(t.title, 80) }] };
  }
  if (kind === "setting") {
    const sec = s.sections.find((x) => x.id === id.toLowerCase()) ?? (name || id ? nearest(name || id, s.sections, (x) => [x.id, x.label]) : undefined);
    if (!sec) return name || id ? said(`Settings has no "${oneLine(name || id, 40)}" section.`, tool) : none("setting");
    return { status: "done", tool, line: `Settings, on ${sec.label}.`, actions: [{ do: "go", to: "setting", id: sec.id, title: sec.label }] };
  }
  if (kind === "file") {
    const path = name || id ? turn.hands.files(name || id)[0] : undefined;
    if (!path) return none("file");
    return { status: "done", tool, line: `Opened ${oneLine(path, 120)}.`, actions: [{ do: "go", to: "file", id: path, title: path.split("/").pop() ?? path }] };
  }
  if (kind === "card") {
    if (!s.cards.length) return said("Nothing is waiting on you.", tool);
    const c = findCard(turn, id, name) ?? s.cards[0];
    const n = s.cards.length;
    // (A card a voice may not answer says so as it comes up, whichever tool brought it.)
    const click = refusedByVoice(c, "y", turn.spokenYes) ? " It needs a click." : "";
    const line = n === 1 ? `One thing waits on you: ${cardWord(c)}. Here it is.${click}`
      : id || name ? `Here's ${cardWord(c)}, one of ${n} things waiting on you.${click}`
      : `${n} things wait on you: ${listed(s.cards.map(cardWord))}. Here's the first.${click}`;
    return { status: "done", tool, line: oneLine(line), actions: [cardAction(c)] };
  }
  return said("There is no such place.", tool);
}

// ---------- app_ask_crew ----------

async function sendNow(hands: Hands, p: Pick<Pending, "words" | "to" | "replyTo" | "project">): Promise<Outcome> {
  const tool = "app_ask_crew";
  const to = p.to ?? { id: "quartermaster", name: "Quartermaster" };
  const r = await hands.send({ text: `@${to.id} ${p.words}`, ...(p.replyTo ? { replyTo: p.replyTo } : {}), ...(p.project ? { project: p.project } : {}) });
  if (!r.ok) return said(oneLine(`Not sent: ${r.why}`), tool);
  return {
    status: "done", tool, line: `Sent to ${calledOf(to)}.`, did: { what: "sent", run: r.run, conversation: r.thread },
    // (A new conversation isn't on screen yet: the page goes to it, as it does when you send one yourself.)
    actions: r.isNew ? [{ do: "go", to: "conversation", id: r.thread, title: oneLine(p.words, 80) }] : [],
  };
}
function steerNow(hands: Hands, p: Pick<Pending, "words" | "run">): Outcome {
  const tool = "app_ask_crew";
  let carried = false;
  try { carried = !!hands.steer(String(p.run), p.words)?.carried; }
  catch (e: any) { return said(oneLine(`Not said: ${e?.message ?? e}`), tool); }
  return { status: "done", tool, line: carried ? "Too late for that work to read, so it goes next, as a reply." : "Told the work that's going.", did: { what: "steered", run: p.run }, actions: [] };
}

// The run meant: the one named, the one going in the conversation showing, or the only one going.
function runMeant(turn: VelocityTurn, id: unknown): AppState["running"][number] | undefined {
  const going = turn.state.running;
  return going.find((r) => r.id === String(id ?? ""))
    ?? going.find((r) => !!r.conversation && r.conversation === turn.state.page.conversation)
    ?? (going.length === 1 ? going[0] : undefined);
}

// Who a send goes to. The model's `to` is taken only when what was said names that one: a model
// picks someone by what the work is now and then ("look up" to the Scout), and with read-back off
// that would go without your seeing it. Anyone else, the Outrider's own name and nobody at all go
// to the Quartermaster. A name that was said and is nobody's is said back, so nothing goes astray.
function sendTo(turn: VelocityTurn, given: string): Member | { nobody: string } {
  const s = turn.state;
  const lead = s.crew.find((c) => c.id === "quartermaster") ?? { id: "quartermaster", name: "Quartermaster" };
  const who = given.trim().toLowerCase();
  if (!who || who === lead.id) return lead;
  const me = s.outrider;
  if (me && (who === me.id || who === me.name.toLowerCase() || me.aliases?.includes(who))) return lead;
  const named = (m: Member) => namedIn(turn.said, m);
  const member = s.crew.find((c) => c.id === who || c.name.toLowerCase() === who || !!c.aliases?.includes(who)) ?? nearest(who, s.crew, (c) => [c.name, c.id]);
  if (member) return named(member) ? member : lead;
  return namedIn(turn.said, { id: who, name: given.trim() }) ? { nobody: given.trim() } : lead;
}

async function appAskCrew(turn: VelocityTurn, input: any): Promise<Outcome> {
  const tool = "app_ask_crew";
  const action = String(input?.action ?? "").trim().toLowerCase();
  const s = turn.state;
  const words = passOn(wordsOf(input?.words), [...s.crew, ...(s.outrider ? [s.outrider] : [])]);
  if (action === "stop") {
    // At once, read-back or not: stopping is the thing you say when something is going wrong.
    const all = input?.all === true;
    const run = all ? undefined : runMeant(turn, input?.run);
    if (!s.running.length) return said("Nothing is running.", tool);
    if (!all && !run) return said(`${s.running.length} things are running. Say which to stop, or say "stop everything".`, tool);
    try { turn.hands.stop(run?.id); }
    catch (e: any) { return said(oneLine(e?.message ?? e), tool); }
    return { status: "done", tool, line: all ? "Stopped everything." : `Stopped "${oneLine(run!.title, 60)}".`, did: { what: "stopped", ...(run ? { run: run.id, conversation: run.conversation } : {}) }, actions: [] };
  }
  if (action === "steer") {
    if (!words) return said("Say what to tell them.", tool);
    const run = runMeant(turn, input?.run);
    if (!run) return said(s.running.length ? "More than one thing is running. Open the one you mean and say it again." : `Nothing is running to steer. Ask the ${w("crew")} instead.`, tool);
    const p: Pending = { id: turn.id, kind: "steer", title: "Say this to the work that's going", words, canChange: true, run: run.id };
    if (!turn.readBack) return steerNow(turn.hands, p);
    return { status: "confirm", tool, line: oneLine(`Say this to the work that's going: ${asking(words)}`), actions: [], readBack: p };
  }
  if (action === "send") {
    if (!words) return said("Say what to ask them.", tool);
    const to = sendTo(turn, String(input?.to ?? ""));
    if ("nobody" in to) return said(`There's nobody called "${oneLine(to.nobody, 40)}" to ask.`, tool);
    // Like typing in the message box: it carries on the conversation showing, unless a new one was asked for.
    const here = input?.new === true ? undefined : s.conversations.find((c) => c.id === s.page.conversation);
    const p: Pending = {
      id: turn.id, kind: "send", title: `Send this to ${calledOf(to)}`, words, canChange: true, to: { id: to.id, name: to.name, ...(to.called ? { called: to.called } : {}) },
      ...(here?.lastRun ? { conversation: here.id, replyTo: here.lastRun } : {}), ...(s.page.project ? { project: s.page.project } : {}),
    };
    if (!turn.readBack) return sendNow(turn.hands, p);
    return { status: "confirm", tool, line: oneLine(`Send this to ${calledOf(to)}: ${asking(words)}`), actions: [], readBack: p };
  }
  return said(`That isn't something to ask of the ${w("crew")}.`, tool);
}

// ---------- app_answer ----------

// What a card is sent for each answer. A plan takes a yes or a no; a question takes words.
function answerFor(card: AppCard, answer: string, text: string): { said: string; words: string } | { no: string } {
  if (card.kind === "question") {
    if (answer === "say") return text ? { said: text, words: text } : { no: "Say what to answer." };
    return answer === "deny" ? { said: "No", words: "No" } : { said: "Yes", words: "Yes" };
  }
  if (answer === "say") return { no: "By voice a plan takes a yes or a no. To change it, type on its card." };
  return answer === "deny" ? { said: "n", words: "Deny" } : { said: "y", words: "Approve" };
}
// Answer a card, or refuse to. The one place an answer by voice goes out from, so the rule is
// asked here every time: when a tool answers at once, and again when a read-back is confirmed.
function answerNow(hands: Hands, cards: readonly AppCard[], spokenYes: readonly string[], p: Pick<Pending, "card" | "words" | "answer">, sent: string): Outcome {
  const tool = "app_answer";
  const card = cards.find((c) => c.id === p.card?.id);
  if (!card) return said("That card isn't waiting any more.", tool);
  const no = refusedByVoice(card, sent, spokenYes);
  if (no) return { status: "refused", tool, line: oneLine(`${no.what}. It needs a click.`), actions: [cardAction(card)] };
  try { hands.answer(card.id, sent); }
  catch (e: any) { return said(oneLine(e?.message ?? e), tool); }
  const line = card.kind === "plan" ? (p.answer === "deny" ? "Turned the plan down." : "Approved the plan.") : "Answered.";
  return { status: "done", tool, line, did: { what: "answered", card: card.id, ...(card.run ? { run: card.run } : {}), ...(card.conversation ? { conversation: card.conversation } : {}) }, actions: [] };
}

function appAnswer(turn: VelocityTurn, input: any): Outcome {
  const tool = "app_answer";
  const s = turn.state;
  if (!s.cards.length) return said("No card is waiting on you.", tool);
  // The card named, or with none named the only one there is. Never a different card from the one asked for.
  const named = String(input?.card ?? "").trim();
  const card = named ? findCard(turn, named, named) : s.cards.length === 1 ? s.cards[0] : undefined;
  if (!card) return said(named ? `No such card is waiting. What waits: ${listed(s.cards.map(cardWord))}.` : `${s.cards.length} cards are waiting. Say which: ${listed(s.cards.map(cardWord))}.`, tool);
  const answer = ["approve", "deny", "say"].includes(String(input?.answer)) ? String(input.answer) : "approve";
  const text = wordsOf(input?.text).slice(0, 2000);
  // The rule first, on the card alone: a card a voice may not answer isn't read back either.
  const never = refusedByVoice(card, "y", turn.spokenYes);
  if (never) return { status: "refused", tool, line: oneLine(`${never.what}. It needs a click.`), actions: [cardAction(card)] };
  const a = answerFor(card, answer, text);
  if ("no" in a) return { status: "refused", tool, line: a.no, actions: [cardAction(card)] };
  const p: Pending = {
    id: turn.id, kind: "answer", title: card.kind === "plan" ? "Answer the plan" : "Answer the question", words: a.words,
    canChange: card.kind === "question", card: { id: card.id, kind: card.kind, title: oneLine(card.title, 80) }, answer: answer as Pending["answer"],
  };
  if (!turn.readBack) return answerNow(turn.hands, s.cards, turn.spokenYes, p, a.said);
  const line = card.kind === "plan" ? (answer === "deny" ? "Turn the plan down?" : "Approve the plan?") : `Answer the question with: ${asking(a.words)}`;
  return { status: "confirm", tool, line: oneLine(line), actions: [cardAction(card)], readBack: p };
}

// ---------- A read-back, on your yes ----------

// Carry out a read-back you said yes to. cards and spokenYes are as they are now, not as they were
// when it was read back: the card may have gone, and the setting may have changed.
export async function carryOutReadBack(p: Pending, hands: Hands, now: { cards: readonly AppCard[]; spokenYes: readonly string[] }): Promise<Outcome> {
  if (p.kind === "send") return sendNow(hands, p);
  if (p.kind === "steer") return steerNow(hands, p);
  const card = now.cards.find((c) => c.id === p.card?.id);
  if (!card) return said("That card isn't waiting any more.", "app_answer");
  const a = answerFor(card, p.answer ?? "approve", p.answer === "say" ? p.words : "");
  if ("no" in a) return { status: "refused", tool: "app_answer", line: a.no, actions: [cardAction(card)] };
  return answerNow(hands, now.cards, now.spokenYes, p, a.said);
}
// The words of a read-back, replaced ("change it to…"): only where it's a message or a question's answer.
export function changeReadBack(p: Pending, words: string): Pending | null {
  const next = wordsOf(words);
  if (!p.canChange || !next) return null;
  return { ...p, words: next, ...(p.kind === "answer" ? { answer: "say" as const } : {}) };
}
export const readBackLine = (p: ReadBack): string =>
  oneLine(p.kind === "answer" && !p.canChange ? (p.answer === "deny" ? "Turn the plan down?" : "Approve the plan?") : `${p.kind === "answer" ? "Answer the question with" : p.title}: ${asking(p.words)}`);

// ---------- The tools ----------

// Carry out one tool call for a turn. A turn has one: a second is told so and does nothing.
export async function carryOut(turn: VelocityTurn, name: string, input: unknown): Promise<Outcome> {
  if (turn.called) return said("One thing at a time: that was already done.", name);
  turn.called = true;
  if (turn.signal?.aborted) return (turn.outcome = said("Cancelled.", name));
  let o: Outcome;
  try {
    o = name === "app_command" ? appCommand(turn, input)
      : name === "app_go" ? appGo(turn, input)
      : name === "app_ask_crew" ? await appAskCrew(turn, input)
      : name === "app_answer" ? appAnswer(turn, input)
      : name === "app_say" ? said(oneLine((input as any)?.line) || "There's nothing to say to that.", "app_say")
      : said("That isn't something Velocity does.", name);
  } catch (e: any) {
    o = said(oneLine(`That didn't work: ${e?.message ?? e}`), name);
  }
  turn.outcome = o;
  turn.onOutcome?.();
  return o;
}

const make = (name: string, description: string, properties: Record<string, unknown>, required: string[]): Tool => ({
  def: { name, description, input_schema: { type: "object", properties, required } },
  run: async (input) => {
    const turn = velocityTurn.getStore();
    if (!turn) return "This only works in a Velocity turn: hold the talk key and ask.";
    return (await carryOut(turn, name, input)).line;
  },
});

// The Outrider's kit. The descriptions are what the model reads, so they say when each is the one to call.
export const velocityTools = (): Tool[] => [
  make("app_command",
    "Run one of the page's own commands, and only the one the user named: these are the only places the app has. A place it doesn't have (a dashboard, a calendar, an inbox, a home screen) is no such place: that's app_say, never the nearest command. open a view (orbit, today, trail, constellation, standup, tickets, settings, memory, wiki, shortcuts, help), show or hide a pane (files, terminal, history, notes, browser; focus closes the side panes), start a new conversation (new), go to the next decision (next), pause or resume everything, jot a note (note, with the text as arg), find something by name (find, with the word as arg), rate the last answer (good, bad), run the weekly review (week), or ask a question on the side of the conversation showing (btw, with the question as arg). For a pane, say whether it should show or hide.",
    { name: { type: "string", enum: [...AGENT_COMMANDS] }, arg: { type: "string", description: "What goes after the command, if it takes anything" }, want: { type: "string", enum: ["show", "hide"], description: "For a pane: which way it should end up" } },
    ["name"]),
  make("app_go",
    "Go to one thing by name: a conversation, a project, a ticket, a Settings section, a file, or a card that waits on the user. Give its id from the app state when you can see it there, and the name as the user said it either way. kind \"card\" with no id brings up the first card waiting and says what waits: use it for \"what is waiting on me?\". If nothing in the app state fits, still call this with the name: it answers that there is no such thing.",
    { kind: { type: "string", enum: ["conversation", "project", "ticket", "setting", "file", "card"] }, id: { type: "string" }, name: { type: "string" } },
    ["kind"]),
  make("app_ask_crew",
    "Pass something on to the crew. send: put a new request to the Quartermaster (or to the crew member named in `to`), in the user's own words and no others. steer: while something is running, say something to that work (\"tell them to…\", \"skip…\", \"use…\"); it goes to the run in the conversation showing. stop: stop the run that is going (all: true for everything). A send and a steer are read back to the user by the app before they go; a stop acts at once.",
    { action: { type: "string", enum: ["send", "steer", "stop"] }, words: { type: "string", description: `For send and steer: what the user said to pass on, word for word, without the "ask the ${w("crew")} to" or "tell them to"` },
      to: { type: "string", description: `For send: the id of the ${w("member")} the user named, if they named one. Left out, it goes to the Quartermaster` },
      run: { type: "string", description: "For steer and stop: the run's id, when it isn't the one in the conversation showing" },
      new: { type: "boolean", description: "For send: start a new conversation instead of carrying on the one showing" }, all: { type: "boolean", description: "For stop: everything that's running" } },
    ["action"]),
  make("app_answer",
    "Answer a card that waits on the user: approve or deny a plan, or answer a question (answer \"say\" with the user's words in text, or approve/deny for a plain yes or no). Give the card's id from the app state. The app decides whether a voice may answer that card; for any other kind (a shell command, a connector's write, a post) call this anyway and it will bring the card up and say it needs a click.",
    { card: { type: "string" }, answer: { type: "string", enum: ["approve", "deny", "say"] }, text: { type: "string", description: "For answer \"say\", on a question card only: the user's answer" } },
    ["card", "answer"]),
  make("app_say",
    "Say one short line back and change nothing: when they ask to open a place the app doesn't have (\"There's no dashboard in Outpost.\"), when what was asked isn't something the app can do, when you can't tell what was meant, or when the answer is a fact you can read in the app state.",
    { line: { type: "string", description: "One short sentence" } },
    ["line"]),
];
