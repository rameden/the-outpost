// A quest's worktree when git hangs, when Stop comes, and when the folder it's to land in was
// switched to another branch (questtrees.service.ts): it always ends, the folder is free again,
// what the quest made is never lost, and nothing lands on a branch it wasn't cut from.
import { test, after, afterEach, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { enterSandbox } from "../../../tests/helpers/sandbox.ts";
import { hangingGit, shortLimits } from "../../../tests/helpers/hanging-git.ts";

enterSandbox("questtrees-hang");
const realGit = execFileSync("sh", ["-c", "command -v git"], { encoding: "utf8" }).trim();
const hung = hangingGit();
const scratch = realpathSync.native(mkdtempSync(join(tmpdir(), "outpost-qhang-")));
after(() => rmSync(scratch, { recursive: true, force: true }));

const Q = await import("./questtrees.service.ts");
const { folderHolder, lockFolders } = await import("./folderlock.service.ts");
const { withExpedition } = await import("../run/context.service.ts");
const { onEvent } = await import("../run/events.service.ts");
const { gitsGoing } = await import("../../utils/gitrun.ts");
const { rl } = await import("../../tools/tools.tool.ts");
rl.close();
const notices: string[] = [];
onEvent((e: any) => { if (e.type === "notice") notices.push(e.text); });

let made = 0;
function newRepo() {
  const dir = join(scratch, `r${++made}`);
  mkdirSync(dir);
  const git = (...args: string[]) => execFileSync(realGit, args, { cwd: dir, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
  git("init", "-q", "-b", "main");
  git("config", "user.email", "test@example.com");
  git("config", "user.name", "Test");
  writeFileSync(join(dir, "a.txt"), "one\ntwo\nthree\n");
  git("add", "-A");
  git("commit", "-qm", "first");
  git("branch", "other");
  return { dir, git, at: (f: string) => (existsSync(join(dir, f)) ? readFileSync(join(dir, f), "utf8") : null) };
}
type Repo = ReturnType<typeof newRepo>;
const cut = (r: Repo, id: string, signal?: AbortSignal) => Q.cutQuestTree({ id, link: "x", root: r.dir, lockKey: r.dir, who: id }, signal);
const worktrees = (r: Repo) => r.git("worktree", "list", "--porcelain").split("\n").filter((l) => l.startsWith("worktree ")).length;
const locks = (r: Repo) => execFileSync("find", [join(r.dir, ".git"), "-name", "*.lock"], { encoding: "utf8" }).trim();
// Nothing holds the folder, nothing git started is still going, and the next quest gets in.
async function free(r: Repo) {
  assert.equal(folderHolder(r.dir), undefined);
  assert.deepEqual(hung.alive(), []);
  assert.equal(gitsGoing(), 0);
  assert.equal(locks(r), "");
  const next = await lockFolders([r.dir], "Warden", AbortSignal.timeout(2000));
  assert.ok(next, "the next quest gets the folder");
  next();
}
let limits: (() => void) | undefined;
const short = () => { limits = shortLimits(1500); };
beforeEach(() => { notices.length = 0; });
afterEach(() => { hung.off(); limits?.(); limits = undefined; });

// Where a landing can hang, and whether the folder needs a commit of its own for git to get there.
const PLACES: [string, boolean][] = [["merge-tree", true], ["--binary", false], ["apply --check", false], ["apply !--check", false], ["write-tree", false], ["--name-only -z", false]];
for (const how of ["time", "stop"] as const) for (const [where, both] of PLACES) test(`git hangs at "${where}" as a quest's work comes back, and is ended by ${how === "time" ? "its time limit" : "Stop"}: kept, the folder as it was and free`, async (t) => {
  const r = newRepo(), tree = (await cut(r, "aaaaaaaa-1"))!;
  writeFileSync(join(tree.path, "a.txt"), "one\nTWO\nthree\n");
  writeFileSync(join(tree.path, "new.txt"), "new\n");
  if (both) writeFileSync(join(r.dir, "yours.txt"), "yours\n");
  const before = r.git("status", "--porcelain"), ac = new AbortController();
  if (how === "time") short();
  hung.at(where);
  const from = Date.now(), closing = Q.closeQuestTree(tree, "Artificer", { signal: ac.signal });
  if (how === "stop") {
    const got = await Promise.race([hung.reached().then(() => "hung"), closing.then(() => "closed")]);
    if (got === "closed") return t.skip("no such call here");
    ac.abort(); // (an apply still has ten seconds to finish, so half a change isn't left)
  }
  const end = await closing;
  hung.off();
  assert.ok(hung.calls() > 0, "git did hang there");
  assert.equal(end.state, "kept", JSON.stringify(end));
  assert.ok(end.reason, "and why is said");
  assert.equal(r.git("status", "--porcelain"), before, "the folder is as it was");
  assert.equal(r.at("a.txt"), "one\ntwo\nthree\n");
  assert.ok(Date.now() - from < 14_000);
  // The work is there: on its branch, or in the worktree that stays.
  const kept = existsSync(join(tree.path, "a.txt")) ? readFileSync(join(tree.path, "a.txt"), "utf8") : r.git("show", `${tree.branch}:a.txt`);
  assert.match(kept, /TWO/);
  await free(r);
});

test("a change that half landed when git was cut short is taken back, and what was yours stays", async () => {
  const r = newRepo(), tree = (await cut(r, "bbbbbbbb-1"))!;
  writeFileSync(join(tree.path, "a.txt"), "one\nTWO\nthree\n");
  writeFileSync(join(tree.path, "new.txt"), "new\n");
  writeFileSync(join(r.dir, "yours.txt"), "yours\n");
  short();
  hung.after("apply !--check"); // it all landed, and git never said so
  const end = await Q.closeQuestTree(tree, "Artificer", {});
  hung.off();
  assert.equal(end.state, "kept");
  assert.match(end.reason!, /cut short .*put back as it was/);
  assert.equal(r.at("a.txt"), "one\ntwo\nthree\n");
  assert.equal(r.at("new.txt"), null);
  assert.equal(r.at("yours.txt"), "yours\n");
  await free(r);
});

test("git hangs while a worktree is cut: there's none, nothing half-made is left, and Stop ends it as well", async () => {
  for (const where of ["worktree add", "write-tree", "rev-parse"]) for (const how of ["time", "stop"]) {
    const r = newRepo(), ac = new AbortController();
    if (how === "time") short();
    hung.at(where);
    const cutting = cut(r, "cccccccc-1", ac.signal).catch(() => null);
    if (how === "stop") { await hung.reached(); ac.abort(); }
    assert.equal(await cutting, null, `${where}, ${how}`);
    hung.off(); limits?.();
    assert.equal(worktrees(r), 1, `${where}, ${how}`);
    assert.equal(r.at("a.txt"), "one\ntwo\nthree\n");
    await free(r);
    assert.ok(await cut(r, "cccccccc-1"), "and the next try gets one");
  }
});

test("a worktree git couldn't record, or whose changes it couldn't tell, is left where it is and never counted as unchanged", async () => {
  for (const where of ["add -A", "write-tree", "diff --quiet", "commit-tree"]) {
    const r = newRepo(), tree = (await cut(r, "dddddddd-1"))!;
    writeFileSync(join(tree.path, "a.txt"), "one\nTWO\nthree\n");
    short();
    hung.at(where);
    const end = await Q.closeQuestTree(tree, "Artificer", {});
    hung.off(); limits?.();
    if (!hung.calls()) { assert.equal(end.state, "merged"); continue; }
    assert.equal(end.state, "kept", where);
    assert.match(end.reason!, /longer than/, where);
    const kept = existsSync(join(tree.path, "a.txt")) ? readFileSync(join(tree.path, "a.txt"), "utf8") : r.git("show", `${tree.branch}:a.txt`);
    assert.match(kept, /TWO/, where);
    await free(r);
  }
});

test("a worktree that can't be removed for a hang doesn't undo the landing", async () => {
  const r = newRepo(), tree = (await cut(r, "eeeeeeee-1"))!;
  writeFileSync(join(tree.path, "a.txt"), "one\nTWO\nthree\n");
  short();
  hung.at("worktree remove");
  const end = await Q.closeQuestTree(tree, "Artificer", {});
  hung.off();
  assert.equal(end.state, "merged");
  assert.equal(r.at("a.txt"), "one\nTWO\nthree\n");
  await free(r);
});

test("a commit in the folder that git never finished isn't said to be made; one that went in before it hung is", async () => {
  const r = newRepo(), head = r.git("rev-parse", "HEAD");
  writeFileSync(join(r.dir, "a.txt"), "changed\n");
  short();
  hung.at("commit");
  await assert.rejects(Q.commitFolder(r.dir, "Artificer", "work"), /longer than/);
  assert.equal(r.git("rev-parse", "HEAD"), head);
  assert.equal(r.at("a.txt"), "changed\n");
  assert.match(notices.join(), /in the folder, and not committed: .*longer than/);
  notices.length = 0;
  hung.after("commit");
  const made = await Q.commitFolder(r.dir, "Artificer", "work");
  assert.equal(made, r.git("rev-parse", "HEAD"));
  assert.notEqual(made, head);
  assert.deepEqual(notices, []);
  await free(r);
});

// ---------- The folder was switched ----------

test("a folder switched before a quest's work comes back, or while it does: nothing lands or is committed there, and the work is kept", async () => {
  for (const when of ["before", "during"]) {
    const r = newRepo();
    await withExpedition({ id: `land-${when}` }, async () => {
      const tree = (await cut(r, "ffffffff-1"))!;
      writeFileSync(join(tree.path, "a.txt"), "one\nTWO\nthree\n");
      if (when === "before") r.git("switch", "-q", "other");
      const end = await Q.closeQuestTree(tree, "Artificer", { commit: "work", beforeLanding: async () => { if (when === "during") r.git("switch", "-q", "other"); } });
      assert.equal(end.state, "kept", when);
      assert.match(end.reason!, /was on main when this work started there, and it's on other now/, when);
      assert.equal(r.git("status", "--porcelain"), "", when);
      assert.equal(r.git("rev-parse", "other"), r.git("rev-parse", "main"));
      assert.match(r.git("show", `${tree.branch}:a.txt`), /TWO/, when);
    });
    await free(r);
  }
});

test("a switched folder gets no new worktree cut from it, no merge to meet it and no commit", async () => {
  const r = newRepo();
  await withExpedition({ id: "switched" }, async () => {
    const tree = (await cut(r, "abababab-1"))!;
    writeFileSync(join(tree.path, "a.txt"), "one\nTWO\nthree\n");
    r.git("switch", "-q", "other");
    writeFileSync(join(r.dir, "a.txt"), "yours, on other\n");
    assert.equal(await cut(r, "abababab-2"), null);
    assert.equal(await Q.meetFolder(tree, "Artificer"), null);
    assert.match(readFileSync(join(tree.path, "a.txt"), "utf8"), /TWO/, "its own work is still in front of it");
    await assert.rejects(Q.commitFolder(r.dir, "Artificer", "work"), /on other now/);
    assert.equal(r.git("rev-parse", "other"), r.git("rev-parse", "main"));
    assert.ok(notices.some((n) => /not committed/.test(n) && /on other now/.test(n)), JSON.stringify(notices));
    r.git("checkout", "-q", "--", ".");
    r.git("switch", "-q", "main"); // and back: it lands as it always did
    assert.equal((await Q.closeQuestTree(tree, "Artificer", {})).state, "merged");
  });
  assert.equal(r.at("a.txt"), "one\nTWO\nthree\n");
});

test("a worktree git couldn't put back to its own work is said to be so, and is put back before it's used again", async () => {
  const r = newRepo(), tree = (await cut(r, "acacacac-1"))!;
  writeFileSync(join(tree.path, "a.txt"), "one\nTWO\nthree\n");
  short();
  let inside = "";
  await Q.asItWas(tree, async () => {
    inside = readFileSync(join(tree.path, "a.txt"), "utf8");
    for (const w of ["read-tree", "checkout", "reset"]) { hung.at(w); break; }
  }).catch((e: Error) => { assert.ok(e instanceof Q.Adrift || /couldn't be put back/.test(e.message), String(e)); });
  hung.off(); limits?.();
  assert.equal(inside, "one\ntwo\nthree\n");
  const end = await Q.closeQuestTree(tree, "Artificer", {});
  assert.equal(end.state, "merged", JSON.stringify(end));
  assert.equal(r.at("a.txt"), "one\nTWO\nthree\n", "what it made, not what it was cut from");
});
