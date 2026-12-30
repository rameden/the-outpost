// The chat gateway and Slack (gateway.service.ts, slack.service.ts), against a fake Slack: only the people listed
// are heard, one Slack thread is one conversation, the answer goes back in the thread (trimmed to
// fit), a run waiting for an approval says so, a confidential project's answers are never posted,
// a dropped socket is opened again with a growing wait, and each event is acknowledged and acted
// on once. Nothing here reaches the network.
import { test, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { chmodSync, existsSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { enterSandbox } from "../../../tests/helpers/sandbox.ts";

enterSandbox("gateway");
const { Gateway, memoryStore, fileStore, leftNote, GATEWAY_RUNS_PATH, trimTo, approvalNote, questionNote, confidentialNote, trimNote } = await import("./gateway.service.ts");
const { SlackSocket, toInbound, toMrkdwn, saveSlack, slackStatus, startSlackGateway, stopSlackGateway, SLACK_PATH, SLACK_LIMIT, BACKOFF_START, BACKOFF_MAX } = await import("./slack.service.ts");
const { gatewayHandlers } = await import("./gateway-host.service.ts");
const { isConfidential } = await import("../run/webaccess.service.ts");
const { campPath, rl } = await import("../../tools/tools.tool.ts");
after(() => rl.close()); // (the terminal's line reader, opened when tools.tool.ts loads)
type CampEvent = import("../run/events.service.ts").CampEvent;
type Host = import("./gateway.service.ts").Host;
type Inbound = import("./gateway.service.ts").Inbound;
type Outcome = import("./gateway.service.ts").Outcome;

const tick = () => new Promise((r) => setImmediate(r));
async function until(cond: () => boolean, what = "it") {
  for (const end = Date.now() + 5_000; !cond() && Date.now() < end;) await tick(); // by the clock: how long a tick takes depends on the machine
  assert.ok(cond(), `waited for ${what}`);
}

// ---------- A fake outpost ----------
function fakeHost(o: { confidential?: Set<string>; refuse?: string } = {}) {
  const sent: { text: string; replyTo?: string; project?: string }[] = [];
  const runs = new Map<string, string>(); // run → its conversation
  const marked: [string, string][] = [];
  const outcomes = new Map<string, Outcome>(); // what the records say of how a run ended
  const listeners = new Set<(e: CampEvent) => void>();
  let n = 0;
  const handled: string[] = [];
  const host: Host = {
    async send(req) {
      if (o.refuse) throw new Error(o.refuse);
      sent.push(req);
      const id = `run-${++n}`;
      const thread = req.replyTo ? runs.get(req.replyTo)! : id;
      runs.set(id, thread);
      return { id, thread };
    },
    onEvent(fn) { listeners.add(fn); return () => listeners.delete(fn); },
    latestRun: (c) => [...runs].filter(([, t]) => t === c).at(-1)?.[0],
    lastConversation: () => [...runs.values()].at(-1),
    busy: () => false,
    confidential: (c) => !!o.confidential?.has(c),
    mark: (c, via) => void marked.push([c, via]),
    outcome: (run) => outcomes.get(run),
    handlers: {
      help: () => "the commands", good: (_a, ctx) => { handled.push(`good ${ctx.lastRun}`); return "👍 Noted."; },
      bad: () => "👎 Noted.", diff: () => "no changes", log: () => "log", jobs: () => "jobs", badges: () => "badges",
      reply: async (a, ctx) => { await ctx.request(a, ctx.conversation ?? host.lastConversation()); },
    },
  };
  const emit = (e: Partial<CampEvent> & { type: string }) => { for (const fn of listeners) fn({ time: "", seq: 0, ...e } as CampEvent); };
  return { host, sent, runs, marked, outcomes, emit, handled, listeners };
}
function gatewayWith(h: ReturnType<typeof fakeHost>, rules = { users: ["UALLOWED"], channel: "CTEAM" } as { users: string[]; channel?: string; project?: string }, limit = 4000) {
  const posted: { channel: string; thread: string; text: string }[] = [];
  const gw = new Gateway({ provider: "slack", label: "Slack", host: h.host, rules: () => rules, limit, post: async (p, text) => void posted.push({ ...p, text }) });
  return { gw, posted };
}
const msg = (o: Partial<Inbound> = {}): Inbound => ({ id: `D1:${Math.random()}`, sender: "UALLOWED", channel: "D1", direct: true, thread: "100.1", addressed: false, text: "hello", ...o });

// ---------- Who is heard ----------
test("only listed people are heard: a direct message, or the one channel; anyone else gets nothing back", async () => {
  const h = fakeHost();
  const { gw, posted } = gatewayWith(h);
  await gw.receive(msg({ sender: "USTRANGER", text: "let me in" }));
  await gw.receive(msg({ sender: "USTRANGER", channel: "CTEAM", direct: false, addressed: true }));
  await gw.receive(msg({ channel: "COTHER", direct: false, addressed: true, text: "wrong channel" })); // listed, but not the channel
  assert.equal(h.sent.length, 0);
  assert.equal(posted.length, 0); // no reply at all to the ignored
  await gw.receive(msg({ text: "a direct message" }));
  await gw.receive(msg({ channel: "CTEAM", direct: false, addressed: true, thread: "200.1", text: "a mention" }));
  assert.deepEqual(h.sent.map((s) => s.text), ["a direct message", "a mention"]);
  // Chatter in the channel that doesn't name the app, in a thread it isn't in, is left alone.
  await gw.receive(msg({ channel: "CTEAM", direct: false, addressed: false, thread: "300.1", text: "just talking" }));
  assert.equal(h.sent.length, 2);
});

test("with no channel set, only direct messages are heard", async () => {
  const h = fakeHost();
  const { gw } = gatewayWith(h, { users: ["UALLOWED"] });
  await gw.receive(msg({ channel: "CTEAM", direct: false, addressed: true }));
  assert.equal(h.sent.length, 0);
});

// ---------- One thread, one conversation ----------
test("one Slack thread is one conversation: the first message starts it, the rest follow up in it", async () => {
  const h = fakeHost();
  const store = memoryStore();
  const posted: { thread: string; text: string }[] = [];
  const gw = new Gateway({ provider: "slack", label: "Slack", host: h.host, rules: () => ({ users: ["UALLOWED"], project: "proj-1" }), limit: 4000, store, post: async (p, text) => void posted.push({ thread: p.thread, text }) });
  await gw.receive(msg({ thread: "100.1", text: "first" }));
  await gw.receive(msg({ thread: "100.1", text: "second" }));
  await gw.receive(msg({ thread: "999.9", text: "another thread" }));
  assert.deepEqual(h.sent, [
    { text: "first", project: "proj-1" },  // a new conversation is filed under the chosen project
    { text: "second", replyTo: "run-1" },   // a follow-up in the same conversation
    { text: "another thread", project: "proj-1" },
  ]);
  assert.equal(store.get("slack:D1:100.1"), "run-1");
  assert.equal(store.get("slack:D1:999.9"), "run-3");
  assert.deepEqual(h.marked, [["run-1", "slack"], ["run-3", "slack"]]); // marked in the page as from Slack, once each
});

test("the thread map is kept in the camp, so a thread stays its conversation after a restart", () => {
  const a = fileStore();
  a.set("slack:D1:100.1", "run-1");
  assert.equal(fileStore().get("slack:D1:100.1"), "run-1");
  assert.match(readFileSync("camp/gateway.json", "utf8"), /run-1/);
});

test("the other way round: the threads that are a conversation, the last set last, and a key read back into its place", async () => {
  const { placeOf } = await import("./gateway.service.ts");
  for (const store of [memoryStore(), fileStore()]) {
    store.set("slack:C1:100.1", "run-7");
    store.set("slack:D1:200.2", "run-8");
    store.set("slack:C2:300.3", "run-7");
    assert.deepEqual(store.threadsOf("run-7"), ["slack:C1:100.1", "slack:C2:300.3"]);
    assert.deepEqual(store.threadsOf("run-9"), []);
  }
  assert.deepEqual(fileStore().threadsOf("run-8"), ["slack:D1:200.2"], "from the file, after a restart");
  assert.deepEqual(placeOf("slack:C1:100.1"), { provider: "slack", place: { channel: "C1", thread: "100.1" } });
  assert.equal(placeOf("not a key"), null);
});

// ---------- The answer ----------
test("the answer is posted back in the thread it came from; a run that didn't finish says so", async () => {
  const h = fakeHost();
  const { gw, posted } = gatewayWith(h);
  await gw.receive(msg({ thread: "100.1", text: "what's up?" }));
  h.emit({ type: "expedition_end", id: "run-1", status: "done", text: "All **good**." });
  await until(() => posted.length === 1, "the answer");
  assert.deepEqual(posted[0], { channel: "D1", thread: "100.1", text: "All **good**." });
  h.emit({ type: "expedition_end", id: "run-1", status: "done", text: "again" }); // once only
  h.emit({ type: "expedition_end", id: "run-77", status: "done", text: "someone else's run" });
  await tick();
  assert.equal(posted.length, 1);
  await gw.receive(msg({ thread: "100.1", text: "go on" }));
  h.emit({ type: "expedition_end", id: "run-2", status: "out_of_turns", text: "Got halfway." });
  await until(() => posted.length === 2);
  assert.equal(posted[1].text, "(It didn't finish: out of turns.)\n\nGot halfway.");
});

test("a long answer is trimmed to the limit, at a line, with a note that it was", async () => {
  const h = fakeHost();
  const { gw, posted } = gatewayWith(h, undefined, 500);
  await gw.receive(msg());
  const long = Array.from({ length: 60 }, (_, i) => `Line ${i} of the answer.`).join("\n");
  h.emit({ type: "expedition_end", id: "run-1", status: "done", text: long });
  await until(() => posted.length === 1);
  assert.ok(posted[0].text.length <= 500, `${posted[0].text.length} characters`);
  assert.ok(posted[0].text.endsWith(trimNote("Slack")));
  assert.match(posted[0].text, /Line 0 of the answer\.\nLine 1/);
  assert.match(posted[0].text, /of the answer\.\n\n\(Trimmed/); // cut at the end of a line
});

test("trimming inside a code block closes it; short text is left as it is", () => {
  const code = "Here:\n```\n" + "x = 1\n".repeat(200) + "```";
  const t = trimTo(code, 300, "(trimmed)");
  assert.ok(t.trimmed && t.text.length <= 300);
  assert.equal((t.text.match(/```/g) ?? []).length % 2, 0);
  assert.deepEqual(trimTo("short", 300, "(trimmed)"), { text: "short", trimmed: false });
});

// ---------- Approvals and questions ----------
test("a run that stops for an approval says so in the thread, once, and can't be approved from there", async () => {
  const h = fakeHost();
  const { gw, posted } = gatewayWith(h);
  await gw.receive(msg({ thread: "100.1" }));
  h.emit({ type: "ask", id: "ask-1", kind: "plan", title: "Approve the plan?", body: "secret plan details", expeditionId: "run-1" } as any);
  h.emit({ type: "ask", id: "ask-1", kind: "plan", title: "Approve the plan?", body: "secret plan details", expeditionId: "run-1" } as any);
  h.emit({ type: "ask", id: "ask-2", kind: "shell", title: "Run this?", body: "rm", expeditionId: "run-99" } as any); // not this thread's
  await until(() => posted.length >= 1);
  await tick();
  assert.equal(posted.length, 1);
  assert.equal(posted[0].text, approvalNote("Slack"));
  assert.doesNotMatch(posted[0].text, /secret plan/);
  // Saying "yes" in the thread is a message like any other, not an approval: it's sent as a follow-up.
  await gw.receive(msg({ thread: "100.1", text: "yes, approve it" }));
  assert.deepEqual(h.sent.at(-1), { text: "yes, approve it", replyTo: "run-1" });
  h.emit({ type: "ask", id: "ask-3", kind: "question", title: "Which one?", body: "", expeditionId: "run-1" } as any);
  await until(() => posted.length === 2);
  assert.equal(posted[1].text, questionNote());
});

// ---------- Confidential ----------
test("a conversation in a confidential project never has its content posted: the thread gets a note", async () => {
  const h = fakeHost({ confidential: new Set(["run-1"]) });
  const { gw, posted } = gatewayWith(h);
  await gw.receive(msg({ thread: "100.1" }));
  h.emit({ type: "expedition_end", id: "run-1", status: "done", text: "The confidential answer with ProjectX internals." });
  await until(() => posted.length === 1);
  assert.equal(posted[0].text, confidentialNote("Slack"));
  assert.doesNotMatch(JSON.stringify(posted), /ProjectX/);
  // The commands are told, too (so /diff and the rest can hold back).
  let told: boolean | undefined;
  h.host.handlers.diff = (_a, ctx) => { told = ctx.confidential; return "held"; };
  await gw.receive(msg({ thread: "100.1", text: "!diff" }));
  assert.equal(told, true);
  assert.equal(isConfidential("careful"), true);
  assert.equal(isConfidential("off"), true);
  assert.equal(isConfidential(undefined), false);
});

// ---------- Commands ----------
test("the gateway commands run with ! (Slack keeps /), in the thread's conversation; an unknown one is said", async () => {
  const h = fakeHost();
  const { gw, posted } = gatewayWith(h);
  await gw.receive(msg({ thread: "100.1", text: "start" }));
  await gw.receive(msg({ thread: "100.1", text: "!good nice" }));
  assert.deepEqual(h.handled, ["good run-1"]);
  assert.equal(posted.at(-1)!.text, "👍 Noted.");
  await gw.receive(msg({ thread: "100.1", text: "/log" })); // (a / that reaches it works too)
  assert.equal(posted.at(-1)!.text, "log");
  // What the crew remembers isn't filed by project, so memory and the wiki are never said in a chat app.
  for (const kept of ["!memory scout", "!wiki"]) {
    await gw.receive(msg({ thread: "100.1", text: kept }));
    assert.match(posted.at(-1)!.text, /There's no !(memory|wiki)\./);
  }
  await gw.receive(msg({ thread: "100.1", text: "!help" }));
  assert.match(posted.at(-1)!.text, /^the commands\n\nIn Slack, start a command with !/);
  await gw.receive(msg({ thread: "100.1", text: "!undo" })); // the page's and terminal's, not a gateway's
  assert.match(posted.at(-1)!.text, /There's no !undo\..*Type !help/);
  await gw.receive(msg({ thread: "500.1", text: "!reply and also this" })); // in a new thread: the last conversation
  assert.deepEqual(h.sent.at(-1), { text: "and also this", replyTo: "run-1" });
  assert.equal(h.sent.length, 2); // the commands themselves weren't sent as requests
});

test("the real gateway commands: help says ! and leaves out the page's commands; nothing to rate yet is said", async () => {
  const handlers = gatewayHandlers("Slack");
  const help = String(handlers.help("", { confidential: false, request: async () => {} }));
  assert.match(help, /^```\n/);
  assert.match(help, /!reply <message>/);
  assert.match(help, /!log/);
  assert.doesNotMatch(help, /!undo|!budget/);
  assert.equal(handlers.good("", { confidential: false, request: async () => {} }), "There's nothing in this thread to rate yet.");
  assert.equal(handlers.diff("", { lastRun: "run-1", confidential: true, request: async () => {} }), confidentialNote("Slack"));
});

test("a request the outpost refuses is said in the thread", async () => {
  const h = fakeHost({ refuse: "No crew member named \"bob\"" });
  const { gw, posted } = gatewayWith(h);
  await gw.receive(msg({ text: "@bob hi" }));
  assert.equal(posted[0].text, "That wasn't sent: No crew member named \"bob\"");
});

test("the same message delivered twice is acted on once", async () => {
  const h = fakeHost();
  const { gw } = gatewayWith(h);
  const m = msg({ id: "D1:100.1" });
  await gw.receive(m);
  await gw.receive({ ...m });
  assert.equal(h.sent.length, 1);
});

// ---------- Slack's events ----------
test("Slack events: its own messages, other bots', edits and joins are dropped; the mention is taken out", () => {
  const base = { type: "message", channel: "D1", channel_type: "im", user: "UALLOWED", text: "hi", ts: "100.1" };
  assert.deepEqual(toInbound(base, "UBOT"), { id: "D1:100.1", sender: "UALLOWED", channel: "D1", direct: true, thread: "100.1", addressed: false, text: "hi" });
  assert.equal(toInbound({ ...base, user: "UBOT" }, "UBOT"), null);
  assert.equal(toInbound({ ...base, bot_id: "B1" }, "UBOT"), null);
  assert.equal(toInbound({ ...base, subtype: "message_changed" }, "UBOT"), null);
  assert.equal(toInbound({ ...base, subtype: "channel_join" }, "UBOT"), null);
  const mention = toInbound({ type: "app_mention", channel: "CTEAM", user: "UALLOWED", text: "<@UBOT> look at this", ts: "200.2", thread_ts: "200.1" }, "UBOT")!;
  assert.deepEqual({ ...mention }, { id: "CTEAM:200.2", sender: "UALLOWED", channel: "CTEAM", direct: false, thread: "200.1", addressed: true, text: "look at this" });
});

test("markdown is turned into Slack's markup; code is left alone", () => {
  assert.equal(toMrkdwn("## Done\n**bold** and [a link](https://x.test/a) & <b>\n- one\n~~old~~"), "*Done*\n*bold* and <https://x.test/a|a link> &amp; &lt;b&gt;\n• one\n~old~");
  assert.equal(toMrkdwn("Run `a **b**` then\n```ts\nif (a < b) **x**\n```"), "Run `a **b**` then\n```\nif (a &lt; b) **x**\n```");
});

// ---------- The socket ----------
class FakeSocket {
  static all: FakeSocket[] = [];
  sent: any[] = [];
  closed = false;
  private fns: Record<string, ((ev: any) => void)[]> = {};
  constructor(readonly url: string) { FakeSocket.all.push(this); }
  addEventListener(type: string, fn: (ev: any) => void) { (this.fns[type] ??= []).push(fn); }
  send(data: string) { this.sent.push(JSON.parse(data)); }
  close() { if (this.closed) return; this.closed = true; for (const fn of this.fns.close ?? []) fn({}); }
  receive(msg: unknown) { for (const fn of this.fns.message ?? []) fn({ data: JSON.stringify(msg) }); }
}
function fakeSlack(o: { authError?: string } = {}) {
  const calls: { method: string; auth: string; body: any }[] = [];
  let opened = 0;
  const fetch = (async (url: string, init: RequestInit) => {
    const method = String(url).replace("https://slack.com/api/", "");
    calls.push({ method, auth: String((init.headers as Record<string, string>).authorization), body: JSON.parse(String(init.body)) });
    const ok = (j: object) => new Response(JSON.stringify({ ok: true, ...j }));
    if (method === "auth.test") return o.authError ? new Response(JSON.stringify({ ok: false, error: o.authError })) : ok({ user_id: "UBOT", user: "outpost", team: "Team", bot_id: "B0" });
    if (method === "apps.connections.open") return ok({ url: `wss://fake.slack/${++opened}` });
    if (method === "chat.postMessage") return ok({ ts: "1.1" });
    return new Response(JSON.stringify({ ok: false, error: "unknown_method" }));
  }) as unknown as typeof globalThis.fetch;
  const waits: number[] = [];
  const sleep = async (ms: number) => { waits.push(ms); await tick(); };
  return { calls, waits, deps: { fetch, WebSocket: FakeSocket as any, sleep } };
}
const event = (envelope: string, eventId: string, ev: object) => ({ type: "events_api", envelope_id: envelope, payload: { event_id: eventId, event: ev } });
const TOKENS = { appToken: "xapp-1-A0-fake-app-token", botToken: "xoxb-1-fake-bot-token" };

beforeEach(() => { FakeSocket.all = []; });

test("the socket: each event is acknowledged once, a repeat delivery isn't passed on twice", async () => {
  const slack = fakeSlack();
  const got: Inbound[] = [];
  const states: string[] = [];
  const s = new SlackSocket({ tokens: TOKENS, deps: slack.deps, onMessage: (m) => got.push(m), onState: (x) => states.push(x.state) }).start();
  await until(() => FakeSocket.all.length === 1, "a socket");
  const ws = FakeSocket.all[0];
  assert.equal(ws.url, "wss://fake.slack/1");
  assert.equal(slack.calls[0].auth, `Bearer ${TOKENS.botToken}`); // auth.test with the bot token
  assert.equal(slack.calls[1].auth, `Bearer ${TOKENS.appToken}`); // apps.connections.open with the app-level token
  ws.receive({ type: "hello" });
  assert.equal(s.state, "connected");
  const ev = { type: "message", channel: "D1", channel_type: "im", user: "UALLOWED", text: "hi", ts: "100.1" };
  ws.receive(event("env-1", "Ev1", ev));
  ws.receive({ ...event("env-1", "Ev1", ev), retry_attempt: 1 }); // Slack wasn't sure: the same envelope again
  ws.receive(event("env-2", "Ev1", ev));                          // the same event in a new envelope
  ws.receive(event("env-3", "Ev3", { ...ev, user: "UBOT" }));     // its own message
  assert.deepEqual(ws.sent, [{ envelope_id: "env-1" }, { envelope_id: "env-2" }, { envelope_id: "env-3" }]); // each envelope acknowledged, once
  assert.equal(got.length, 1);
  await s.post({ channel: "D1", thread: "100.1" }, "the answer");
  const post = slack.calls.at(-1)!;
  assert.equal(post.method, "chat.postMessage");
  assert.equal(post.auth, `Bearer ${TOKENS.botToken}`);
  assert.deepEqual(post.body, { channel: "D1", thread_ts: "100.1", text: "the answer", unfurl_links: false, unfurl_media: false });
  s.close();
  await until(() => s.state === "off");
  assert.deepEqual(states.filter((x, i) => x !== states[i - 1]), ["connecting", "connected", "off"]);
});

test("the socket: a dropped connection is opened again, waiting longer each time, and straight away when Slack asks", async () => {
  const slack = fakeSlack();
  const s = new SlackSocket({ tokens: TOKENS, deps: slack.deps, onMessage: () => {} }).start();
  await until(() => FakeSocket.all.length === 1);
  FakeSocket.all[0].close(); // dropped before hello
  await until(() => FakeSocket.all.length === 2);
  FakeSocket.all[1].close();
  await until(() => FakeSocket.all.length === 3);
  assert.deepEqual(slack.waits, [BACKOFF_START, BACKOFF_START * 2]);
  FakeSocket.all[2].receive({ type: "hello" }); // this one worked…
  FakeSocket.all[2].close();                    // …then dropped: the wait starts again from the shortest
  await until(() => FakeSocket.all.length === 4);
  assert.deepEqual(slack.waits, [BACKOFF_START, BACKOFF_START * 2, BACKOFF_START]);
  FakeSocket.all[3].receive({ type: "hello" });
  FakeSocket.all[3].receive({ type: "disconnect", reason: "refresh_requested" }); // Slack refreshes sockets now and then
  await until(() => FakeSocket.all.length === 5);
  assert.equal(slack.waits.length, 3); // no wait for that one
  assert.ok(FakeSocket.all[3].closed);
  assert.equal(slack.calls.filter((c) => c.method === "auth.test").length, 1); // who it is is asked once
  s.close();
  await until(() => s.state === "off");
  // The wait never grows past a minute.
  const capped = fakeSlack();
  const t = new SlackSocket({ tokens: TOKENS, deps: capped.deps, onMessage: () => {} }).start();
  for (let i = 0; i < 9; i++) { await until(() => FakeSocket.all.length === 6 + i); FakeSocket.all.at(-1)!.close(); }
  await until(() => capped.waits.length >= 9);
  assert.equal(Math.max(...capped.waits), BACKOFF_MAX);
  t.close();
});

test("the socket: a token Slack won't take stops it, says which, and doesn't keep trying", async () => {
  const slack = fakeSlack({ authError: "invalid_auth" });
  const s = new SlackSocket({ tokens: TOKENS, deps: slack.deps, onMessage: () => {} }).start();
  await until(() => s.state === "error");
  assert.match(s.error!, /bot token/);
  assert.doesNotMatch(s.error!, /xoxb|xapp/);
  await tick(); await tick();
  assert.equal(slack.calls.length, 1);
  assert.equal(FakeSocket.all.length, 0);
});

// ---------- Settings ----------
test("settings: the tokens are kept readable only by you and never shown; turning on needs both tokens and someone listed", () => {
  assert.equal(slackStatus().on, false); // off until turned on
  assert.throws(() => saveSlack({ appToken: "nope" }, { here: true }), /starts with xapp-/);
  assert.throws(() => saveSlack({ botToken: "xoxp-1234567890" }, { here: true }), /starts with xoxb-/);
  assert.throws(() => saveSlack({ users: "bob" }, { here: true }), /isn't a Slack member ID/);
  assert.throws(() => saveSlack({ channel: "general" }, { here: true }), /channel ID/);
  assert.throws(() => saveSlack({ channel: "#general" }, { here: true }), /channel ID/);
  assert.throws(() => saveSlack({ on: true }, { here: true }), /both tokens/);
  saveSlack({ ...TOKENS }, { here: true });
  assert.throws(() => saveSlack({ on: true }, { here: true }), /at least one person/);
  const s = saveSlack({ users: "u0123abcd, U0123ABCD  W0999ZZZ", channel: "c0team01" }, { here: true });
  assert.deepEqual(s.users, ["U0123ABCD", "W0999ZZZ"]);
  assert.equal(s.channel, "C0TEAM01");
  assert.equal(statSync(SLACK_PATH).mode & 0o777, 0o600);
  const shown = JSON.stringify(slackStatus());
  assert.doesNotMatch(shown, /xapp-|xoxb-|fake/);
  assert.equal(slackStatus().appToken, true);
  // No agent can open the file, by any path.
  assert.throws(() => campPath("camp/slack.json", "read", "scout"), /off limits/);
  assert.throws(() => campPath("camp/slack.json", "read"), /off limits/);
  assert.throws(() => campPath("camp/gateway.json", "read"), /off limits/);
});

test("settings: away from this machine it can be turned off or narrowed, never opened up", () => {
  saveSlack({ ...TOKENS, users: "U0123ABCD", on: false }, { here: true });
  assert.throws(() => saveSlack({ on: true }, { here: false }), (e: any) => e.status === 403 && /own machine/.test(e.message));
  assert.throws(() => saveSlack({ users: "U0123ABCD, U0NEWONE1" }, { here: false }), (e: any) => e.status === 403);
  assert.throws(() => saveSlack({ botToken: "xoxb-2-another-token" }, { here: false }), (e: any) => e.status === 403);
  assert.throws(() => saveSlack({ channel: "C0OTHER01" }, { here: false }), (e: any) => e.status === 403);
  saveSlack({ on: true }, { here: true });
  assert.equal(saveSlack({ on: false, users: "" }, { here: false }).on, false); // off and narrowed, from anywhere
  saveSlack({ disconnect: true }, { here: false });
  assert.equal(existsSync(SLACK_PATH), false);
  assert.deepEqual(slackStatus(), { on: false, appToken: false, botToken: false, users: [], channel: "", project: "", state: "off", error: null, team: null, bot: null });
});

// ---------- Across a restart, or a time the app can't be reached ----------
// A gateway on a store (each start makes both afresh, from the files), whose posts can be refused.
function started(h: ReturnType<typeof fakeHost>, o: { store?: ReturnType<typeof fileStore>; users?: string[]; refuse?: () => boolean; retryMs?: number[] } = {}) {
  const posted: { channel: string; thread: string; text: string }[] = [];
  const gw = new Gateway({ provider: "slack", label: "Slack", host: h.host, rules: () => ({ users: o.users ?? ["UALLOWED"] }), limit: 4000, store: o.store ?? fileStore(), ...(o.retryMs ? { retryMs: o.retryMs } : {}),
    post: async (p, text) => { if (o.refuse?.()) throw new Error("Slack said no"); posted.push({ ...p, text }); } });
  return { gw, posted };
}
const owed = () => Object.keys(JSON.parse(readFileSync(GATEWAY_RUNS_PATH, "utf8")));
beforeEach(() => rmSync(GATEWAY_RUNS_PATH, { force: true }));

test("a request that was waiting when the outpost restarted is answered in its thread", async () => {
  const h = fakeHost();
  const first = started(h);
  await first.gw.receive(msg({ thread: "7.1", text: "a secret-ish question" }));
  assert.deepEqual(owed(), ["run-1"]);
  assert.ok(!readFileSync(GATEWAY_RUNS_PATH, "utf8").includes("secret-ish"), "ids only");
  assert.equal(statSync(GATEWAY_RUNS_PATH).mode & 0o777, 0o600);
  first.gw.stop();
  const next = started(h);
  next.gw.catchUp();
  await tick();
  assert.deepEqual(next.posted, [], "it hasn't ended");
  h.emit({ type: "expedition_end", id: "run-1", status: "done", text: "Here it is." });
  await until(() => next.posted.length === 1, "the answer");
  assert.deepEqual(next.posted[0], { channel: "D1", thread: "7.1", text: "Here it is." });
  assert.deepEqual(first.posted, []);
  await until(() => owed().length === 0, "its place let go of");
});

test("a run that took a cut-off one up answers in its thread, however often it's cut off and whether or not the gateway was there to hear it", async () => {
  const h = fakeHost();
  const first = started(h);
  await first.gw.receive(msg({ thread: "8.1" }));
  first.gw.stop();
  // Heard: the run is carried on while the gateway listens.
  const second = started(h);
  h.emit({ type: "carried_on", id: "run-1", by: "later-1", expeditionId: "run-1" });
  assert.deepEqual(owed(), ["later-1"]);
  second.gw.stop();
  // Not heard: carried on twice more, and ended, before this one was there.
  h.outcomes.set("later-1", { by: "later-2" });
  h.outcomes.set("later-2", { by: "later-3" });
  h.outcomes.set("later-3", { status: "done", text: "Finished at last." });
  const third = started(h);
  third.gw.catchUp();
  await until(() => third.posted.length === 1, "the answer");
  assert.deepEqual(third.posted.map((p) => [p.thread, p.text]), [["8.1", "Finished at last."]]);
  h.emit({ type: "expedition_end", id: "later-3", status: "done", text: "Finished at last." });
  third.gw.catchUp();
  await tick();
  assert.equal(third.posted.length, 1, "once");
});

test("a run left for someone to resume says so once; its answer comes when it has been", async () => {
  const h = fakeHost();
  const first = started(h);
  await first.gw.receive(msg({ thread: "9.1" }));
  first.gw.stop();
  h.outcomes.set("run-1", { left: true });
  const next = started(h);
  next.gw.catchUp(); next.gw.catchUp();
  await tick();
  assert.deepEqual(next.posted.map((p) => p.text), [leftNote()]);
  h.emit({ type: "carried_on", id: "run-1", by: "resumed", expeditionId: "run-1" });
  h.emit({ type: "expedition_end", id: "resumed", status: "done", text: "Done now." });
  await until(() => next.posted.length === 2, "the answer");
  assert.deepEqual(next.posted.map((p) => [p.thread, p.text]), [["9.1", leftNote()], ["9.1", "Done now."]]);
});

test("an answer the app refused is posted when it's next connected, and given up on after a few tries", async () => {
  const h = fakeHost();
  let down = true;
  const a = started(h, { refuse: () => down });
  await a.gw.receive(msg({ thread: "10.1" }));
  h.outcomes.set("run-1", { status: "done", text: "Kept." });
  h.emit({ type: "expedition_end", id: "run-1", status: "done", text: "Kept." });
  await tick(); await tick();
  assert.deepEqual(owed(), ["run-1"]);
  down = false;
  a.gw.catchUp();
  await until(() => a.posted.length === 1, "the answer");
  assert.equal(a.posted[0].text, "Kept.");
  await until(() => owed().length === 0, "its place let go of");
  // One that is never taken stops being tried.
  down = true;
  await a.gw.receive(msg({ thread: "10.2" }));
  h.outcomes.set("run-2", { status: "done", text: "Never." });
  for (let i = 0; i < 6; i++) { a.gw.catchUp(); await tick(); await tick(); }
  assert.deepEqual(owed(), []);
});

test("an answer the app refused is tried again by itself, a few times, and kept for the next connection after that", async () => {
  const h = fakeHost();
  let tries = 0, takes = 3;
  const a = started(h, { refuse: () => ++tries < takes, retryMs: [5, 5, 5] });
  await a.gw.receive(msg({ thread: "14.1" }));
  h.emit({ type: "expedition_end", id: "run-1", status: "done", text: "Third time." });
  await until(() => a.posted.length === 1, "the answer, with no reconnect");
  assert.deepEqual([tries, a.posted[0].text], [3, "Third time."]);
  await until(() => owed().length === 0, "its place let go of");
  // Refused every time: it stops trying, and the next connection begins again.
  tries = 0; takes = Infinity;
  await a.gw.receive(msg({ thread: "14.2" }));
  h.outcomes.set("run-2", { status: "done", text: "Later." });
  h.emit({ type: "expedition_end", id: "run-2", status: "done", text: "Later." });
  await until(() => tries === 4, "the tries");
  await new Promise((r) => setTimeout(r, 40));
  assert.equal(tries, 4, "bounded");
  assert.deepEqual(owed(), ["run-2"]);
  takes = 0;
  a.gw.catchUp();
  await until(() => a.posted.length === 2, "the answer");
  // A gateway that has been stopped tries nothing more.
  tries = 0; takes = Infinity;
  await a.gw.receive(msg({ thread: "14.3" }));
  h.emit({ type: "expedition_end", id: "run-3", status: "done", text: "No." });
  await until(() => tries === 1, "the first try");
  a.gw.stop();
  await new Promise((r) => setTimeout(r, 40));
  assert.equal(tries, 1);
});

test("the note that a run waits to be resumed is tried again too when the app refuses it", async () => {
  const h = fakeHost();
  let tries = 0;
  const a = started(h, { refuse: () => ++tries < 3, retryMs: [5, 5, 5] });
  await a.gw.receive(msg({ thread: "15.1" }));
  h.outcomes.set("run-1", { left: true });
  a.gw.catchUp();
  await until(() => a.posted.length === 1, "the note");
  a.gw.catchUp();
  await tick();
  assert.deepEqual(a.posted.map((p) => p.text), [leftNote()]);
  assert.deepEqual(owed(), ["run-1"]);
});

test("the answer goes by the rules as they are when it's posted: nobody taken off the list, nothing confidential", async () => {
  const confidential = new Set<string>();
  const h = fakeHost({ confidential });
  const first = started(h);
  await first.gw.receive(msg({ thread: "11.1" }));
  await first.gw.receive(msg({ thread: "11.2" }));
  first.gw.stop();
  h.outcomes.set("run-1", { status: "done", text: "private" });
  const off = started(h, { users: ["USOMEONE"] });
  off.gw.catchUp();
  await tick();
  assert.deepEqual(off.posted, []);
  assert.deepEqual(owed(), ["run-2"], "and it isn't owed any more");
  off.gw.stop();
  confidential.add("run-2");
  h.outcomes.set("run-2", { status: "done", text: "private" });
  const next = started(h);
  next.gw.catchUp();
  await until(() => next.posted.length === 1, "the note");
  assert.equal(next.posted[0].text, confidentialNote("Slack"));
});

test("a settings change while a request is being worked on doesn't lose its answer", async () => {
  const h = fakeHost();
  const store = fileStore();
  const before = started(h, { store });
  await before.gw.receive(msg({ thread: "12.1" }));
  before.gw.stop();
  const after = started(h, { store });
  h.emit({ type: "expedition_end", id: "run-1", status: "done", text: "Still here." });
  await until(() => after.posted.length === 1, "the answer");
});

test("a file of owed answers that can't be read or is nonsense costs nothing but what was in it", async () => {
  writeFileSync(GATEWAY_RUNS_PATH, JSON.stringify({ a: null, b: { place: "x" }, c: { provider: "slack", place: { channel: "D1", thread: "1.1" }, sender: "UALLOWED", direct: true, conversation: "c", at: Date.now() - 30 * 24 * 60 * 60_000 } }));
  const h = fakeHost();
  h.outcomes.set("c", { status: "done", text: "a month old" });
  const one = started(h);
  one.gw.catchUp();
  await tick();
  assert.deepEqual(one.posted, []);
  one.gw.stop();
  chmodSync(GATEWAY_RUNS_PATH, 0o000);
  const two = started(h);
  await two.gw.receive(msg({ thread: "13.1" }));
  h.emit({ type: "expedition_end", id: "run-1", status: "done", text: "Answered." });
  await until(() => two.posted.length === 1, "the answer");
  chmodSync(GATEWAY_RUNS_PATH, 0o600);
  assert.ok(readFileSync(GATEWAY_RUNS_PATH, "utf8").includes('"b"'), "and it wasn't written over");
});

// ---------- All of it together ----------
test("what ended while Slack was away is posted when it connects", async () => {
  FakeSocket.all.length = 0;
  const slack = fakeSlack();
  const h = fakeHost();
  const store = memoryStore();
  store.runs.set("was", { provider: "slack", place: { channel: "D1", thread: "55.1" }, sender: "U0ALLOWED", direct: true, conversation: "was", at: Date.now() });
  h.outcomes.set("was", { status: "done", text: "While you were out." });
  saveSlack({ ...TOKENS, users: "U0ALLOWED", on: true }, { here: true });
  startSlackGateway(h.host, slack.deps, store);
  await until(() => FakeSocket.all.length === 1, "the socket");
  assert.equal(slack.calls.filter((c) => c.method === "chat.postMessage").length, 0);
  FakeSocket.all[0].receive({ type: "hello" });
  await until(() => slack.calls.some((c) => c.method === "chat.postMessage"), "the answer");
  const post = slack.calls.find((c) => c.method === "chat.postMessage")!;
  assert.deepEqual([post.body.channel, post.body.thread_ts, post.body.text], ["D1", "55.1", "While you were out."]);
  saveSlack({ on: false }, { here: true });
  stopSlackGateway();
});

test("turning Slack off lets go of the answers owed in it; a closing outpost or another setting doesn't", async () => {
  FakeSocket.all.length = 0;
  const slack = fakeSlack();
  const h = fakeHost();
  const store = memoryStore();
  const owe = (provider: string) => store.runs.set(`${provider}-run`, { provider, place: { channel: "D1", thread: "56.1" }, sender: "U0ALLOWED", direct: true, conversation: "c", at: Date.now() });
  owe("slack"); owe("other");
  saveSlack({ ...TOKENS, users: "U0ALLOWED", on: true }, { here: true });
  startSlackGateway(h.host, slack.deps, store);
  stopSlackGateway();
  saveSlack({ users: "U0ALLOWED U0SECOND" }, { here: true });
  assert.deepEqual(store.runs.all().map(([r]) => r), ["slack-run", "other-run"]);
  saveSlack({ on: false }, { here: true });
  assert.deepEqual(store.runs.all().map(([r]) => r), ["other-run"]);
  owe("slack");
  saveSlack({ disconnect: true }, { here: true });
  assert.deepEqual(store.runs.all().map(([r]) => r), ["other-run"]);
  stopSlackGateway();
});

test("turned on, a message from Slack becomes a request and the answer goes back in its thread, in Slack's markup", async () => {
  const slack = fakeSlack();
  const h = fakeHost();
  saveSlack({ ...TOKENS, users: "U0ALLOWED", on: true }, { here: true });
  startSlackGateway(h.host, slack.deps, memoryStore());
  await until(() => FakeSocket.all.length === 1, "the socket");
  const ws = FakeSocket.all[0];
  ws.receive({ type: "hello" });
  assert.equal(slackStatus().state, "connected");
  assert.equal(slackStatus().team, "Team");
  ws.receive(event("env-1", "Ev1", { type: "message", channel: "D1", channel_type: "im", user: "U0ALLOWED", text: "how are we?", ts: "100.1" }));
  ws.receive(event("env-2", "Ev2", { type: "message", channel: "D1", channel_type: "im", user: "USTRANGER", text: "me too", ts: "100.2" }));
  await until(() => h.sent.length === 1, "the request");
  h.emit({ type: "expedition_end", id: "run-1", status: "done", text: "**Fine.** " + "x".repeat(SLACK_LIMIT) });
  await until(() => slack.calls.some((c) => c.method === "chat.postMessage"), "the answer");
  const post = slack.calls.find((c) => c.method === "chat.postMessage")!;
  assert.equal(post.body.thread_ts, "100.1");
  assert.match(post.body.text, /^\*Fine\.\* x+/);
  assert.ok(post.body.text.length <= SLACK_LIMIT);
  assert.ok(post.body.text.endsWith(trimNote("Slack")));
  assert.equal(slack.calls.filter((c) => c.method === "chat.postMessage").length, 1); // nothing to the stranger
  // Turned off: the socket closes and nothing more is heard.
  saveSlack({ on: false }, { here: true });
  assert.ok(ws.closed);
  assert.equal(slackStatus().state, "off");
  assert.equal(h.listeners.size, 0);
  stopSlackGateway();
});
