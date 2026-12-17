// One turn's tool calls on the API loop (turntools.service.ts), with plain handlers and an
// AbortController in place of a model and a run: where Stop falls in the turn, what each call is
// answered with, and which calls run side by side.
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import type Anthropic from "@anthropic-ai/sdk";
import { enterSandbox } from "../../../tests/helpers/sandbox.ts";

enterSandbox("turntools");
const { runTurnTools } = await import("./turntools.service.ts");
const { NOT_RUN_STOPPED, SIDE_BY_SIDE } = await import("../../providers/camptools.provider.ts");
const { OpJournal, journaled, OPS_DIR } = await import("./oplog.service.ts");
const { rl } = await import("./terminal.service.ts");
after(() => rl.close()); // the terminal's prompt, which this file's imports open: it holds the process otherwise

type Handler = (input: any, ctx?: { opId?: string; refused?: () => void }) => Promise<any>;
const use = (name: string, n: number, input: object = {}): Anthropic.ToolUseBlock => ({ type: "tool_use", id: `t${n}`, name, input } as Anthropic.ToolUseBlock);
const later = (ms = 5) => new Promise((ok) => setTimeout(ok, ms));

// A turn: what each tool does, what the feed was told, and which handlers were reached.
function turn(handlers: Record<string, Handler>, signal?: AbortSignal) {
  const started: string[] = [], notices: string[] = [], reached: string[] = [];
  const map = new Map(Object.entries(handlers).map(([name, h]) => [name, (async (input: any, ctx?: any) => { reached.push(name); return h(input, ctx); }) as Handler]));
  return {
    started, notices, reached,
    run: (uses: Anthropic.ToolUseBlock[]) => runTurnTools(uses, { handlers: map as any, signal, who: "artificer", notice: (t) => notices.push(t), onTool: (b) => started.push(b.name) }),
  };
}

test("the calls the table uses: write_file, bash and edit_file go one at a time, read_file and grep side by side", () => {
  for (const name of ["write_file", "bash", "edit_file"]) assert.equal(SIDE_BY_SIDE.has(name), false, name);
  for (const name of ["read_file", "grep"]) assert.equal(SIDE_BY_SIDE.has(name), true, name);
});

// Where Stop falls in a turn of write_file, bash, edit_file. `ran`: the calls that reached their tool.
const STOPS: { when: string; stopAt: "before" | "write_file" | "bash"; ran: string[]; answers: string[]; notice: string | null }[] = [
  { when: "before the first call", stopAt: "before", ran: [], answers: [NOT_RUN_STOPPED, NOT_RUN_STOPPED, NOT_RUN_STOPPED],
    notice: "⏹ Stopped: 3 more tool calls in this turn weren't run (write_file, bash, edit_file)." },
  { when: "between the first call and the second", stopAt: "write_file", ran: ["write_file"], answers: ["wrote", NOT_RUN_STOPPED, NOT_RUN_STOPPED],
    notice: "⏹ Stopped: 2 more tool calls in this turn weren't run (bash, edit_file)." },
  { when: "during the second call, which answers as it stops", stopAt: "bash", ran: ["write_file", "bash"], answers: ["wrote", "Stopped by the user.", NOT_RUN_STOPPED],
    notice: "⏹ Stopped: 1 more tool call in this turn wasn't run (edit_file)." },
];
for (const c of STOPS) {
  test(`Stop ${c.when}: no call starts after it, and each that didn't is answered as not run`, async () => {
    const stop = new AbortController();
    if (c.stopAt === "before") stop.abort();
    const t = turn({
      write_file: async () => { if (c.stopAt === "write_file") stop.abort(); return "wrote"; },
      bash: async () => {
        if (c.stopAt !== "bash") return "ran";
        await later(); stop.abort();
        return "Stopped by the user.";
      },
      edit_file: async () => "edited",
    }, stop.signal);
    const uses = [use("write_file", 1), use("bash", 2), use("edit_file", 3)];
    const { results, notRun, calls } = await t.run(uses);
    assert.deepEqual(t.reached, c.ran);
    assert.deepEqual(t.started, c.ran, "the feed shows only the calls that started");
    assert.deepEqual(results.map((r) => r.content), c.answers);
    assert.deepEqual(results.map((r) => r.tool_use_id), ["t1", "t2", "t3"], "one answer for every call, in call order");
    assert.deepEqual(results.map((r) => !!r.is_error), c.answers.map((a) => a === NOT_RUN_STOPPED));
    assert.deepEqual([...notRun].map((i) => uses[i]!.name), ["write_file", "bash", "edit_file"].filter((n) => !c.ran.includes(n)));
    assert.deepEqual(t.notices, c.notice ? [c.notice] : []);
    assert.deepEqual(calls.map((x) => x.name), c.ran, "the router and the checks see only the calls that ran");
  });
}

test("a turn with no Stop runs every call and says nothing", async () => {
  const t = turn({ write_file: async () => "wrote", bash: async () => "ran" }, new AbortController().signal);
  const { results, notRun, calls } = await t.run([use("write_file", 1), use("bash", 2)]);
  assert.deepEqual(results.map((r) => r.content), ["wrote", "ran"]);
  assert.equal(notRun.size, 0);
  assert.deepEqual(t.notices, []);
  assert.deepEqual(calls, [{ name: "write_file", input: {}, output: "wrote", failed: false }, { name: "bash", input: {}, output: "ran", failed: false }]);
});

test("Stop during a serial call: a side-by-side call already under way finishes and keeps its result; the serial one after it doesn't start", async () => {
  const stop = new AbortController();
  let readDone = false;
  const t = turn({
    write_file: async () => { stop.abort(); return "wrote"; },
    read_file: async () => { await later(10); readDone = true; return "contents"; },
    bash: async () => "ran",
  }, stop.signal);
  const { results, notRun } = await t.run([use("write_file", 1), use("read_file", 2), use("bash", 3)]);
  assert.equal(readDone, true);
  assert.deepEqual(results.map((r) => r.content), ["wrote", "contents", NOT_RUN_STOPPED]);
  assert.deepEqual([...notRun], [2]);
});

test("TT-1: with Stop already pressed, a side-by-side call still starts (the loop checks Stop just before the turn, so it can't happen from there)", async () => {
  const stop = new AbortController();
  stop.abort();
  const t = turn({ read_file: async () => "contents", write_file: async () => "wrote" }, stop.signal);
  const { results, notRun } = await t.run([use("read_file", 1), use("write_file", 2)]);
  assert.deepEqual(t.reached, ["read_file"]);
  assert.deepEqual(results.map((r) => r.content), ["contents", NOT_RUN_STOPPED]);
  assert.deepEqual([...notRun], [1]);
});

// A turn where one call fails: the failure is that call's answer, and the turn goes on.
const FAILURES: { what: string; bash: Handler | undefined; answer: string }[] = [
  { what: "throws with stderr (stderr goes ahead of message)", bash: async () => { throw Object.assign(new Error("Command failed"), { stderr: "fatal: not a git repository" }); }, answer: "Error: fatal: not a git repository" },
  { what: "throws with only a message", bash: async () => { throw new Error("no such file"); }, answer: "Error: no such file" },
  { what: "isn't a tool the run has", bash: undefined, answer: "Unknown tool: bash" },
];
for (const f of FAILURES) {
  test(`a turn of several calls where one ${f.what}: it's answered as failed and the next call still runs`, async () => {
    const t = turn({ write_file: async () => "wrote", ...(f.bash ? { bash: f.bash } : {}), edit_file: async () => "edited" });
    const { results, notRun, calls } = await t.run([use("write_file", 1), use("bash", 2), use("edit_file", 3)]);
    assert.deepEqual(results.map((r) => r.content), ["wrote", f.answer, "edited"]);
    assert.deepEqual(results.map((r) => !!r.is_error), [false, true, false]);
    assert.equal(notRun.size, 0);
    assert.deepEqual(t.started, ["write_file", "bash", "edit_file"], "the feed shows the failed call too");
    assert.deepEqual(calls.map((c) => c.failed), [false, true, false]);
    assert.equal(calls[1]!.output, f.answer);
  });
}

test("results stay in call order whatever order the side-by-side calls finish in, and the side-by-side calls overlap", async () => {
  let going = 0, most = 0;
  const slow = (ms: number, out: string): Handler => async () => { going++; most = Math.max(most, going); await later(ms); going--; return out; };
  const t = turn({ read_file: slow(20, "first"), grep: slow(1, "second") });
  const { results } = await t.run([use("read_file", 1), use("grep", 2)]);
  assert.deepEqual(results.map((r) => r.content), ["first", "second"]);
  assert.equal(most, 2, "both were going at once");
});

test("a serial call never starts before the one before it has settled, and side-by-side calls start first in the feed", async () => {
  let going = 0, most = 0;
  const one = (out: string): Handler => async () => { going++; most = Math.max(most, going); await later(5); going--; return out; };
  const t = turn({ write_file: one("wrote"), bash: one("ran"), read_file: async () => "contents" });
  const { results } = await t.run([use("write_file", 1), use("bash", 2), use("read_file", 3)]);
  assert.equal(most, 1);
  assert.deepEqual(t.started, ["read_file", "write_file", "bash"], "the feed's tool events: side-by-side calls as the turn starts, then the rest in order");
  assert.deepEqual(results.map((r) => r.content), ["wrote", "ran", "contents"]);
});

// A journaled call held back or refused: what the turn answers it with, and what the journal keeps.
const journalOf = (task: string) => `${OPS_DIR}/${task.replace(/[^\w.-]+/g, "_")}.jsonl`;
const kinds = (task: string) => readFileSync(journalOf(task), "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l).kind);
const push = { command: "git push origin main" };
const shellDef = { name: "bash", description: "run", input_schema: { type: "object" as const, properties: {} } };

test("a call held back (started before, no outcome on record) is answered as a failure and never reaches its tool", async () => {
  const first = new OpJournal("tt-held:artificer", "e1:q1:artificer:1", undefined, "e1");
  first.begin();
  first.started(first.opId("bash", push), "bash");
  first.abandon();
  const next = new OpJournal("tt-held:artificer", "e2:q1:artificer:2", "e1", "e2");
  next.begin();
  let ran = false;
  const bash = journaled({ def: shellDef, run: async () => { ran = true; return "pushed"; } } as any, next, () => {}).run!;
  const t = turn({ bash });
  const { results, calls } = await t.run([use("bash", 1, push)]);
  next.end();
  assert.equal(ran, false);
  assert.match(String(results[0]!.content), /^Error: Not run: this exact call \(operation [^)]+\) started earlier in this task but its outcome was never recorded/);
  assert.equal(results[0]!.is_error, true);
  assert.deepEqual(calls.map((c) => c.failed), [true]);
});

test("a call its tool says was refused is answered with what the tool said, and the journal has it as not run", async () => {
  const j = new OpJournal("tt-refused:artificer", "e1:q1:artificer:1", undefined, "e1");
  j.begin();
  const bash = journaled({ def: shellDef, run: async (_: any, ctx: any) => { ctx.refused(); return "Not run: you said no."; } } as any, j, () => {}).run!;
  const t = turn({ bash, write_file: async () => "wrote" });
  const { results, notRun } = await t.run([use("bash", 1, push), use("write_file", 2)]);
  const journal = kinds("tt-refused:artificer");
  j.end();
  assert.deepEqual(results.map((r) => r.content), ["Not run: you said no.", "wrote"]);
  assert.deepEqual(results.map((r) => !!r.is_error), [false, false], "a refusal is the tool's answer, not a failure of the turn");
  assert.equal(notRun.size, 0, "it reached its tool, so it isn't one of the calls Stop kept from starting");
  assert.deepEqual(journal, ["run_start", "started", "not_run"]);
});

test("Stop before a journaled call: it never reaches the journal, and the transcript's answer is the one a pick-up recognises", async () => {
  const j = new OpJournal("tt-stop:artificer", "e1:q1:artificer:1", undefined, "e1");
  j.begin();
  const stop = new AbortController();
  const bash = journaled({ def: shellDef, run: async () => "pushed" } as any, j, () => {}).run!;
  const t = turn({ write_file: async () => { stop.abort(); return "wrote"; }, bash }, stop.signal);
  const { results } = await t.run([use("write_file", 1), use("bash", 2, push)]);
  j.abandon(true);
  assert.deepEqual(results[1], { type: "tool_result", tool_use_id: "t2", content: NOT_RUN_STOPPED, is_error: true });
  assert.deepEqual(kinds("tt-stop:artificer"), ["run_start", "run_stopped"], "nothing of the call is on record");
});
