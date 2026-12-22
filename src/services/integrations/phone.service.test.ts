// The phone bridge: its wait between polls listens for "stop" only while it's waiting; the ntfy
// server is taken as an origin; and an answer from the phone is held to the same rule as one from
// the page opened on another machine (refusedFromAway, ask.service.ts), with a stand-in ntfy server
// and the real /api/answer route side by side.
import { after, before, mock, test } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { getEventListeners } from "node:events";
import { enterSandbox } from "../../../tests/helpers/sandbox.ts";
import { holdPort } from "../../../tests/helpers/port.ts";
import { listenLocally } from "../../../tests/helpers/stand-in.ts";
import type { AskKind } from "../run/events.service.ts";

enterSandbox("phone");
const held = await holdPort();
process.env.CAMP_PORT = String(held.port);
const { sleep, ntfyOrigin, startPhoneBridge, phoneStatus, phoneReaches } = await import("./phone.service.ts");
const { ask, askOnThePage, answerAsk, CARD_LIMIT_MS } = await import("../run/ask.service.ts");
const { setPhoneSettings } = await import("../outposts/settings.service.ts");
const { scheduleJob, loadJobs } = await import("../jobs/jobs.service.ts");
const { agreeCommands } = await import("../projects/newproject.service.ts");
const { addLink, findLink } = await import("../projects/links.service.ts");
const { listener } = await import("../../routes/router.ts");
const { runRoutes } = await import("../../routes/run.routes.ts");
const { TOKEN } = await import("../outposts/key.service.ts");
const { rl } = await import("../run/terminal.service.ts");
const { withExpedition, askingFor } = await import("../run/context.service.ts");
const { markCampClosing } = await import("../run/oplog.service.ts");
const { lastAsked } = await import("../jobs/nightshift.service.ts");

test("the ntfy server is taken as an origin, and anything more or less than one is refused", () => {
  assert.equal(ntfyOrigin("https://ntfy.sh"), "https://ntfy.sh");
  assert.equal(ntfyOrigin(" https://ntfy.sh/ "), "https://ntfy.sh");
  assert.equal(ntfyOrigin("http://192.168.1.20:8080"), "http://192.168.1.20:8080"); // your own, at home
  assert.equal(ntfyOrigin("https://NTFY.Example.com"), "https://ntfy.example.com");
  assert.equal(ntfyOrigin("http://[::1]:2586"), "http://[::1]:2586");
  for (const bad of ["", "ntfy.sh", "ftp://ntfy.sh", "file:///etc/passwd", "javascript:alert(1)", "https://", "https://ntfy.sh/topic", "https://ntfy.sh?x=1", "https://ntfy.sh#x",
    "https://user:pw@ntfy.sh", "https://@ntfy.sh", "https:\\\\ntfy.sh", "https:/ntfy.sh", "https://ntfy .sh", "https://ntfy.sh//"]) {
    assert.equal(ntfyOrigin(bad), null, bad);
  }
});

test("waiting between polls leaves no listener behind, however many times it's done, and stopping ends the wait at once", async () => {
  const stop = new AbortController();
  for (let i = 0; i < 50; i++) await sleep(1, stop.signal);
  assert.equal(getEventListeners(stop.signal, "abort").length, 0);

  const began = Date.now();
  const waiting = sleep(60_000, stop.signal);
  assert.equal(getEventListeners(stop.signal, "abort").length, 1);
  stop.abort();
  await waiting;
  assert.ok(Date.now() - began < 1_000);
  await sleep(60_000, stop.signal); // already stopped: no wait at all
  assert.ok(Date.now() - began < 1_000);
});

// ---------- The two ways in from away ----------

// A stand-in ntfy: what the outpost publishes is kept, and a press is pushed down the reply topic's
// stream. As ntfy does, it keeps each press under an id and sends again whatever came after the one
// a request names (`since=<id>`), or all it has (`since=all`, or an id it doesn't know); a request
// that names nothing gets only what comes from then on.
type Notice = { topic: string; title: string; message: string; actions?: { label: string; body: string }[]; sequence_id?: string; priority?: number };
const published: Notice[] = [];
const subscribers = new Set<http.ServerResponse>();
// refusals: what it answers the next notifications with, in turn, instead of taking them (a status,
// and a reason as ntfy gives one). refused: the ones it didn't take. opened: each request for the
// reply stream, as it was asked for.
const refusals: number[] = [];
const refused: Notice[] = [];
const opened: string[] = [];
const kept: { id: string; message: string }[] = [];
// streamRefusals: what it answers the next requests for the reply stream with, instead of opening
// one. forgetful: it no longer knows any id a request names (its cache ran out), so it sends
// everything it has. closed: the reply streams that have ended, as they were asked for.
const streamRefusals: number[] = [];
const closed: string[] = [];
let forgetful = false;
const line = (m: { id: string; message: string }) => JSON.stringify({ event: "message", id: m.id, message: m.message }) + "\n";
const ntfy = http.createServer((req, res) => {
  if (req.method === "POST") {
    let raw = "";
    req.on("data", (c) => (raw += c));
    req.on("end", () => {
      const status = refusals.shift();
      if (!status) { published.push(JSON.parse(raw)); return void res.end("{}"); }
      refused.push(JSON.parse(raw));
      res.writeHead(status, { "content-type": "application/json" });
      res.end(JSON.stringify({ http: status, error: status === 429 ? "limit reached: too many requests" : status === 403 ? "forbidden" : "internal server error" }));
    });
  } else if (req.url?.split("?")[0].endsWith("-reply/json")) {
    const url = req.url;
    opened.push(url);
    const no = streamRefusals.shift();
    if (no) { res.writeHead(no, { "content-type": "application/json" }); return void res.end(JSON.stringify({ http: no, error: "forbidden" })); }
    res.writeHead(200, { "content-type": "application/x-ndjson" });
    res.flushHeaders();
    const since = new URL(url, "http://ntfy").searchParams.get("since");
    if (since) for (const m of kept.slice(forgetful ? 0 : kept.findIndex((k) => k.id === since) + 1)) res.write(line(m)); // (an id it doesn't know: all of them)
    subscribers.add(res);
    req.on("close", () => { subscribers.delete(res); closed.push(url); });
  } else { res.writeHead(404); res.end(); }
});
// id: ntfy's own id for the message (every real one has one).
const press = (body: string, id = `msg${kept.length + 1}`) => { const m = { id, message: body }; kept.push(m); for (const s of subscribers) s.write(line(m)); };

// The page, from another machine: the real /api/answer, reached through a relay's header (as remote-guards.test.ts does).
const page = http.createServer(listener(runRoutes));
const fromAway = async (id: string, answer: string) =>
  (await fetch(`http://127.0.0.1:${held.port}/api/answer`, { method: "POST", headers: { "x-camp-token": TOKEN, "content-type": "application/json", "x-forwarded-for": "203.0.113.9" }, body: JSON.stringify({ id, answer }) })).status;

const until = async <T>(what: string, look: () => T | undefined | null | false, ms = 5_000): Promise<T> => {
  for (const end = Date.now() + ms; Date.now() < end; await new Promise((ok) => setTimeout(ok, 10))) { const v = look(); if (v) return v; }
  throw new Error(`timed out waiting for ${what}`);
};
const TOPIC = "phone-test-topic-0123456789";
let NTFY = "";
let stopBridge = () => {};
// The code a button's body starts with (this launch's, phone.service.ts): read off the first notification.
let nonce = "";
before(async () => {
  await new Promise<void>((ok) => page.listen(held.server, ok));
  NTFY = await listenLocally(ntfy);
  setPhoneSettings({ topic: TOPIC, server: NTFY }); // "approve" left out: the default, which lists plans and jobs
  askOnThePage();
  stopBridge = startPhoneBridge(answerAsk);
  await until("the bridge listening for presses", () => subscribers.size > 0);
  const first = await raise({ kind: "plan" });
  nonce = first.notice.actions![0].body.split(":")[0];
  answerAsk(first.id, "n");
});
after(() => {
  stopBridge();
  for (const s of [page, ntfy]) { s.closeAllConnections(); s.close(); }
  rl.close();
});

// An ask put up as the crew puts one up, and the notification the phone got for it.
let raised = 0;
async function raise(q: { kind: AskKind; standing?: string }) {
  let id = "";
  const body = `Ask number ${++raised}.`;
  const said = ask({ title: `A ${q.kind}`, body, ...q }, (i) => (id = i));
  const notice = await until(`the notification for ${id}`, () => published.find((n) => n.message.startsWith(body)));
  return { id, said, notice };
}
// A press from the phone, as a button would send it, or as anyone holding the topic can push it by
// hand. Then a press the phone does take, on a plan raised after it: once that one's answered, the
// bridge has read the first press too. True if the first was taken.
async function fromPhone(id: string, answer: "y" | "n", said: Promise<string>): Promise<boolean> {
  const marker = await raise({ kind: "plan" });
  press(`${nonce}:${id} ${answer}`);
  press(`${nonce}:${marker.id} y`);
  await marker.said;
  return await Promise.race([said.then(() => true), new Promise<boolean>((ok) => setImmediate(() => ok(false)))]);
}

test("a job that carries a script: no Approve button on the phone, a yes pushed by hand does nothing, and no job is saved", async () => {
  const said = scheduleJob.run!({ name: "hello", schedule: "every 2h", task: "Say hello.", script: "echo hello" } as any) as Promise<string>;
  const notice = await until("the job's notification", () => published.find((n) => n.title.endsWith("New scheduled job") && /echo hello/.test(n.message)));
  assert.deepEqual(notice.actions?.map((a) => a.label), ["Decline"], "only a no is offered");
  assert.match(notice.message, /A job with a script is approved only at .*'s own machine/);
  const decline = notice.actions![0].body;
  const id = decline.match(/(ask_\d+)/)![1];
  // What the Approve button would have sent, forged from the Decline button's body.
  assert.equal(await fromPhone(id, "y", said), false, "a yes from the phone isn't taken");
  assert.equal(existsSync("camp/jobs.json"), false);
  press(decline);
  assert.match(await said, /declined/);
  assert.deepEqual(loadJobs(), []);
});

test("a job without a script is still approved from the phone", async () => {
  const said = scheduleJob.run!({ name: "plain", schedule: "every 2h", task: "Say hi." } as any) as Promise<string>;
  const notice = await until("the job's notification", () => published.find((n) => n.title.endsWith("New scheduled job") && n.message.startsWith("Say hi.")));
  assert.deepEqual(notice.actions?.map((a) => a.label), ["Approve", "Decline"]);
  press(notice.actions![0].body);
  assert.match(await said, /Scheduled "plain"/);
  assert.deepEqual(loadJobs().map((j) => j.name), ["plain"]);
});

// A new project's checks and setup: kept, a yes runs them by itself from then on, so it's a
// standing question (newproject.service.ts). Even with shell commands on the phone's list, only a no.
test("a new project's checks and setup: no Approve button on the phone, a yes pushed by hand keeps nothing, and a no is taken", async () => {
  const folder = mkdtempSync(join(tmpdir(), "phone-project-"));
  after(() => rmSync(folder, { recursive: true, force: true }));
  const link = addLink(folder, "write");
  setPhoneSettings({ topic: TOPIC, server: NTFY, approve: ["plan", "shell"] });
  try {
    const said = agreeCommands(link, { checks: ["make test"], setup: ["npm ci"] });
    const notice = await until("the commands' notification", () => published.find((n) => n.message.includes(`links/${link.name}/`)));
    assert.deepEqual(notice.actions?.map((a) => a.label), ["Decline"], "only a no is offered");
    assert.match(notice.message, /Commands the .* runs by itself are kept only at .*'s own machine/);
    const decline = notice.actions![0].body;
    const id = decline.match(/(ask_\d+)/)![1];
    assert.equal(await fromPhone(id, "y", said), false, "a yes from the phone isn't taken");
    assert.equal(findLink(link.name)?.setup, undefined);
    assert.equal(findLink(link.name)?.verify, undefined);
    press(decline);
    assert.match(await said, /not set, because the user declined them/);
    assert.equal(findLink(link.name)?.setup, undefined);
  } finally {
    setPhoneSettings({ topic: TOPIC, server: NTFY });
  }
});

test("the page from another machine still refuses a yes to a job with a script, and takes a no", async () => {
  const yes = await raise({ kind: "job", standing: "A job with a script is approved" });
  assert.equal(await fromAway(yes.id, "y"), 403);
  assert.equal(await fromAway(yes.id, "n"), 200);
  assert.equal(await yes.said, "n");
});

// Every kind of ask there is (a new kind fails to compile here until it's added).
const KINDS: Record<AskKind, true> = { plan: true, shell: true, job: true, tool: true, browser: true, question: true, post: true, describe: true };
// Where the phone is narrower than the page from away, on purpose: a question needs typing, and what
// goes on GitHub as you is read and approved in mission control. Nowhere may the phone be wider.
const PAGE_ONLY: AskKind[] = ["question", "post", "describe"];

test("every kind of ask, through both doors from away: the phone takes what the page takes, and offers just what it takes", async () => {
  setPhoneSettings({ topic: TOPIC, server: NTFY, approve: Object.keys(KINDS) }); // every kind: only the phone's own narrowing is left
  try {
    // Each kind plain, and standing (a yes keeps commands to run later: a job's script, a new project's commands).
    const cases = (Object.keys(KINDS) as AskKind[]).flatMap((kind): { kind: AskKind; standing?: string }[] => [{ kind }, { kind, standing: "Something kept is approved" }]);
    const seen: string[] = [];
    for (const q of cases) for (const answer of ["y", "n"] as const) {
      const viaPage = await raise(q);
      const pageTakes = (await fromAway(viaPage.id, answer)) === 200;
      if (!pageTakes) answerAsk(viaPage.id, "n");
      const viaPhone = await raise(q);
      const phoneTook = await fromPhone(viaPhone.id, answer, viaPhone.said);
      if (!phoneTook) answerAsk(viaPhone.id, "n");
      const offered = !!viaPhone.notice.actions?.some((a) => a.body.endsWith(` ${answer}`));
      const name = `${q.kind}${q.standing ? " standing" : ""}, ${answer}`;
      seen.push(`${name}: page ${pageTakes}, phone ${phoneTook}`);
      assert.equal(offered, phoneTook, `${name}: the phone offers a button exactly when it takes the press`);
      if (phoneTook) assert.ok(pageTakes, `${name}: the phone takes what the page refuses from away`);
      if (PAGE_ONLY.includes(q.kind)) assert.equal(phoneTook, false, `${name}: answered at the desk only`);
      else assert.equal(phoneTook, pageTakes, `${name}: the two doors disagree`);
    }
    // The cases this was written for, as the walk saw them.
    for (const kind of ["job", "shell"]) assert.ok(seen.includes(`${kind} standing, y: page false, phone false`), seen.join("\n"));
  } finally {
    setPhoneSettings({ topic: TOPIC, server: NTFY });
  }
});

// ---------- The notification comes down with its card (A3) ----------
// Each notification is sent under its card's id as ntfy's sequence id, and when the card ends any
// way but a press on that notification, one with the same id and no buttons takes its place and
// says what happened (ntfy replaces a notification sent again under the same sequence id).

const sentFor = (id: string) => published.filter((n) => n.sequence_id === id);
// What took a card's notification's place, once it's there.
const replaced = (id: string) => until(`the notification for ${id} replaced`, () => sentFor(id).length > 1 && sentFor(id).at(-1));

test("a notification is sent under its card's id", async () => {
  const card = await raise({ kind: "plan" });
  assert.equal(card.notice.sequence_id, card.id);
  answerAsk(card.id, "n");
  await card.said;
});

test("a card answered on the page: its notification is replaced by one with no buttons that says it was answered", async () => {
  const card = await raise({ kind: "plan" });
  assert.ok(card.notice.actions?.length, "it had buttons");
  answerAsk(card.id, "y");
  const now = await replaced(card.id);
  assert.equal(now.actions, undefined);
  assert.equal(now.title, card.notice.title);
  assert.match(now.message, /^Answered elsewhere/);
  assert.ok((now.priority ?? 3) < 3, "it comes in quietly");
});

test("a card answered by a press on its notification: nothing more is sent for it (the press took it down)", async () => {
  const card = await raise({ kind: "plan" });
  press(card.notice.actions![0].body);
  assert.equal(await card.said, "y");
  const marker = await raise({ kind: "plan" });
  answerAsk(marker.id, "n");
  await replaced(marker.id); // sent after anything that would have been sent for the first
  assert.equal(sentFor(card.id).length, 1);
});

test("a press from the phone counts as you being about, as an answer from the page does (A10)", async () => {
  const card = await raise({ kind: "plan" });
  const before = lastAsked();
  await new Promise((ok) => setTimeout(ok, 5));
  press(card.notice.actions![0].body);
  await card.said;
  assert.ok(lastAsked() > before);
});

// A card put up inside a run, as a run's are, and how it's ended.
async function raiseIn(run: { signal?: AbortSignal; call?: AbortSignal }) {
  let id = "";
  const body = `Ask number ${++raised}.`;
  const asking = () => ask({ kind: "plan", title: "A plan", body }, (i) => (id = i));
  const said = withExpedition({ id: `run-${raised}`, signal: run.signal }, () => (run.call ? askingFor(run.call, asking) : asking()));
  const notice = await until(`the notification for ${id}`, () => published.find((n) => n.message.startsWith(body)));
  return { id, said, notice };
}

test("a card withdrawn by Stop: its notification is replaced, and says the run was stopped", async () => {
  const stop = new AbortController();
  const card = await raiseIn({ signal: stop.signal });
  stop.abort();
  assert.equal(await card.said, "n");
  const now = await replaced(card.id);
  assert.equal(now.actions, undefined);
  assert.match(now.message, /^Not answered: the \w+ was stopped/);
});

test("a card withdrawn by the outpost closing: its notification is replaced, and says so", async () => {
  const stop = new AbortController();
  const card = await raiseIn({ signal: stop.signal });
  markCampClosing(true);
  try { stop.abort(); assert.equal(await card.said, "n"); } finally { markCampClosing(false); }
  const now = await replaced(card.id);
  assert.equal(now.actions, undefined);
  assert.match(now.message, /^Not answered: the \w+ closed/);
});

test("a card withdrawn because what asked it is gone: its notification is replaced, and says so", async () => {
  const call = new AbortController();
  const card = await raiseIn({ call: call.signal });
  call.abort();
  assert.equal(await card.said, "n");
  const now = await replaced(card.id);
  assert.equal(now.actions, undefined);
  assert.match(now.message, /^Not answered: what asked it had ended/);
});

// A card nobody answers lapses after a day (CARD_LIMIT_MS, ask.service.ts). The wall clock is node's
// mock, moved past the day; the once-a-minute look that finds it is let run.
test("a card that lapsed: its notification is replaced, and says it lapsed", async () => {
  mock.timers.enable({ apis: ["setInterval", "Date"], now: Date.now() });
  try {
    const card = await raise({ kind: "plan" });
    mock.timers.setTime(Date.now() + CARD_LIMIT_MS);
    mock.timers.tick(60_000);
    assert.equal(await card.said, "n");
    const now = await replaced(card.id);
    assert.equal(now.actions, undefined);
    assert.match(now.message, /^Lapsed: nobody answered it in time/);
    assert.equal(answerAsk(card.id, "y"), false, "nothing is waiting for an answer any more");
    const marker = await raise({ kind: "plan" });
    answerAsk(marker.id, "n");
    await replaced(marker.id); // sent after anything more that would have been sent for the first
    assert.equal(sentFor(card.id).length, 2, "only once");
  } finally { mock.timers.reset(); }
});

// ---------- What isn't a card: a job that failed, a trigger's run that failed ----------
const { emit, onEvent } = await import("../run/events.service.ts");
const { saveJobs } = await import("../jobs/jobs.service.ts");
const { addProject, moveConversation } = await import("../projects/conversations.service.ts");
// What the phone got since `from`: once the `expected` ones are there, and then a card raised after
// them has come and gone (anything more would have landed before it), with the card's own left out.
async function sentSince(from: number, expected: number): Promise<Notice[]> {
  await until(`${expected} sent`, () => published.length - from >= expected);
  const marker = await raise({ kind: "plan" });
  answerAsk(marker.id, "n");
  await replaced(marker.id);
  return published.slice(from).filter((n) => n.sequence_id !== marker.id);
}

test("U1: a failed job reaches the phone when the scheduler marks it, and one more failure of the same job doesn't", async () => {
  const from = published.length;
  emit({ type: "job", name: "digest", outcome: "failed", text: "The script failed. Exit code 2.", notify: true, away: true });
  emit({ type: "job", name: "digest", outcome: "failed", text: "The script failed. Exit code 2. (2 runs in a row have failed.)" });
  emit({ type: "notice", who: "digest", emoji: "⏰", depth: 0, text: 'Scheduled job "digest" came due while everything is paused. It runs once you resume.' });
  emit({ type: "job", name: "digest", outcome: "quiet", text: "its script printed nothing and gave no skip code, so no model was asked." });
  const got = await sentSince(from, 1);
  assert.equal(got.length, 1, JSON.stringify(got));
  assert.match(got[0].title, /: digest failed$/);
  assert.equal(got[0].message, "The script failed. Exit code 2.");
  assert.equal(got[0].priority, 4);
});

test("U20: a run a trigger started that fails in seconds reaches the phone; the same trigger failing again doesn't, and a short run of your own never did", async () => {
  const from = published.length;
  const run = (id: string, by: string | undefined, status: string) => {
    emit({ type: "expedition_start", id, task: "Issue #4: the gate sticks", source: "user", ...(by ? { by } : {}) });
    emit({ type: "expedition_end", id, status, text: status === "done" ? "Mended." : "The model refused the request." });
  };
  run("trig-1", "trigger:issues", "error");
  run("trig-2", "trigger:issues", "error");      // the next issue, failing the same way
  run("trig-3", "trigger:tickets", "out_of_turns"); // another trigger is news of its own
  run("mine-1", undefined, "error");              // you sent it and you're there: only a long one pings
  run("trig-4", "trigger:tickets", "stopped");     // stopped isn't a failure
  run("trig-5", "trigger:issues", "done");         // quick and fine: nothing to say
  const got = await sentSince(from, 2);
  assert.deepEqual(got.map((n) => n.message.split("\n")[0]).sort(), ['Started by the trigger "issues".', 'Started by the trigger "tickets".']);
  got.sort((a, b) => a.message.localeCompare(b.message));
  assert.match(got[0].title, / error$/);
  assert.match(got[0].message, /The model refused the request\./);
  assert.match(got[1].title, / out of turns$/);

  // It worked (trig-5), which ends the run of failures and not the day you were told in: a trigger
  // whose runs fail on and off is one notification a day too.
  const later = published.length;
  run("trig-6", "trigger:issues", "error");
  assert.deepEqual(await sentSince(later, 0), []);
});

// (A run reaches the phone when it took more than a minute: the wall clock is node's mock, moved on.)
test("a long run that ended on its own terms with steps of its plan not finished isn't told as plainly finished", async () => {
  mock.timers.enable({ apis: ["Date"], now: Date.now() });
  try {
    const from = published.length;
    const run = (id: string, more: object) => {
      emit({ type: "expedition_start", id, task: "Change the app", source: "user" });
      mock.timers.setTime(Date.now() + 61_000);
      emit({ type: "expedition_end", id, status: "done", text: "All of the plan is done.", ...more });
    };
    run("left-2", { stepsLeft: 2, heldSteps: [3] });
    run("left-1", { stepsLeft: 1 });
    run("left-0", {});
    const got = await sentSince(from, 3);
    assert.deepEqual(got.map((n) => n.title.replace(/^.*?: \w+ /, "")), ["finished, with 2 steps not finished", "finished, with 1 step not finished", "finished"]);
  } finally { mock.timers.reset(); }
});

test("a job or a run in a project marked confidential says that it failed or reported, and nothing of what it said", async () => {
  const hushed = addProject({ name: "Sealed", settings: { web: "careful" } });
  saveJobs([{ name: "sealed-digest", schedule: "every 1h", task: "Read it.", created: "2026-01-01T00:00:00.000Z", enabled: true, project: hushed.id }]);
  moveConversation("sealed-run", hushed.id);
  const from = published.length;
  emit({ type: "job", name: "sealed-digest", outcome: "failed", text: "The key sk-secret was refused.", notify: true });
  emit({ type: "job", name: "sealed-digest", outcome: "reported", text: "Revenue fell 40% this week." });
  emit({ type: "expedition_start", id: "sealed-run", task: "Ticket ACME-1", source: "user", by: "trigger:sealed", thread: "sealed-run" });
  emit({ type: "expedition_end", id: "sealed-run", status: "error", text: "The customer list couldn't be read." });
  const got = await sentSince(from, 3);
  assert.equal(got.length, 3);
  for (const n of got) {
    assert.doesNotMatch(n.message, /sk-secret|Revenue|customer list/);
    assert.match(n.message, /in a project marked confidential, so what it said stays in /);
  }
  assert.ok(got.some((n) => /^It failed\. /.test(n.message) && /: sealed-digest failed$/.test(n.title)));
  assert.ok(got.some((n) => /^It left a report\. /.test(n.message)));
  saveJobs([]);
});

test("what a job said leaves the outpost on its sender's word; with none, and no job by that name to look up, only that it happened", async () => {
  const hushed = addProject({ name: "Sealed too", settings: { web: "careful" } });
  const from = published.length;
  // The job was in a confidential project when its run ended, and has been deleted since: the event says so itself.
  emit({ type: "job", name: "gone-sealed", outcome: "reported", text: "Revenue fell 40% this week.", away: "It left a report. It's in a project marked confidential, so what it said stays here." });
  // No word from the sender, and no such job: nothing of the text.
  emit({ type: "job", name: "nobody", outcome: "reported", text: "Margins by customer, attached." });
  emit({ type: "job", name: "nobody", outcome: "failed", text: "The key sk-secret was refused.", notify: true });
  // The jobs' file can't be read: the same.
  saveJobs([{ name: "sealed-two", schedule: "every 1h", task: "Read it.", created: "2026-01-01T00:00:00.000Z", enabled: true, project: hushed.id }]);
  const { JOBS_PATH } = await import("../jobs/jobs.service.ts");
  writeFileSync(JOBS_PATH, "{ not json");
  emit({ type: "job", name: "sealed-two", outcome: "reported", text: "Payroll for March." });
  // The morning brief, with a project marked confidential: the counts its sender allows, and not the lines.
  emit({ type: "job", name: "morning-brief", outcome: "reported", text: "2 things waiting on you.\n\n- ACME-1 Payroll export: waiting on you", away: "2 things waiting on you." });
  const got = await sentSince(from, 5);
  saveJobs([]);
  assert.equal(got.length, 5, JSON.stringify(got));
  for (const n of got) assert.doesNotMatch(n.message, /Revenue|Margins|sk-secret|Payroll/);
  assert.deepEqual(got.map((n) => n.message).sort(), [
    "2 things waiting on you.",
    "It failed. What it said is in Outpost.".replace("Outpost", got[0].title.split(":")[0]),
    "It left a report. It's in a project marked confidential, so what it said stays here.",
    ...Array(2).fill("It left a report. What it said is in Outpost.".replace("Outpost", got[0].title.split(":")[0])),
  ].sort());
});

// ---------- A notification ntfy doesn't take (U18) ----------
// From here the bridge is one with short waits: a refused notification is tried again after a few
// milliseconds, twice, and the reply stream is opened again as soon as it drops.
const feedNotices: string[] = [];
onEvent((e) => { if (e.type === "notice" && e.who === "Phone") feedNotices.push(e.text); });
async function bridgeWith(o: Parameters<typeof startPhoneBridge>[1]) {
  stopBridge();
  await until("the old bridge gone", () => subscribers.size === 0);
  stopBridge = startPhoneBridge(answerAsk, o);
  await until("the bridge listening for presses", () => subscribers.size > 0);
}
const jobFailed = (name: string) => emit({ type: "job", name, outcome: "failed", text: `${name} broke.`, notify: true, away: true });
const sentAbout = (name: string) => published.filter((n) => n.title.endsWith(`: ${name} failed`));

test("U18: a notification ntfy answers 500 or 429 to is tried again, and gets through", async () => {
  await bridgeWith({ retryMs: [5, 5], reconnectMs: 5 });
  refused.length = 0;
  refusals.push(500, 429);
  jobFailed("flaky");
  await until("it getting through on the third try", () => sentAbout("flaky").length === 1);
  assert.equal(refused.length, 2);
  assert.match(sentAbout("flaky")[0].message, /^\(From .+: it couldn't be sent until now\.\)\nflaky broke\.$/, "one that lands late says from when");
  assert.deepEqual(phoneStatus(), {}, "they're getting through again");
  assert.deepEqual(feedNotices, [], "none was given up on, so there's nothing to say");
});

test("U18: one that ntfy refuses outright isn't tried again: the feed names it, Settings says they aren't getting through, and the phone is told what it missed", async () => {
  refused.length = 0; feedNotices.length = 0;
  refusals.push(403);
  jobFailed("barred");
  await until("the feed naming it", () => feedNotices.length === 1);
  assert.match(feedNotices[0], /^A phone notification never got through: ".*: barred failed" \(the ntfy server answered 403 \(forbidden\)\)\. Settings, Phone says whether they're getting through now\.$/);
  assert.equal(refused.length, 1, "refused as it is: asking again would be refused again");
  const failing = phoneStatus().failing!;
  assert.deepEqual({ lost: failing.lost, waiting: failing.waiting, why: failing.why }, { lost: 1, waiting: 0, why: "the ntfy server answered 403 (forbidden)" });
  assert.equal(sentAbout("barred").length, 0);

  // The next one gets through: the phone hears, once, that it missed one, and nothing of what it said.
  jobFailed("fine");
  const told = await until("the phone told what it missed", () => published.find((n) => /a notification didn't reach this phone$/.test(n.title)));
  assert.doesNotMatch(told.message, /barred/);
  assert.equal(sentAbout("fine").length, 1);
  assert.deepEqual(phoneStatus(), {});
  assert.equal(feedNotices.at(-1), "Phone notifications are getting through again.");
});

test("U18: one that's refused on every try is given up on after the last, and named once", async () => {
  refused.length = 0; feedNotices.length = 0;
  refusals.push(500, 500, 500);
  jobFailed("down");
  await until("the feed naming it", () => feedNotices.length === 1);
  assert.equal(refused.length, 3, "once, and once after each wait");
  assert.match(feedNotices[0], /: down failed" \(the ntfy server answered 500 \(internal server error\), and again on each later try\)/);
  assert.equal(phoneStatus().failing?.lost, 1);
  jobFailed("up"); // (and they get through again, so the next test starts clean)
  await until("the phone told what it missed", () => published.some((n) => n.title.endsWith(": up failed")) && !phoneStatus().failing);
});

test("U18: a card whose notification never got through leaves nothing to replace when it's answered at the desk", async () => {
  await until("nothing left over from the last test", () => published.some((n) => /didn't reach this phone$/.test(n.title) && n.message.includes("500")));
  refused.length = 0;
  refusals.push(403);
  let id = "";
  const said = ask({ kind: "plan", title: "A plan", body: "A plan the phone never hears of." }, (i) => (id = i));
  await until("its notification refused", () => refused.length === 1);
  answerAsk(id, "y");
  assert.equal(await said, "y");
  const marker = await raise({ kind: "plan" });
  answerAsk(marker.id, "n");
  await replaced(marker.id);
  assert.deepEqual(sentFor(id), [], "no card reached the phone, so nothing says it was answered elsewhere");
});

// ---------- A press while the reply stream is down (PRO7) ----------
const dropStream = () => { for (const s of [...subscribers]) { subscribers.delete(s); s.destroy(); } };
const sinceOf = (url: string) => new URL(url, "http://ntfy").searchParams.get("since");

test("PRO7: the reply stream is opened asking for what it hasn't read: everything at first, then what came after the last press it read", async () => {
  assert.equal(sinceOf(opened.at(-1)!), "all", "it has read no press yet");
  const card = await raise({ kind: "plan" });
  press(`${nonce}:${card.id} y`, "msgAAA111");
  assert.equal(await card.said, "y");
  const before = opened.length;
  dropStream();
  await until("the stream opened again", () => opened.length > before && subscribers.size > 0);
  assert.equal(sinceOf(opened.at(-1)!), "msgAAA111");
});

test("PRO7: a press made while the stream was down is read when it's back, once, and never lands on another card", async () => {
  const card = await raise({ kind: "plan" });
  const other = await raise({ kind: "plan" });
  const before = opened.length;
  dropStream();
  press(`${nonce}:${card.id} y`, "msgBBB222"); // pressed with nobody listening: ntfy keeps it for whoever asks what came since
  assert.equal(await card.said, "y", "the press wasn't lost");
  assert.ok(opened.length > before);

  // ntfy sends the same press a second time (as it would to a request for everything it has), and
  // a press that names the other card by another launch's code.
  await until("the stream up", () => subscribers.size > 0);
  for (const s of subscribers) s.write(line({ id: "msgBBB222", message: `${nonce}:${card.id} y` }));
  press(`0000ffff:${other.id} y`, "msgCCC333");
  const marker = await raise({ kind: "plan" });
  press(`${nonce}:${marker.id} n`, "msgDDD444");
  assert.equal(await marker.said, "n"); // read after the two above
  assert.equal(await Promise.race([other.said, new Promise((ok) => setImmediate(() => ok("still open")))]), "still open", "the other card wasn't answered by either");
  assert.equal(sentFor(card.id).length, 1, "and nothing more was sent for the card the press had answered");
  answerAsk(other.id, "n");
  await other.said;
});

test("PRO7: a reply stream that goes silent (the machine slept, the network changed) is opened again, from the last press read", async () => {
  await bridgeWith({ retryMs: [5, 5], reconnectMs: 5, idleMs: 60 });
  const first = opened.length;
  // Nothing is said on the stream: not ntfy's keep-alive line, not a close.
  await until("it opened again by itself", () => opened.length > first && subscribers.size > 0);
  const card = await raise({ kind: "plan" });
  press(`${nonce}:${card.id} y`, "msgEEE555");
  assert.equal(await card.said, "y");
  const then = opened.length;
  await until("and again", () => opened.length > then);
  assert.equal(sinceOf(opened.at(-1)!), "msgEEE555");
});

test("PRO7: a press that was turned down isn't taken later when ntfy sends it again (each press is read once, by its id)", async () => {
  // The phone answers nothing just now, so a pressed yes is turned down...
  setPhoneSettings({ topic: TOPIC, server: NTFY, approve: [] });
  let id = "";
  const body = `Ask number ${++raised}.`;
  const said = ask({ kind: "plan", title: "A plan", body }, (i) => (id = i));
  await until("its notification", () => published.find((n) => n.message.startsWith(body)));
  const marker = await raise({ kind: "question" }); // (nothing answers this from the phone either: it only shows the stream has been read this far)
  press(`${nonce}:${id} y`, "msgFFF666");
  press("not a press at all", "msgGGG777");
  await new Promise((ok) => setTimeout(ok, 50));
  answerAsk(marker.id, "n");
  // ...then plans are answered from the phone again, and ntfy, which has lost track of what this
  // outpost last read, sends everything it has, that press among them.
  setPhoneSettings({ topic: TOPIC, server: NTFY });
  forgetful = true;
  const before = opened.length;
  dropStream();
  await until("the stream opened again", () => opened.length > before && subscribers.size > 0);
  forgetful = false;
  const after = await raise({ kind: "plan" });
  press(`${nonce}:${after.id} n`, "msgHHH888");
  assert.equal(await after.said, "n"); // read after everything that was sent again
  assert.equal(await Promise.race([said, new Promise((ok) => setImmediate(() => ok("still open")))]), "still open", "the old press wasn't taken on its second coming");
  press(`${nonce}:${id} y`, "msgIII999"); // a press made now is
  assert.equal(await said, "y");
});

// ---------- The phone's settings change under the bridge ----------
test("the topic is changed: the reply stream moves to the new one at once, the old one is let go, and what was failing is forgotten", async () => {
  const OTHER = "phone-test-topic-rotated-98765";
  refusals.push(403);
  jobFailed("before-the-move");
  await until("notifications failing", () => !!phoneStatus().failing);
  const old = opened.at(-1)!;
  assert.match(old, new RegExp(`/${TOPIC}-reply/json`));
  const before = opened.length;
  setPhoneSettings({ topic: OTHER, server: NTFY });
  emit({ type: "changed", what: "settings" }); // (what the settings route sends when they're saved)
  await until("the stream on the new topic", () => opened.length > before && subscribers.size > 0);
  assert.match(opened.at(-1)!, new RegExp(`/${OTHER}-reply/json\\?since=all$`), "everything the new topic has, and none of the old one's place in it");
  await until("the old one closed", () => closed.includes(old));
  assert.equal(subscribers.size, 1, "one stream, on the topic the settings name");
  assert.deepEqual(phoneStatus(), {}, "Settings doesn't go on saying notifications aren't getting through under the old settings");
  // A card raised now posts its buttons to the new reply topic, and a press there is read.
  const card = await raise({ kind: "plan" });
  assert.equal(card.notice.topic, OTHER);
  assert.match(JSON.stringify(card.notice.actions), new RegExp(`/${OTHER}-reply"`));
  press(`${nonce}:${card.id} y`, "msgJJJ000");
  assert.equal(await card.said, "y");

  // Switched off: nothing is listened to. Switched on again: listening at once, not at the next look.
  const off = opened.length;
  setPhoneSettings({});
  emit({ type: "changed", what: "settings" });
  await until("no stream", () => subscribers.size === 0);
  setPhoneSettings({ topic: TOPIC, server: NTFY });
  emit({ type: "changed", what: "settings" });
  await until("the stream back on the first topic", () => subscribers.size === 1 && opened.length > off);
  assert.match(opened.at(-1)!, new RegExp(`/${TOPIC}-reply/json`));
});

test("a reply stream the server refuses is asked for far less often, and the feed says once that presses aren't being read", async () => {
  await bridgeWith({ retryMs: [5, 5], reconnectMs: 5, refusedMs: 15 });
  feedNotices.length = 0;
  const before = opened.length;
  streamRefusals.push(403, 403, 403);
  dropStream();
  await until("it back after three refusals", () => opened.length >= before + 4 && subscribers.size > 0);
  assert.deepEqual(feedNotices, ["Approve and Decline pressed on your phone aren't being read: the ntfy server answered 403 for the reply topic. Check the topic and the server in Settings, Phone."]);
});

// ---------- The phone is told when ntfy has taken it (U1) ----------
test("U1: a failing job's phone notification that ntfy never took leaves the phone untold, and isn't sent again for every failure that follows", async () => {
  const { ranBadly, loadJobs: jobs } = await import("../jobs/jobs.service.ts");
  saveJobs([{ name: "owed", schedule: "every 5m", task: "Read it.", created: "2026-01-01T00:00:00.000Z", enabled: true }]);
  const failNow = (at: Date) => { const r = ranBadly("owed", at, phoneReaches("owed")); if (r.phone) jobFailed("owed"); return r.phone; };
  feedNotices.length = 0; refused.length = 0;
  const t0 = Date.now();
  refusals.push(403);
  assert.equal(failNow(new Date(t0)), true, "the first failure is sent the phone's way");
  assert.equal(phoneReaches("owed"), false, "and while it's on its way, a second isn't");
  await until("the feed naming the one that never got through", () => feedNotices.length === 1);
  assert.equal(jobs()[0].failing?.toldPhone, undefined, "nothing says the phone was told");
  // It keeps failing while ntfy keeps refusing: nothing more is sent for it, and the feed isn't told each time.
  for (let i = 1; i <= 3; i++) assert.equal(failNow(new Date(t0 + i * 300_000)), false);
  assert.equal(refused.length, 1);
  assert.equal(feedNotices.length, 1);
  // Something gets through: the next failure tells the phone, and that is the day's one.
  jobFailed("something-else");
  await until("notifications getting through again", () => !phoneStatus().failing && published.some((n) => n.title.endsWith(": something-else failed")));
  assert.equal(failNow(new Date(t0 + 4 * 300_000)), true);
  await until("the phone told", () => sentAbout("owed").length === 1);
  await until("and the job knowing it", () => !!jobs()[0].failing?.toldPhone);
  assert.equal(failNow(new Date(t0 + 5 * 300_000)), false);
  saveJobs([]);
});

test("U18: a server that sends the notification on to another address hasn't taken it", async () => {
  feedNotices.length = 0; refused.length = 0;
  refusals.push(302);
  jobFailed("redirected");
  await until("the feed naming it", () => feedNotices.some((t) => t.includes("redirected failed")));
  assert.match(feedNotices.find((t) => t.includes("redirected failed"))!, /the ntfy server sent it on to another address \(302\), so nothing was published: check the server's address/);
  assert.equal(refused.length, 1, "not tried again as it is");
  jobFailed("after-redirect");
  await until("they get through again", () => published.some((n) => n.title.endsWith(": after-redirect failed")) && !phoneStatus().failing);
});

// ---------- Held memory changes the morning brief names ----------
// A held change's 24 hours start when the phone is shown it: its whole line is in the message ntfy took.
const keeping = await import("../memory/keeping.service.ts");
const heldChange = (text: string) => {
  const evidence = [1, 2, 3, 4, 5].map((n) => ({ kind: n === 1 ? "correction" : "note", time: new Date(Date.now() - n * 86_400_000).toISOString() }));
  const p = keeping.proposeRule({ change: "add", place: "camp", text, evidence, by: "engine" });
  assert.equal(keeping.gateProposal(p.id, { kind: "rule-add", lossless: true, evidence: { pieces: 5, days: 5, strong: true }, underCap: true, from: "engine" }), 2);
  return { id: p.id, line: `- The crew: Add the rule "${text}"` };
};
const isShown = (id: string) => !!keeping.proposals().find((p) => p.id === id)?.hold?.until;

test("the brief on the phone shows a held change once ntfy has taken it, and only one whose whole line is in it", async () => {
  await bridgeWith({ retryMs: [5, 5], reconnectMs: 5 });
  const [seen, cut] = [heldChange("Quote the failing line of a log"), heldChange("Give prices with their currency")];
  const from = published.length;
  const text = `Good morning.\n${seen.line}\n${"x".repeat(1400)}\n${cut.line}`; // past what a message carries before the second line ends
  emit({ type: "job", name: "morning-brief", outcome: "reported", text, away: true, held: [seen, cut] });
  const [n] = await sentSince(from, 1);
  assert.ok(n.message.includes(seen.line) && !n.message.includes(cut.line));
  await until("the first marked shown", () => isShown(seen.id));
  assert.equal(isShown(cut.id), false, "cut off, so not shown");
});

test("a brief whose lines stay in the outpost, or that ntfy never took, shows no held change", async () => {
  const [sealed, never, last] = [heldChange("Name the reviewer in a handover"), heldChange("Keep a changelog entry to one line"), heldChange("Put units on every measurement")];
  const from = published.length, no = refused.length;
  emit({ type: "job", name: "morning-brief", outcome: "reported", text: `Good morning.\n${sealed.line}`, away: "1 thing waiting on you.", held: [sealed] });
  await sentSince(from, 1);
  refusals.push(403);
  emit({ type: "job", name: "morning-brief", outcome: "reported", text: `Good morning.\n${never.line}`, away: true, held: [never] });
  await until("ntfy refusing it", () => refused.length > no);
  // One that gets through after them: once it's marked, the two before it have been dealt with.
  emit({ type: "job", name: "morning-brief", outcome: "reported", text: `Good morning.\n${last.line}`, away: true, held: [last] });
  await until("the last marked shown", () => isShown(last.id));
  assert.deepEqual([isShown(sealed.id), isShown(never.id)], [false, false]);
});
