// A git that hangs, or an outpost that's running, while a branch's worktree is pulled, launched or
// dropped (scripts/branches.ts): nothing is run from half of it, and nothing in use is moved.
import { test, afterEach } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { hangingGit, shortLimits } from "../helpers/hanging-git.ts";
import { GIT_LIMITS } from "../../src/utils/gitrun.ts";

const realGit = execFileSync("sh", ["-c", "command -v git"], { encoding: "utf8" }).trim();
const hung = hangingGit();
const B = await import("../../scripts/branches.ts");
const git = (cwd: string, ...args: string[]) => execFileSync(realGit, ["-C", cwd, "-c", "user.name=T", "-c", "user.email=t@example.com", "-c", "commit.gpgsign=false", ...args], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
const noBuild = { packages: async () => {}, script: async () => {} };
let limits: (() => void) | undefined;
afterEach(() => { hung.off(); limits?.(); limits = undefined; });

function repo() {
  const tmp = realpathSync(mkdtempSync(join(tmpdir(), "branches-hang-")));
  const origin = join(tmp, "origin.git"), root = join(tmp, "root"), home = join(tmp, "Outposts");
  execFileSync(realGit, ["init", "--quiet", "--bare", "-b", "main", origin]);
  mkdirSync(root);
  git(root, "init", "--quiet", "-b", "main");
  git(root, "remote", "add", "origin", origin);
  writeFileSync(join(root, "a.txt"), "main\n");
  git(root, "add", "."); git(root, "commit", "--quiet", "-m", "main");
  git(root, "switch", "--quiet", "-c", "feature");
  const push = (text: string) => { writeFileSync(join(root, "a.txt"), text); git(root, "commit", "--quiet", "-am", text.trim()); git(root, "push", "--quiet", "origin", "feature"); };
  push("one\n");
  return { root, home, push, dir: join(home, ".branches", "feature") };
}

test("a checkout cut off part way is never run or moved on, and dropping it clears the way", async () => {
  const r = repo();
  await B.prepareBranch(r.root, "feature", { home: r.home, ...noBuild });
  r.push("two\n");
  limits = shortLimits(2000);
  hung.at("checkout");
  await assert.rejects(B.pullBranch(r.root, "feature", { home: r.home }), /longer than/);
  hung.off();
  await assert.rejects(B.pullBranch(r.root, "feature", { home: r.home }), /left part way/);
  await assert.rejects(B.prepareBranch(r.root, "feature", { home: r.home, ...noBuild }), /left part way/);
  hung.at("worktree remove");
  assert.throws(() => B.dropBranch(r.root, "feature", r.home), /didn't finish taking/);
  assert.ok(existsSync(join(r.dir, "a.txt")), "not deleted behind git's back");
  hung.off(); limits();
  B.dropBranch(r.root, "feature", r.home);
  const code = await B.prepareBranch(r.root, "feature", { home: r.home, ...noBuild });
  assert.equal(readFileSync(join(code.dir, "a.txt"), "utf8"), "two\n");
});

test("a worktree cut off as it was made is never run", async () => {
  const r = repo();
  limits = shortLimits(2000);
  hung.after("worktree add");
  await assert.rejects(B.prepareBranch(r.root, "feature", { home: r.home, ...noBuild }), /longer than/);
  hung.off();
  await assert.rejects(B.prepareBranch(r.root, "feature", { home: r.home, ...noBuild }), /left part way/);
});

test("an outpost running a branch's code: it isn't pulled or dropped from under it", async () => {
  const r = repo();
  await B.prepareBranch(r.root, "feature", { home: r.home, ...noBuild });
  r.push("two\n");
  mkdirSync(join(r.dir, "src"));
  writeFileSync(join(r.dir, "src", "server.ts"), "setInterval(() => {}, 1000);\n");
  const outpost = spawn(process.execPath, [join(r.dir, "src", "server.ts")], { stdio: "ignore" });
  try {
    await new Promise((ok) => outpost.once("spawn", ok));
    await assert.rejects(B.pullBranch(r.root, "feature", { home: r.home }), /is running feature's code/);
    assert.throws(() => B.dropBranch(r.root, "feature", r.home), /is running feature's code/);
    assert.equal(readFileSync(join(r.dir, "a.txt"), "utf8"), "one\n");
  } finally { outpost.kill("SIGKILL"); await new Promise((ok) => outpost.once("exit", ok)); }
  assert.equal((await B.pullBranch(r.root, "feature", { home: r.home })).subject, "two");
});

test("the limits stay in the order the kinds of call need", () => {
  assert.ok(GIT_LIMITS.ask < GIT_LIMITS.look && GIT_LIMITS.look < GIT_LIMITS.change && GIT_LIMITS.change < GIT_LIMITS.long);
});

test("getting a branch ready stops where it is when told to, and is done over the next time", async () => {
  const r = repo();
  const closing = new AbortController();
  const ran: string[] = [];
  const script = async (_dir: string, name: string, _args?: string[], signal?: AbortSignal) => {
    ran.push(name);
    if (signal) { closing.abort(new Error("closing")); signal.throwIfAborted(); }
  };
  await assert.rejects(B.prepareBranch(r.root, "feature", { home: r.home, build: "server", packages: noBuild.packages, script, signal: closing.signal }), /closing/);
  assert.deepEqual(ran, ["ui-build.ts"], "nothing after the step it was stopped in");
  ran.length = 0;
  await B.prepareBranch(r.root, "feature", { home: r.home, build: "server", packages: noBuild.packages, script });
  assert.deepEqual(ran, ["ui-build.ts", "server-build.ts"]);
});

test("a build going when it's told to stop is ended, not waited for", async () => {
  const dir = mkdtempSync(join(tmpdir(), "branches-stop-"));
  mkdirSync(join(dir, "node_modules", "tsx", "dist"), { recursive: true });
  writeFileSync(join(dir, "node_modules", "tsx", "dist", "cli.mjs"), `import { writeFileSync } from "node:fs"; writeFileSync("pid", String(process.pid)); setInterval(() => {}, 1000);`);
  const closing = new AbortController();
  const build = assert.rejects(B.runScript(dir, "ui-build.ts", [], closing.signal));
  let pid = 0;
  while (!pid) { await new Promise((done) => setTimeout(done, 20)); try { pid = Number(readFileSync(join(dir, "pid"), "utf8")); } catch { /* not up yet */ } }
  closing.abort();
  await build;
  for (;;) { try { process.kill(pid, 0); } catch { break; } await new Promise((done) => setTimeout(done, 20)); }
});
