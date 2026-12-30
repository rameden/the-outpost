// A chat gateway: talking to the outpost from a chat app. Slack is the first (slack.service.ts); this part
// knows nothing of Slack, only of people, places and threads.
//
// What it does with a message:
//  - From someone not on the list, or somewhere it wasn't allowed: nothing at all, not even a reply.
//  - Seen before (chat apps send a message again when they aren't sure it arrived): nothing.
//  - A command tagged for gateways in commands.ts (/help, /good, /log…, or !help, since Slack keeps
//    "/" for its own): it runs, and what it says goes back in the thread.
//  - Anything else is a request. One chat thread is one Outpost conversation: the first message
//    starts it (it shows in the page like any other, marked as coming from that app), and every
//    later message in the thread is a follow-up in it. When the run ends, the answer the person
//    would have read in the page is posted back in the thread, trimmed to the app's limit.
//
// The answer still comes when the outpost restarts in between: where each run's answer goes is kept on
// disk until it's posted. A request that was waiting comes back under its own id; one that was cut
// off is taken up by a later run with an id of its own, and its place goes over to that run. What
// ended while nobody was there to post it (the outpost or the app was down) is posted once the app is
// connected again (catchUp), and a post the app refused is tried again a few times over the next while.
//
// What it never does:
//  - Give an approval. A run that stops for one says so in the thread and waits for you in the outpost.
//  - Post anything from a conversation filed under a confidential project (web "careful"): the
//    thread gets a short note instead, as answers posted to a chat app leave this machine.

import { readJsonFile, writeJsonAtomic } from "../../utils/atomic.js";
import { dispatch, type Handlers } from "../../shared/commands.js";
import type { CampEvent } from "../run/events.service.js";
import { campFile } from "../../config/paths.js";

// One message, as the app's adapter hands it over (after its own checks: not the bot itself, not an edit).
export type Inbound = {
  id: string;          // unique per message in the app (Slack: channel and timestamp), for dropping repeats
  sender: string;      // the app's id for who wrote it
  channel: string;     // where it was written
  direct: boolean;     // a direct message with the bot, rather than a channel
  thread: string;      // the thread it belongs to (a message that starts one is its own thread)
  addressed: boolean;  // it names the bot (in a channel, only those start a conversation)
  text: string;        // with the bot's own mention taken out
};
export type Place = { channel: string; thread: string };

// Who may talk to it. Direct messages from these people, and their messages in the one channel if there is one.
export type Rules = { users: string[]; channel?: string; project?: string };

// What a command is told: the thread's conversation and its latest run, if it has one.
export type CommandCtx = {
  conversation?: string;
  lastRun?: string;
  confidential: boolean;
  request: (text: string, conversation?: string) => Promise<void>; // send a request as the thread
};
export type GatewayHandlers = Handlers<"gateway", CommandCtx>;

// What the gateway needs from the outpost. Mission control gives the real one (gateway-host.service.ts); tests give a fake.
export type Host = {
  // Send a request, as the page's message box does. Throws an Error with the reason when it's refused.
  send(req: { text: string; replyTo?: string; project?: string }): Promise<{ id: string; thread: string }>;
  onEvent(fn: (e: CampEvent) => void): () => void;
  latestRun(conversation: string): string | undefined;
  lastConversation(): string | undefined;      // for /reply in a thread that has none yet
  busy(conversation: string): boolean;
  confidential(conversation: string): boolean;
  mark(conversation: string, via: string): void; // "came from Slack"
  // How a run ended, from the records: undefined while there's no last word on it (it waits, it's
  // going, or it was cut off and may yet be picked up). by: the later run that took it up. left: it
  // was cut off, and waits for someone in the outpost to resume it.
  outcome(run: string): Outcome | undefined;
  handlers: GatewayHandlers;
  fill?: (text: string) => string;             // the theme pack's words
};

export type Outcome = { by: string } | { left: true } | { status: string; text: string };

// A run whose answer is still to be posted, and where: ids only, nothing anyone wrote. Who asked is
// kept so the answer goes out by the rules as they are when it does.
export type Awaited = { provider: string; place: Place; sender: string; direct: boolean; conversation: string; at: number; tries?: number; told?: true };

// Which conversation each thread is, and which runs' answers are still to be posted, kept between starts.
// (threadsOf: the other way round, the threads that are this conversation, the newest set last.)
export type ThreadStore = {
  get(key: string): string | undefined;
  set(key: string, conversation: string): void;
  threadsOf(conversation: string): string[];
  runs: AwaitedRuns;
};
export function memoryStore(): ThreadStore & { all: Map<string, string> } {
  const all = new Map<string, string>();
  return { all, get: (k) => all.get(k), set: (k, v) => void all.set(k, v), threadsOf: (c) => [...all].flatMap(([k, v]) => (v === c ? [k] : [])), runs: new AwaitedRuns(null) };
}
// A thread's key ("slack:C…:1712345678.901234") as the app and the place it names; null for
// anything else. (A channel's id and a ts hold no colon.)
export function placeOf(key: string): { provider: string; place: Place } | null {
  const m = /^([a-z]+):([^:]+):([^:]+)$/.exec(key);
  return m ? { provider: m[1], place: { channel: m[2], thread: m[3] } } : null;
}

// The runs still to be answered. They're held here and written to the file (none: held only), so
// neither a file that can't be read nor one that can't be written costs a run its answer while the
// outpost is up. The gateway is made afresh when its settings change; this isn't.
const MAX_RUNS = 500;
const KEEP_RUN_MS = 7 * 24 * 60 * 60_000; // as long as what a cut-off run left is kept to be picked up
const isAwaited = (v: any): v is Awaited => !!v && typeof v === "object" && typeof v.provider === "string" && typeof v.place?.channel === "string" && typeof v.place?.thread === "string"
  && typeof v.sender === "string" && typeof v.direct === "boolean" && typeof v.conversation === "string" && typeof v.at === "number";
export class AwaitedRuns {
  private held = new Map<string, Awaited>();
  private gone = new Set<string>(); // let go of before the file could be read
  private loaded: boolean;
  // Runs whose answer is being posted, or has been: each goes once, whichever gateway gets to it.
  readonly answered = new Set<string>();
  constructor(private path: string | null) { this.loaded = !path; }
  private load() {
    if (this.loaded) return;
    let raw: unknown;
    try { raw = readJsonFile<Record<string, Awaited>>(this.path!, {}); } catch { return; } // read again next time
    this.loaded = true;
    const kept = raw && typeof raw === "object" && !Array.isArray(raw) ? Object.entries(raw).filter(([run, a]) => isAwaited(a) && !this.gone.has(run)) as [string, Awaited][] : [];
    this.held = new Map([...kept, ...this.held]);
  }
  private save(log?: (line: string) => void) {
    const since = Date.now() - KEEP_RUN_MS;
    for (const [run, a] of this.held) if (a.at < since) this.held.delete(run);
    for (const run of [...this.held.keys()].slice(0, Math.max(0, this.held.size - MAX_RUNS))) this.held.delete(run);
    if (!this.path || !this.loaded) return;
    try { writeJsonAtomic(this.path, Object.fromEntries(this.held)); }
    catch (e: any) { log?.(`Where answers go wasn't saved, so a restart would lose it: ${e?.message ?? e}`); }
  }
  get(run: string): Awaited | undefined { this.load(); const a = this.held.get(run); return a && a.at >= Date.now() - KEEP_RUN_MS ? a : undefined; }
  all(): [string, Awaited][] { this.load(); return [...this.held].filter(([run]) => this.get(run)); }
  set(run: string, a: Awaited, log?: (line: string) => void) { this.load(); this.held.set(run, a); this.save(log); }
  delete(run: string, log?: (line: string) => void) { this.load(); if (!this.loaded) this.gone.add(run); if (this.held.delete(run)) this.save(log); }
  // The app was turned off: nothing is owed there any more.
  drop(provider: string, log?: (line: string) => void) {
    this.load();
    const its = [...this.held].filter(([, a]) => a.provider === provider);
    for (const [run] of its) { this.held.delete(run); if (!this.loaded) this.gone.add(run); }
    if (its.length) this.save(log);
  }
  // A later run took this one up: the answer is that run's to give, in the same place (unless it was
  // asked for from a chat thread itself, and has a place already).
  move(run: string, to: string, log?: (line: string) => void) {
    const a = this.get(run);
    if (!a || run === to) return;
    this.held.delete(run);
    if (!this.loaded) this.gone.add(run);
    const { tries: _tries, told: _told, ...rest } = a;
    if (!this.held.has(to)) this.held.set(to, rest);
    this.save(log);
  }
}

// Kept in the camp, so a thread is still its conversation after the outpost restarts. Holds ids only, nothing anyone wrote.
export const GATEWAY_PATH = campFile("gateway.json");
export const GATEWAY_RUNS_PATH = campFile("gateway-runs.json");
const MAX_THREADS = 5000;
export function fileStore(path = GATEWAY_PATH, runsPath = GATEWAY_RUNS_PATH): ThreadStore {
  let all: Record<string, string> | null = null;
  const load = (): Record<string, string> => {
    if (!all) {
      const raw = readJsonFile<Record<string, string>>(path, {}); // (one that can't be opened throws, and is read again next time)
      all = raw && typeof raw === "object" && !Array.isArray(raw) ? raw as Record<string, string> : {};
    }
    return all;
  };
  return {
    runs: new AwaitedRuns(runsPath),
    get: (k) => { const v = load()[k]; return typeof v === "string" ? v : undefined; },
    threadsOf: (c) => Object.entries(load()).flatMap(([k, v]) => (v === c ? [k] : [])),
    set: (k, v) => {
      const a = load();
      delete a[k]; a[k] = v; // newest last, so the oldest go first when it's full
      const keys = Object.keys(a);
      for (const old of keys.slice(0, Math.max(0, keys.length - MAX_THREADS))) delete a[old];
      writeJsonAtomic(path, a);
    },
  };
}

export type GatewayOptions = {
  provider: string;                 // "slack": keys threads, and marks conversations
  label: string;                    // "Slack": as people read it
  host: Host;
  rules: () => Rules;
  post: (place: Place, text: string) => Promise<void>;
  limit: number;                    // the most characters one message may have
  format?: (markdown: string) => string; // the app's own markup
  store?: ThreadStore;
  retryMs?: readonly number[];      // how long after each refusal a post is tried again (tests shorten it)
  log?: (line: string) => void;     // what went wrong, without anything anyone wrote
};

export const approvalNote = (label: string) => `This is waiting for an approval in the outpost. Open the conversation there to approve it or not; approvals can't be given from ${label}.`;
export const questionNote = () => "This is waiting for your answer to a question in the outpost. Open the conversation there to answer it.";
export const leftNote = () => "The outpost restarted while this was being worked on, and it's waiting to be resumed there. The answer comes here once it has been.";
export const confidentialNote = (label: string) => `This conversation is in a project marked confidential, so its answers aren't posted to ${label}. Read it in the outpost.`;
export const trimNote = (label: string) => `(Trimmed for ${label}: the whole answer is in the outpost.)`;
const PREFIX_NOTE = (label: string) => `In ${label}, start a command with ! (as in !help): ${label} keeps messages that start with / for its own commands.`;

// The text cut to fit in limit characters with the note on the end, at a line or a word where it can.
export function trimTo(text: string, limit: number, note: string): { text: string; trimmed: boolean } {
  if (text.length <= limit) return { text, trimmed: false };
  const room = Math.max(0, limit - note.length - 8); // the note, a closing fence and the gaps
  let cut = text.slice(0, room);
  const line = cut.lastIndexOf("\n"), space = cut.lastIndexOf(" ");
  if (line > room * 0.7) cut = cut.slice(0, line);
  else if (space > room * 0.7) cut = cut.slice(0, space);
  cut = cut.trimEnd();
  if ((cut.match(/```/g) ?? []).length % 2) cut += "\n```"; // cut inside a code block: close it
  return { text: `${cut}\n\n${note}`, trimmed: true };
}

const SEEN_MAX = 2000;
// An answer the app refuses is tried again after each of these waits, then left until the app next
// connects, which begins them again; one refused on this many connections is given up on. (So an app
// that can't be reached for hours costs nobody an answer.)
const RETRY_MS = [30_000, 2 * 60_000, 10 * 60_000, 30 * 60_000];
const MAX_TRIES = 5;

export class Gateway {
  private seen = new Set<string>();
  private lanes = new Map<string, Promise<void>>();          // one message at a time per thread
  private asks = new Set<string>();                          // approvals and questions the thread has been told of
  private off: () => void;
  readonly store: ThreadStore;

  constructor(private o: GatewayOptions) {
    this.store = o.store ?? memoryStore();
    this.off = o.host.onEvent((e) => this.onEvent(e));
  }
  // (The runs still to be answered stay in the store: the next gateway made with it has them.)
  stop() { this.stopped = true; this.off(); for (const r of this.retries.values()) clearTimeout(r.timer); this.retries.clear(); }
  private stopped = false;
  private retries = new Map<string, { n: number; timer: ReturnType<typeof setTimeout> }>(); // by run

  // Something about this run was refused: `go` tries it again. n: how many of these there have been since it was last tried afresh.
  private later(run: string, n: number, go: (n: number) => void) {
    const wait = (this.o.retryMs ?? RETRY_MS)[n];
    clearTimeout(this.retries.get(run)?.timer);
    this.retries.delete(run);
    if (this.stopped || wait === undefined) return;
    const timer = setTimeout(() => { this.retries.delete(run); go(n + 1); }, wait);
    timer.unref();
    this.retries.set(run, { n, timer });
  }

  private key = (m: Pick<Inbound, "channel" | "thread">) => `${this.o.provider}:${m.channel}:${m.thread}`;

  allowed(m: Pick<Inbound, "sender" | "channel" | "direct">): boolean {
    const r = this.o.rules();
    if (!r.users.includes(m.sender)) return false;
    return m.direct || (!!r.channel && m.channel === r.channel);
  }

  // A message from the app. Resolves when it's been dealt with (a request: once it's been sent, not answered).
  receive(m: Inbound): Promise<void> {
    if (this.seen.has(m.id)) return Promise.resolve();
    this.seen.add(m.id);
    if (this.seen.size > SEEN_MAX) this.seen.delete(this.seen.values().next().value!);
    if (!this.allowed(m)) return Promise.resolve();
    const key = this.key(m);
    const before = this.lanes.get(key) ?? Promise.resolve();
    const next = before.then(() => this.handle(m, key)).catch((e) => this.o.log?.(`${this.o.label} message not handled: ${e?.message ?? e}`));
    this.lanes.set(key, next);
    void next.finally(() => { if (this.lanes.get(key) === next) this.lanes.delete(key); });
    return next;
  }

  private async handle(m: Inbound, key: string) {
    const place: Place = { channel: m.channel, thread: m.thread };
    const conversation = this.store.get(key);
    if (!m.direct && !m.addressed && !conversation) return; // chatter in the channel: only a mention, or a thread it's in, is for it
    const text = m.text.trim().replace(/^!(?=[A-Za-z])/, "/");
    if (!text) return;
    const ctx: CommandCtx = {
      conversation, confidential: !!conversation && this.o.host.confidential(conversation),
      lastRun: conversation ? this.o.host.latestRun(conversation) : undefined,
      request: (said, other) => this.request(said, key, m, other ?? conversation),
    };
    const done = await dispatch(text, "gateway", this.o.host.handlers, { busy: !!conversation && this.o.host.busy(conversation), fill: this.o.host.fill, ctx });
    if (done.ran === "refused") return void await this.say(place, done.message.replace(/(^|[\s(])\/(?=[a-z])/g, "$1!")); // as it's typed here
    if (done.ran === "command") {
      const said = await done.result;
      if (typeof said === "string" && said) await this.say(place, done.name === "help" ? `${said}\n\n${PREFIX_NOTE(this.o.label)}` : said);
      return;
    }
    await this.request(text, key, m, conversation);
  }

  // A request in the thread's conversation (or a new one).
  private async request(text: string, key: string, m: Inbound, conversation?: string) {
    const place: Place = { channel: m.channel, thread: m.thread };
    const replyTo = conversation ? this.o.host.latestRun(conversation) : undefined;
    let sent: { id: string; thread: string };
    try {
      sent = await this.o.host.send({ text, ...(replyTo ? { replyTo } : {}), ...(!replyTo && this.o.rules().project ? { project: this.o.rules().project } : {}) });
    } catch (e: any) {
      return void await this.say(place, `That wasn't sent: ${e?.message ?? "the outpost refused it."}`);
    }
    // (Before anything that could fail: whatever becomes of the rest, the answer has somewhere to go.)
    this.store.runs.set(sent.id, { provider: this.o.provider, place, sender: m.sender, direct: m.direct, conversation: sent.thread, at: Date.now() }, this.o.log);
    if (this.store.get(key) !== sent.thread) {
      this.store.set(key, sent.thread);
      this.o.host.mark(sent.thread, this.o.provider);
    }
    this.settle(sent.id); // (a quick one may have ended before its place was known)
  }

  private onEvent(e: CampEvent) {
    if (e.type === "ask") {
      const w = e.expeditionId ? this.awaited(e.expeditionId) : undefined;
      if (!w || this.asks.has(e.id)) return;
      this.asks.add(e.id);
      if (this.asks.size > SEEN_MAX) this.asks.delete(this.asks.values().next().value!);
      if (this.mayHear(w)) void this.say(w.place, e.kind === "question" ? questionNote() : approvalNote(this.o.label));
    } else if (e.type === "carried_on") {
      if (this.awaited(e.id)) this.store.runs.move(e.id, e.by, this.o.log);
    } else if (e.type === "expedition_end") {
      void this.answer(e.id, e.text, e.status);
    }
  }

  // A run of this app's whose answer is still to be posted.
  private awaited(run: string): Awaited | undefined {
    const w = this.store.runs.get(run);
    return w?.provider === this.o.provider ? w : undefined;
  }
  private mayHear = (w: Awaited) => this.allowed({ sender: w.sender, channel: w.place.channel, direct: w.direct });

  // The app is connected: post what ended while it wasn't, or while the outpost was down.
  catchUp() {
    for (const [run] of this.store.runs.all()) this.settle(run);
  }
  // Post this run's answer if the records have one, or hand its place to the run that took it up.
  private settle(run: string) {
    const been = new Set<string>();
    while (!this.stopped && this.awaited(run) && !been.has(run)) {
      been.add(run);
      let end: Outcome | undefined;
      try { end = this.o.host.outcome(run); }
      catch (e: any) { this.o.log?.(`${this.o.label}: how a request ended couldn't be read: ${e?.message ?? e}`); return; }
      if (!end) return;
      if ("by" in end) { this.store.runs.move(run, end.by, this.o.log); run = end.by; continue; }
      if ("left" in end) return void this.tellLeft(run);
      void this.answer(run, end.text, end.status);
      return;
    }
  }
  // It was cut off and nobody has picked it up: said once, so the thread isn't left wondering.
  private async tellLeft(run: string, n = 0) {
    const w = this.awaited(run);
    if (!w || w.told) return;
    this.store.runs.set(run, { ...w, told: true }, this.o.log);
    if (!this.mayHear(w) || await this.say(w.place, leftNote())) return;
    const now = this.awaited(run);
    if (!now) return; // picked up since: its answer is what's to come
    const { told: _told, ...rest } = now;
    this.store.runs.set(run, rest, this.o.log);
    this.later(run, n, (m) => void this.tellLeft(run, m));
  }

  // A run's answer, in its thread. Its place is let go of once it's posted: if that's refused, it's
  // tried again. n: how many times it has been since it ended, or since the app last connected.
  private async answer(run: string, text: string, status: string, n = 0) {
    const w = this.awaited(run), { runs } = this.store;
    if (!w) return;
    if (runs.answered.has(run)) return; // on its way already: whoever posts it lets go of the place
    if (!this.mayHear(w)) return runs.delete(run, this.o.log); // no longer on the list, or no longer its channel
    runs.answered.add(run);
    if (runs.answered.size > SEEN_MAX) runs.answered.delete(runs.answered.values().next().value!);
    const ended = status === "done" ? "" : `(It didn't finish: ${status.replace(/_/g, " ")}.)\n\n`;
    const posted = this.o.host.confidential(w.conversation)
      ? await this.say(w.place, confidentialNote(this.o.label), true)
      : await this.say(w.place, `${ended}${text.trim() || "(No answer was given.)"}`);
    const tries = (w.tries ?? 0) + (n ? 0 : 1);
    if (posted || tries >= MAX_TRIES) {
      clearTimeout(this.retries.get(run)?.timer);
      this.retries.delete(run);
      return runs.delete(run, this.o.log);
    }
    runs.answered.delete(run);
    if (!this.awaited(run)) return; // the app was turned off meanwhile
    if (!n) runs.set(run, { ...w, tries }, this.o.log);
    this.later(run, n, (m) => void this.answer(run, text, status, m));
  }

  // Post into the thread: in the app's markup, within its limit. plain: one of the gateway's own notes, as it is.
  private async say(place: Place, text: string, plain = false): Promise<boolean> {
    const shown = plain || !this.o.format ? text : this.o.format(text);
    const { text: fits } = trimTo(shown, this.o.limit, trimNote(this.o.label));
    try { await this.o.post(place, fits); return true; }
    catch (e: any) { this.o.log?.(`${this.o.label} reply not posted: ${e?.message ?? e}`); return false; }
  }
}
