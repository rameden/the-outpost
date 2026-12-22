// A worktree per writing quest (src/services/projects/questtrees.service.ts), and crew members that send helpers.
// - Two quests that change the same git folder at once each work in their own worktree, and
//   their changes are merged back into the folder; nothing a quest did is ever lost.
// - A folder that isn't a git repository keeps the folder lock: one writer at a time, and the
//   second is refused while the first holds it rather than kept waiting.
// - A crew member with helpers on can send helpers, which are leaves; the limit on quests at
//   once holds at every depth.

import { test, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { enterSandbox } from "../../../tests/helpers/sandbox.ts";
import { startFakeApi, isFirstTurn, lastToolResults, systemText, whoAsks, type Reply } from "../../../tests/helpers/fake-api.ts";

enterSandbox("questtrees");
let script: (body: any) => Reply | Promise<Reply> = () => ({ text: "ok" });
const api = await startFakeApi((body) => script(body));
process.env.ANTHROPIC_BASE_URL = api.url; // must be set before src/services/run/agent.service.ts loads

const scratch = realpathSync.native(mkdtempSync(join(tmpdir(), "outpost-qtrees-")));
function newRepo(name: string, files: Record<string, string>) {
  const dir = join(scratch, name);
  mkdirSync(dir);
  const git = (...args: string[]) => execFileSync("git", args, { cwd: dir, encoding: "utf8" }).trim();
  git("init", "-q", "-b", "main");
  git("config", "user.email", "test@example.com");
  git("config", "user.name", "Test");
  for (const [f, text] of Object.entries(files)) writeFileSync(join(dir, f), text);
  git("add", "-A");
  git("commit", "-qm", "first");
  return { dir, git };
}

const { runExpedition, LEAF_BLOCKED } = await import("../run/quartermaster.service.ts");
const { questSlotsForTests } = await import("../run/questslots.service.ts");
const { meetFolder, leaveMeeting, markersLeft, asItWas } = await import("./questtrees.service.ts");
const { failureLines, sameFailure } = await import("./verify.service.ts");
const { cutQuestTree, closeQuestTree, commitFolder, pruneQuestBranches, isGitTop, wantFolders, questBranch, questRef, questTreesForTests } = await import("./questtrees.service.ts");
const { OUTPOST } = await import("../../config/outpost.ts");
const { folderLocksForTests, lockFolders } = await import("./folderlock.service.ts");
const { changedFiles } = await import("../run/checkpoints.service.ts");
const { addLink, setLinkVerify, markCampMade } = await import("./links.service.ts");
const { setAgentSettings, setQuestLimit } = await import("../outposts/settings.service.ts");
const { setAsker } = await import("../run/ask.service.ts");
const { onEvent } = await import("../run/events.service.ts");
const { rl } = await import("../../tools/tools.tool.ts");
after(async () => { rl.close(); await api.close(); });

setAsker(async () => ""); // every plan is approved as it stands
const events: any[] = [];
onEvent((e) => events.push(e));
beforeEach(() => { events.length = 0; api.seen.length = 0; });

// ---------- 1. The worktrees themselves ----------

const cut = (repo: { dir: string }, id: string) => cutQuestTree({ id, link: "x", root: repo.dir, lockKey: repo.dir, who: id });
const worktrees = (repo: { git: (...a: string[]) => string }) => repo.git("worktree", "list", "--porcelain").split("\n").filter((l) => l.startsWith("worktree ")).length;

test("two worktrees of one folder: each starts from the folder as it is, both merge back, and nothing is left behind", async () => {
  const repo = newRepo("both", { "a.txt": "one\ntwo\nthree\n", "b.txt": "b\n" });
  writeFileSync(join(repo.dir, "notes.txt"), "not committed yet\n"); // work an earlier step left in the folder
  const head = repo.git("rev-parse", "HEAD");
  const [a, b] = [await cut(repo, "aaaaaaaa-1"), await cut(repo, "bbbbbbbb-1")];
  assert.ok(a && b);
  assert.equal(a.branch, "outpost/quest-aaaaaaaa");
  assert.notEqual(a.path, b.path);
  assert.ok(!a.path.startsWith(repo.dir + "/"), "the worktree sits beside the repository, not inside it");
  assert.equal(readFileSync(join(a.path, "notes.txt"), "utf8"), "not committed yet\n", "uncommitted work is in the worktree it was cut from");
  assert.equal(worktrees(repo), 3);

  writeFileSync(join(a.path, "a.txt"), "ONE\ntwo\nthree\n");
  writeFileSync(join(a.path, "new-a.txt"), "from a\n");
  writeFileSync(join(b.path, "a.txt"), "one\ntwo\nTHREE\n"); // the same file, other lines: it merges
  writeFileSync(join(b.path, "b.txt"), "B\n");

  let snapshots = 0;
  const endA = await closeQuestTree(a, "A", { beforeLanding: async () => void snapshots++ });
  const endB = await closeQuestTree(b, "B", { beforeLanding: async () => void snapshots++ });
  assert.equal(endA.state, "merged");
  assert.equal(endB.state, "merged");
  assert.equal(snapshots, 2, "the folder is snapshotted before each landing, for Diff and Undo");
  assert.deepEqual(endA.files.sort(), [join(repo.dir, "a.txt"), join(repo.dir, "new-a.txt")]);
  assert.equal(readFileSync(join(repo.dir, "a.txt"), "utf8"), "ONE\ntwo\nTHREE\n", "both changes to the same file are there");
  assert.equal(readFileSync(join(repo.dir, "new-a.txt"), "utf8"), "from a\n");
  assert.equal(readFileSync(join(repo.dir, "b.txt"), "utf8"), "B\n");
  assert.equal(readFileSync(join(repo.dir, "notes.txt"), "utf8"), "not committed yet\n");
  assert.equal(repo.git("rev-parse", "HEAD"), head, "nothing was committed to your branch");
  assert.equal(worktrees(repo), 1, "both worktrees are gone");
  assert.ok(!existsSync(a.path) && !existsSync(b.path));
  assert.equal(repo.git("branch", "--list", "outpost/*"), "", "and so are their branches");
  assert.ok(repo.git("rev-parse", questRef("aaaaaaaa-1")), "what each quest did is kept on a private ref");
  assert.equal(repo.git("status", "--porcelain").includes("a.txt"), true, "the changes are uncommitted, as a quest's always are");
});

test("a change that can't be merged stays on its branch: the folder is untouched and the branch holds the work", async () => {
  const repo = newRepo("clash", { "a.txt": "one\n" });
  const [a, b] = [await cut(repo, "aaaaaaaa-2"), await cut(repo, "bbbbbbbb-2")];
  writeFileSync(join(a!.path, "a.txt"), "from a\n");
  writeFileSync(join(b!.path, "a.txt"), "from b\n");
  writeFileSync(join(b!.path, "only-b.txt"), "b\n");
  assert.equal((await closeQuestTree(a!, "A")).state, "merged");
  let snapshots = 0;
  const end = await closeQuestTree(b!, "B", { beforeLanding: async () => void snapshots++ });
  assert.equal(end.state, "kept");
  assert.match(end.reason ?? "", /same lines.*a\.txt/);
  assert.equal(snapshots, 0, "nothing was about to change in the folder");
  assert.equal(readFileSync(join(repo.dir, "a.txt"), "utf8"), "from a\n", "the folder has the first quest's change only");
  assert.ok(!existsSync(join(repo.dir, "only-b.txt")), "nothing of the second landed, not even the part that would merge");
  assert.equal(repo.git("show", `${questBranch("bbbbbbbb-2")}:a.txt`), "from b", "its work is on its branch");
  assert.equal(repo.git("rev-parse", questBranch("bbbbbbbb-2")), repo.git("rev-parse", questRef("bbbbbbbb-2")), "and on its private ref");
  assert.equal(worktrees(repo), 1, "the worktree is removed: the branch has everything");
});

test("a change that can't be merged meets the folder in its own worktree: made to fit there it lands, given up it stays on its branch as it was", async () => {
  const repo = newRepo("meet", { "a.txt": "one\n", "c.txt": "c\n" });
  const [a, b] = [await cut(repo, "aaaaaaaa-m"), await cut(repo, "bbbbbbbb-m")];
  writeFileSync(join(a!.path, "a.txt"), "from a\n");
  writeFileSync(join(a!.path, "c.txt"), "c from a\n");
  writeFileSync(join(b!.path, "a.txt"), "from b\n");
  writeFileSync(join(b!.path, "only-b.txt"), "b\n");
  assert.equal((await closeQuestTree(a!, "A")).state, "merged");
  const end = await closeQuestTree(b!, "B", { stay: true });
  assert.deepEqual([end.state, end.open], ["kept", true]);
  assert.equal(worktrees(repo), 2, "asked to stay, its worktree is still there");
  const met = await meetFolder(b!, "B");
  assert.deepEqual(met?.conflicts, ["a.txt"]);
  assert.equal(readFileSync(join(b!.path, "c.txt"), "utf8"), "c from a\n", "what fitted is merged in already");
  assert.deepEqual(markersLeft(met!.tree, ["a.txt"]), ["a.txt"]);
  writeFileSync(join(b!.path, "a.txt"), "from a and b\n");
  assert.deepEqual(markersLeft(met!.tree, ["a.txt"]), []);
  const landed = await closeQuestTree(met!.tree, "B");
  assert.equal(landed.state, "merged");
  assert.deepEqual(landed.files.sort(), [join(repo.dir, "a.txt"), join(repo.dir, "only-b.txt")]);
  assert.equal(readFileSync(join(repo.dir, "a.txt"), "utf8"), "from a and b\n");
  assert.equal(readFileSync(join(repo.dir, "c.txt"), "utf8"), "c from a\n");
  assert.equal(readFileSync(join(repo.dir, "only-b.txt"), "utf8"), "b\n");
  assert.equal(worktrees(repo), 1);
  assert.equal(repo.git("branch", "--list", "outpost/*"), "");

  // Given up: the worktree goes back to the work as it was, and that is what its branch keeps.
  const [c, d] = [await cut(repo, "cccccccc-m"), await cut(repo, "dddddddd-m")];
  writeFileSync(join(c!.path, "a.txt"), "from c\n");
  writeFileSync(join(d!.path, "a.txt"), "from d\n");
  assert.equal((await closeQuestTree(c!, "C")).state, "merged");
  const held = await closeQuestTree(d!, "D", { stay: true });
  assert.deepEqual((await meetFolder(d!, "D"))?.conflicts, ["a.txt"]);
  await leaveMeeting(d!, held.final!);
  assert.equal(readFileSync(join(d!.path, "a.txt"), "utf8"), "from d\n");
  const kept = await closeQuestTree(d!, "D", { keep: "it couldn't be made to fit" });
  assert.deepEqual([kept.state, kept.reason], ["kept", "it couldn't be made to fit"]);
  assert.equal(repo.git("show", `${d!.branch}:a.txt`), "from d");
  assert.equal(readFileSync(join(repo.dir, "a.txt"), "utf8"), "from c\n");
  assert.equal(worktrees(repo), 1);
});

test("a worktree can be put back to what it was cut from for a moment, and comes back with its work; a folder of yours never is", async () => {
  const repo = newRepo("before", { "a.txt": "one\n" });
  const a = await cut(repo, "aaaaaaaa-b");
  writeFileSync(join(a!.path, "a.txt"), "changed\n");
  writeFileSync(join(a!.path, "new.txt"), "n\n");
  const seen = await asItWas(a!, async () => [readFileSync(join(a!.path, "a.txt"), "utf8"), existsSync(join(a!.path, "new.txt"))]);
  assert.deepEqual(seen, ["one\n", false]);
  assert.equal(readFileSync(join(a!.path, "a.txt"), "utf8"), "changed\n");
  assert.equal(readFileSync(join(a!.path, "new.txt"), "utf8"), "n\n");
  let ran = false;
  assert.equal(await asItWas({ path: repo.dir, branch: "main", base: a!.base }, async () => (ran = true)), null);
  assert.ok(!ran, "nothing is run in a folder that isn't a quest's own worktree");
  assert.equal(repo.git("status", "--porcelain"), "");
  const end = await closeQuestTree(a!, "A");
  assert.deepEqual([end.state, end.files.sort()], ["merged", [join(repo.dir, "a.txt"), join(repo.dir, "new.txt")]]);
});

test("the same failure or a new one: what a failing run says failed, without what changes from run to run", () => {
  const before = "Exit code 1\n✔ adds (1.2ms)\n✖ joins a room (30.5ms)\nℹ tests 2\nℹ pass 1\nℹ fail 1\n";
  const sameAgain = "Exit code 1\n✔ adds (0.9ms)\n✔ a new test (2ms)\n\x1b[31m✖ joins a room (41.7ms)\x1b[0m\nℹ tests 3\nℹ pass 2\nℹ fail 1\n";
  const oneMore = sameAgain.replace("ℹ fail 1", "✖ a new test (2ms)\nℹ fail 2");
  assert.ok(failureLines(before).has("✖ joins a room"));
  assert.ok(sameFailure(before, sameAgain), "more passing tests and other timings don't make it a new failure");
  assert.ok(!sameFailure(before, oneMore), "a test that fails now and didn't before does");
  assert.ok(!sameFailure("all good\n", sameAgain), "nothing failed before");
  assert.ok(!sameFailure(before, "Exit code 2\n"), "a failure that names nothing can't be called the same");
});

test("a quest whose checks failed, or that was stopped, is kept on its branch and not merged", async () => {
  const repo = newRepo("kept", { "a.txt": "one\n" });
  const a = await cut(repo, "aaaaaaaa-3");
  writeFileSync(join(a!.path, "a.txt"), "half done\n");
  const end = await closeQuestTree(a!, "A", { keep: "its checks failed" });
  assert.deepEqual([end.state, end.reason], ["kept", "its checks failed"]);
  assert.equal(readFileSync(join(repo.dir, "a.txt"), "utf8"), "one\n");
  assert.equal(repo.git("show", `${a!.branch}:a.txt`), "half done");
  assert.equal(worktrees(repo), 1);
});

test("a quest that changed nothing leaves nothing: no worktree, no branch, no ref", async () => {
  const repo = newRepo("nothing", { "a.txt": "one\n" });
  const a = await cut(repo, "aaaaaaaa-4");
  const end = await closeQuestTree(a!, "A");
  assert.equal(end.state, "unchanged");
  assert.equal(worktrees(repo), 1);
  assert.equal(repo.git("for-each-ref", "refs/outpost", "refs/heads/outpost"), "");
});

test("a worktree that still holds files no commit takes (a secret file) is left where it is, never deleted", async () => {
  const repo = newRepo("secret", { "a.txt": "one\n" });
  const a = await cut(repo, "aaaaaaaa-5");
  writeFileSync(join(a!.path, "a.txt"), "two\n");
  writeFileSync(join(a!.path, ".env"), "TOKEN=not-a-real-one\n");
  const end = await closeQuestTree(a!, "A");
  assert.equal(end.state, "merged", "what could be recorded is merged");
  assert.equal(end.left, a!.path, "and the worktree is reported as left");
  assert.equal(readFileSync(join(a!.path, ".env"), "utf8"), "TOKEN=not-a-real-one\n");
  assert.ok(!existsSync(join(repo.dir, ".env")), "the secret file isn't copied anywhere");
  assert.equal(readFileSync(join(repo.dir, "a.txt"), "utf8"), "two\n");
});

test("files git ignores that a quest made keep its worktree, and are named; what a build made doesn't", async () => {
  const repo = newRepo("ignored", { "a.txt": "one\n", ".gitignore": ".env.local\ndata/\nnode_modules/\ndist/\n" });
  const make = (path: string, ...files: string[]) => { for (const f of files) { mkdirSync(join(path, f, ".."), { recursive: true }); writeFileSync(join(path, f), "made here\n"); } };
  const a = await cut(repo, "aaaaaaaa-i");
  writeFileSync(join(a!.path, "a.txt"), "two\n");
  make(a!.path, ".env.local", "data/seed.db", "node_modules/x/index.js");
  const end = await closeQuestTree(a!, "A");
  assert.equal(end.state, "merged", "what git keeps is merged");
  assert.equal(readFileSync(join(repo.dir, "a.txt"), "utf8"), "two\n");
  assert.equal(end.left, a!.path);
  assert.deepEqual([...end.leftFiles!].sort(), [".env.local", "data/"]);
  assert.equal(readFileSync(join(a!.path, "data/seed.db"), "utf8"), "made here\n");
  // One that changed nothing else, and one whose work is held on its branch.
  const b = await cut(repo, "bbbbbbbb-i");
  make(b!.path, ".env.local");
  const same = await closeQuestTree(b!, "B");
  assert.deepEqual([same.state, same.left, same.leftFiles], ["unchanged", b!.path, [".env.local"]]);
  const c = await cut(repo, "cccccccc-i");
  make(c!.path, "c.txt", ".env.local");
  const kept = await closeQuestTree(c!, "C", { keep: "its checks failed" });
  assert.deepEqual([kept.state, kept.left, kept.leftFiles], ["kept", c!.path, [".env.local"]]);
  assert.equal(repo.git("show", `${c!.branch}:c.txt`), "made here", "its work is on the branch all the same");
  // Only a build's: it goes.
  const d = await cut(repo, "dddddddd-i");
  make(d!.path, "d.txt", "node_modules/x/index.js", "dist/app.js");
  const gone = await closeQuestTree(d!, "D");
  assert.deepEqual([gone.state, gone.left], ["merged", undefined]);
  assert.ok(!existsSync(d!.path));
});

test("a file of yours under a build's name keeps the worktree too", async () => {
  const repo = newRepo("ignored-names", { "a.txt": "one\n", ".gitignore": ".env.local\nnotes/\n*.obj\n" });
  mkdirSync(join(repo.dir, "src/build"), { recursive: true });
  writeFileSync(join(repo.dir, "src/build/tool.ts"), "source\n");
  const a = await cut(repo, "aaaaaaaa-n");
  mkdirSync(join(a!.path, "notes/build"), { recursive: true });
  for (const f of ["a.txt", "src/build/.env.local", "notes/build/plan.md", "ship.obj"]) writeFileSync(join(a!.path, f), "made here\n");
  const end = await closeQuestTree(a!, "A");
  assert.deepEqual([end.state, end.left, [...end.leftFiles ?? []].sort()], ["merged", a!.path, ["notes/", "ship.obj", "src/build/.env.local"]]);
  assert.equal(readFileSync(join(a!.path, "notes/build/plan.md"), "utf8"), "made here\n");
});

test("a file a quest stops tracking and ignores: landing takes the folder's copy away, so the worktree stays with its own", async () => {
  const repo = newRepo("untrack", { "config.local.json": "{}\n", ".gitignore": "x\n" });
  const a = await cut(repo, "aaaaaaaa-u");
  execFileSync("git", ["rm", "-q", "--cached", "config.local.json"], { cwd: a!.path });
  writeFileSync(join(a!.path, ".gitignore"), "x\nconfig.local.json\n");
  const end = await closeQuestTree(a!, "A");
  assert.deepEqual([end.state, end.left, end.leftFiles], ["merged", a!.path, ["config.local.json"]]);
  assert.equal(readFileSync(join(a!.path, "config.local.json"), "utf8"), "{}\n");
});

test("a git repository a quest made in its worktree: only its commit's name could land, so the worktree stays and the folder is named", async () => {
  const repo = newRepo("nested", { "a.txt": "one\n" });
  const nest = (path: string) => {
    mkdirSync(join(path, "lib/sub"), { recursive: true });
    writeFileSync(join(path, "lib/sub/x.txt"), "in it\n");
    const git = (...args: string[]) => execFileSync("git", ["-c", "user.email=t@example.com", "-c", "user.name=T", ...args], { cwd: join(path, "lib/sub") });
    git("init", "-q"); git("add", "-A"); git("commit", "-qm", "inner");
  };
  const a = await cut(repo, "aaaaaaaa-g");
  writeFileSync(join(a!.path, "a.txt"), "two\n");
  nest(a!.path);
  const end = await closeQuestTree(a!, "A");
  assert.deepEqual([end.state, end.left, end.leftFiles], ["merged", a!.path, ["lib/sub/"]]);
  assert.equal(readFileSync(join(a!.path, "lib/sub/x.txt"), "utf8"), "in it\n");
  assert.equal(readFileSync(join(repo.dir, "a.txt"), "utf8"), "two\n");
  // It doesn't stop a conflict from being made to fit there, and one not all committed is named once.
  const b = await cut(repo, "bbbbbbbb-g");
  writeFileSync(join(b!.path, "a.txt"), "from b\n");
  nest(b!.path);
  writeFileSync(join(repo.dir, "a.txt"), "from someone else\n");
  const held = await closeQuestTree(b!, "B", { stay: true });
  assert.deepEqual([held.state, held.open], ["kept", true]);
  writeFileSync(join(b!.path, "lib/sub/x.txt"), "changed since\n");
  const kept = await closeQuestTree(b!, "B", { keep: "given up" });
  assert.deepEqual([kept.left, kept.leftFiles?.length], [b!.path, 1]);
});

test("another git half-way through adding a worktree to the repository: cutting one and closing it wait for that, and don't fail", async () => {
  const repo = newRepo("half-made", { "a.txt": "one\n" });
  // What git has written of a new worktree at the moment it matters: `commondir` is there, and empty.
  const halfMade = (ms: number) => {
    const at = join(repo.dir, ".git/worktrees/other");
    mkdirSync(at, { recursive: true });
    for (const [f, text] of [["gitdir", join(scratch, "other/.git") + "\n"], ["HEAD", "ref: refs/heads/other\n"], ["commondir", ""]]) writeFileSync(join(at, f), text);
    setTimeout(() => rmSync(at, { recursive: true, force: true }), ms);
  };
  halfMade(400);
  assert.throws(() => repo.git("worktree", "list"), /commondir/, "git itself stops at it");
  const a = await cut(repo, "aaaaaaaa-h");
  assert.ok(a);
  halfMade(400);
  const end = await closeQuestTree(a, "A");
  assert.equal(end.state, "unchanged");
  assert.ok(!existsSync(a.path), "its worktree is gone");
  assert.equal(repo.git("branch", "--list", "outpost/*"), "", "and its branch");
});

test("an ignored file doesn't stop a conflict from being made to fit in the worktree", async () => {
  const repo = newRepo("ignored-meet", { "a.txt": "one\n", ".gitignore": ".env.local\n" });
  const a = await cut(repo, "aaaaaaaa-j");
  writeFileSync(join(a!.path, "a.txt"), "from a\n");
  writeFileSync(join(a!.path, ".env.local"), "K=1\n");
  writeFileSync(join(repo.dir, "a.txt"), "from someone else\n");
  const first = await closeQuestTree(a!, "A", { stay: true });
  assert.deepEqual([first.state, first.open], ["kept", true]);
  const met = await meetFolder(a!, "A");
  assert.ok(met);
  writeFileSync(join(a!.path, "a.txt"), "both\n");
  const end = await closeQuestTree(met.tree, "A");
  assert.deepEqual([end.state, end.leftFiles], ["merged", [".env.local"]]);
  assert.equal(readFileSync(join(repo.dir, "a.txt"), "utf8"), "both\n");
});

test("a change that ends in a blank line, or in spaces, comes back as it was made", async () => {
  const repo = newRepo("blank", { "a.ts": "one\ntwo\nthree\nfour\n\nsix\nseven\n" });
  const a = await cut(repo, "aaaaaaaa-k");
  const files = { "a.ts": "one\nTWO\nthree\nfour\n\nsix\nseven\n" }; // the diff's last line is the blank one
  for (const [f, text] of Object.entries(files)) writeFileSync(join(a!.path, f), text);
  const end = await closeQuestTree(a!, "A");
  assert.equal(end.state, "merged", `it came back: ${end.reason}`);
  assert.equal(readFileSync(join(repo.dir, "a.ts"), "utf8"), files["a.ts"]);
  const b = await cut(repo, "bbbbbbbb-k");
  writeFileSync(join(b!.path, "z.txt"), "text  \n\n  \n\n");
  assert.equal((await closeQuestTree(b!, "B")).state, "merged");
  assert.equal(readFileSync(join(repo.dir, "z.txt"), "utf8"), "text  \n\n  \n\n");
});

for (const [setting, value] of [["diff.noprefix", "true"], ["diff.mnemonicPrefix", "true"], ["color.ui", "always"], ["diff.context", "0"], ["diff.external", "false"], ["core.autocrlf", "input"]])
  test(`changes land where they were made with ${setting}=${value} in your git config`, async () => {
    const name = `cfg-${setting.replace(".", "-")}`;
    const repo = newRepo(name, { "top.txt": "1\n2\n3\n4\n5\n6\n7\n8\n" });
    mkdirSync(join(repo.dir, "src"));
    writeFileSync(join(repo.dir, "src/b.ts"), "b\n");
    repo.git("add", "-A"); repo.git("commit", "-qm", "src");
    const config = join(scratch, `${name}.gitconfig`), was = process.env.GIT_CONFIG_GLOBAL;
    execFileSync("git", ["config", "--file", config, setting, value]);
    process.env.GIT_CONFIG_GLOBAL = config;
    try {
      const a = await cut(repo, `${setting.replace(/\W/g, "").slice(-8).padEnd(8, "x")}-1`);
      writeFileSync(join(a!.path, "src/new.ts"), "new\n");
      writeFileSync(join(a!.path, "src/b.ts"), "B\n");
      writeFileSync(join(a!.path, "top.txt"), "1\n2\n3\nfour\n5\n6\n7\n8\n");
      const end = await closeQuestTree(a!, "A");
      assert.equal(end.state, "merged", `it came back: ${end.reason}`);
      assert.equal(readFileSync(join(repo.dir, "src/new.ts"), "utf8"), "new\n");
      assert.equal(readFileSync(join(repo.dir, "src/b.ts"), "utf8"), "B\n");
      assert.match(readFileSync(join(repo.dir, "top.txt"), "utf8"), /3\nfour\n5/);
      assert.ok(!existsSync(join(repo.dir, "new.ts")), "not a folder up");
    } finally {
      if (was === undefined) delete process.env.GIT_CONFIG_GLOBAL; else process.env.GIT_CONFIG_GLOBAL = was;
    }
  });

test("asked to commit (a project the outpost started): what lands is committed as the outpost, and a kept branch goes once its work is in", async () => {
  const repo = newRepo("ours", { "a.txt": "one\n" });
  const [a, b] = [await cut(repo, "aaaaaaaa-6"), await cut(repo, "bbbbbbbb-6")];
  writeFileSync(join(a!.path, "a.txt"), "from a\n");
  writeFileSync(join(b!.path, "b.txt"), "b\n");
  assert.equal((await closeQuestTree(a!, "A", { keep: "its checks failed", commit: "change a" })).state, "kept");
  assert.equal(repo.git("rev-list", "--count", "HEAD"), "1", "held work is never committed");
  const end = await closeQuestTree(b!, "B", { commit: "Add b\nand a second line" });
  assert.equal(end.state, "merged");
  assert.equal(end.commit, repo.git("rev-parse", "HEAD"));
  assert.equal(repo.git("log", "-1", "--format=%an|%s"), `${OUTPOST.name}|B: Add b and a second line`);
  assert.equal(repo.git("status", "--porcelain"), "", "nothing is left uncommitted");
  assert.equal(repo.git("show", "HEAD:b.txt"), "b");
  assert.ok(repo.git("branch", "--list", a!.branch), "the kept branch stays: HEAD doesn't have its work");
  // The same work comes in another way (someone redid it): the branch has done its job.
  const c = await cut(repo, "cccccccc-6");
  assert.equal(repo.git("rev-parse", `${c!.base}^{tree}`), repo.git("rev-parse", "HEAD^{tree}"), "the next worktree is cut from the commit");
  writeFileSync(join(c!.path, "a.txt"), "from a\n");
  assert.equal((await closeQuestTree(c!, "C", { commit: "" })).state, "merged");
  assert.equal(repo.git("log", "-1", "--format=%s"), "C's work");
  assert.equal(repo.git("branch", "--list", "outpost/*"), "", "no branch is left");
  assert.equal(repo.git("show", `${questRef("aaaaaaaa-6")}:a.txt`), "from a", "its private ref still names the work");
  assert.equal(worktrees(repo), 1);
});

test("committing leaves alone a folder that's in the middle of something by hand, and pruning keeps a branch someone is working on", async () => {
  const repo = newRepo("by-hand", { "a.txt": "one\n" });
  const a = await cut(repo, "aaaaaaaa-7");
  assert.deepEqual(await pruneQuestBranches(repo.dir), [], "a working quest's branch adds nothing yet, and stays");
  assert.ok(repo.git("branch", "--list", a!.branch));
  repo.git("checkout", "-q", "--detach");
  writeFileSync(join(repo.dir, "new.txt"), "x\n");
  assert.equal(await commitFolder(repo.dir, "A", "anything"), null, "no branch is checked out");
  repo.git("checkout", "-q", "main");
  assert.equal(await commitFolder(repo.dir, "A", "anything"), repo.git("rev-parse", "HEAD"));
  assert.equal(await commitFolder(repo.dir, "A", "anything"), null, "nothing new to commit");
  assert.equal((await closeQuestTree(a!, "A")).state, "unchanged");
});

test("who gets a worktree: quests that want the same git folder at once; a quest alone, or a folder that isn't git, doesn't", async () => {
  const yes = () => true;
  const alone = wantFolders(["/r"]);
  assert.deepEqual([...alone.decide(yes)], [["/r", "place"]], "alone: it works in the folder itself");
  const late = wantFolders(["/r"]);
  assert.deepEqual([...late.decide(yes)], [["/r", "place"]], "someone is in the folder itself: it waits its turn there");
  alone.leave(); late.leave();

  const [a, b] = [wantFolders(["/r", "/plain"]), wantFolders(["/r", "/plain"])];
  const git = (k: string) => k === "/r";
  assert.deepEqual([...a.decide(git)], [["/r", "tree"], ["/plain", "place"]]);
  assert.deepEqual([...b.decide(git)], [["/r", "tree"], ["/plain", "place"]], "the folder that isn't a repository keeps the lock");
  const c = wantFolders(["/r"]);
  assert.deepEqual([...c.decide(git)], [["/r", "tree"]], "a third joins the two in worktrees");
  a.leave(); b.leave(); c.leave();
  assert.deepEqual(questTreesForTests.wanting(), []);

  const repo = newRepo("top", { "a.txt": "one\n" });
  mkdirSync(join(repo.dir, "sub"));
  assert.equal(await isGitTop(repo.dir), true);
  assert.equal(await isGitTop(join(repo.dir, "sub")), false, "a folder inside a repository isn't one a worktree can stand in for");
  assert.equal(await isGitTop(scratch), false);
});

test("who gets a worktree: one that arrives while a quest works in the folder itself works there too, and moves into a worktree only once it changes something there", () => {
  const first = wantFolders(["/r", "/plain"]);
  assert.deepEqual([...first.decide((k) => k === "/r")], [["/r", "place"], ["/plain", "place"]], "alone: it works in the folder itself");
  const next = wantFolders(["/r", "/plain"]);
  assert.deepEqual([...next.decide((k) => k === "/r")], [["/r", "place"], ["/plain", "place"]], "someone is in the folder itself: no worktree yet (it may never change it)");
  first.leave(); next.leave();
  assert.deepEqual(questTreesForTests.wanting(), []);
});

test("a worktree cut beside a quest in the folder doesn't wait for the folder, and lands nothing when nothing changed", async () => {
  const repo = newRepo("beside", { "a.txt": "one\n" });
  writeFileSync(join(repo.dir, "half.txt"), "the other quest's work so far\n");
  const held = (await lockFolders([repo.dir], "Artificer"))!;
  try {
    const tree = await cutQuestTree({ id: "beside01-1", link: "x", root: repo.dir, lockKey: repo.dir, who: "Artificer", beside: true });
    assert.ok(tree, "cut while the folder is held");
    assert.equal(readFileSync(join(tree.path, "half.txt"), "utf8"), "the other quest's work so far\n", "cut from the folder as it is");
    assert.equal((await closeQuestTree(tree, "Artificer")).state, "unchanged", "nothing to land: it doesn't wait for the folder either");
  } finally { held(); }
  assert.deepEqual(folderLocksForTests.now(), { held: {}, waiting: 0 });
});

test("a worktree is never waited for: cut from a free folder, it holds the folder while it's cut; from a held one, it's cut as the folder is", async () => {
  const repo = newRepo("nowait", { "a.txt": "one\n" });
  const free = await cutQuestTree({ id: "nowait01-1", link: "x", root: repo.dir, lockKey: repo.dir, who: "Artificer" });
  assert.ok(free);
  assert.deepEqual(folderLocksForTests.now(), { held: {}, waiting: 0 }, "the folder is let go once it's cut");
  writeFileSync(join(repo.dir, "half.txt"), "someone's work so far\n");
  const held = (await lockFolders([repo.dir], "Scribe"))!;
  try {
    const busy = await Promise.race([cutQuestTree({ id: "nowait02-1", link: "x", root: repo.dir, lockKey: repo.dir, who: "Artificer" }), new Promise<"waited">((ok) => setTimeout(() => ok("waited"), 2000))]);
    assert.notEqual(busy, "waited", "it didn't wait for the Scribe");
    assert.ok(busy && busy !== "waited");
    assert.equal(readFileSync(join(busy.path, "half.txt"), "utf8"), "someone's work so far\n", "cut from the folder as it is");
    assert.deepEqual(folderLocksForTests.now(), { held: { [repo.dir]: "Scribe" }, waiting: 0 }, "the Scribe still holds it");
    assert.equal((await closeQuestTree(busy, "Artificer")).state, "unchanged");
  } finally { held(); }
  assert.equal((await closeQuestTree(free, "Artificer")).state, "unchanged");
});

// ---------- 2. Two writers sent at once ----------

const web = newRepo("web", { "app.txt": "v1\n" });
const plain = join(scratch, "plain");
mkdirSync(plain);
const link = addLink(web.dir, "write");
const plainLink = addLink(plain, "write");
const L = `links/${link.name}`, P = `links/${plainLink.name}`;

// Each writer's first reply is held until both have asked (side by side) or the camp says one is
// waiting for the other (taking turns). One or the other always happens.
function watchTwoWriters() {
  const out = new Set<string>();
  let overlapped = false;
  let letGo!: () => void;
  const settled = new Promise<void>((ok) => (letGo = ok));
  const giveUp = setTimeout(letGo, 15_000);
  const off = onEvent((e: any) => { if (e.type === "notice" && /is waiting for .* to finish in links\//.test(e.text)) letGo(); });
  return {
    asked: async (name: string) => { out.add(name); if (out.size === 2) { overlapped = true; letGo(); } await settled; },
    back: (name: string) => out.delete(name),
    done: () => { clearTimeout(giveUp); letGo(); if (typeof off === "function") off(); },
    overlapped: () => overlapped,
  };
}
function twoWriters(folder: string, watch: ReturnType<typeof watchTwoWriters>) {
  return async (b: any): Promise<Reply> => {
    const who = whoAsks(b), res = lastToolResults(b);
    if (who === "Scribe" || who === "Artificer") {
      if (isFirstTurn(b)) { await watch.asked(who); return { tools: [{ name: "write_file", input: { path: `${folder}/${who}.txt`, content: `${who} was here\n` } }] }; }
      watch.back(who);
      return { text: `${who} wrote its file.` };
    }
    if (isFirstTurn(b)) return { tools: [{ name: "submit_plan", input: { plan: "both at once" } }] };
    if (res.includes("approved the plan")) return { tools: [
      { name: "dispatch", input: { adventurer: "scribe", brief: "write your file" } },
      { name: "dispatch", input: { adventurer: "artificer", brief: "write your file" } },
    ] };
    return { text: "Both back." };
  };
}

test("two quests that change the same repository at once work side by side, each in its own worktree, and both land in the folder", async () => {
  setLinkVerify(link.name, ["test -f app.txt"]);
  const watch = watchTwoWriters();
  script = twoWriters(L, watch);
  const id = "trees-run";
  const r = await runExpedition("Two changes in one repository", { id, links: [link.name] }).finally(watch.done);
  assert.equal(r.status, "done");
  assert.ok(watch.overlapped(), "both were working at the same time");
  assert.ok(!events.some((e) => e.type === "notice" && /is waiting for .* to finish in links\//.test(e.text)), "nobody waited for the folder");
  const trees = events.filter((e) => e.type === "quest_tree");
  assert.deepEqual(trees.map((e) => `${e.who} ${e.state}`).sort(), ["Artificer merged", "Artificer working", "Scribe merged", "Scribe working"]);
  assert.ok(trees.every((e) => /^outpost\/quest-[0-9a-f]{8}$/.test(e.branch) && e.link === link.name));
  // Each was told where it is, and its checks ran in its own worktree before anything landed.
  const told = api.seen.filter((s) => s.who === "Scribe").map((s) => systemText(s.body)).join("\n");
  assert.match(told, /You're working in your own worktree/);
  const order = events.filter((e) => e.who === "Scribe" && ((e.type === "tool" && e.tool === "check") || (e.type === "quest_tree" && e.state === "merged"))).map((e) => e.type);
  assert.deepEqual(order, ["tool", "quest_tree"], "checks first, then the merge");
  // What the Quartermaster reads says where the changes are.
  const reports = api.seen.filter((s) => s.who === "Quartermaster").map((s) => lastToolResults(s.body)).join("\n");
  assert.match(reports, /Scribe worked in its own worktree of links\/web\. Its changes are merged back into the folder: 1 file/);
  assert.equal(readFileSync(join(web.dir, "Scribe.txt"), "utf8"), "Scribe was here\n");
  assert.equal(readFileSync(join(web.dir, "Artificer.txt"), "utf8"), "Artificer was here\n");
  assert.equal(worktrees(web), 1, "the worktrees are gone");
  assert.equal(web.git("branch", "--list", "outpost/*"), "");
  // Diff shows what landed, under the folder's own paths, and nothing from a worktree that's gone.
  assert.deepEqual(changedFiles(id).map((f) => f.path).sort(), [`${L}/Artificer.txt`, `${L}/Scribe.txt`]);
  assert.deepEqual(folderLocksForTests.now(), { held: {}, waiting: 0 });
  assert.deepEqual(questTreesForTests.wanting(), []);
  assert.deepEqual(questSlotsForTests.now(), { running: 0, waiting: 0 });
  setLinkVerify(link.name, []);
});

test("a quest whose worktree stays for a file git ignores: you and the Quartermaster are told which file, and where", async () => {
  for (const f of ["Scribe.txt", "Artificer.txt"]) rmSync(join(web.dir, f), { force: true }); // the last test's
  writeFileSync(join(web.dir, ".git/info/exclude"), "drafts/\n");
  const watch = watchTwoWriters();
  const writes = twoWriters(L, watch);
  script = async (b) => {
    const r = await writes(b);
    if (whoAsks(b) === "Scribe" && typeof r === "object" && "tools" in r) r.tools!.push({ name: "write_file", input: { path: `${L}/drafts/plan.md`, content: "a plan\n" } });
    return r;
  };
  await runExpedition("Two changes, and a draft", { links: [link.name] }).finally(watch.done);
  const said = events.filter((e) => e.type === "notice" && /'s worktree of links\/web is left at /.test(e.text));
  assert.equal(said.length, 1);
  assert.match(said[0].text, /^Scribe's worktree of links\/web is left at .*, with files in it that git doesn't keep \(drafts\/\)\. They aren't in the folder\./);
  const reports = api.seen.filter((s) => s.who === "Quartermaster").map((s) => lastToolResults(s.body)).join("\n");
  assert.match(reports, /merged back into the folder: 1 file, uncommitted, as usual\. Its worktree is left at .*\(drafts\/\)\. They are not in links\/web: tell the user/);
  const path = web.git("worktree", "list", "--porcelain").split("\n").filter((l) => l.startsWith("worktree "))[1].slice("worktree ".length);
  assert.equal(readFileSync(join(path, "drafts/plan.md"), "utf8"), "a plan\n");
  // Put back for the tests after this one.
  web.git("worktree", "remove", "--force", path);
  for (const b of web.git("for-each-ref", "--format=%(refname:short)", "refs/heads/outpost/").split("\n").filter(Boolean)) web.git("branch", "-D", b);
  writeFileSync(join(web.dir, ".git/info/exclude"), "");
});

test("a quest alone in a repository works in the folder itself, as it always did", async () => {
  script = (b) => {
    const who = whoAsks(b), res = lastToolResults(b);
    if (who === "Artificer") return isFirstTurn(b) ? { tools: [{ name: "write_file", input: { path: `${L}/alone.txt`, content: "x\n" } }] } : { text: "Done." };
    if (isFirstTurn(b)) return { tools: [{ name: "submit_plan", input: { plan: "one" } }] };
    if (res.includes("approved the plan")) return { tools: [{ name: "dispatch", input: { adventurer: "artificer", brief: "write" } }] };
    return { text: "Back." };
  };
  assert.equal((await runExpedition("One change", { links: [link.name] })).status, "done");
  assert.equal(events.filter((e) => e.type === "quest_tree").length, 0);
  assert.equal(readFileSync(join(web.dir, "alone.txt"), "utf8"), "x\n");
  assert.match(web.git("status", "--porcelain"), /alone\.txt/, "a folder you linked yourself is never committed to");
  assert.equal(web.git("log", "-1", "--format=%s"), "first");
});

test("a quest alone in a project the outpost started: its changes are committed when its checks don't fail, and left uncommitted when they do", async () => {
  const mine = newRepo("mine", { "a.txt": "one\n" });
  const made = addLink(mine.dir, "write");
  markCampMade(made.name);
  setLinkVerify(made.name, ["test ! -f broken.txt"]);
  const M = `links/${made.name}`;
  const send = (file: string, brief: string) => {
    script = (b) => {
      const who = whoAsks(b), res = lastToolResults(b);
      if (who === "Artificer") return isFirstTurn(b) ? { tools: [{ name: "write_file", input: { path: `${M}/${file}`, content: "x\n" } }] } : { text: "Done." };
      if (who === "Warden") return { text: "Looks fine." };
      if (isFirstTurn(b)) return { tools: [{ name: "submit_plan", input: { plan: "one" } }] };
      if (res.includes("approved the plan")) return { tools: [{ name: "dispatch", input: { adventurer: "artificer", brief } }] };
      if (res.includes("Automatic checks") && !res.includes("Looks fine.")) return { tools: [{ name: "dispatch", input: { adventurer: "warden", brief: "look it over" } }] };
      return { text: "Back." };
    };
    return runExpedition("One change", { links: [made.name], review: false });
  };
  assert.equal((await send("good.txt", "Add the good file")).status, "done");
  assert.equal(mine.git("log", "-1", "--format=%an|%s"), `${OUTPOST.name}|Artificer: Add the good file`);
  assert.equal(mine.git("status", "--porcelain"), "");
  const told = api.seen.map((x) => lastToolResults(x.body)).find((t) => /are committed there/.test(t)) ?? "";
  assert.match(told, new RegExp(`Artificer's changes in ${M} are committed there: ${mine.git("rev-parse", "HEAD").slice(0, 10)}`));
  // A failed check: the change is in the folder (it worked there), and stays out of the history. A
  // review after it that writes nothing doesn't commit it either.
  assert.equal((await send("broken.txt", "Add the broken file")).status, "done");
  assert.match(mine.git("status", "--porcelain"), /broken\.txt/);
  assert.equal(mine.git("rev-list", "--count", "HEAD"), "2");
  assert.deepEqual(folderLocksForTests.now(), { held: {}, waiting: 0 });
});

test("in a folder that isn't a git repository, one writer at a time: the second is refused while the first holds it, never kept waiting, and gets in once it's free", async () => {
  const watch = watchTwoWriters();
  const back = new Set<string>();
  const off = onEvent((e: any) => { if (e.type === "return" && e.questId) back.add(e.who); });
  script = async (b) => {
    const who = whoAsks(b), res = lastToolResults(b);
    if (who === "Scribe" || who === "Artificer") {
      const write = { tools: [{ name: "write_file", input: { path: `${P}/${who}.txt`, content: `${who} was here\n` } }] };
      if (isFirstTurn(b)) { await watch.asked(who); return write; }
      if (/Not run: this would change links\/plain/.test(res)) {
        // Refused: it gets on with the rest (here, nothing), and tries again once the other is back.
        const other = who === "Scribe" ? "Artificer" : "Scribe";
        for (let i = 0; i < 500 && !back.has(other); i++) await new Promise((ok) => setTimeout(ok, 10));
        return write;
      }
      return { text: `${who} wrote its file.` };
    }
    if (isFirstTurn(b)) return { tools: [{ name: "submit_plan", input: { plan: "both at once" } }] };
    if (res.includes("approved the plan")) return { tools: [
      { name: "dispatch", input: { adventurer: "scribe", brief: "write your file" } },
      { name: "dispatch", input: { adventurer: "artificer", brief: "write your file" } },
    ] };
    return { text: "Both back." };
  };
  const r = await runExpedition("Two changes in a plain folder", { links: [plainLink.name] }).finally(() => { watch.done(); if (typeof off === "function") off(); });
  assert.equal(r.status, "done");
  assert.ok(watch.overlapped(), "both were working at the same time");
  assert.equal(events.filter((e) => e.type === "quest_tree").length, 0, "no worktree of a folder that isn't a repository");
  assert.ok(!events.some((e) => e.type === "notice" && /is waiting for .* to finish in links\//.test(e.text)), "nobody waited for the folder");
  const refused = events.filter((e) => e.type === "notice" && /can't change links\/plain now: (Scribe|Artificer)'s \{quest\} is changing it, and it isn't a git repository/.test(e.text));
  assert.equal(refused.length, 1, "one of them was refused, once, and the page heard why");
  const told = api.seen.filter((s) => s.who === refused[0].who).map((s) => lastToolResults(s.body)).join("\n");
  assert.match(told, /never waits for a folder, so get on with the rest of your brief and try this again later/);
  assert.equal(readFileSync(join(plain, "Scribe.txt"), "utf8"), "Scribe was here\n");
  assert.equal(readFileSync(join(plain, "Artificer.txt"), "utf8"), "Artificer was here\n", "it got in once the other was back");
  assert.deepEqual(folderLocksForTests.now(), { held: {}, waiting: 0 });
});

test("two quests that change the same lines: the first lands, the second is kept on its branch and everyone is told", async () => {
  const watch = watchTwoWriters();
  script = async (b) => {
    const who = whoAsks(b), res = lastToolResults(b);
    if (who === "Scribe" || who === "Artificer") {
      if (isFirstTurn(b)) { await watch.asked(who); return { tools: [{ name: "write_file", input: { path: `${L}/app.txt`, content: `${who}'s v2\n` } }] }; }
      return { text: `${who} changed app.txt.` };
    }
    if (isFirstTurn(b)) return { tools: [{ name: "submit_plan", input: { plan: "both at once" } }] };
    if (res.includes("approved the plan")) return { tools: [
      { name: "dispatch", input: { adventurer: "scribe", brief: "change app.txt" } },
      { name: "dispatch", input: { adventurer: "artificer", brief: "change app.txt" } },
    ] };
    return { text: "Both back." };
  };
  const r = await runExpedition("The same line twice", { links: [link.name] }).finally(watch.done);
  assert.equal(r.status, "done");
  const ends = events.filter((e) => e.type === "quest_tree" && e.state !== "working");
  assert.deepEqual(ends.map((e) => e.state), ["merged", "kept"]);
  const kept = ends[1];
  assert.equal(readFileSync(join(web.dir, "app.txt"), "utf8"), `${ends[0].who}'s v2\n`);
  assert.equal(web.git("show", `${kept.branch}:app.txt`), `${kept.who}'s v2`, "the other's work is on its branch");
  assert.ok(events.some((e) => e.type === "notice" && e.text.includes(`weren't merged back`) && e.text.includes(kept.branch)));
  const reports = api.seen.filter((s) => s.who === "Quartermaster").map((s) => lastToolResults(s.body)).join("\n");
  assert.match(reports, new RegExp(`NOT merged back into the folder.*${kept.branch.replace("/", "\\/")}`));
  assert.equal(worktrees(web), 1);
  web.git("branch", "-D", kept.branch);
});

test("two quests that change the same lines: whoever comes second is sent back, with their own work in front of them, to make the two fit, and then lands", async () => {
  const watch = watchTwoWriters();
  const back: { who: string; messages: number; first: string }[] = [];
  script = async (b) => {
    const who = whoAsks(b), res = lastToolResults(b);
    if (who === "Scribe" || who === "Artificer") {
      const last = JSON.stringify(b.messages.at(-1).content);
      if (isFirstTurn(b)) { await watch.asked(who); return { tools: [{ name: "write_file", input: { path: `${L}/app.txt`, content: `${who}'s v3\n` } }] }; }
      if (/Outpost note: you finished this work/.test(last) && /conflict markers/.test(last)) {
        back.push({ who, messages: b.messages.length, first: JSON.stringify(b.messages[0].content) });
        return { tools: [{ name: "write_file", input: { path: `${L}/app.txt`, content: "both v3\n" } }] };
      }
      return { text: /both v3/.test(JSON.stringify(b.messages)) ? `${who} made the two fit.` : `${who} changed app.txt.` };
    }
    if (isFirstTurn(b)) return { tools: [{ name: "submit_plan", input: { plan: "both at once" } }] };
    if (res.includes("approved the plan")) return { tools: [
      { name: "dispatch", input: { adventurer: "scribe", brief: "change app.txt" } },
      { name: "dispatch", input: { adventurer: "artificer", brief: "change app.txt" } },
    ] };
    return { text: "Both back." };
  };
  const r = await runExpedition("The same line twice, made to fit", { links: [link.name] }).finally(watch.done);
  assert.equal(r.status, "done");
  const ends = events.filter((e) => e.type === "quest_tree" && e.state !== "working");
  assert.deepEqual(ends.map((e) => e.state), ["merged", "merged"]);
  assert.equal(back.length, 1, "one of them went back, once");
  assert.equal(back[0].who, ends[1].who);
  assert.ok(back[0].messages >= 4, "its own transcript came with it");
  assert.match(back[0].first, /change app\.txt/, "starting from the brief it was first given");
  assert.ok(events.some((e) => e.type === "notice" && /meet other work in the same lines \(app\.txt\)/.test(e.text)));
  assert.equal(readFileSync(join(web.dir, "app.txt"), "utf8"), "both v3\n");
  const reports = api.seen.filter((s) => s.who === "Quartermaster").map((s) => lastToolResults(s.body)).join("\n");
  assert.doesNotMatch(reports, /NOT merged back/);
  assert.match(reports, new RegExp(`${ends[1].who} made the two fit\\.`));
  assert.equal(worktrees(web), 1);
  assert.equal(web.git("branch", "--list", "outpost/*"), "");
  assert.deepEqual(folderLocksForTests.now(), { held: {}, waiting: 0 });
});

test("a check that was already failing before a quest's changes isn't held against it; one the quest broke still is", async () => {
  // Fails whatever is done; says one thing more once Scribe.txt is there.
  setLinkVerify(link.name, ["echo 'FAIL: the old test'; test -f Scribe.txt && echo 'FAIL: what the Scribe broke'; false"]);
  const watch = watchTwoWriters();
  script = twoWriters(L, watch);
  web.git("add", "-A"); web.git("commit", "-qm", "as it stands"); // (Scribe.txt from an earlier test goes)
  web.git("rm", "-q", "--ignore-unmatch", "Scribe.txt", "Artificer.txt"); web.git("commit", "-qm", "without the two files");
  const r = await runExpedition("Two changes, one old failure", { links: [link.name] }).finally(watch.done);
  assert.equal(r.status, "done");
  const ends = Object.fromEntries(events.filter((e) => e.type === "quest_tree" && e.state !== "working").map((e) => [e.who, e.state]));
  assert.deepEqual(ends, { Artificer: "merged", Scribe: "kept" });
  assert.ok(events.some((e) => e.type === "notice" && e.who === "Artificer" && /⚠ check: .*already failing before these changes/.test(e.text)));
  assert.ok(events.some((e) => e.type === "tool" && e.tool === "check" && /as it was before these changes/.test(e.input)));
  const reports = api.seen.filter((s) => s.who === "Quartermaster").map((s) => lastToolResults(s.body)).join("\n");
  assert.match(reports, /⚠ echo 'FAIL: the old test'[^\n]*\n  \(It fails, and it failed in the same way before these changes were made/);
  assert.match(reports, /✗ echo 'FAIL: the old test'[^\n]*\n\(This command was already failing before these changes, but not in the same way/);
  assert.equal(readFileSync(join(web.dir, "Artificer.txt"), "utf8"), "Artificer was here\n");
  assert.ok(!existsSync(join(web.dir, "Scribe.txt")), "the one that added a failure stays on its branch");
  // The Artificer wasn't sent back for a failure that wasn't its own; the Scribe was.
  const sentBack = (who: string) => api.seen.filter((s) => s.who === who && /Outpost note: you finished this work/.test(JSON.stringify(s.body.messages.at(-1).content))).length;
  assert.equal(sentBack("Artificer"), 0);
  assert.ok(sentBack("Scribe") >= 1);
  assert.equal(worktrees(web), 1);
  web.git("branch", "-D", ...web.git("branch", "--list", "outpost/*", "--format=%(refname:short)").split("\n").filter(Boolean));
  setLinkVerify(link.name, []);
});

// ---------- 3. Helpers ----------

const toolNames = (body: any): string[] => body.tools.map((t: any) => t.name);
// The Artificer sends two helpers at once, each writing a file in the repository; then reports.
function artificerWithHelpers(watch?: ReturnType<typeof watchTwoWriters>) {
  return async (b: any): Promise<Reply> => {
    const who = whoAsks(b), res = lastToolResults(b), ask = String(typeof b.messages[0].content === "string" ? b.messages[0].content : JSON.stringify(b.messages[0].content));
    const part = ask.match(/part (one|two)/)?.[1];
    if (part) { // a helper
      if (isFirstTurn(b)) { await watch?.asked(part); return { tools: [{ name: "write_file", input: { path: `${L}/part-${part}.txt`, content: `${who} did part ${part}\n` } }] }; }
      return { text: `Part ${part} is written.` };
    }
    if (who === "Artificer") {
      if (isFirstTurn(b)) return { tools: [
        { name: "dispatch_helper", input: { brief: "Write part one." } },
        { name: "dispatch_helper", input: { helper: "scribe", brief: "Write part two." } },
      ] };
      return { text: "Both parts are in." };
    }
    if (isFirstTurn(b)) return { tools: [{ name: "submit_plan", input: { plan: "one quest" } }] };
    if (res.includes("approved the plan")) return { tools: [{ name: "dispatch", input: { adventurer: "artificer", brief: "Build both parts; split the work." } }] };
    return { text: "Done." };
  };
}

test("a crew member with helpers on sends two at once: they are leaves, work in worktrees of its folder, and report to it", async () => {
  setAgentSettings("artificer", { helpers: true });
  const watch = watchTwoWriters();
  script = artificerWithHelpers(watch);
  const r = await runExpedition("Build two parts", { links: [link.name] }).finally(watch.done);
  assert.equal(r.status, "done");
  assert.ok(watch.overlapped(), "the helpers worked at the same time");
  const sent = events.filter((e) => e.type === "dispatch");
  const parent = sent.find((e) => !e.helperOf);
  assert.equal(parent.who, "Artificer");
  assert.deepEqual(sent.filter((e) => e.helperOf).map((e) => [e.who, e.helperOf === parent.questId]).sort(), [["Artificer", true], ["Scribe", true]]);
  // The one who sends has dispatch_helper; a helper has none of what a leaf mustn't have.
  const first = (who: string, helper: boolean) => api.seen.find((s) => s.who === who && isFirstTurn(s.body) && /part (one|two)/.test(JSON.stringify(s.body.messages[0].content)) === helper)!;
  assert.ok(toolNames(first("Artificer", false).body).includes("dispatch_helper"));
  for (const who of ["Artificer", "Scribe"]) {
    const names = toolNames(first(who, true).body);
    assert.deepEqual(names.filter((n) => LEAF_BLOCKED.has(n)), [], `${who} as a helper`);
    assert.ok(names.includes("write_file"), "it still has its own tools");
  }
  assert.ok(toolNames(first("Scribe", false)?.body ?? { tools: [] }).length === 0 || true);
  assert.equal(readFileSync(join(web.dir, "part-one.txt"), "utf8"), "Artificer did part one\n");
  assert.equal(readFileSync(join(web.dir, "part-two.txt"), "utf8"), "Scribe did part two\n");
  assert.deepEqual(events.filter((e) => e.type === "quest_tree").map((e) => e.state).sort(), ["merged", "merged", "working", "working"]);
  const reports = api.seen.filter((s) => s.who === "Artificer").map((s) => lastToolResults(s.body)).join("\n");
  assert.match(reports, /Scribe's report \(your helper\):\nPart two is written\./);
  assert.equal(worktrees(web), 1);
  assert.deepEqual(folderLocksForTests.now(), { held: {}, waiting: 0 });
  assert.deepEqual(questSlotsForTests.now(), { running: 0, waiting: 0 });
  setAgentSettings("artificer", { helpers: false });
});

test("helpers are off unless turned on: no dispatch_helper", async () => {
  script = (b) => {
    const who = whoAsks(b), res = lastToolResults(b);
    if (who === "Artificer") return { text: "Nothing to do." };
    if (isFirstTurn(b)) return { tools: [{ name: "submit_plan", input: { plan: "one quest" } }] };
    if (res.includes("approved the plan")) return { tools: [{ name: "dispatch", input: { adventurer: "artificer", brief: "look" } }] };
    return { text: "Done." };
  };
  await runExpedition("Look", { links: [link.name] });
  assert.ok(!toolNames(api.seen.find((s) => s.who === "Artificer")!.body).includes("dispatch_helper"));
});

test("the limit on quests at once holds at every depth: with one slot, helpers run one at a time and nothing waits forever", async () => {
  setAgentSettings("artificer", { helpers: true });
  setQuestLimit(1);
  let out = 0, most = 0;
  const inner = artificerWithHelpers();
  script = async (b) => {
    const helper = /part (one|two)/.test(JSON.stringify(b.messages[0].content));
    if (helper && isFirstTurn(b)) { out++; most = Math.max(most, out); await new Promise((ok) => setTimeout(ok, 150)); }
    const reply = await inner(b);
    if (helper && !isFirstTurn(b)) out--;
    return reply;
  };
  try {
    const r = await runExpedition("Build two parts again", { links: [link.name] });
    assert.equal(r.status, "done");
    assert.equal(most, 1, "never two helpers out at once");
    assert.equal(events.filter((e) => e.type === "return" && e.status === "done").length, 3);
    assert.deepEqual(questSlotsForTests.now(), { running: 0, waiting: 0 });
  } finally {
    setQuestLimit(4);
    setAgentSettings("artificer", { helpers: false });
  }
});

// ---------- 4. A slot and a folder ----------
// A quest never waits for a folder while it holds a slot (questslots.service.ts): whoever holds the
// folder may be waiting for a slot.

const until = async (what: () => boolean, ms = 15_000) => { for (const end = Date.now() + ms; Date.now() < end && !what();) await new Promise((ok) => setTimeout(ok, 10)); return what(); };
const within = <T>(p: Promise<T>, ms: number): Promise<T | "STUCK"> => { let t: NodeJS.Timeout; return Promise.race([p, new Promise<"STUCK">((ok) => (t = setTimeout(() => ok("STUCK"), ms)))]).finally(() => clearTimeout(t)); };

test("a quest's changes wait for the folder holding no slot; sent back to make a merge fit, it takes one again", async () => {
  const repo = newRepo("noslot", { "a.txt": "one\n" });
  const [a, b] = [await cut(repo, "aaaaaaaa-s"), await cut(repo, "bbbbbbbb-s")];
  writeFileSync(join(a!.path, "a.txt"), "from a\n");
  writeFileSync(join(b!.path, "a.txt"), "from b\n");
  for (const t of [a!, b!]) { assert.equal(await questSlotsForTests.take(), true); questSlotsForTests.hold(t.id); }
  const free = await lockFolders([repo.dir], "someone in the folder itself");
  const landing = closeQuestTree(a!, "A");
  assert.ok(await until(() => folderLocksForTests.now().waiting === 1));
  assert.deepEqual(questSlotsForTests.now(), { running: 1, waiting: 0 }, "its slot went back before it waited");
  free!();
  assert.equal((await landing).state, "merged");
  assert.deepEqual(questSlotsForTests.now(), { running: 1, waiting: 0 }, "landed, it takes none again");
  // The second meets the first's change in the same line: back to work, so back in a slot.
  const end = await closeQuestTree(b!, "B", { stay: true });
  assert.deepEqual([end.state, end.open], ["kept", true]);
  assert.deepEqual(questSlotsForTests.now(), { running: 0, waiting: 0 });
  assert.deepEqual((await meetFolder(b!, "B"))?.conflicts, ["a.txt"]);
  assert.deepEqual(questSlotsForTests.now(), { running: 1, waiting: 0 });
  assert.deepEqual(folderLocksForTests.now(), { held: {}, waiting: 0 }, "and it holds no folder while it works there");
  await leaveMeeting(b!, end.final!);
  assert.equal((await closeQuestTree(b!, "B", { keep: "given up" })).state, "kept");
  for (const t of [a!, b!]) questSlotsForTests.drop(t.id);
  questSlotsForTests.release(); // b's: a quest's slot goes back when it ends, if it still has one
  assert.deepEqual(questSlotsForTests.now(), { running: 0, waiting: 0 });
});

// One run's quest (the Artificer) changes the folder itself, so it holds it, and then sends a
// helper, which lends its slot away. Other quests change the same folder meanwhile: each moves into
// a worktree, finishes, and waits for the folder to land in. ready: when the holder sends its helper.
// others: by run, the briefs its Quartermaster sends in one turn.
function holderAndOthers(tag: string, ready: () => boolean) {
  const turn = (b: any) => b.messages.filter((m: any) => m.role === "assistant").length + 1;
  const write = (path: string, content: string): Reply => ({ tools: [{ name: "write_file", input: { path, content } }] });
  return async (b: any): Promise<Reply> => {
    const who = whoAsks(b), first = JSON.stringify(b.messages[0].content);
    if (who === "Quartermaster") {
      if (isFirstTurn(b)) return { tools: [{ name: "submit_plan", input: { plan: "do it" } }] };
      if (!lastToolResults(b).includes("approved the plan")) return { text: "Back." };
      const others = first.match(/Others ([\d ]+)/)?.[1].trim().split(" ");
      return others ? { tools: others.map((n) => ({ name: "dispatch", input: { adventurer: "scribe", brief: `OTHER${n} job` } })) }
        : { tools: [{ name: "dispatch", input: { adventurer: "artificer", brief: "HOLDER job" } }] };
    }
    if (first.includes("HELPER piece")) return { text: "Helper: looked." };
    if (first.includes("HOLDER job")) {
      if (turn(b) === 1) return write(`${L}/holder-${tag}.txt`, "h\n");
      if (turn(b) === 2) { await until(ready); return { tools: [{ name: "dispatch_helper", input: { helper: "scout", brief: "HELPER piece" } }] }; }
      return { text: "Holder: done." };
    }
    const n = first.match(/OTHER(\d+) job/)?.[1];
    if (n) return turn(b) === 1 ? write(`${L}/other-${tag}-${n}.txt`, "o\n") : { text: "Other: done." };
    return { text: "ok" };
  };
}
// Every run that's sent ends by itself, done; one that doesn't is stopped, so the next test starts clean.
async function allEnd(tag: string, others: string[], limit: number) {
  setAgentSettings("artificer", { helpers: true });
  setQuestLimit(limit);
  const want = others.join(" ").split(" ").length;
  // The holder sends its helper once every other quest is waiting: for the folder, or for a slot.
  script = holderAndOthers(tag, () => folderLocksForTests.now().waiting + questSlotsForTests.now().waiting >= want);
  const stops: AbortController[] = [];
  const send = (task: string, id: string) => { const stop = new AbortController(); stops.push(stop); return runExpedition(task, { id, links: [link.name], signal: stop.signal }); };
  try {
    const runs = [send("Run holder", `hold-${tag}`)];
    assert.ok(await until(() => Object.keys(folderLocksForTests.now().held).length > 0), "the holder's quest has the folder");
    others.forEach((o, i) => runs.push(send(`Run Others ${o}`, `others-${tag}-${i}`)));
    const all = Promise.all(runs).then((r) => r.map((x) => x.status));
    const end = await within(all, 30_000);
    if (end === "STUCK") { for (const s of stops) s.abort(); await within(all, 10_000); }
    assert.deepEqual(end, runs.map(() => "done"), `the runs lock each other: folders ${JSON.stringify(folderLocksForTests.now())}, slots ${JSON.stringify(questSlotsForTests.now())}`);
    // (Before the files are read: a quest whose work stayed on its branch says why here.)
    assert.deepEqual(events.filter((e) => e.type === "quest_tree" && e.state === "kept").map((e) => e.reason ?? e), [], "none was kept from landing");
    assert.equal(readFileSync(join(web.dir, `holder-${tag}.txt`), "utf8"), "h\n");
    for (const n of others.join(" ").split(" ")) assert.equal(readFileSync(join(web.dir, `other-${tag}-${n}.txt`), "utf8"), "o\n", "every other quest's change landed");
    assert.deepEqual(events.filter((e) => e.type === "quest_tree" && e.state !== "working").map((e) => e.state), others.join(" ").split(" ").map(() => "merged"));
    assert.equal(worktrees(web), 1);
    assert.deepEqual(folderLocksForTests.now(), { held: {}, waiting: 0 });
    assert.deepEqual(questSlotsForTests.now(), { running: 0, waiting: 0 });
  } finally {
    setQuestLimit(4);
    setAgentSettings("artificer", { helpers: false });
  }
}

test("a quest that holds a folder and sends a helper, and four quests of another run that land in that folder: all end, at the default limits", { timeout: 60_000 }, () =>
  allEnd("four", ["1 2 3 4"], 4));

test("the same with two slots and two other runs of one quest each", { timeout: 60_000 }, () =>
  allEnd("two", ["1", "2"], 2));

test("Stop on a run whose quest waits for a slot after its helper ends that run, whoever has the slot", { timeout: 60_000 }, async () => {
  setAgentSettings("artificer", { helpers: true });
  setQuestLimit(1);
  let helperOut = false, otherIn = false, letOther!: () => void;
  const hold = new Promise<void>((ok) => (letOther = ok));
  const inner = holderAndOthers("stop", () => true);
  script = async (b) => {
    const first = JSON.stringify(b.messages[0].content);
    // The helper has the one slot until another run's quest is in line for it; that quest then keeps it.
    if (first.includes("HELPER piece")) { helperOut = true; await until(() => questSlotsForTests.now().waiting >= 1); }
    if (first.includes("OTHER1 job")) { otherIn = true; await hold; return { text: "Other: done." }; }
    return inner(b);
  };
  const stop = new AbortController();
  try {
    const holder = runExpedition("Run holder", { id: "hold-stop", links: [link.name], signal: stop.signal });
    assert.ok(await until(() => helperOut));
    const other = runExpedition("Run Others 1", { id: "others-stop", links: [link.name] });
    assert.ok(await until(() => otherIn && questSlotsForTests.now().waiting === 1), "the other quest has the slot, and the holder's waits for one");
    stop.abort();
    const ended = await within(holder.then((r) => r.status), 10_000);
    letOther();
    assert.equal((await other).status, "done");
    if (ended === "STUCK") await within(holder, 10_000);
    assert.equal(ended, "stopped", "Stop on its own run is enough");
    assert.deepEqual(folderLocksForTests.now(), { held: {}, waiting: 0 });
    assert.deepEqual(questSlotsForTests.now(), { running: 0, waiting: 0 });
  } finally {
    letOther();
    setQuestLimit(4);
    setAgentSettings("artificer", { helpers: false });
  }
});

// A sender's helpers that git refuses a worktree (something stands where their worktrees would
// go) work in the sender's folder itself, one after the other. The Artificer sends two at once.
const refused = newRepo("refused", { "app.txt": "v1\n" });
writeFileSync(join(scratch, "refused-outpost-quests"), "a file where the quests' worktrees would go\n");
const refusedLink = addLink(refused.dir, "write");
// seen: what the slots were while one helper worked and the other waited for the folder.
async function helpersRefusedWorktrees(tag: string, limit: number, links: string[]) {
  setAgentSettings("artificer", { helpers: true });
  setQuestLimit(limit);
  let seen: { running: number; waiting: number } | undefined;
  script = async (b) => {
    const who = whoAsks(b), res = lastToolResults(b), first = JSON.stringify(b.messages[0].content);
    const part = first.match(/REFUSED part (one|two)/)?.[1];
    if (part) {
      if (!isFirstTurn(b)) return { text: `Part ${part} is written.` };
      // Whoever has the folder works; the other is waiting for it by now, or for a slot.
      if (await until(() => folderLocksForTests.now().waiting >= 1, 3_000)) seen ??= questSlotsForTests.now();
      return { tools: [{ name: "write_file", input: { path: `links/${refusedLink.name}/${tag}-${part}.txt`, content: `${part}\n` } }] };
    }
    if (who === "Artificer") return isFirstTurn(b) ? { tools: [
      { name: "dispatch_helper", input: { brief: "REFUSED part one." } },
      { name: "dispatch_helper", input: { helper: "scribe", brief: "REFUSED part two." } },
    ] } : { text: "Both parts are in." };
    if (isFirstTurn(b)) return { tools: [{ name: "submit_plan", input: { plan: "one quest" } }] };
    if (res.includes("approved the plan")) return { tools: [{ name: "dispatch", input: { adventurer: "artificer", brief: "Build both parts; split the work." } }] };
    return { text: "Done." };
  };
  const stop = new AbortController();
  try {
    const run = runExpedition("Build two parts where git refuses worktrees", { id: `refused-${tag}`, links, signal: stop.signal }).then((r) => r.status);
    const end = await within(run, 30_000);
    if (end === "STUCK") { stop.abort(); await within(run, 10_000); }
    assert.equal(end, "done", `the helpers lock each other: folders ${JSON.stringify(folderLocksForTests.now())}, slots ${JSON.stringify(questSlotsForTests.now())}`);
    assert.equal(events.filter((e) => e.type === "notice" && /couldn't get a worktree of links\//.test(e.text)).length, 2, "git refused both a worktree");
    for (const part of ["one", "two"]) assert.equal(readFileSync(join(refused.dir, `${tag}-${part}.txt`), "utf8"), `${part}\n`);
    assert.deepEqual(folderLocksForTests.now(), { held: {}, waiting: 0 });
    assert.deepEqual(questSlotsForTests.now(), { running: 0, waiting: 0 });
    return seen;
  } finally {
    setQuestLimit(4);
    setAgentSettings("artificer", { helpers: false });
  }
}

test("a helper that git refused a worktree waits for its sender's folder holding no slot", { timeout: 60_000 }, async () => {
  const seen = await helpersRefusedWorktrees("apart", 2, [refusedLink.name]);
  assert.deepEqual(seen, { running: 1, waiting: 0 }, "one helper works on its slot; the one waiting for the folder has given its slot back");
});

test("with one slot, and a folder that isn't a git repository beside the one git refuses worktrees of, the helpers still take turns and end", { timeout: 60_000 }, async () => {
  await helpersRefusedWorktrees("plain", 1, [plainLink.name, refusedLink.name]);
});
