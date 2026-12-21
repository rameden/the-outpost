// A quest stopped as it starts brings back the worktrees it has: a quest that works in two
// repositories, each from a worktree of its own, cuts both, the second beside someone who holds
// that folder (it never waits for them), and is stopped. The worktrees and their branches come
// down, and the page hears how each ended. Against a fake API, in real linked folders.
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

test("a quest whose second folder someone holds cuts that worktree beside them without waiting, and when it's stopped both come back: no worktree or branch is left, and the page hears it", async () => {
  // Another quest wants both folders too, so this one works in each from a worktree of its own.
  const other = wantFolders([web.dir, api2.dir]);
  const stop = new AbortController();
  script = (b) => {
    const who = whoAsks(b), res = lastToolResults(b);
    if (who === "Artificer") { stop.abort(); return { text: "Artificer: stopped." }; } // Stop is pressed as it starts work
    if (isFirstTurn(b)) return { tools: [{ name: "submit_plan", input: { plan: "1. Artificer changes both" } }] };
    if (res.includes("approved the plan")) return { tools: [{ name: "dispatch", input: { adventurer: "artificer", brief: "change both", step: 1 } }] };
    return { text: "Stopped." };
  };
  // Someone holds the second folder: the quest doesn't wait for them to cut its worktree of it.
  const held = await lockFolders([api2.dir], "Someone");
  let r: any;
  try {
    r = await runExpedition("Change both", { signal: stop.signal });
    assert.deepEqual(folderLocksForTests.now(), { held: { [api2.dir]: "Someone" }, waiting: 0 }, "Someone still holds it, and nobody waits for it");
  } finally {
    held?.();
    other.leave();
  }
  assert.equal(r.status, "stopped");
  assert.ok(!events.some((e) => e.type === "notice" && /is waiting for .* to finish in links\//.test(e.text)), "nobody waited for a folder");
  const trees = events.filter((e) => e.type === "quest_tree");
  const cut = trees.filter((e) => e.state === "working");
  assert.equal(cut.length, 2, "both worktrees were cut");
  for (const c of cut) assert.ok(trees.some((e) => e.link === c.link && e.state !== "working"), `the page hears how the worktree of links/${c.link} ended: ${JSON.stringify(trees)}`);
  for (const repo of [web, api2]) {
    assert.equal(repo.git("branch", "--list", "outpost/quest-*"), "", "no quest branch is left");
    assert.equal(repo.git("worktree", "list").split("\n").length, 1, "no worktree is left");
  }
  assert.deepEqual(folderLocksForTests.now(), { held: {}, waiting: 0 }, "every folder is free again");
});
