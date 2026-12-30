// The real turn that writes a walkthrough's stops (stops.service.ts), against a stand-in for the
// Messages API: what's sent, that nothing of it reaches the feed or anyone's record, and the second ask.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { enterSandbox } from "../../../tests/helpers/sandbox.ts";
import { startFakeApi, systemText } from "../../../tests/helpers/fake-api.ts";
import type { Facts } from "../../shared/walkthrough.ts";

enterSandbox("walkstops-turn");
let script: (body: any) => any = () => ({ text: "{}" });
const api = await startFakeApi((body) => script(body));
process.env.ANTHROPIC_BASE_URL = api.url;

const { writeStops } = await import("./stops.service.ts");
const { onEvent } = await import("../run/events.service.ts");
const { allQuests } = await import("../../stores/questlog.store.ts");
const { allTurns } = await import("../../stores/threads.store.ts");
const { runningWork, queuedWork } = await import("../run/queue.service.ts");
const { rl } = await import("../../tools/tools.tool.ts");
after(async () => { rl.close(); await api.close(); });

const facts: Facts = {
  base: "b".repeat(40), head: "a".repeat(40), files: 1, added: 1, removed: 1, moved: [], uses: [], callers: [], hubs: [], repeats: [], unfollowed: [], callersCut: [],
  pieces: [{ id: "tally.ts#tally", file: "tally.ts", name: "tally", kind: "function", state: "changed", test: false, line: 1, endLine: 3, added: 1, removed: 1,
    edits: [{ id: "tally.ts#tally@1", line: 2, was: 2, added: ["  return n + 2;"], removed: ["  return n + 1;"] }] }],
};
const stops = (more: object = {}) => JSON.stringify({ title: "Counting by two", notInStop: [],
  stops: [{ title: "By two", words: "tally() adds two.", watch: [], say: "The tally goes up by two.", check: { q: "By how much?", a: "Two." }, script: "tally now adds two.", edits: ["e1"], ...more }] });
const ask = (id: string) => writeStops({ id, facts, commits: [{ subject: "Count by two", body: "" }], size: "card", model: "claude-haiku-5-5", signal: new AbortController().signal });

test("one request with no tools: the facts in what it's told, the ask as its only message", async () => {
  const events: string[] = [];
  const off = onEvent((e) => events.push(e.type));
  script = () => ({ text: stops(), usage: { input_tokens: 2100, output_tokens: 180 } });
  const built = await ask("walk-1");
  off();
  assert.equal(api.seen.length, 1);
  const { body } = api.seen[0];
  assert.equal(body.model, "claude-haiku-5-5");
  assert.ok(!body.tools?.length, "it's handed no tools");
  assert.deepEqual(body.messages.map((m: any) => m.role), ["user"]);
  assert.match(JSON.stringify(body.messages[0].content), /Write the stops for this change\./);
  const system = systemText(body);
  assert.match(system, /You explain a code change to the person who owns it/);
  assert.match(system, /## The facts of the change\n\n## The change\n1 file, \+1 −1\./);
  assert.match(system, /function tally\(\) · changed · line 1 · \+1 −1\n\[e1\] line 2\n-  return n \+ 1;\n\+  return n \+ 2;/);
  assert.doesNotMatch(system, /You are the \w+/, "it's no crew member");

  assert.deepEqual({ checked: built.checked, asks: built.asks, edits: built.stops.stops[0].edits, input: built.usage.input, output: built.usage.output },
    { checked: true, asks: 1, edits: ["tally.ts#tally@1"], input: 2100, output: 180 });
  assert.ok(built.costUsd > 0);
  // Beside everything: no turn of any conversation, nothing in the feed, nothing queued, and on
  // the log as the outpost's own small job, under no run and nobody's name.
  assert.deepEqual(events.filter((e) => e !== "changed"), []);
  assert.deepEqual(allTurns(), []);
  assert.equal(runningWork().size + queuedWork().length, 0);
  const log = allQuests();
  assert.deepEqual(log.map((l) => [l.kind, l.task, l.expedition, l.status]), [["small", "A walkthrough's stops", undefined, "done"]]);
});

test("an answer that fails the check is asked for again in a second request, told what failed", async () => {
  api.seen.length = 0;
  script = (body) => (JSON.stringify(body.messages).includes("didn't pass the check") ? { text: stops() } : { text: stops({ words: "tally() now calls bump()." }) });
  const built = await ask("walk-2");
  assert.equal(api.seen.length, 2);
  assert.match(JSON.stringify(api.seen[1].body.messages[0].content), /names bump, which the facts don't have as a piece, a hub or a caller/);
  assert.deepEqual({ checked: built.checked, asks: built.asks, input: built.usage.input }, { checked: true, asks: 2, input: 200 });
});

test("a reply the model declined ends the build", async () => {
  script = () => ({ text: "", stop: "refusal" });
  await assert.rejects(ask("walk-3"), /declined/);
});
