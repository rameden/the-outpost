// The phone bridge: its wait between polls listens for "stop" only while it's waiting; the ntfy
// server is taken as an origin; and an answer from the phone is held to the same rule as one from
// the page opened on another machine (refusedFromAway, ask.service.ts), with a stand-in ntfy server
// and the real /api/answer route side by side.
import { after, before, mock, test } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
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
const { sleep, ntfyOrigin, startPhoneBridge } = await import("./phone.service.ts");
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

// A stand-in ntfy: what the outpost publishes is kept, and a press is pushed down the reply topic's stream.
type Notice = { topic: string; title: string; message: string; actions?: { label: string; body: string }[]; sequence_id?: string; priority?: number };
const published: Notice[] = [];
const subscribers = new Set<http.ServerResponse>();
const ntfy = http.createServer((req, res) => {
  if (req.method === "POST") {
    let raw = "";
    req.on("data", (c) => (raw += c));
    req.on("end", () => { published.push(JSON.parse(raw)); res.end("{}"); });
  } else if (req.url?.endsWith("-reply/json")) {
    res.writeHead(200, { "content-type": "application/x-ndjson" });
    res.flushHeaders();
    subscribers.add(res);
    req.on("close", () => subscribers.delete(res));
  } else { res.writeHead(404); res.end(); }
});
const press = (body: string) => { for (const s of subscribers) s.write(JSON.stringify({ event: "message", message: body }) + "\n"); };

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
