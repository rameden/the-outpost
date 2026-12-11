// Stop in the middle of a turn's tool calls: no call of the turn starts after it, each one that
// didn't gets a result saying so, nothing more is asked of you, and the run gives back its place
// in the queue and its folder. Stop is pressed from inside the first call, so nothing here waits on timing.
import { test, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { enterSandbox } from "../helpers/sandbox.ts";
import { startFakeApi, type Reply } from "../helpers/fake-api.ts";

enterSandbox("stop-turn");
let script: (body: any) => Reply | Promise<Reply> = () => ({ text: "ok" });
const api = await startFakeApi((body) => script(body));
process.env.ANTHROPIC_BASE_URL = api.url; // must be set before src/services/run/agent.service.ts loads

const { runAgent } = await import("../../src/services/run/agent.service.ts");
const { withExpedition } = await import("../../src/services/run/context.service.ts");
const { ask, askOnThePage, openAsks, answerAsk, wasWithdrawn } = await import("../../src/services/run/ask.service.ts");
const { onEvent } = await import("../../src/services/run/events.service.ts");
const { enqueue, stopWork, runningWork } = await import("../../src/services/run/queue.service.ts");
const { lockFolders } = await import("../../src/services/projects/folderlock.service.ts");
const { markCampClosing, OPS_DIR } = await import("../../src/services/run/oplog.service.ts");
const { RESTORED_NOTE, SENT_BACK_NOTE } = await import("../../src/stores/runstore.store.ts");
const { NOT_RUN_STOPPED } = await import("../../src/providers/camptools.provider.ts");
const { rl } = await import("../../src/tools/tools.tool.ts");
after(async () => { markCampClosing(false); rl.close(); await api.close(); });

askOnThePage(); // as mission control asks: a question waits as a card until it's answered
const events: any[] = [];
onEvent((e) => events.push(e));
beforeEach(() => { events.length = 0; api.seen.length = 0; script = () => ({ text: "ok" }); });

const tool = (name: string, run: (input: any) => Promise<string> | string) =>
  ({ def: { name, description: name, input_schema: { type: "object" as const, properties: {} } }, run: async (input: any) => run(input) });
const specWith = (tools: any[]) => ({ id: "scribe" as const, name: "Scribe", emoji: "📜", role: "test", persona: "test", tools, skillDirs: [] });
// The requests of the run itself (anything else that reaches the fake API has no tools).
const runRequests = () => api.seen.filter((s) => s.body.tools?.length);
const soon = () => new Promise((r) => setImmediate(r));

// What the API insists on: roles take turns from the user, and every call has its result in the next message.
function assertWellFormed(messages: any[], what: string) {
  assert.equal(messages[0].role, "user", `${what} starts with the user`);
  for (let i = 1; i < messages.length; i++) assert.notEqual(messages[i].role, messages[i - 1].role, `${what}: roles take turns at ${i}`);
  messages.forEach((m, i) => {
    if (m.role !== "assistant" || !Array.isArray(m.content)) return;
    const answers = new Set((messages[i + 1]?.content ?? []).filter?.((b: any) => b.type === "tool_result").map((b: any) => b.tool_use_id));
    for (const b of m.content) if (b.type === "tool_use") assert.ok(answers.has(b.id), `${what}: call ${b.id} has its result`);
  });
}
const resultsOf = (m: any) => m.content.filter((b: any) => b.type === "tool_result");

test("Stop during the first of three calls: the second isn't written, the third never starts or asks, and the run gives back its slot and folder", async () => {
  const ran: string[] = [];
  const folder = `${process.cwd()}/linked-folder`;
  let work: { id: string } | undefined;
  const bash = tool("bash", async ({ command }) => {
    ran.push(command);
    if (command === "make build") stopWork(work!.id); // you press Stop while it runs
    else await ask({ kind: "shell", title: "Run it?", body: command }); // (would put up a card, and wait on it)
    return `ran ${command}`;
  });
  const write = tool("write_file", ({ path, content }) => { ran.push(`write ${path}`); writeFileSync(path, content); return "written"; });
  script = () => ({ tools: [
    { name: "bash", input: { command: "make build" } },
    { name: "write_file", input: { path: "notes.md", content: "half a thought" } },
    { name: "bash", input: { command: "git push" } },
  ] });

  const carried = {};
  let finished!: Promise<any>;
  work = enqueue({ label: "stop-turn", run: (signal, id) => (finished = withExpedition({ id, thread: "t-stop", signal }, async () => {
    const free = await lockFolders([folder], "Scribe", signal);
    try { return await runAgent(specWith([bash, write]) as any, "Build it, note it, push it", { plain: true, carried }); }
    finally { free?.(); }
  })) });
  const r = await finished;

  assert.equal(r.status, "stopped");
  assert.deepEqual(ran, ["make build"], "nothing after the first call was started");
  assert.match(r.text, /\[Stopped by the user\.\][\s\S]*Its last steps:\n- bash \{"command":"make build"\}\nBrief/, "the handoff lists only the call that ran");
  assert.equal(existsSync("notes.md"), false, "the second call's file was never written");
  assert.equal(runRequests().length, 1, "and the model wasn't asked again");
  assert.deepEqual(openAsks(), [], "no card is waiting");
  assert.equal(events.filter((e) => e.type === "ask").length, 0, "and none went up");
  assert.deepEqual(events.filter((e) => e.type === "tool").map((e) => e.tool), ["bash"], "the feed shows only the call that ran");
  assert.ok(events.some((e) => e.type === "notice" && e.text === "⏹ Stopped: 2 more tool calls in this turn weren't run (write_file, bash)."));

  // Each call has its result: the first what it said, the other two that they weren't run.
  const messages = (carried as any).messages;
  const results = resultsOf(messages.at(-1));
  assert.equal(results.length, 3);
  assert.match(results[0].content, /ran make build/);
  for (const res of results.slice(1)) assert.deepEqual([res.content, res.is_error], [NOT_RUN_STOPPED, true]);

  // Its place in the queue and its folder are free.
  await soon();
  assert.equal(runningWork().size, 0);
  const again = await lockFolders([folder], "Artificer");
  assert.ok(again, "the folder is free at once");
  again!();

  // Sent back to the same work later, it carries on from that transcript, and what it sends is valid.
  script = () => ({ text: "Picked it up." });
  const next = await withExpedition({ id: "e-back", thread: "t-stop" }, () => runAgent(specWith([bash, write]) as any, "carry on", { plain: true, carried }));
  assert.equal(next.status, "done");
  const sent = runRequests()[1].body.messages;
  assertWellFormed(sent, "what was sent when it was picked up");
  assert.deepEqual(resultsOf(sent[2]).map((b: any) => b.content).slice(1), [NOT_RUN_STOPPED, NOT_RUN_STOPPED]);
  assert.ok(sent[2].content.some((b: any) => b.text === SENT_BACK_NOTE));
});

test("Stop while a card waits on the API loop: the card comes down, the run is stopped, and a yes after it runs nothing", async () => {
  const ran: string[] = [];
  const bash = tool("bash", async ({ command }) => ((await ask({ kind: "shell", title: "Run it?", body: command })) === "y" ? (ran.push(command), `ran ${command}`) : "declined"));
  script = () => ({ tools: [{ name: "bash", input: { command: "git push" } }] });
  let finished!: Promise<any>;
  const work = enqueue({ label: "stop-card", run: (signal, id) => (finished = withExpedition({ id, signal }, () => runAgent(specWith([bash]) as any, "Push it", { plain: true }))) });
  while (!openAsks().length) await soon();
  const [card] = openAsks();
  stopWork(work.id);
  const r = await finished;
  assert.equal(r.status, "stopped");
  assert.deepEqual(openAsks(), []);
  assert.ok(events.some((e) => e.type === "answered" && e.id === card.id && e.answer === "n"), "the page is told it's down");
  assert.equal(answerAsk(card.id, "y"), false);
  assert.equal(wasWithdrawn(card.id), true);
  assert.deepEqual(ran, []);
});

test("a call already under way when Stop comes puts up no card: on a stopped run, a question is answered no at once", async () => {
  let pressed!: () => void;
  const stopped = new Promise<void>((ok) => { pressed = ok; });
  const controller = new AbortController();
  let answered = "";
  // read_file runs side by side, so it's already going when the command starts; it asks only after Stop.
  const look = tool("read_file", async () => { await stopped; answered = await ask({ kind: "tool", title: "Allow it?", body: "read the secrets" }); return `answer: ${answered}`; });
  const bash = tool("bash", () => { controller.abort(); pressed(); return "ran"; });
  script = () => ({ tools: [{ name: "bash", input: { command: "make" } }, { name: "read_file", input: { path: "a" } }] });
  const r = await withExpedition({ id: "e-gap", signal: controller.signal }, () => runAgent(specWith([look, bash]) as any, "Look and build", { plain: true }));
  assert.equal(r.status, "stopped");
  assert.equal(answered, "n");
  assert.deepEqual(openAsks(), []);
  assert.equal(events.filter((e) => e.type === "ask").length, 0);

  // ask() itself, on a run already stopped: no card, no event, a no.
  const said = await withExpedition({ id: "e-gone", signal: AbortSignal.abort() }, () => ask({ kind: "shell", title: "Run it?", body: "rm -rf build" }));
  assert.equal(said, "n");
  assert.deepEqual(openAsks(), []);
  assert.equal(events.filter((e) => e.type === "ask").length, 0);
});

test("stopped by the outpost closing: the calls that never started aren't in the journal, and the run picked up after the restart sends a valid transcript", async () => {
  const ran: string[] = [];
  const controller = new AbortController();
  const bash = tool("bash", ({ command }) => {
    ran.push(command);
    if (ran.length === 1) { markCampClosing(true); controller.abort(); } // the outpost closes under it
    return `ran ${command}`;
  });
  const write = tool("write_file", ({ path }) => { ran.push(`write ${path}`); return "written"; });
  script = () => ({ tools: [
    { name: "bash", input: { command: "make build" } },
    { name: "write_file", input: { path: "notes.md", content: "x" } },
    { name: "bash", input: { command: "git push" } },
  ] });
  try {
    const r = await withExpedition({ id: "e-close", thread: "t-close", signal: controller.signal }, () => runAgent(specWith([bash, write]) as any, "Build, note, push", { plain: true }));
    assert.equal(r.status, "stopped");
  } finally { markCampClosing(false); }
  assert.deepEqual(ran, ["make build"]);
  const journal = readFileSync(`${OPS_DIR}/t-close_scribe.jsonl`, "utf8").trim().split("\n").map((l) => JSON.parse(l));
  assert.deepEqual(journal.filter((x) => x.kind === "started").map((x) => x.tool), ["bash"], "only the call that ran is journaled as started");

  // After the restart, a reply to it: picked up from what was on disk, every call answered.
  api.seen.length = 0; ran.length = 0;
  let turn = 0;
  script = () => (turn++ === 0 ? { tools: [{ name: "write_file", input: { path: "notes.md", content: "x" } }] } : { text: "Done now." });
  const next = await withExpedition({ id: "e-after", thread: "t-close", replyTo: "e-close" }, () => runAgent(specWith([bash, write]) as any, "carry on", { plain: true }));
  assert.equal(next.status, "done");
  const sent = runRequests()[0].body.messages;
  assertWellFormed(sent, "what was sent after the restart");
  assert.ok(sent.at(-1).content.some((b: any) => b.text === RESTORED_NOTE));
  assert.deepEqual(ran, ["write notes.md"], "the write that never started runs now, as a first try: the journal had nothing of it");
});
