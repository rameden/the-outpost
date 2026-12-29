// Slack: talking to the outpost from Slack, through the chat gateway (gateway.service.ts). Off unless you
// turn it on in Settings → Connectors.
//
// How it connects: Socket Mode. The outpost opens a WebSocket out to Slack with the app-level
// token (xapp-…), so nothing has to reach this machine from outside and nothing new listens on
// your network. Answers go back through Slack's Web API (chat.postMessage) with the bot token (xoxb-…).
//
// Who it listens to: only the Slack user ids you list, in a direct message with the app, or in the
// one channel you name (where a message has to mention the app to start a conversation; after
// that, the thread is the conversation). Anyone else is ignored, without a reply.
//
// Safety:
//  - The tokens are kept in the secret store (src/services/outposts/secrets.service.ts: the
//    keychain, where there is one), in this outpost's own item; who may talk to it, the channel
//    and whether it's on are in camp/slack.json. (A file written before that has the tokens in it:
//    they're moved to the store the first time it's read, secretgroup.service.ts.) No agent can
//    read that file, by file tool or sandboxed shell; the tokens are never logged (the redactor
//    knows them), never put in a prompt, and never sent back to the page once saved.
//  - Turning it on, a new token, or someone added to the list can only be done from a browser on
//    this machine. Turning it off, or taking someone off, can be done from anywhere you're signed in.
//  - What's posted to Slack leaves this machine. A conversation filed under a confidential project
//    never has its content posted: the thread gets a note to read it in the outpost.
//  - Approvals can't be given from Slack. A run that stops for one says so in the thread.
//
// Each event is acknowledged once, as it arrives; Slack sends one again if it isn't sure, and the
// repeat is dropped. A dropped socket is opened again, waiting longer each time (up to a minute).

import { existsSync, mkdirSync, readFileSync, rmSync } from "node:fs";
import { dirname } from "node:path";
import { writeJsonAtomic } from "../../utils/atomic.js";
import { escapeMarkup as esc } from "../../utils/text.js";
import { emit } from "../run/events.service.js";
import { secretBackend, secretPlace } from "../outposts/secrets.service.js";
import { secretGroup } from "./secretgroup.service.js";
import { Gateway, fileStore, placeOf, type Host, type Inbound, type Place, type Rules, type ThreadStore } from "./gateway.service.js";
import { campFile } from "../../config/paths.js";
import { retryAfterMs } from "../../utils/retryafter.js";

export const SLACK_PATH = campFile("slack.json");
export const SLACK_LIMIT = 3900; // Slack shows up to about 4,000 characters of a message well
const API = "https://slack.com/api/";

// ---------- Settings ----------
// camp/slack.json. (appToken, botToken: only in a file written before the tokens went to the
// secret store; saved() moves them there.)
type Saved = { appToken?: string; botToken?: string; users?: string[]; channel?: string; project?: string; on?: boolean };
export type SlackState = "off" | "connecting" | "connected" | "error";
// What the page is told: never a token, only whether one is kept.
// problem: what's wrong with where the tokens are kept, in plain words (they couldn't be moved out
// of camp/slack.json, or out of the store when Slack was unlinked).
export type SlackStatus = {
  on: boolean; appToken: boolean; botToken: boolean; users: string[]; channel: string; project: string;
  state: SlackState; error: string | null; team: string | null; bot: string | null; problem?: string;
};
export class SlackSetupError extends Error { constructor(message: string, readonly status = 400) { super(message); } }

// The tokens, in the secret store under these names.
const TOKENS = secretGroup("Slack", SLACK_PATH, [
  { field: "appToken", secret: "slack-app-token", says: "app-level token" },
  { field: "botToken", secret: "slack-bot-token", says: "bot token" },
]);
export const forgetSlackTriesForTests = () => TOKENS.forgetTriesForTests();

// camp/slack.json as it is.
function record(): Saved | null {
  if (!existsSync(SLACK_PATH)) return null;
  try {
    const s = JSON.parse(readFileSync(SLACK_PATH, "utf8"));
    return s && typeof s === "object" ? s as Saved : null;
  } catch { return null; }
}
// The settings with the tokens, wherever they're kept, and what's wrong with them if anything is.
function saved(): Saved & { problem?: string } {
  const r = record();
  if (!r) return {};
  const { values, problem } = TOKENS.read(r as Record<string, unknown>);
  const { appToken: _a, botToken: _b, ...settings } = r;
  return { ...settings, ...values, ...(problem ? { problem } : {}) };
}
function keep(s: Saved) {
  mkdirSync(dirname(SLACK_PATH), { recursive: true });
  writeJsonAtomic(SLACK_PATH, s, { mode: 0o600 }); // a new file each time, so the mode always holds
}

const APP_TOKEN = /^xapp-[A-Za-z0-9-]{10,}$/;
const BOT_TOKEN = /^xoxb-[A-Za-z0-9-]{10,}$/;
const USER_ID = /^[UW](?=[A-Z]*\d)[A-Z0-9]{6,20}$/;    // as U0123ABCD: always a digit in it
const CHANNEL_ID = /^[CG](?=[A-Z]*\d)[A-Z0-9]{6,20}$/; // as C0123ABCD (so "general" isn't taken for one)
const MAX_USERS = 50;

const ready = (s: Saved) => !!(s.on && s.appToken && s.botToken && s.users?.length);

export function slackStatus(): SlackStatus {
  const s = saved();
  // Turned on, but the tokens can't be had: that's what's wrong with the connection.
  const lost = s.on && !(s.appToken && s.botToken)
    ? s.problem ?? `Slack is turned on, but its tokens aren't in ${secretPlace()} any more. (They're kept for this folder on this machine, so they don't follow a folder that's moved or copied.) Save both tokens again.`
    : null;
  const problem = lost ? undefined : s.problem ?? TOKENS.leftover();
  return {
    on: !!s.on, appToken: !!s.appToken, botToken: !!s.botToken, users: s.users ?? [], channel: s.channel ?? "", project: s.project ?? "",
    state: lost ? "error" : ready(s) ? live.state : "off", error: lost ?? (ready(s) ? live.error : null), team: live.team, bot: live.bot,
    ...(problem ? { problem } : {}),
  };
}

const idList = (raw: unknown): string[] =>
  [...new Set((Array.isArray(raw) ? raw.map(String) : String(raw ?? "").split(/[\s,]+/)).map((x) => x.trim().toUpperCase()).filter(Boolean))];

// { appToken?, botToken?, users?, channel?, project?, on? } (a token left empty keeps the saved one), or { disconnect: true }.
// here: the request came from a browser on this machine (only there can it be opened to more people).
export function saveSlack(body: Record<string, unknown>, opts: { here: boolean }): SlackStatus {
  if (body.disconnect === true) {
    rmSync(SLACK_PATH, { force: true });
    store?.runs.drop("slack");
    const left = TOKENS.forget();
    if (left) console.warn(left);
    applySlack();
    return slackStatus();
  }
  const { problem: _problem, ...was } = saved();
  const next: Saved = { ...was };
  const appToken = String(body.appToken ?? "").trim(), botToken = String(body.botToken ?? "").trim();
  if (appToken) {
    if (!APP_TOKEN.test(appToken)) throw new SlackSetupError("The app-level token starts with xapp-. Make one under Basic Information → App-Level Tokens, with the connections:write scope.");
    next.appToken = appToken;
  }
  if (botToken) {
    if (!BOT_TOKEN.test(botToken)) throw new SlackSetupError("The bot token starts with xoxb-. It's under OAuth & Permissions once the app is installed to your workspace.");
    next.botToken = botToken;
  }
  if ("users" in body) {
    const users = idList(body.users);
    const bad = users.find((u) => !USER_ID.test(u));
    if (bad) throw new SlackSetupError(`"${bad}" isn't a Slack member ID. In Slack, open someone's profile, then ⋮ → Copy member ID: it starts with U.`);
    if (users.length > MAX_USERS) throw new SlackSetupError(`At most ${MAX_USERS} people.`);
    next.users = users;
  }
  if ("channel" in body) {
    const channel = String(body.channel ?? "").trim().toUpperCase();
    if (channel && !CHANNEL_ID.test(channel)) throw new SlackSetupError("That isn't a Slack channel ID. In Slack, open the channel's details: the ID is at the bottom and starts with C.");
    if (channel) next.channel = channel; else delete next.channel;
  }
  if ("project" in body) {
    const project = String(body.project ?? "").trim();
    if (project && project !== "general") next.project = project; else delete next.project;
  }
  if (typeof body.on === "boolean") next.on = body.on;
  if (next.on && !(next.appToken && next.botToken)) throw new SlackSetupError("Save both tokens before turning it on.");
  if (next.on && !next.users?.length) throw new SlackSetupError("List at least one person who may talk to it.");
  // Anything that lets more in: only from this machine.
  const widens = (!!next.on && !was.on) || !!appToken || !!botToken
    || (next.users ?? []).some((u) => !(was.users ?? []).includes(u))
    || (!!next.channel && next.channel !== was.channel);
  if (widens && !opts.here) throw new SlackSetupError("Slack is turned on, given a token, or opened to someone new only on the outpost's own machine: open Settings in a browser there. From here you can turn it off or take people off the list.", 403);
  // A token you gave goes to the secret store, read back, before anything is written; the file
  // keeps the rest (and a token from before that hasn't been moved out of it yet, if you didn't
  // give a new one).
  const typed: Record<string, string> = { ...(appToken ? { appToken } : {}), ...(botToken ? { botToken } : {}) };
  const kept = TOKENS.keep(typed);
  if (!kept.ok) {
    throw new SlackSetupError(`${kept.why}. Nothing was changed.`
      + (secretBackend() === "file" ? "" : " (To keep it in a file only you can read instead, start the outpost with OUTPOST_SECRETS=file.)"));
  }
  const { appToken: _a, botToken: _b, ...settings } = next;
  const onDisk = record() ?? {}, out: Saved = { ...settings };
  for (const k of ["appToken", "botToken"] as const) if (onDisk[k] && !typed[k]) out[k] = onDisk[k];
  try { keep(out); } catch (e) { kept.undo(); throw e; }
  // Turned off, what's still owed in a thread is let go of: turning it on again days later shouldn't
  // post old answers there. They're in the outpost all the same.
  if (was.on && !next.on) store?.runs.drop("slack");
  applySlack();
  return slackStatus();
}

// ---------- Slack's markup ----------
// Markdown as Slack shows it: & < > escaped, **bold** as *bold*, [text](url) as <url|text>,
// headings as bold lines, bullets as •. Code is left as it is (escaped only).
export function toMrkdwn(md: string): string {
  return md.split(/(```[\s\S]*?(?:```|$))/g).map((part, i) => (i % 2 ? esc(part).replace(/^```[\w+#.-]*\n/, "```\n") : prose(part))).join("");
}
function prose(s: string): string {
  return s.split(/(`[^`\n]+`)/g).map((p, i) => (i % 2 ? esc(p) : esc(p)
    .replace(/^#{1,6}\s+(.+?)\s*#*$/gm, (_, t: string) => `*${t.replace(/\*\*/g, "")}*`)
    .replace(/\[([^\]\n]+)\]\((https?:\/\/[^)\s]+)\)/g, "<$2|$1>")
    .replace(/\*\*(.+?)\*\*/g, "*$1*")
    .replace(/__(.+?)__/g, "*$1*")
    .replace(/~~(.+?)~~/g, "~$1~")
    .replace(/^(\s*)[-*]\s+/gm, "$1• "))).join("");
}

// ---------- The connection ----------
export type SocketLike = {
  send(data: string): void;
  close(): void;
  addEventListener(type: "open" | "message" | "close" | "error", fn: (ev: any) => void): void;
};
// What it talks to Slack with. Mission control gives Node's own; tests give a fake Slack.
export type SlackDeps = {
  fetch: typeof fetch;
  WebSocket: new (url: string) => SocketLike;
  sleep?: (ms: number, stop: AbortSignal) => Promise<void>;
};
export type SlackTokens = { appToken: string; botToken: string };
type Me = { user: string; bot: string | null; team: string | null; name: string | null };
const AUTH_ERRORS = new Set(["invalid_auth", "not_authed", "account_inactive", "token_revoked", "token_expired", "not_allowed_token_type", "missing_scope"]);
export class SlackApiError extends Error {
  which?: "app" | "bot"; // which token it was
  constructor(readonly code: string, readonly method: string) { super(`Slack said ${code} to ${method}`); }
}

const sleepFor = (ms: number, stop: AbortSignal) => new Promise<void>((ok) => {
  if (stop.aborted) return ok();
  const t = setTimeout(ok, ms);
  stop.addEventListener("abort", () => { clearTimeout(t); ok(); }, { once: true });
});

export const BACKOFF_START = 1000, BACKOFF_MAX = 60_000;
const SEEN_MAX = 2000;

export class SlackSocket {
  private stop = new AbortController();
  private me: Me | null = null;
  private seenEvents = new Set<string>();
  private acked = new Set<string>();
  private socket: SocketLike | null = null;
  state: SlackState = "connecting";
  error: string | null = null;
  connects = 0; // how many sockets it has opened (for tests)

  constructor(private o: {
    tokens: SlackTokens; deps: SlackDeps;
    onMessage: (m: Inbound) => void;
    onState?: (s: { state: SlackState; error: string | null; team: string | null; bot: string | null }) => void;
  }) {}

  start() { void this.run(); return this; }
  close() { this.stop.abort(); try { this.socket?.close(); } catch { /* already closed */ } }

  private set(state: SlackState, error: string | null = null) {
    this.state = state; this.error = error;
    this.o.onState?.({ state, error, team: this.me?.team ?? null, bot: this.me?.name ?? null });
  }
  private sleep(ms: number) { return (this.o.deps.sleep ?? sleepFor)(ms, this.stop.signal); }

  // A Web API method. Slack answers 200 with { ok: false, error } for most problems; 429 is "slow down".
  async call(method: string, token: string, body: Record<string, unknown> = {}): Promise<any> {
    for (let attempt = 0; ; attempt++) {
      const res = await this.o.deps.fetch(API + method, {
        method: "POST",
        headers: { authorization: `Bearer ${token}`, "content-type": "application/json; charset=utf-8" },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(15_000),
      });
      if (res.status === 429 && attempt < 2) { await this.sleep(Math.min(30_000, retryAfterMs(res.headers.get("retry-after")) || 1000)); continue; }
      const data: any = await res.json().catch(() => ({}));
      if (!data?.ok) throw new SlackApiError(String(data?.error ?? `http_${res.status}`), method);
      return data;
    }
  }

  post(place: Place, text: string) {
    return this.call("chat.postMessage", this.o.tokens.botToken, { channel: place.channel, thread_ts: place.thread, text, unfurl_links: false, unfurl_media: false });
  }

  private async run() {
    let wait = BACKOFF_START;
    while (!this.stop.signal.aborted) {
      this.set("connecting", this.error);
      let ended: { hello: boolean; asked: boolean } = { hello: false, asked: false };
      try {
        if (!this.me) {
          const a = await this.call("auth.test", this.o.tokens.botToken).catch((e) => { throw Object.assign(e, { which: "bot" }); });
          this.me = { user: String(a.user_id ?? ""), bot: a.bot_id ? String(a.bot_id) : null, team: a.team ? String(a.team) : null, name: a.user ? String(a.user) : null };
        }
        const open = await this.call("apps.connections.open", this.o.tokens.appToken).catch((e) => { throw Object.assign(e, { which: "app" }); });
        if (this.stop.signal.aborted) break;
        ended = await this.session(String(open.url));
      } catch (e: any) {
        if (this.stop.signal.aborted) break;
        if (e instanceof SlackApiError && AUTH_ERRORS.has(e.code)) {
          // A token Slack won't take won't start working by waiting: say so, and stop until it's changed.
          this.set("error", e.which === "app"
            ? `Slack didn't accept the app-level token (${e.code}). It needs the connections:write scope, and Socket Mode turned on.`
            : `Slack didn't accept the bot token (${e.code}). Reinstall the app to the workspace and paste the new one.`);
          return;
        }
        this.error = e instanceof SlackApiError ? `Slack said ${e.code}. Trying again.` : "Couldn't reach Slack. Trying again.";
      }
      if (this.stop.signal.aborted) break;
      if (ended.hello) { wait = BACKOFF_START; this.error = null; }
      if (ended.asked) continue; // Slack asked for a new socket (it refreshes them now and then): straight away
      await this.sleep(wait);
      wait = Math.min(wait * 2, BACKOFF_MAX);
    }
    this.set("off");
  }

  // One socket, until it closes. hello: it got as far as Slack's hello. asked: Slack asked it to reconnect.
  private session(url: string): Promise<{ hello: boolean; asked: boolean }> {
    return new Promise((done) => {
      let hello = false, asked = false, over = false;
      const onStop = () => { try { ws.close(); } catch { /* */ } finish(); };
      const finish = () => {
        if (over) return;
        over = true; this.socket = null;
        this.stop.signal.removeEventListener("abort", onStop);
        done({ hello, asked });
      };
      const ws = new this.o.deps.WebSocket(url);
      this.socket = ws;
      this.connects++;
      ws.addEventListener("message", (ev) => {
        let msg: any;
        try { msg = JSON.parse(typeof ev?.data === "string" ? ev.data : String(ev?.data)); } catch { return; }
        if (msg?.type === "hello") { hello = true; this.set("connected"); return; }
        if (msg?.type === "disconnect") { asked = true; try { ws.close(); } catch { /* closing anyway */ } return; }
        if (typeof msg?.envelope_id !== "string") return;
        // Acknowledged at once, and once: Slack waits about three seconds before sending it again.
        if (!this.acked.has(msg.envelope_id)) {
          remember(this.acked, msg.envelope_id);
          try { ws.send(JSON.stringify({ envelope_id: msg.envelope_id })); } catch { /* the socket went: Slack sends it again */ }
        }
        if (msg.type === "events_api") this.onEvent(msg.payload);
      });
      ws.addEventListener("close", finish);
      ws.addEventListener("error", () => { try { ws.close(); } catch { /* */ } finish(); });
      this.stop.signal.addEventListener("abort", onStop, { once: true });
    });
  }

  private onEvent(payload: any) {
    const id = typeof payload?.event_id === "string" ? payload.event_id : "";
    if (id) { if (this.seenEvents.has(id)) return; remember(this.seenEvents, id); }
    const m = this.me && toInbound(payload?.event, this.me.user);
    if (m) this.o.onMessage(m);
  }
}

function remember(set: Set<string>, id: string) {
  set.add(id);
  if (set.size > SEEN_MAX) set.delete(set.values().next().value!);
}

// A Slack event as the gateway's message, or null for what isn't one for it: its own messages,
// other bots', edits, deletions, joins.
export function toInbound(ev: any, self: string): Inbound | null {
  if (!ev || (ev.type !== "message" && ev.type !== "app_mention")) return null;
  if (ev.bot_id || ev.bot_profile) return null;
  if (ev.subtype && ev.subtype !== "thread_broadcast" && ev.subtype !== "file_share") return null;
  if (typeof ev.user !== "string" || !ev.user || ev.user === self) return null;
  if (typeof ev.channel !== "string" || typeof ev.ts !== "string") return null;
  const text = String(ev.text ?? "");
  const mention = `<@${self}>`;
  return {
    id: `${ev.channel}:${ev.ts}`, sender: ev.user, channel: ev.channel,
    direct: ev.channel_type === "im" || ev.channel.startsWith("D"),
    thread: typeof ev.thread_ts === "string" ? ev.thread_ts : ev.ts,
    addressed: ev.type === "app_mention" || (!!self && text.includes(mention)),
    text: self ? text.split(mention).join("").trim() : text.trim(),
  };
}

// ---------- Running it ----------
let host: Host | null = null;
let deps: SlackDeps | null = null;
let store: ThreadStore | null = null;
let current: { socket: SlackSocket; gateway: Gateway } | null = null;
let live: { state: SlackState; error: string | null; team: string | null; bot: string | null } = { state: "off", error: null, team: null, bot: null };

const rulesNow = (): Rules => { const s = saved(); return { users: s.users ?? [], ...(s.channel ? { channel: s.channel } : {}), ...(s.project ? { project: s.project } : {}) }; };

// Mission control calls this once it's listening. Starts it if it's on; applySlack() picks up changes.
export function startSlackGateway(h: Host, d: SlackDeps = { fetch, WebSocket: WebSocket as unknown as SlackDeps["WebSocket"] }, s: ThreadStore = fileStore()) {
  host = h; deps = d; store = s;
  applySlack();
}
// The Slack thread a conversation began in through the gateway, if it did: the last one set, when
// more than one is on record. Read from the gateway's own store (the file, when it isn't running).
export function slackPlaceOf(conversation: string): Place | undefined {
  const keys = (store ?? fileStore()).threadsOf(conversation).map(placeOf).filter((k) => k?.provider === "slack");
  return keys.at(-1)?.place;
}
export function stopSlackGateway() {
  current?.socket.close();
  current?.gateway.stop();
  current = null;
}
// After a change to the settings: stop what's running, and start again if it's on.
export function applySlack() {
  stopSlackGateway();
  const s = saved();
  if (!host || !deps || !ready(s)) {
    live = { state: "off", error: null, team: s.botToken ? live.team : null, bot: s.botToken ? live.bot : null };
    emit({ type: "changed", what: "connectors" });
    return;
  }
  const socket = new SlackSocket({
    tokens: { appToken: s.appToken!, botToken: s.botToken! }, deps,
    onMessage: (m) => void gateway.receive(m),
    onState: (st) => {
      if (current?.socket !== socket) return; // an older one, closing
      const changed = st.state !== live.state || st.error !== live.error;
      live = st;
      if (changed) emit({ type: "changed", what: "connectors" });
      if (st.state === "connected") gateway.catchUp(); // what ended while it wasn't
    },
  });
  const gateway = new Gateway({
    provider: "slack", label: "Slack", host, rules: rulesNow, limit: SLACK_LIMIT, format: toMrkdwn, store: store ?? undefined,
    post: async (place, text) => { await socket.post(place, text); },
    log: (line) => console.warn(line),
  });
  current = { socket, gateway };
  live = { ...live, state: "connecting", error: null };
  socket.start();
}
