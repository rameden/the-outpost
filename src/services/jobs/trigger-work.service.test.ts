// The trigger poll: once a minute (decision 42, 12/10/2026), one pass at a time, and a call that
// comes in while a pass is going runs it once more when it ends: never dropped, never two at once.
// A pass that throws doesn't stop the next.
import { after, test, mock } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { enterSandbox } from "../../../tests/helpers/sandbox.ts";
import { hangingGit, shortLimits } from "../../../tests/helpers/hanging-git.ts";

enterSandbox("trigger-work");
const hung = hangingGit();
const { oneAtATime, startFromTrigger, startTriggerPolls } = await import("./trigger-work.service.ts");
const { POLL_MS } = await import("./triggers.service.ts");
const { rl } = await import("../run/terminal.service.ts");
after(() => rl.close()); // the terminal's prompt, which this file's imports open: it holds the process otherwise

// A pass that waits until it's let go, counting how many have started.
function heldPasses() {
  const gates: (() => void)[] = [];
  let started = 0, running = 0, most = 0;
  const pass = async () => {
    started++; running++; most = Math.max(most, running);
    await new Promise<void>((r) => gates.push(r));
    running--;
  };
  const letGo = async () => { await settle(); gates.shift()?.(); await settle(); };
  return { pass, letGo, started: () => started, most: () => most };
}
const settle = () => new Promise<void>((r) => setImmediate(r));

test("triggers poll every minute, and once 15s after start", () => {
  assert.equal(POLL_MS, 60_000);
  mock.timers.enable({ apis: ["setInterval", "setTimeout"] });
  try {
    let calls = 0;
    const stop = startTriggerPolls(() => { calls++; });
    mock.timers.tick(14_999);
    assert.equal(calls, 0);
    mock.timers.tick(1);
    assert.equal(calls, 1, "the first look, soon after start");
    mock.timers.tick(45_000);
    assert.equal(calls, 2, "then one a minute");
    mock.timers.tick(60_000);
    assert.equal(calls, 3);
    mock.timers.tick(5 * 60_000);
    assert.equal(calls, 8);
    stop();
    mock.timers.tick(10 * 60_000);
    assert.equal(calls, 8, "stopped");
  } finally { mock.timers.reset(); }
});

test("a call during a pass runs the pass once more when it ends", async () => {
  const h = heldPasses();
  const poll = oneAtATime(h.pass);
  const first = poll();
  await settle();
  assert.equal(h.started(), 1);
  const second = poll();
  await settle();
  assert.equal(h.started(), 1, "not two at once");
  await h.letGo();
  assert.equal(h.started(), 2, "the call wasn't dropped: the pass runs again");
  await h.letGo();
  await Promise.all([first, second]);
  assert.equal(h.started(), 2);
  assert.equal(h.most(), 1, "never two passes at the same time");
});

test("two calls during a pass make one more pass, not two", async () => {
  const h = heldPasses();
  const poll = oneAtATime(h.pass);
  const calls = [poll()];
  await settle();
  calls.push(poll(), poll());
  await h.letGo();
  assert.equal(h.started(), 2);
  await h.letGo();
  await Promise.all(calls);
  assert.equal(h.started(), 2, "one rerun covers both calls");
  assert.equal(h.most(), 1);
  // Done: the next call starts a pass of its own.
  const next = poll();
  await h.letGo();
  await next;
  assert.equal(h.started(), 3);
});

test("a call made during a pass waits for the pass that covers it", async () => {
  const h = heldPasses();
  const poll = oneAtATime(h.pass);
  void poll();
  await settle();
  let done = false;
  const late = poll().then(() => { done = true; });
  await h.letGo();
  assert.equal(done, false, "the first pass started before the call, so it doesn't count for it");
  await h.letGo();
  await late;
  assert.equal(done, true);
});

test("a pass that throws doesn't stop the next one, or the rerun it owes", async () => {
  const errors: unknown[] = [];
  let n = 0, release: () => void = () => {};
  const poll = oneAtATime(async () => {
    n++;
    if (n === 1) { await new Promise<void>((r) => { release = r; }); throw new Error("GitHub said no"); }
    if (n === 3) throw new Error("again");
  }, (e) => errors.push(e));
  const first = poll();
  await settle();
  const during = poll();
  release();
  await Promise.all([first, during]); // neither rejects
  assert.equal(n, 2, "the rerun still ran after the throw");
  await poll();
  assert.equal(n, 3);
  await poll();
  assert.equal(n, 4, "a pass after one that threw runs as ever");
  assert.deepEqual(errors.map((e) => (e as Error).message), ["GitHub said no", "again"], "each throw is reported");
});

test("a forced call (Check now) during an ordinary pass makes the rerun forced", async () => {
  const seen: boolean[] = [];
  let release: () => void = () => {};
  const poll = oneAtATime(async (force) => {
    seen.push(force);
    if (seen.length === 1) await new Promise<void>((r) => { release = r; });
  });
  const first = poll(false);
  await settle();
  const a = poll(false), b = poll(true);
  release();
  await Promise.all([first, a, b]);
  assert.deepEqual(seen, [false, true]);
});

// ---------- U6: a trigger set to work in a new worktree never works in your checkout ----------
test("U6: when the worktree can't be made, the item fails (to be tried again) and nothing runs in the linked folder", async () => {
  const { mkdtempSync } = await import("node:fs");
  const { join } = await import("node:path");
  const { tmpdir } = await import("node:os");
  const { addLink } = await import("../projects/links.service.ts");
  const { pause, resume } = await import("../../stores/pause.store.ts");
  const { queuedWork } = await import("../run/queue.service.ts");
  const { startFromTrigger } = await import("./trigger-work.service.ts");
  const notGit = mkdtempSync(join(tmpdir(), "outpost-u6-"));
  const link = addLink(notGit, "write");
  pause("test: nothing starts");
  try {
    const t = { name: "issues", kind: "github-issue" as const, task: "Fix it.", enabled: true, created: new Date().toISOString(), link: link.name, label: "crew", worktree: true };
    await assert.rejects(() => startFromTrigger(t, { id: "#1", title: "Broken", url: "u", body: "" }), /no worktree could be made/, "not a repository it can make one of");
    // A repository where making the worktree itself fails (nothing committed: there's no HEAD to start it from).
    const { execFileSync } = await import("node:child_process");
    const empty = mkdtempSync(join(tmpdir(), "outpost-u6-git-"));
    execFileSync("git", ["init", "-q"], { cwd: empty });
    const repo = addLink(empty, "write");
    await assert.rejects(() => startFromTrigger({ ...t, link: repo.name }, { id: "#2", title: "Broken", url: "u", body: "" }));
    assert.equal(queuedWork().length, 0, "nothing was put on the queue to run in the linked folder");
  } finally { resume(); }
});

// ---------- Once the run is on the queue, the hand-off is made ----------
// Filing its conversation under the project comes after (it needs the run's id) and can fail (the
// file can't be written). That mustn't throw out of the hand-off: the trigger would count the item
// as not started and start it again on its next look, up to three runs for one item.
test("a run on the queue counts as started, even when filing its conversation under the project fails", async () => {
  const { chmodSync } = await import("node:fs");
  const { pause, resume } = await import("../../stores/pause.store.ts");
  const { queuedWork, stopWork } = await import("../run/queue.service.ts");
  const { addProject, projectOf } = await import("../projects/conversations.service.ts");
  const { startFromTrigger, startFromPull } = await import("./trigger-work.service.ts");
  const project = addProject("Fixes").id;
  assert.equal(projectOf(undefined, project).id, project);
  pause("test: nothing starts");
  const before = queuedWork().length;
  chmodSync("camp", 0o500); // nothing new can be written there: filing the conversation throws
  try {
    const t = { name: "tickets", kind: "jira" as const, task: "Fix it.", enabled: true, created: new Date().toISOString(), project };
    await startFromTrigger(t, { id: "APP-9", title: "Broken", url: "u", body: "", jira: "APP-9" });
    assert.equal(queuedWork().length, before + 1, "on the queue: the item has started");
    const pr = { name: "prs", kind: "github-pr" as const, task: "Address it.", enabled: true, created: new Date().toISOString(), project };
    const r = startFromPull(pr, { id: "#7", title: "Open button", url: "u", body: "", pr: { number: 7, branch: "mp-7" } }, "the brief");
    assert.ok(r.id);
    assert.equal(queuedWork().length, before + 2);
  } finally {
    chmodSync("camp", 0o700);
    for (const w of queuedWork().slice(before)) stopWork(w.id);
    resume();
  }
});

test("a trigger's run names the model it goes to, so a weekly limit on that one holds it on the queue", async () => {
  const { pause, resume } = await import("../../stores/pause.store.ts");
  const { queuedWork, stopWork } = await import("../run/queue.service.ts");
  const { addProject } = await import("../projects/conversations.service.ts");
  const { setAgentSettings } = await import("../outposts/settings.service.ts");
  const { startFromPull } = await import("./trigger-work.service.ts");
  const project = addProject("Gates").id;
  setAgentSettings("quartermaster", { model: "claude-opus-5-5" });
  pause("test: nothing starts");
  const before = queuedWork().length;
  try {
    await startFromTrigger({ name: "gates", kind: "jira", task: "Fix it.", enabled: true, created: new Date().toISOString(), project }, { id: "APP-12", title: "Stuck", url: "u", body: "", jira: "APP-12" });
    startFromPull({ name: "pulls", kind: "github-pr", task: "Address it.", enabled: true, created: new Date().toISOString(), project }, { id: "#12", title: "Free it", url: "u", body: "", pr: { number: 12, branch: "mp-12" } }, "the brief");
    assert.deepEqual(queuedWork().slice(before).map((w) => w.model?.()), ["claude-opus-5-5", "claude-opus-5-5"]);
  } finally {
    for (const w of queuedWork().slice(before)) stopWork(w.id);
    setAgentSettings("quartermaster", { model: null });
    resume();
  }
});

test("a linked folder git gives no answer about fails the item: it never runs in the folder itself", async () => {
  const dir = realpathSync.native(mkdtempSync(join(tmpdir(), "outpost-trigger-")));
  for (const a of [["init", "-q", "-b", "main"], ["-c", "user.name=t", "-c", "user.email=t@t", "commit", "-q", "--allow-empty", "-m", "start"]]) execFileSync("git", a, { cwd: dir });
  const { addLink } = await import("../projects/links.service.ts");
  const { queuedWork } = await import("../run/queue.service.ts");
  const link = addLink(dir, "write").name, restore = shortLimits(1500);
  try {
    for (const at of ["worktree list", "worktree add"]) {
      hung.at(at);
      await assert.rejects(startFromTrigger({ name: "issues", kind: "github-issue", link, worktree: true } as never, { id: "#12", title: "Fix it" } as never), /longer than/, at);
    }
  } finally { hung.off(); restore(); rmSync(dir, { recursive: true, force: true }); }
  assert.equal(queuedWork().length, 0);
});

test("an item from outside the repository is refused here too, whoever hands it over", async () => {
  const { startFromTrigger } = await import("./trigger-work.service.ts");
  await assert.rejects(async () => startFromTrigger({ name: "issues", kind: "github-issue", task: "x", enabled: true, created: new Date().toISOString() } as any,
    { id: "#9", title: "x", url: "https://github.com/acme/web/issues/9", body: "x", outside: "mallory" }), /outside/);
});

test("so is a ticket that isn't yours or your listed people's alone, one nobody is named for included", async () => {
  const { startFromTrigger } = await import("./trigger-work.service.ts");
  const t = { name: "tickets", kind: "jira", task: "x", enabled: true, created: new Date().toISOString() } as any;
  await assert.rejects(async () => startFromTrigger(t, { id: "APP-2", title: "x", url: "", body: "", jira: "APP-2", outside: "Dana Smith", why: "Dana Smith created it" }),
    /APP-2 isn't yours or your listed people's alone \(Dana Smith created it\), so it doesn't start work by itself/);
  await assert.rejects(async () => startFromTrigger({ ...t, kind: "linear" }, { id: "ENG-7", title: "x", url: "", body: "", linear: "ENG-7", outside: "", why: "it came to match with no change on record" }),
    /doesn't start work by itself/);
  assert.equal((await import("../run/queue.service.ts")).queuedWork().length, 0);
});
