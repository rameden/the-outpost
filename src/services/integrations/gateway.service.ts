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
  handlers: GatewayHandlers;
  fill?: (text: string) => string;             // the theme pack's words
};

// Which conversation each thread is, kept between starts.
export type ThreadStore = {
  get(key: string): string | undefined;
  set(key: string, conversation: string): void;
};
export function memoryStore(): ThreadStore & { all: Map<string, string> } {
  const all = new Map<string, string>();
  return { all, get: (k) => all.get(k), set: (k, v) => void all.set(k, v) };
}

// Kept in the camp, so a thread is still its conversation after the outpost restarts. Holds ids only, nothing anyone wrote.
export const GATEWAY_PATH = campFile("gateway.json");
const MAX_THREADS = 5000;
export function fileStore(path = GATEWAY_PATH): ThreadStore {
  let all: Record<string, string> | null = null;
  const load = (): Record<string, string> => {
    if (!all) {
      const raw = readJsonFile<Record<string, string>>(path, {}); // (one that can't be opened throws, and is read again next time)
      all = raw && typeof raw === "object" && !Array.isArray(raw) ? raw as Record<string, string> : {};
    }
    return all;
  };
  return {
    get: (k) => { const v = load()[k]; return typeof v === "string" ? v : undefined; },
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
  log?: (line: string) => void;     // what went wrong, without anything anyone wrote
};

export const approvalNote = (label: string) => `This is waiting for an approval in the outpost. Open the conversation there to approve it or not; approvals can't be given from ${label}.`;
export const questionNote = () => "This is waiting for your answer to a question in the outpost. Open the conversation there to answer it.";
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

export class Gateway {
  private seen = new Set<string>();
  private lanes = new Map<string, Promise<void>>();          // one message at a time per thread
  private watching = new Map<string, { place: Place; conversation: string; told: Set<string> }>(); // run → where its answer goes
  private off: () => void;
  readonly store: ThreadStore;

  constructor(private o: GatewayOptions) {
    this.store = o.store ?? memoryStore();
    this.off = o.host.onEvent((e) => this.onEvent(e));
  }
  stop() { this.off(); this.watching.clear(); }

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
      request: (said, other) => this.request(said, key, place, other ?? conversation),
    };
    const done = await dispatch(text, "gateway", this.o.host.handlers, { busy: !!conversation && this.o.host.busy(conversation), fill: this.o.host.fill, ctx });
    if (done.ran === "refused") return this.say(place, done.message.replace(/(^|[\s(])\/(?=[a-z])/g, "$1!")); // as it's typed here
    if (done.ran === "command") {
      const said = await done.result;
      if (typeof said === "string" && said) await this.say(place, done.name === "help" ? `${said}\n\n${PREFIX_NOTE(this.o.label)}` : said);
      return;
    }
    await this.request(text, key, place, conversation);
  }

  // A request in the thread's conversation (or a new one).
  private async request(text: string, key: string, place: Place, conversation?: string) {
    const replyTo = conversation ? this.o.host.latestRun(conversation) : undefined;
    let sent: { id: string; thread: string };
    try {
      sent = await this.o.host.send({ text, ...(replyTo ? { replyTo } : {}), ...(!replyTo && this.o.rules().project ? { project: this.o.rules().project } : {}) });
    } catch (e: any) {
      return this.say(place, `That wasn't sent: ${e?.message ?? "the outpost refused it."}`);
    }
    if (this.store.get(key) !== sent.thread) {
      this.store.set(key, sent.thread);
      this.o.host.mark(sent.thread, this.o.provider);
    }
    this.watching.set(sent.id, { place, conversation: sent.thread, told: new Set() });
  }

  private onEvent(e: CampEvent) {
    if (e.type === "ask") {
      const w = e.expeditionId ? this.watching.get(e.expeditionId) : undefined;
      if (!w || w.told.has(e.id)) return;
      w.told.add(e.id);
      void this.say(w.place, e.kind === "question" ? questionNote() : approvalNote(this.o.label));
    } else if (e.type === "expedition_end") {
      const w = this.watching.get(e.id);
      if (!w) return;
      this.watching.delete(e.id);
      void this.answer(w, e.text, e.status);
    }
  }

  private async answer(w: { place: Place; conversation: string }, text: string, status: string) {
    if (this.o.host.confidential(w.conversation)) return this.say(w.place, confidentialNote(this.o.label), true);
    const ended = status === "done" ? "" : `(It didn't finish: ${status.replace(/_/g, " ")}.)\n\n`;
    return this.say(w.place, `${ended}${text.trim() || "(No answer was given.)"}`);
  }

  // Post into the thread: in the app's markup, within its limit. plain: one of the gateway's own notes, as it is.
  private async say(place: Place, text: string, plain = false) {
    const shown = plain || !this.o.format ? text : this.o.format(text);
    const { text: fits } = trimTo(shown, this.o.limit, trimNote(this.o.label));
    try { await this.o.post(place, fits); }
    catch (e: any) { this.o.log?.(`${this.o.label} reply not posted: ${e?.message ?? e}`); }
  }
}
