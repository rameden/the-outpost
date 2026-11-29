// A run stopped by the outpost closing (a restart, an update) against one you stopped yourself:
// the first is left to be picked up, as a crash would leave it; the second is over.
import { test, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { enterSandbox } from "../../../tests/helpers/sandbox.ts";
import { startFakeApi, type Reply } from "../../../tests/helpers/fake-api.ts";

enterSandbox("agent");
let script: (body: any) => Reply | Promise<Reply> = () => ({ text: "ok" });
const api = await startFakeApi((body) => script(body));
process.env.ANTHROPIC_BASE_URL = api.url; // must be set before agent.service.ts loads

const { runAgent } = await import("./agent.service.ts");
const { withExpedition } = await import("./context.service.ts");
const { markCampClosing, OPS_DIR } = await import("./oplog.service.ts");
const { RUNS_DIR } = await import("../../stores/runstore.store.ts");
const { rl } = await import("../../tools/tools.tool.ts");
after(async () => { markCampClosing(false); rl.close(); await api.close(); });
beforeEach(() => { api.seen.length = 0; markCampClosing(false); });

// A shell that pushes at once and hangs on anything else until the run is stopped.
function crew(ran: string[], signal: AbortSignal) {
  const bash = { def: { name: "bash", description: "run", input_schema: { type: "object" as const, properties: { command: { type: "string" } } } },
    run: async ({ command }: any) => {
      ran.push(command);
      if (command === "git push") return "pushed";
      if (signal.aborted) return "ran a second time";
      await new Promise((_, no) => signal.addEventListener("abort", () => no(new Error("aborted")), { once: true }));
      return "";
    } };
  return { id: "scribe" as const, name: "Scribe", emoji: "📜", role: "test", persona: "test", tools: [bash], skillDirs: [] };
}
const kinds = (thread: string) => readFileSync(`${OPS_DIR}/${thread}_scribe.jsonl`, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l).kind);
// Push, then a long deploy: whoever stops the run does it while the deploy is under way.
async function runUntilStopped(thread: string, id: string, stop: (c: AbortController) => void) {
  const c = new AbortController();
  const ran: string[] = [];
  let turn = 0;
  script = () => [{ tools: [{ name: "bash", input: { command: "git push" } }] }, { tools: [{ name: "bash", input: { command: "./deploy.sh" } }] }][turn++] ?? { text: "done" };
  const going = withExpedition({ id, thread, signal: c.signal }, () => runAgent(crew(ran, c.signal) as any, "Push, then deploy", { plain: true }));
  while (!ran.includes("./deploy.sh")) await new Promise((ok) => setTimeout(ok, 5));
  stop(c);
  return { r: await going, ran };
}

test("a run stopped by the outpost closing keeps its journal and transcript, and a reply after the restart doesn't push twice", async () => {
  const { r } = await runUntilStopped("t-close", "e1", (c) => { markCampClosing(); c.abort(); });
  assert.equal(r.status, "stopped");
  assert.deepEqual(kinds("t-close"), ["run_start", "started", "done", "started"], "left open, the deploy without an outcome: as a kill would leave it");
  const file = `${RUNS_DIR}/t-close_scribe.json`;
  assert.ok(existsSync(file), "the transcript is on disk before the process goes");
  assert.equal(JSON.parse(readFileSync(file, "utf8")).run.startsWith("e1:"), true);

  // The outpost is back, and you reply to the run that was cut off. It tries the deploy again.
  markCampClosing(false);
  api.seen.length = 0;
  const ran: string[] = [];
  let turn = 0;
  script = () => [{ tools: [{ name: "bash", input: { command: "./deploy.sh" } }] }, { text: "Checked: it hadn't deployed." }][turn++] ?? { text: "done" };
  const next = await withExpedition({ id: "e2", thread: "t-close", replyTo: "e1" }, () => runAgent(crew(ran, AbortSignal.abort()) as any, "carry on", { plain: true }));
  assert.equal(next.status, "done");
  const first = JSON.stringify(api.seen[0].body.messages);
  assert.match(first, /Push, then deploy[\s\S]*pushed[\s\S]*Interrupted/, "it carries on from its own transcript: the push made, the deploy cut off");
  assert.deepEqual(ran, [], "the deploy that may have got half-way isn't run blind a second time");
  assert.match(JSON.stringify(api.seen[1].body.messages.at(-1)), /its outcome was never recorded/, "it's told to check first");
  assert.equal(existsSync(file), false, "over now, on its own terms");
  assert.equal(kinds("t-close").includes("started"), false);
});

test("a run you stopped yourself is over: nothing of it is kept to pick up", async () => {
  const { r } = await runUntilStopped("t-stop", "e3", (c) => c.abort());
  assert.equal(r.status, "stopped");
  assert.deepEqual(kinds("t-stop"), ["run_start", "run_end"]);
  assert.equal(existsSync(`${RUNS_DIR}/t-stop_scribe.json`), false);
});
