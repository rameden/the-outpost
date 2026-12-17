// A run a trigger started is still unattended when the outpost picks it up after a restart (U8, the
// gap #639 left): its plan goes ahead without a card, and at the "god" approval level a command
// that would run outside the sandbox is refused rather than run, as it was before the restart. A
// Resume you press carries it on the same way; a message you type into that conversation is
// yours, and is attended.
// The restart is played in one process: the queue's file and the turn record as a kill leaves
// them, then the start's restoreQueue. Against a fake API.
import { test, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { enterSandbox } from "../helpers/sandbox.ts";
import { startFakeApi, isFirstTurn, lastToolResults, whoAsks, type Reply } from "../helpers/fake-api.ts";

enterSandbox("trigger-restart");
let script: (body: any) => Reply | Promise<Reply> = () => ({ text: "ok" });
const api = await startFakeApi((body) => script(body));
process.env.ANTHROPIC_BASE_URL = api.url; // must be set before src/services/run/agent.service.ts loads

const scratch = realpathSync.native(mkdtempSync(join(tmpdir(), "outpost-trigger-restart-")));
const repo = join(scratch, "web");
mkdirSync(repo);
const git = (...args: string[]) => execFileSync("git", args, { cwd: repo, encoding: "utf8" }).trim();
git("init", "-q", "-b", "main");
git("config", "user.email", "test@example.com");
git("config", "user.name", "Test");
writeFileSync(join(repo, "app.txt"), "v1\n");
git("add", "-A");
git("commit", "-qm", "first");

const { addLink } = await import("../../src/services/projects/links.service.ts");
const { setApprovalLevel } = await import("../../src/services/outposts/settings.service.ts");
const { recordTurn, turnOf } = await import("../../src/stores/threads.store.ts");
const { QUEUE_PATH } = await import("../../src/stores/queuefile.store.ts");
await import("../../src/services/jobs/trigger-work.service.ts"); // (the trigger's side, as the server loads it)
const { sendMessage } = await import("../../src/services/run/send.service.ts");
const { restoreQueue, runningWork, queuedWork } = await import("../../src/services/run/queue.service.ts");
const { setAsker } = await import("../../src/services/run/ask.service.ts");
const { onEvent } = await import("../../src/services/run/events.service.ts");
const { rl } = await import("../../src/tools/tools.tool.ts");
after(async () => { rl.close(); await api.close(); rmSync(scratch, { recursive: true, force: true }); });

const link = addLink(repo, "write");
setApprovalLevel("god"); // every command runs without asking, outside the sandbox: unless nobody is there

const asked: any[] = [];
setAsker(async (q: any) => { asked.push(q); return "y"; });
const events: any[] = [];
onEvent((e) => events.push(e));
const made = join(repo, "made.txt");
beforeEach(() => { events.length = 0; asked.length = 0; shellTries.length = 0; rmSync(made, { force: true }); });

const ended = (n = 1) => new Promise<void>((ok, no) => {
  const giveUp = setTimeout(() => no(new Error(`no run ended: ${JSON.stringify(events.map((e) => e.type))}`)), 30_000);
  const check = () => (events.filter((e) => e.type === "expedition_end").length >= n && runningWork().size === 0 && queuedWork().length === 0
    ? (clearTimeout(giveUp), ok()) : setTimeout(check, 10));
  check();
});

// The Quartermaster plans two steps (a plan that would wait for a yes) and sends the Artificer,
// who runs a command outside the sandbox: at "god" level that goes without asking, if anyone is there.
const shellTries: string[] = [];
script = (b: any): Reply => {
  const who = whoAsks(b), res = lastToolResults(b);
  if (who === "Artificer") {
    if (isFirstTurn(b)) return { tools: [{ name: "bash", input: { command: `touch ${made}`, unsandboxed: true } }] };
    shellTries.push(res);
    return { text: `Artificer: ${res}` };
  }
  if (isFirstTurn(b)) return { tools: [{ name: "submit_plan", input: { plan: "1. Artificer adds left-pad\n2. (after 1) Artificer wires it in" } }] };
  if (/Approved|approved/.test(res) && !/Artificer:/.test(res)) return { tools: [{ name: "dispatch", input: { adventurer: "artificer", brief: "add left-pad", step: 1 } }] };
  return { text: `Report: ${res.slice(0, 400)}` };
};

const CUT = "cut-off-trigger-run";
const BY = "trigger:issues";
let lastRun = CUT; // the conversation's latest run, for the reply below
const trigger = { trigger: { name: "issues", kind: "github-issue" as const, task: "Do what the issue asks.", link: link.name },
  item: { id: "#1", title: "Add left-pad", url: "https://example.com/1", body: "Please add left-pad." }, by: BY };

test("a trigger's run cut off by a restart is picked up unattended: no card, and at god level its command isn't run outside the sandbox", async () => {
  // As the kill left it: the run on record as started by the trigger, still "running", and in the queue's file as running.
  recordTurn({ thread: CUT, expedition: CUT, agent: "quartermaster", direct: false, task: "Issue #1: Add left-pad", reply: "", status: "running", by: BY });
  mkdirSync(join(QUEUE_PATH, ".."), { recursive: true });
  writeFileSync(QUEUE_PATH, JSON.stringify({ queued: [], running: [{ id: CUT, label: BY, task: "Issue #1: Add left-pad", thread: CUT, trigger }] }));

  restoreQueue(); // the next start
  await ended();
  const start = events.find((e) => e.type === "expedition_start");
  assert.ok(start && start.id !== CUT, "it was picked up, as a run of its own");
  assert.deepEqual(events.filter((e) => e.type === "ask").map((e) => e.kind), [], "no card goes up");
  assert.deepEqual(asked, []);
  assert.match(shellTries.join("\n"), /^Not run: .*nobody here to approve/m, "the command is refused, as before the restart");
  assert.equal(existsSync(made), false, "nothing ran outside the sandbox");
  assert.equal(turnOf(start.id)?.by, BY, "the picked-up run is on record as the trigger's, so a second restart picks it up the same way");

  // A Resume you press on it carries it on as it was started.
  const resumed = await sendMessage({ resume: start.id, text: "" } as any);
  assert.equal(resumed.status, 200, JSON.stringify(resumed.body));
  await ended(2);
  assert.deepEqual(asked, [], "no card on a Resume of it either");
  assert.equal(existsSync(made), false);
  assert.equal(turnOf((resumed.body as any).id)?.by, BY);
  lastRun = (resumed.body as any).id;
});

test("a message you type into that conversation is yours: it is attended, so at god level the command runs and the plan asks", async () => {
  const sent = await sendMessage({ text: "Carry on with the issue.", replyTo: lastRun } as any);
  assert.equal(sent.status, 200, JSON.stringify(sent.body));
  await ended();
  assert.deepEqual(asked.map((q) => q.kind), ["plan"], "its plan waits for your yes");
  assert.equal(existsSync(made), true, "at god level the command ran, without asking");
  assert.equal(turnOf((sent.body as any).id)?.by, undefined);
});
