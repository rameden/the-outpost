// A run a trigger starts has nobody at the page, so it runs unattended, as a scheduled job's does:
// its plan goes ahead without a card, what would need a yes is refused at once and reported, and
// its parallel slot is free again when it ends, for the next firing (row A6). A pull request's
// feedback brought to the crew with a click from the brief is still yours to approve.
// Against a fake API, with a stand-in for GitHub.
import { test, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { enterSandbox } from "../helpers/sandbox.ts";
import { startFakeApi, isFirstTurn, lastToolResults, whoAsks, type Reply } from "../helpers/fake-api.ts";

enterSandbox("trigger-unattended");
let script: (body: any) => Reply | Promise<Reply> = () => ({ text: "ok" });
const api = await startFakeApi((body) => script(body));
process.env.ANTHROPIC_BASE_URL = api.url; // must be set before src/services/run/agent.service.ts loads

const scratch = realpathSync.native(mkdtempSync(join(tmpdir(), "outpost-trigger-")));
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
const { saveTriggers, loadTriggers, defaultSources } = await import("../../src/services/jobs/triggers.service.ts");
const { pollTriggers, startFromPull } = await import("../../src/services/jobs/trigger-work.service.ts");
const { runningWork, queuedWork } = await import("../../src/services/run/queue.service.ts");
const { setAsker } = await import("../../src/services/run/ask.service.ts");
const { onEvent } = await import("../../src/services/run/events.service.ts");
const { rl } = await import("../../src/tools/tools.tool.ts");
after(async () => { rl.close(); await api.close(); });

const link = addLink(repo, "write");

// Whatever asks is answered yes at once, so a card that went up shows as an event rather than a hang.
const asked: any[] = [];
setAsker(async (q: any) => { asked.push(q); return "y"; });
const events: any[] = [];
onEvent((e) => events.push(e));
beforeEach(() => { events.length = 0; asked.length = 0; api.seen.length = 0; });

const ended = (n: number) => new Promise<void>((ok) => {
  const check = () => (events.filter((e) => e.type === "expedition_end").length >= n && runningWork().size === 0 && queuedWork().length === 0 ? ok() : setTimeout(check, 10));
  check();
});

// The Quartermaster plans two steps (a plan that would wait for a yes) and sends the Artificer,
// who tries a command that would have to run outside the sandbox (one that would wait for a yes).
const shellTries: string[] = [];
const planAndShell = (b: any): Reply => {
  const who = whoAsks(b), res = lastToolResults(b);
  if (who === "Artificer") {
    if (isFirstTurn(b)) return { tools: [{ name: "bash", input: { command: "touch made.txt", unsandboxed: true } }] };
    shellTries.push(res);
    return { text: `Artificer: couldn't install it. ${res}` };
  }
  if (isFirstTurn(b)) return { tools: [{ name: "submit_plan", input: { plan: "1. Artificer installs left-pad\n2. (after 1) Artificer wires it in" } }] };
  if (/Approved|approved/.test(res) && !/Artificer:/.test(res)) return { tools: [{ name: "dispatch", input: { adventurer: "artificer", brief: "install left-pad", step: 1 } }] };
  return { text: `Report: the install wasn't run. ${res.slice(0, 400)}` };
};

test("work a trigger fires runs unattended: no card goes up, the refusal is reported, and the slot is free for the next firing", async () => {
  script = planAndShell;
  let items = [{ id: "#1", title: "Add left-pad", url: "https://example.com/1", body: "Please add left-pad." }];
  defaultSources.githubIssues = async () => ({ items });
  saveTriggers([{ name: "issues", kind: "github-issue", task: "Do what the issue asks.", enabled: true, created: new Date().toISOString(), link: link.name, label: "crew", primed: true, seen: [] }]);

  await pollTriggers();
  await ended(1);
  assert.deepEqual(events.filter((e) => e.type === "ask").map((e) => e.kind), [], "no card goes up for a trigger's run");
  assert.deepEqual(asked, []);
  const end = events.find((e) => e.type === "expedition_end");
  assert.equal(end.status, "done");
  assert.match(shellTries.join("\n"), /^Not run: .*nobody here to approve/m, "the command is refused at once");
  assert.match(end.text ?? "", /wasn't run/, "and the refusal is in the run's report");
  assert.equal(runningWork().size, 0, "its slot is free");

  // The next firing starts and ends the same way, rather than queueing behind a card.
  items = [...items, { id: "#2", title: "Add right-pad", url: "https://example.com/2", body: "Please add right-pad." }];
  await pollTriggers();
  await ended(2);
  assert.equal(events.filter((e) => e.type === "expedition_start").length, 2);
  assert.deepEqual(asked, []);
  assert.deepEqual(loadTriggers()[0].seen, ["#1", "#2"]);
});

test("a pull request's feedback brought to the crew from the brief still waits for your OK on its plan", async () => {
  script = (b) => (isFirstTurn(b) && whoAsks(b) === "Quartermaster"
    ? { tools: [{ name: "submit_plan", input: { plan: "1. Artificer reads the comments\n2. (after 1) Artificer answers them" } }] }
    : { text: "Stopped at the plan." });
  const t = { name: "brief", kind: "github-pr" as const, task: "Address the feedback.", enabled: true, created: new Date().toISOString(), link: link.name };
  startFromPull(t, { id: "#7@1", title: "Fix", url: "https://example.com/pull/7", body: "a comment", pr: { number: 7, branch: "fix" } }, "Address the feedback on #7.", "brief");
  await ended(1);
  assert.deepEqual(asked.map((q) => q.kind), ["plan"]);
});
