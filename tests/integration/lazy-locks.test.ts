// A writing quest takes a linked folder at its first change there (folderclaims.service.ts), and
// one it comes to change while someone else holds it, it never waits for: it moves into a worktree
// of its own of that folder, and works there from then on. Against a fake API, in real linked folders.
// - Reading, and a built-in read-only command, take nothing: a quest holds only what it changed.
// - The move into a worktree part-way: the call that moved it and every one after it work there,
//   and what it did lands in the folder once the other is done with it.
// - Two quests that change two repositories in opposite orders: each holds one and moves into a
//   worktree of the other, and both finish (each lets go of its folder before it lands the other).
import { test, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { enterSandbox } from "../helpers/sandbox.ts";
import { startFakeApi, isFirstTurn, lastToolResults, whoAsks, type Reply } from "../helpers/fake-api.ts";

enterSandbox("lazy-locks");
let script: (body: any) => Reply | Promise<Reply> = () => ({ text: "ok" });
const api = await startFakeApi((body) => script(body));
process.env.ANTHROPIC_BASE_URL = api.url; // must be set before src/services/run/agent.service.ts loads

const scratch = realpathSync.native(mkdtempSync(join(tmpdir(), "outpost-lazy-locks-")));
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
const { foldersChangedBy } = await import("../../src/services/projects/folderclaims.service.ts");
const { questTreesForTests } = await import("../../src/services/projects/questtrees.service.ts");
const { questSlotsForTests } = await import("../../src/services/run/questslots.service.ts");
const { addLink } = await import("../../src/services/projects/links.service.ts");
const { setAsker } = await import("../../src/services/run/ask.service.ts");
const { onEvent } = await import("../../src/services/run/events.service.ts");
const { rl } = await import("../../src/tools/tools.tool.ts");
after(async () => { rl.close(); await api.close(); });

const W = `links/${addLink(web.dir, "write").name}`, A = `links/${addLink(api2.dir, "write").name}`;
setAsker(async () => ""); // the plan is approved as it stands
const events: any[] = [];
onEvent((e) => events.push(e));
beforeEach(() => { events.length = 0; api.seen.length = 0; });

const sleep = (ms: number) => new Promise((ok) => setTimeout(ok, ms));
const until = async (what: () => boolean) => { for (let i = 0; i < 1000 && !what(); i++) await sleep(10); return what(); };
const held = () => folderLocksForTests.now().held;
const turn = (b: any) => b.messages.filter((m: any) => m.role === "assistant").length + 1; // 1 for its first
const write = (path: string, content = "x\n") => ({ tools: [{ name: "write_file", input: { path, content } }] });
// The Quartermaster sends whoever its task names, once.
const lead = (b: any, who: string): Reply => {
  if (isFirstTurn(b)) return { tools: [{ name: "submit_plan", input: { plan: `${who} does it` } }] };
  if (lastToolResults(b).includes("approved the plan")) return { tools: [{ name: "dispatch", input: { adventurer: who, brief: "do it" } }] };
  return { text: "Back." };
};
const worktrees = (repo: { git: (...a: string[]) => string }) => repo.git("worktree", "list").split("\n").length;
const nobodyWaited = () => !events.some((e) => e.type === "notice" && /is waiting for .* to finish in links\//.test(e.text));
const allFree = () => {
  assert.deepEqual(folderLocksForTests.now(), { held: {}, waiting: 0 }, "every folder is free again");
  assert.deepEqual(questTreesForTests.wanting(), []);
  assert.deepEqual(questSlotsForTests.now(), { running: 0, waiting: 0 });
  for (const repo of [web, api2]) {
    assert.equal(repo.git("branch", "--list", "outpost/quest-*"), "", "no quest branch is left");
    assert.equal(worktrees(repo), 1, "no worktree is left");
  }
};

test("the calls that change a folder: an edit, a write, a command that runs there; not a read, a read-only command or a write to its own outputs", () => {
  const name = W.slice("links/".length);
  assert.deepEqual(foldersChangedBy("write_file", { path: `${W}/a.txt` }), [name]);
  assert.deepEqual(foldersChangedBy("edit_file", { path: `${W}/app.txt`, old_string: "v1", new_string: "v2" }), [name]);
  assert.deepEqual(foldersChangedBy("bash", { command: "touch made.txt", cwd: W }), [name], "a command run there");
  assert.deepEqual(foldersChangedBy("bash", { command: `npm test --prefix ${W}` }), [name], "a command that names the folder");
  assert.deepEqual(foldersChangedBy("bash", { command: "ls", cwd: W }), [], "a built-in read-only command");
  assert.deepEqual(foldersChangedBy("bash", { command: "git status", cwd: W }), []);
  assert.deepEqual(foldersChangedBy("bash", { command: "touch made.txt" }), [], "a command in the outpost's own folder");
  assert.deepEqual(foldersChangedBy("read_file", { path: `${W}/app.txt` }), []);
  assert.deepEqual(foldersChangedBy("grep", { pattern: "v1", path: W }), []);
});

test("a writing quest holds only the folder it changes: reading another, or running a read-only command there, takes nothing", async () => {
  let during: Record<string, string> = {};
  script = (b) => {
    if (whoAsks(b) !== "Artificer") return lead(b, "artificer");
    if (turn(b) === 1) return { tools: [
      { name: "read_file", input: { path: `${A}/app.txt` } },
      { name: "bash", input: { command: "git status", cwd: A } },
      { name: "write_file", input: { path: `${W}/new.txt`, content: "new\n" } },
    ] };
    during = held();
    return { text: "Done." };
  };
  const r = await runExpedition("Change web, look at api", { id: "lazy-only", links: [W.slice(6), A.slice(6)] });
  assert.equal(r.status, "done");
  assert.deepEqual(during, { [web.dir]: "Artificer" }, "it held web, which it changed, and not api, which it only read");
  assert.equal(readFileSync(join(web.dir, "new.txt"), "utf8"), "new\n");
  assert.equal(events.filter((e) => e.type === "quest_tree").length, 0, "alone, it worked in the folder itself");
  assert.ok(nobodyWaited());
  allFree();
});

test("a quest that comes to change a folder someone else holds moves into a worktree of its own then, never waits, and lands once they're done", async () => {
  const someone = (await lockFolders([web.dir], "Scribe"))!; // another conversation's quest, changing web itself
  let movedTold = "", inFolderMeanwhile: boolean[] = [], someoneHeld = true;
  script = (b) => {
    if (whoAsks(b) !== "Artificer") return lead(b, "artificer");
    const t = turn(b);
    if (t === 1) return write(`${W}/first.txt`, "first\n");
    if (t === 2) { movedTold = lastToolResults(b); inFolderMeanwhile.push(existsSync(join(web.dir, "first.txt"))); return write(`${W}/second.txt`, "second\n"); }
    inFolderMeanwhile.push(existsSync(join(web.dir, "second.txt")));
    someoneHeld = held()[web.dir] === "Scribe";
    someone(); // the other quest is done with the folder: what this one did can land now
    return { text: "Done." };
  };
  const r = await runExpedition("Change web", { id: "lazy-moves", links: [W.slice(6)] });
  assert.equal(r.status, "done");
  assert.ok(someoneHeld, "the Scribe held web the whole time it worked");
  assert.match(movedTold, /links\/web is a worktree of your own from now on/, "the call that moved it said so first");
  assert.match(movedTold, /Scribe's .* is changing links\/web itself right now/);
  assert.deepEqual(inFolderMeanwhile, [false, false], "both writes went to its worktree, not the folder the Scribe was in");
  assert.ok(events.some((e) => e.type === "notice" && /Scribe's \{quest\} is changing links\/web, so Artificer carries on in a worktree of its own of it/.test(e.text)));
  assert.deepEqual(events.filter((e) => e.type === "quest_tree").map((e) => `${e.who} ${e.state}`), ["Artificer working", "Artificer merged"]);
  assert.equal(readFileSync(join(web.dir, "first.txt"), "utf8"), "first\n", "it landed in the folder");
  assert.equal(readFileSync(join(web.dir, "second.txt"), "utf8"), "second\n");
  assert.ok(nobodyWaited());
  allFree();
});

test("two quests that change two repositories in opposite orders never wait on each other: each moves into a worktree of the one the other holds, and both land", async () => {
  // The Scribe (one conversation) changes web, then api; the Artificer (another) api, then web.
  script = async (b) => {
    const who = whoAsks(b), t = turn(b);
    if (who === "Quartermaster") return lead(b, JSON.stringify(b.messages[0]).includes("Run one") ? "scribe" : "artificer");
    const treeOf = (by: string, link: string) => events.some((e) => e.type === "quest_tree" && e.state === "working" && e.who === by && `links/${e.link}` === link);
    if (who === "Scribe") {
      if (t === 1) return write(`${W}/scribe.txt`, "scribe\n");
      if (t === 2) { await until(() => held()[api2.dir] === "Artificer"); return write(`${A}/scribe.txt`, "scribe\n"); }
      await until(() => treeOf("Artificer", W)); // both hold one and work in a worktree of the other
      return { text: "Scribe: done." };
    }
    if (t === 1) return write(`${A}/artificer.txt`, "artificer\n");
    if (t === 2) { await until(() => held()[web.dir] === "Scribe"); return write(`${W}/artificer.txt`, "artificer\n"); }
    await until(() => treeOf("Scribe", A));
    return { text: "Artificer: done." };
  };
  const one = runExpedition("Run one", { id: "lazy-one", links: [W.slice(6), A.slice(6)] });
  assert.ok(await until(() => held()[web.dir] === "Scribe"), "the Scribe took web");
  const two = runExpedition("Run two", { id: "lazy-two", links: [W.slice(6), A.slice(6)] });
  let giveUp: NodeJS.Timeout | undefined;
  const both = await Promise.race([Promise.all([one, two]), new Promise<"stuck">((ok) => { giveUp = setTimeout(() => ok("stuck"), 30_000); })]).finally(() => clearTimeout(giveUp));
  assert.notEqual(both, "stuck", `they waited on each other: ${JSON.stringify(folderLocksForTests.now())}`);
  assert.deepEqual((both as any[]).map((r) => r.status), ["done", "done"]);
  const trees = events.filter((e) => e.type === "quest_tree").map((e) => `${e.who} ${e.link} ${e.state}`).sort();
  assert.deepEqual(trees, ["Artificer web merged", "Artificer web working", "Scribe api merged", "Scribe api working"]);
  for (const repo of [web, api2]) for (const who of ["scribe", "artificer"]) assert.equal(readFileSync(join(repo.dir, `${who}.txt`), "utf8"), `${who}\n`);
  assert.ok(nobodyWaited());
  allFree();
});
