// A quest stopped part-way through cutting its worktrees brings back the ones it already has:
// a quest that works in two repositories, each from a worktree of its own, cuts the first, waits
// for the second (someone holds that folder) and is stopped there. The first worktree and its
// branch come down, and the page hears how it ended. Against a fake API, in real linked folders.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { enterSandbox } from "../helpers/sandbox.ts";
import { startFakeApi, isFirstTurn, lastToolResults, whoAsks, type Reply } from "../helpers/fake-api.ts";

enterSandbox("quest-stop");
let script: (body: any) => Reply | Promise<Reply> = () => ({ text: "ok" });
const api = await startFakeApi((body) => script(body));
process.env.ANTHROPIC_BASE_URL = api.url; // must be set before src/services/run/agent.service.ts loads

const scratch = realpathSync.native(mkdtempSync(join(tmpdir(), "outpost-quest-stop-")));
const repoOf = (name: string) => {
  const dir = join(scratch, name);
  mkdirSync(dir);
  const git = (...args: string[]) => execFileSync("git", args, { cwd: dir, encoding: "utf8" }).trim();
  git("init", "-q", "-b", "main");
  git("config", "user.email", "test@example.com");
  git("config", "user.name", "Test");
  writeFileSync(join(dir, "app.txt"), "v1\n");
  git("add", "-A");
  git("commit", "-qm", "first");
  return { dir, git };
};
const web = repoOf("web"), api2 = repoOf("api");

const { runExpedition } = await import("../../src/services/run/quartermaster.service.ts");
const { lockFolders, folderLocksForTests } = await import("../../src/services/projects/folderlock.service.ts");
const { wantFolders } = await import("../../src/services/projects/questtrees.service.ts");
const { addLink } = await import("../../src/services/projects/links.service.ts");
const { setAsker } = await import("../../src/services/run/ask.service.ts");
const { onEvent } = await import("../../src/services/run/events.service.ts");
const { rl } = await import("../../src/tools/tools.tool.ts");
after(async () => { rl.close(); await api.close(); });

addLink(web.dir, "write");
addLink(api2.dir, "write");
setAsker(async () => ""); // the plan is approved as it stands
const events: any[] = [];
onEvent((e) => events.push(e));
const sleep = (ms: number) => new Promise((ok) => setTimeout(ok, ms));
const until = async (what: () => boolean) => { for (let i = 0; i < 500 && !what(); i++) await sleep(10); return what(); };

test("a quest stopped while it waits to cut its second worktree brings back the first: no worktree or branch is left, and the page hears it", async () => {
  // Another quest wants both folders too, so this one works in each from a worktree of its own.
  const other = wantFolders([web.dir, api2.dir]);
  const stop = new AbortController();
  script = (b) => {
    const who = whoAsks(b), res = lastToolResults(b);
    if (who === "Artificer") return { text: "Artificer: done." };
    if (isFirstTurn(b)) return { tools: [{ name: "submit_plan", input: { plan: "1. Artificer changes both" } }] };
    if (res.includes("approved the plan")) return { tools: [{ name: "dispatch", input: { adventurer: "artificer", brief: "change both", step: 1 } }] };
    return { text: "Stopped." };
  };
  // Someone holds the second folder (links are taken in the order they were linked), so the quest
  // cuts its worktree of the first and waits there for the second. Stop is pressed while it waits.
  const held = await lockFolders([api2.dir], "Someone");
  let r: any;
  try {
    const going = runExpedition("Change both", { signal: stop.signal });
    assert.ok(await until(() => events.some((e) => e.type === "quest_tree" && e.state === "working")), "the first worktree was cut");
    await sleep(100);
    stop.abort();
    r = await going;
  } finally {
    held?.();
    other.leave();
  }
  assert.equal(r.status, "stopped");
  const trees = events.filter((e) => e.type === "quest_tree");
  const cut = trees.filter((e) => e.state === "working");
  assert.equal(cut.length, 1, "one worktree was cut before the stop");
  assert.ok(trees.some((e) => e.link === cut[0].link && e.state !== "working"), `the page hears how the worktree of links/${cut[0].link} ended: ${JSON.stringify(trees)}`);
  for (const repo of [web, api2]) {
    assert.equal(repo.git("branch", "--list", "outpost/quest-*"), "", "no quest branch is left");
    assert.equal(repo.git("worktree", "list").split("\n").length, 1, "no worktree is left");
  }
  assert.deepEqual(folderLocksForTests.now(), { held: {}, waiting: 0 }, "every folder is free again");
});
