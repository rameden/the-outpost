// A side question reads a conversation and leaves it as it was: its tools can't write, the run
// that's going is told nothing, and its answer joins the conversation only when you add it.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { enterSandbox } from "../../../tests/helpers/sandbox.ts";

enterSandbox("side");
const { askSide, addSideToConversation, sayingNow, setSideRunnerForTests, sideSpec, sideThread, sideContext, transcriptText, stopSide } = await import("./side.service.ts");
const { recordTurn, threadFor, THREADS_PATH, SIDES_PATH } = await import("../../stores/threads.store.ts");
const { besideWork, enqueue, queuedWork, runningWork, stopWork } = await import("./queue.service.ts");
const { setParallelLimit } = await import("../outposts/settings.service.ts");
const { rl } = await import("./terminal.service.ts");
after(() => rl.close()); // the terminal's reader holds the process open otherwise
const { onEvent, emit } = await import("./events.service.ts");
const { newSteering } = await import("./context.service.ts");
const { RUNS_DIR } = await import("../../stores/runstore.store.ts");

const nameOf = (t: { def: object }) => ("name" in t.def ? String(t.def.name) : String((t.def as { type?: string }).type));
const settled = async (thread: string) => { for (let i = 0; i < 200 && sideThread(thread).some((s) => s.status === "running"); i++) await new Promise((r) => setTimeout(r, 5)); };

test("a side run's tools only read", () => {
  const names = sideSpec().tools.map(nameOf);
  assert.deepEqual([...names].sort(), ["find_references", "git", "grep", "outline", "read_file", "symbols", "web_search"]);
  for (const n of names) assert.doesNotMatch(n, /write|edit|bash|shell|dispatch|ask_user|remember|schedule|process|browser/);
});

test("a side question during a run leaves the run, its transcript and the conversation as they were", async () => {
  recordTurn({ thread: "c1", expedition: "r1", agent: "quartermaster", direct: false, task: "Build the importer", reply: "", status: "running" });
  // The run's own transcript, as it's saved while it works.
  mkdirSync(RUNS_DIR, { recursive: true });
  const saved = `${RUNS_DIR}/c1_quartermaster.json`;
  writeFileSync(saved, JSON.stringify({ v: 1, run: "r1::quartermaster:1", agent: "quartermaster", model: "m", turn: 2, savedAt: 1, authors: [], ops: [],
    messages: [{ role: "user", content: "Build the importer" }, { role: "assistant", content: [{ type: "text", text: "Reading the schema first." }] }] }));
  const steering = newSteering(); // what the run would be told while it works
  const threadsBefore = readFileSync(THREADS_PATH, "utf8"), savedBefore = readFileSync(saved, "utf8");
  const events: string[] = [];
  const off = onEvent((e) => events.push(e.type === "changed" ? `changed:${e.what}` : e.type));

  let told = "";
  let release!: () => void;
  const held = new Promise<void>((r) => { release = r; });
  setSideRunnerForTests(async ({ thread, question }) => {
    told = sideContext(thread)?.system ?? "";
    await held;
    return { text: `About "${question}": it's reading the schema.`, status: "done" };
  });
  const turn = askSide("c1", "  what is it doing?  ");
  assert.equal(turn.question, "what is it doing?");
  assert.ok(besideWork().has(turn.id), "it started at once, taking a parallel place");
  assert.equal(sideThread("c1")[0].status, "running");
  release();
  await settled("c1");
  off();

  const [s] = sideThread("c1");
  assert.equal(s.status, "done");
  assert.match(s.answer, /reading the schema/);
  assert.ok(!besideWork().has(turn.id));
  assert.match(told, /Build the importer/); // it was shown the conversation
  assert.equal(readFileSync(THREADS_PATH, "utf8"), threadsBefore, "no turn was added to the conversation");
  assert.equal(readFileSync(saved, "utf8"), savedBefore, "the run's transcript wasn't touched");
  assert.deepEqual(steering.messages, [], "the run was told nothing");
  assert.deepEqual([...new Set(events)].sort(), ["changed:queue", "changed:side"], "nothing went to the feed: only the pings that say to look again");
  assert.ok(!threadFor("r1")!.history.includes("reading the schema"), "its answer is no part of the conversation");
  setSideRunnerForTests(null);
});

test("a follow-up on the side is told what was asked there before", async () => {
  let told = "";
  setSideRunnerForTests(async ({ id, thread }) => { told = sideContext(thread, sideThread(thread).filter((s) => s.id !== id))?.system ?? ""; return { text: "Yes.", status: "done" }; });
  askSide("c1", "and is that the slow part?");
  await settled("c1");
  assert.match(told, /Asked on the side before/);
  assert.match(told, /what is it doing\?/);
  assert.equal(sideThread("c1").length, 2);
  setSideRunnerForTests(null);
});

test("Add to conversation makes the answer a note the next turn reads, without a run", () => {
  const [first] = sideThread("c1");
  const threadsBefore = readFileSync(THREADS_PATH, "utf8");
  const events: string[] = [];
  const off = onEvent((e) => events.push(e.type === "changed" ? `changed:${e.what}` : e.type));
  const added = addSideToConversation("c1", first.id);
  addSideToConversation("c1", first.id); // again: still one note
  off();
  assert.ok(added.added);
  assert.equal(added.after, "r1"); // the run the page shows it under
  assert.deepEqual(events, ["changed:side"], "once, and nothing in the feed");
  assert.equal(readFileSync(THREADS_PATH, "utf8"), threadsBefore, "no run was started or rewritten");
  const history = threadFor("r1")!.history;
  assert.match(history, /asked a question on the side/);
  assert.match(history, /it's reading the schema/);
  assert.ok(!history.includes("Yes."), "an answer that wasn't added stays on the side");
});

test("one that's being answered takes a parallel place, and Stop ends it", async () => {
  setParallelLimit(1);
  setSideRunnerForTests(({ signal }) => new Promise((_, no) => signal.addEventListener("abort", () => no(new Error("stopped")))));
  const side = askSide("c1", "how long will this take?");
  const w = enqueue({ label: "expedition", run: async () => {} });
  assert.ok(queuedWork().includes(w), "work sent meanwhile waits: the limit is one, and the side question has it");
  assert.equal(runningWork().size, 0, "and it's no run of the conversation's");
  assert.equal(stopSide(side.id), true);
  await settled("c1");
  assert.equal(sideThread("c1").at(-1)!.status, "stopped");
  await new Promise((r) => setImmediate(r));
  assert.ok(!queuedWork().includes(w), "the place is free again, so what waited has started");
  stopWork();
  setParallelLimit(3);
  setSideRunnerForTests(null);
});

test("a reply that's still being written can be read, until it's whole", () => {
  emit({ type: "text_delta", who: "Chat", emoji: "💬", depth: 0, delta: "Edda Marrow had kept ", expeditionId: "r9" });
  emit({ type: "text_delta", who: "Chat", emoji: "💬", depth: 0, delta: "the light.", expeditionId: "r9" });
  assert.equal(sayingNow("r9"), "Chat is writing:\nEdda Marrow had kept the light.");
  emit({ type: "text", who: "Chat", emoji: "💬", depth: 0, text: "Edda Marrow had kept the light.", expeditionId: "r9" });
  assert.equal(sayingNow("r9"), ""); // (the whole reply is in the feed's record from here)
});

test("refusals: nothing asked, no such conversation, nothing finished to add", () => {
  assert.throws(() => askSide("c1", "   "), /Ask something/);
  assert.throws(() => askSide("nowhere", "hello?"), /no conversation/);
  assert.throws(() => addSideToConversation("c1", "missing"), /can't be found/);
  assert.equal(stopSide("missing"), false);
  assert.ok(existsSync(SIDES_PATH));
});

test("a run's transcript reads as what it said and did, newest part kept", () => {
  const text = transcriptText([
    { role: "user", content: "the request" },
    { role: "assistant", content: [{ type: "text", text: "Looking." }, { type: "tool_use", id: "a", name: "mcp__camp__read_file", input: { path: "a.ts" } }] },
    { role: "user", content: [{ type: "tool_result", tool_use_id: "a", content: "export const a = 1;" }] },
  ]);
  assert.equal(text, 'It said: Looking.\nIt called read_file({"path":"a.ts"})\n  → export const a = 1;');
  assert.match(transcriptText([{ role: "user", content: "q" }, { role: "assistant", content: "x".repeat(500) }], 100), /^\[… earlier steps left out …\]/);
});

test("a side question waits for a limit on the whole plan or on its own model, and for no other", async () => {
  const { noteRateLimit, resetLimitsForTests } = await import("../../stores/limits.store.ts");
  const { rmSync } = await import("node:fs");
  const { LIMITS_PATH } = await import("../../stores/limits.store.ts");
  const runtime = process.env.CAMP_RUNTIME;
  process.env.CAMP_RUNTIME = "claude-code";
  setSideRunnerForTests(async () => ({ text: "Yes.", status: "done" }));
  const refused = (type: string) => { rmSync(LIMITS_PATH, { force: true }); resetLimitsForTests(); noteRateLimit({ status: "rejected", rateLimitType: type, resetsAt: Math.floor(Date.now() / 1000) + 3600 }); };
  try {
    refused("seven_day_opus");
    askSide("c1", "still there?");
    await settled("c1");
    for (const type of ["five_hour", "model:Haiku"]) {
      refused(type);
      assert.throws(() => askSide("c1", "and now?"), /limit is used up\. It resets .*\. A side question can't be answered until then\.$/, type);
    }
  } finally {
    rmSync(LIMITS_PATH, { force: true }); resetLimitsForTests(); setSideRunnerForTests(null);
    if (runtime === undefined) delete process.env.CAMP_RUNTIME; else process.env.CAMP_RUNTIME = runtime;
  }
});
