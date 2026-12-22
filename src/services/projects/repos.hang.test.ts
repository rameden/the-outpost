// What the page does in a linked repository when git hangs (repos.service.ts, signing.service.ts):
// each ends at its limit and says so. None of them takes a git that never answered for "no
// changes", "no worktrees", "not signed in here" or a success.
import { test, after, afterEach } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { enterSandbox } from "../../../tests/helpers/sandbox.ts";
import { hangingGit, shortLimits } from "../../../tests/helpers/hanging-git.ts";

enterSandbox("repos-hang");
const realGit = execFileSync("sh", ["-c", "command -v git"], { encoding: "utf8" }).trim();
const hung = hangingGit();
const base = realpathSync.native(mkdtempSync(join(tmpdir(), "outpost-rhang-")));
after(() => rmSync(base, { recursive: true, force: true }));
const { addLink } = await import("./links.service.ts");
const repos = await import("./repos.service.ts");
const { canSign, signUnpushed } = await import("./signing.service.ts");
const { smallChange } = await import("../run/changereview.service.ts");
const { rl } = await import("../../tools/tools.tool.ts");
after(() => rl.close());

let limits: (() => void) | undefined;
const short = (ms = 1500) => { limits = shortLimits(ms); };
afterEach(() => { hung.off(); limits?.(); limits = undefined; });
const LONG = /longer than/;

let made = 0;
function repo() {
  const dir = join(base, `web${++made}`);
  mkdirSync(dir);
  const git = (...args: string[]) => execFileSync(realGit, args, { cwd: dir, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
  git("init", "-q", "-b", "main");
  git("config", "user.email", "t@example.com");
  git("config", "user.name", "T");
  git("config", "commit.gpgsign", "false");
  writeFileSync(join(dir, "a.txt"), "original\n");
  git("add", "-A");
  git("commit", "-qm", "start");
  git("branch", "other");
  const link = addLink(dir, "write").name;
  const hook = (name: string, body: string) => { const f = join(dir, ".git", "hooks", name); mkdirSync(join(dir, ".git", "hooks"), { recursive: true }); writeFileSync(f, `#!/bin/sh\n${body}\n`); chmodSync(f, 0o755); };
  return { dir, git, link, w: { link, path: dir }, hook };
}

test("the worktrees, the folder's state and a new worktree: a git that hangs is said, not read as none or clean", async () => {
  const r = repo();
  short();
  hung.at("worktree list");
  await assert.rejects(repos.listWorktrees(r.dir), LONG);
  await assert.rejects(repos.checked(r.w), LONG);
  const unread: string[] = [];
  await repos.linkedRepos((l, why) => unread.push(`${l.name}: ${why}`));
  assert.match(unread.join(), new RegExp(`${r.link}: .*longer than`));
  hung.at("status");
  await assert.rejects(repos.workspaceStatus({ ...r.w, branch: "main", created: false } as never), LONG);
  hung.at("worktree add");
  await assert.rejects(repos.prepareWorkspaces({ [r.link]: { mode: "new" } }, "Fix it", "abcd1234"), LONG);
  hung.off();
  assert.equal(r.git("worktree", "list").split("\n").length, 1);
});

test("a commit git never finished isn't said to be made, and one that went in before a hook hung is", async () => {
  const r = repo();
  writeFileSync(join(r.dir, "a.txt"), "changed\n");
  const head = r.git("rev-parse", "HEAD");
  short();
  for (const at of ["add", "commit"]) {
    hung.at(at);
    await assert.rejects(repos.commitWorkspace(r.w, "Change it"), LONG, at);
    assert.equal(r.git("rev-parse", "HEAD"), head);
  }
  hung.off();
  assert.equal(existsSync(join(r.dir, ".git", "index.lock")), false, "nothing is left locked");
  r.hook("post-commit", `echo $$ > "${r.dir}/.git/hook.pid"; sleep 300`);
  const said = await repos.commitWorkspace(r.w, "Change it");
  assert.match(said, /Change it \(a hook after it was ended: .*longer than/);
  assert.notEqual(r.git("rev-parse", "HEAD"), head);
  const pid = Number(readFileSync(join(r.dir, ".git", "hook.pid"), "utf8"));
  assert.throws(() => process.kill(pid, 0), "the hook went with it");
});

test("a branch switch: one that never happened says so, one whose hook hung after it is done", async () => {
  const r = repo();
  short();
  for (const at of ["--show-toplevel", "check-ref-format", "switch"]) {
    hung.at(at);
    await assert.rejects(repos.switchBranch(r.link, "other", false), LONG, at);
    assert.equal(r.git("symbolic-ref", "--short", "HEAD"), "main");
  }
  hung.off();
  r.hook("post-checkout", "sleep 300");
  assert.equal(await repos.switchBranch(r.link, "other", false), "other");
  assert.equal(r.git("symbolic-ref", "--short", "HEAD"), "other");
});

test("removing a worktree: a git that hangs at any step leaves it there and says so", async () => {
  const r = repo();
  const w = (await repos.prepareWorkspaces({ [r.link]: { mode: "new" } }, "Fix it", "abcd1234"))[r.link];
  short();
  for (const at of ["worktree list", "status", "worktree remove"]) {
    hung.at(at);
    await assert.rejects(repos.removeWorkspace({ link: r.link, path: w.path }), LONG, at);
    assert.ok(existsSync(join(w.path, "a.txt")), at);
  }
  hung.off();
  await repos.removeWorkspace({ link: r.link, path: w.path });
  assert.equal(existsSync(w.path), false);
});

test("a push: git that hangs while it's checked, or as it goes out, is a failure", async () => {
  const r = repo(), origin = join(base, `origin${made}.git`);
  r.git("init", "-q", "--bare", origin);
  r.git("remote", "add", "origin", origin);
  r.git("switch", "-q", "-c", "work");
  r.git("push", "-q", "-u", "origin", "work");
  short();
  for (const at of ["@{u}", "--abbrev-ref HEAD"]) {
    hung.at(at);
    await assert.rejects(repos.pushWorkspace(r.w), LONG, at);
  }
});

test("signing: not knowing whether a commit can be signed, or which are unsigned, isn't a no", async () => {
  const r = repo();
  short();
  hung.at("user.signingkey");
  await assert.rejects(canSign(r.dir), LONG);
  writeFileSync(join(r.dir, "a.txt"), "changed\n");
  await assert.rejects(repos.commitWorkspace(r.w, "Change it"), LONG);
  hung.off();
  assert.equal(r.git("log", "--format=%s"), "start");
  assert.equal(await signUnpushed(r.dir).then(() => "ran", () => "said"), "ran");
});

test("work that couldn't be read is never a small change", () => {
  assert.equal(smallChange(1, "# What shell commands changed in links/web isn't known (git took too long)").small, false);
  assert.equal(smallChange(1, "+one line").small, true);
});
