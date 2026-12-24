// A next step the Quartermaster offers at the end of a turn (nextstep.service.ts): kept on the run,
// shown as a button, and sent with it straight to whoever it's for, with no turn of the
// Quartermaster's before or after. It goes once, and only while nothing has happened since.
import { test, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { enterSandbox } from "../helpers/sandbox.ts";
import { startFakeApi, isFirstTurn, whoAsks, type Reply } from "../helpers/fake-api.ts";

enterSandbox("nextstep");
let script: (body: any) => Reply | Promise<Reply> = () => ({ text: "ok" });
const api = await startFakeApi((body) => script(body));
process.env.ANTHROPIC_BASE_URL = api.url;

const { runDirect, runExpedition } = await import("../../src/services/run/quartermaster.service.ts");
const { sendMessage } = await import("../../src/services/run/send.service.ts");
const { recordTurn, turnOf } = await import("../../src/stores/threads.store.ts");
const { setAsker } = await import("../../src/services/run/ask.service.ts");
const { onEvent } = await import("../../src/services/run/events.service.ts");
const { rl } = await import("../../src/tools/tools.tool.ts");
after(async () => { rl.close(); await api.close(); });
setAsker(async () => "y");
const events: any[] = [];
onEvent((e) => events.push(e));
beforeEach(() => { events.length = 0; api.seen.length = 0; });

const BRIEF = "Post a COMMENT review on PR 6002 with comment 2 on line 11. Report the head SHA as unconfirmed.";
// The Quartermaster offers the step, then ends its turn asking.
const offers = (b: any): Reply => (isFirstTurn(b)
  ? { tools: [{ name: "offer_next_step", input: { adventurer: "warden", brief: BRIEF, label: "Post" } }] }
  : { text: "Comment 2 goes on line 11. Post it?" });
const ended = (id?: string) => new Promise<any>((done) => onEvent((e: any) => { if (e.type === "expedition_end" && (!id || e.id !== id)) done(e); }));
const text = (b: any) => JSON.stringify(b.messages?.[0]?.content ?? "");

test("an offered step is kept on the run and goes out with its end, for the page's button", async () => {
  script = offers;
  assert.equal((await runExpedition("Review PR 6002", { id: "ns-a" })).status, "done");
  const next = turnOf("ns-a")!.next!;
  assert.deepEqual({ ...next, id: "" }, { id: "", who: "warden", brief: BRIEF, label: "Post" });
  const end = events.find((e) => e.type === "expedition_end");
  assert.deepEqual(end.next, { id: next.id, label: "Post", who: "warden" });
});

test("pressing it sends the brief straight to them: no Quartermaster turn, their report is the answer, and it goes once", async () => {
  script = offers;
  await runExpedition("Review PR 6002", { id: "ns-b" });
  const id = turnOf("ns-b")!.next!.id;
  api.seen.length = 0; events.length = 0;
  script = (b) => (whoAsks(b) === "Warden" ? { text: "Posted the review: comment 2 is on line 11." } : { text: "The Quartermaster shouldn't be asked." });
  const done = ended("ns-b");
  const sent = await sendMessage({ text: "", next: id } as any);
  assert.equal(sent.status, 200, JSON.stringify(sent.body));
  const end = await done;
  assert.equal(end.status, "done");
  assert.equal(end.text, "Posted the review: comment 2 is on line 11.");
  assert.deepEqual([...new Set(api.seen.map((s) => whoAsks(s.body)))], ["Warden"], "nobody but the Warden was asked");
  assert.ok(text(api.seen[0].body).includes("comment 2 on line 11"), "given the brief as it was offered");
  assert.ok(events.some((e) => e.type === "notice" && /Sent straight to Warden, as offered/.test(e.text)));
  assert.ok(events.some((e) => e.type === "text" && e.depth === 0 && e.who === "Warden"), "the report is the reply on the page");
  const run = turnOf(end.id)!;
  assert.deepEqual([run.thread, run.carriedOut, run.task], ["ns-b", id, "Post"]);
  assert.equal(run.next, undefined, "the run that carried it out offers nothing of its own");
  const again = await sendMessage({ text: "", next: id } as any);
  assert.equal(again.status, 409);
});

test("once the conversation has moved on, the offered step isn't sent", async () => {
  script = offers;
  await runExpedition("Review PR 6002", { id: "ns-c" });
  const id = turnOf("ns-c")!.next!.id;
  script = () => ({ text: "Hold off; check the SHA first." });
  await runExpedition("Wait, check the SHA first", { id: "ns-c2", replyTo: "ns-c" });
  const sent = await sendMessage({ text: "", next: id } as any);
  assert.equal(sent.status, 410);
  assert.match((sent.body as any).error, /moved on/);
});

test("a dispatch after the offer in the same turn drops it: the work it offered may be under way", async () => {
  script = (b) => (isFirstTurn(b)
    ? { tools: [{ name: "offer_next_step", input: { adventurer: "warden", brief: BRIEF, label: "Post" } }] }
    : whoAsks(b) === "Scout" ? { text: "Found it." }
    : b.messages.length === 3 ? { tools: [{ name: "dispatch", input: { adventurer: "scout", brief: "look", size: "small" } }] }
    : { text: "Done." });
  await runExpedition("Look, then post", { id: "ns-d" });
  assert.equal(turnOf("ns-d")!.next, undefined);
});

test("a step that can't be sent after all goes to the Quartermaster, who is told why", async () => {
  recordTurn({ thread: "ns-e", expedition: "ns-e", agent: "quartermaster", direct: false, task: "Review it", reply: "Post it?", status: "done",
    next: { id: "gone-1", who: "nobody", brief: BRIEF, label: "Post" } });
  let told = "";
  script = (b) => { told = b.system.map((x: any) => x.text).join("\n"); return { text: "That crew member is gone; I'll do it another way." }; };
  const done = ended("ns-e");
  assert.equal((await sendMessage({ text: "", next: "gone-1" } as any)).status, 200);
  assert.equal((await done).status, "done");
  assert.match(told, /## The step you offered[\s\S]*nobody named nobody is on the roster now/);
});

// ---------- A crew member you wrote to yourself, who says it's a teammate's job ----------
const ASKED = "How do you explain impulse control of a 3 year old to a 7 year old";

test("a direct reply that only names a teammate offers them the same request, under the reply", async () => {
  script = () => ({ text: "The Scribe can help you put impulse control into words a 7-year-old will understand." });
  assert.equal((await runDirect("wizard", ASKED, "direct", undefined, undefined, "rd-a"))!.status, "done");
  const next = turnOf("rd-a")!.next!;
  assert.deepEqual({ ...next, id: "" }, { id: "", who: "scribe", brief: ASKED, label: "Ask the Scribe" });
  assert.deepEqual(events.find((e) => e.type === "expedition_end").next, { id: next.id, label: "Ask the Scribe", who: "scribe" });
});

test("an answer offers nothing", async () => {
  script = () => ({ text: "Tell them a three-year-old's brakes aren't built yet." });
  await runDirect("wizard", ASKED, "direct", undefined, undefined, "rd-b");
  assert.equal(turnOf("rd-b")!.next, undefined);
  assert.equal(events.find((e) => e.type === "expedition_end").next, undefined);
});

test("pressing it puts the request to that teammate in the same conversation, once", async () => {
  script = () => ({ text: "That's the Scribe's job." });
  await runDirect("wizard", ASKED, "direct", undefined, undefined, "rd-c");
  const id = turnOf("rd-c")!.next!.id;
  api.seen.length = 0; events.length = 0;
  script = (b) => (whoAsks(b) === "Scribe" ? { text: "Their brakes are still being built." } : { text: "Only the Scribe should be asked." });
  const done = ended("rd-c");
  const sent = await sendMessage({ text: "", next: id } as any);
  assert.equal(sent.status, 200, JSON.stringify(sent.body));
  const end = await done;
  assert.deepEqual([end.status, end.text], ["done", "Their brakes are still being built."]);
  assert.deepEqual([...new Set(api.seen.map((s) => whoAsks(s.body)))], ["Scribe"], "nobody but the Scribe was asked");
  assert.ok(JSON.stringify(api.seen[0].body.messages).includes(ASKED), "given the request as it was asked");
  const run = turnOf(end.id)!;
  assert.deepEqual([run.thread, run.agent, run.aside, run.carriedOut, run.task], ["rd-c", "scribe", true, id, ASKED]);
  assert.equal((await sendMessage({ text: "", next: id } as any)).status, 409);
});
