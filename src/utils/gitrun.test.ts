// The shared git runner: what a command did, and a command that has to work.
import { test } from "node:test";
import assert from "node:assert/strict";
import { chmodSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { execFile } from "node:child_process";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { CUT, GitCut, gitKind, gitLimit, gitRunner, GIT_LIMITS, gitsGoing, isGitCut, runGit, runGitSync } from "./gitrun.ts";
import { gitSafe, GitRefused } from "./gitsafe.ts";
import { hangingGit } from "../../tests/helpers/hanging-git.ts";

const hang = hangingGit();

const env = () => ({ ...process.env, GIT_CONFIG_NOSYSTEM: "1", GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@t", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@t" });

test("git says what a command did, trimmed, with its exit code", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "gitrun-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  let calls = 0;
  const { git } = gitRunner({ maxBuffer: 1_000_000, env: () => { calls++; return env(); } });
  const init = await git(dir, ["init", "-q"]);
  assert.deepEqual(init, { ok: true, code: 0, out: "", err: "" });
  const branch = await git(dir, ["rev-parse", "--is-inside-work-tree"]);
  assert.equal(branch.out, "true"); // the newline trimmed off
  const empty = await git(dir, ["diff", "--quiet", "--no-index", "--", "/dev/null", "/dev/null"]);
  assert.equal(empty.code, 0);
  const missing = await git(dir, ["rev-parse", "--verify", "-q", "HEAD"]);
  assert.equal(missing.ok, false);
  assert.equal(missing.code, 1);
  assert.equal(calls, 4); // the environment is asked for on every run
});

test("must gives the output, or throws the command and the first line git said", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "gitrun-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const { must } = gitRunner({ maxBuffer: 1_000_000, env });
  await must(dir, ["init", "-q"]);
  assert.equal(await must(dir, ["rev-parse", "--is-inside-work-tree"]), "true");
  await assert.rejects(must(dir, ["rev-parse", "--verify", "no-such-ref"]), (e: Error) => e.message.startsWith("git rev-parse failed: ") && !e.message.includes("\n"));
});

test("a git that can't be started gave no answer: no exit code, and the error's message", async () => {
  const { git } = gitRunner({ maxBuffer: 1_000_000, env: () => ({ PATH: "/nonexistent" }) });
  const r = await git(tmpdir(), ["--version"]);
  assert.equal(r.ok, false);
  assert.equal(r.code, CUT); // (1 would read as an answer)
  assert.equal(r.cut, "start");
  assert.match(r.err, /ENOENT/);
});

test("a repository whose settings couldn't be read: git isn't started, and the run failed saying why", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "gitrun-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const refused = gitRunner({ maxBuffer: 1_000_000, env: async () => { throw new GitRefused("git wasn't run here: its settings couldn't be read."); } });
  assert.deepEqual(await refused.git(dir, ["init", "-q"]), { ok: false, code: CUT, out: "", err: "git wasn't run here: its settings couldn't be read.", cut: "refused" });
  assert.ok(!existsSync(join(dir, ".git")), "nothing ran");
  await assert.rejects(refused.must(dir, ["status"]), /git status failed: git wasn't run here/);
  // Anything else an environment throws is still its own error.
  const broken = gitRunner({ maxBuffer: 1_000_000, env: () => { throw new Error("no environment"); } });
  await assert.rejects(broken.git(dir, ["status"]), /no environment/);
});

// ---------- A git that hangs ----------
const temp = (t: { after: (fn: () => void) => void }) => {
  const dir = mkdtempSync(join(tmpdir(), "gitrun-"));
  t.after(() => { hang.off(); rmSync(dir, { recursive: true, force: true }); });
  return dir;
};
const repo = async (t: { after: (fn: () => void) => void }) => {
  const dir = temp(t);
  const { must } = gitRunner({ maxBuffer: 1_000_000, env });
  await must(dir, ["init", "-q", "-b", "main"]);
  writeFileSync(join(dir, "a.txt"), "a\n");
  await must(dir, ["add", "-A"]);
  await must(dir, ["commit", "-qm", "first"]);
  return { dir, must };
};
const hook = (dir: string, name: string, body: string) => { const f = join(dir, ".git", "hooks", name); writeFileSync(f, `#!/bin/sh\n${body}\n`); chmodSync(f, 0o755); };
const until = async (what: () => boolean, ms = 5_000) => { const end = Date.now() + ms; while (!what() && Date.now() < end) await new Promise((r) => setTimeout(r, 20)); return what(); };

test("each kind of command has its limit, whatever options come before it", () => {
  const kinds: [string, string[]][] = [
    ["ask", ["rev-parse", "HEAD"]], ["ask", ["worktree", "list", "--porcelain"]], ["ask", ["-C", "/commit", "config", "--get", "x"]],
    ["look", ["status", "--porcelain"]], ["look", ["-c", "core.pager=cat", "--no-pager", "diff"]],
    ["change", ["worktree", "add", "x"]], ["change", ["switch", "main"]], ["change", ["something-new"]],
    ["long", ["fetch", "origin"]], ["long", ["clone", "x"]], ["long", ["push"]], ["long", ["commit", "-m", "status"]],
  ];
  for (const [kind, args] of kinds) { assert.equal(gitKind(args), kind, args.join(" ")); assert.equal(gitLimit(args), GIT_LIMITS[kind as keyof typeof GIT_LIMITS]); }
  assert.ok(GIT_LIMITS.ask <= GIT_LIMITS.look && GIT_LIMITS.look < GIT_LIMITS.change && GIT_LIMITS.change < GIT_LIMITS.long);
});

test("a git that hangs, of each kind, is ended at its limit with what it started, and never reads as an answer", async (t) => {
  const { dir } = await repo(t);
  const { git, must, ask } = gitRunner({ maxBuffer: 1_000_000, env });
  for (const args of [["rev-parse", "HEAD"], ["status"], ["worktree", "add", "x"], ["fetch"]]) {
    hang.at(args[0]);
    const r = await git(dir, args, { limitMs: 300 });
    assert.equal(r.ok, false);
    assert.equal(r.code, CUT);
    assert.equal(r.cut, "time");
    assert.match(r.err, /it took longer than 300 ms, so it was ended/);
    assert.equal(hang.calls(), 1);
    assert.ok(await until(() => !hang.alive().length), `${args[0]}: something it started is still running`);
  }
  hang.at("rev-parse");
  await assert.rejects(must(dir, ["rev-parse", "HEAD"], { limitMs: 200 }), (e) => e instanceof GitCut && isGitCut(e) && /^git rev-parse failed: it took longer/.test(e.message));
  await assert.rejects(ask(dir, ["rev-parse", "-q", "--verify", "no-such"], { limitMs: 200 }), GitCut); // not null: git didn't say no
  hang.off();
  assert.equal(await ask(dir, ["rev-parse", "-q", "--verify", "no-such"]), null);
  assert.equal(gitsGoing(), 0);
});

test("Stop ends a git that's going, starts none after it, and leaves no listener behind", async (t) => {
  const { dir } = await repo(t);
  const stop = new AbortController();
  const { git } = gitRunner({ maxBuffer: 1_000_000, env, signal: () => stop.signal });
  hang.at("status");
  const at = Date.now(), going = git(dir, ["status"]);
  await hang.reached();
  stop.abort();
  const r = await going;
  assert.equal(r.cut, "stop");
  assert.equal(r.code, CUT);
  assert.ok(Date.now() - at < 5_000);
  assert.ok(await until(() => !hang.alive().length));
  assert.equal((await git(dir, ["status"])).cut, "stop");
  assert.equal(hang.calls(), 1, "nothing was started after Stop");
  hang.off();
  assert.equal((await git(dir, ["status"], { signal: null })).ok, true); // one that isn't the run's goes on
});

test("a git that's saving work is let finish after Stop, and still ended when it hangs", async (t) => {
  const { dir } = await repo(t);
  const stopped = AbortSignal.abort();
  const { git } = gitRunner({ maxBuffer: 1_000_000, env });
  writeFileSync(join(dir, "b.txt"), "b\n");
  assert.equal((await git(dir, ["add", "-A"], { signal: stopped, saving: true })).ok, true);
  assert.equal((await git(dir, ["commit", "-qm", "saved"], { signal: stopped, saving: true })).ok, true);
  hang.at("status");
  const at = Date.now();
  assert.equal((await git(dir, ["status"], { signal: stopped, saving: true, saveMs: 300 })).cut, "stop");
  assert.ok(Date.now() - at >= 280 && Date.now() - at < 5_000);
  assert.ok(await until(() => !hang.alive().length));
});

test("a commit ended while its hook hangs takes the hook along, leaves no lock, and committed nothing", async (t) => {
  const { dir, must } = await repo(t);
  const pids = join(dir, "..", `${process.pid}-hook`);
  t.after(() => rmSync(pids, { force: true }));
  hook(dir, "pre-commit", `echo $$ > '${pids}'; sleep 100`);
  writeFileSync(join(dir, "a.txt"), "changed\n");
  await must(dir, ["add", "-A"]);
  const { git } = gitRunner({ maxBuffer: 1_000_000, env });
  const r = await git(dir, ["commit", "-qm", "second"], { limitMs: 1_500 });
  assert.equal(r.cut, "time");
  const pid = Number(readFileSync(pids, "utf8"));
  assert.ok(await until(() => { try { process.kill(pid, 0); return false; } catch { return true; } }), "the hook is gone");
  assert.ok(!existsSync(join(dir, ".git", "index.lock")), "no lock is left");
  assert.equal(await must(dir, ["log", "--format=%s"]), "first");
  rmSync(join(dir, ".git", "hooks", "pre-commit"));
  await must(dir, ["commit", "-qm", "second"]); // and the next one goes through
});

test("one that won't go when asked is made to", async (t) => {
  const { dir, must } = await repo(t);
  hook(dir, "pre-commit", "trap '' TERM INT HUP; while :; do sleep 1; done");
  writeFileSync(join(dir, "a.txt"), "changed\n");
  await must(dir, ["add", "-A"]);
  const at = Date.now();
  const r = await runGit(["commit", "-qm", "x"], { cwd: dir, env: env(), limitMs: 500, graceMs: 300 });
  assert.equal(r.cut, "time");
  assert.ok(Date.now() - at < 5_000);
});

test("a git that has answered isn't waited on for what a hook left running", async (t) => {
  const { dir, must } = await repo(t);
  const pid = join(dir, ".git", "left");
  hook(dir, "post-commit", `sleep 60 & echo $! > '${pid}'`);
  writeFileSync(join(dir, "a.txt"), "changed\n");
  await must(dir, ["add", "-A"]);
  const at = Date.now();
  const r = await runGit(["commit", "-qm", "second"], { cwd: dir, env: env() });
  assert.equal(r.ok, true);
  assert.ok(Date.now() - at < 10_000);
  assert.equal(await must(dir, ["log", "-1", "--format=%s"]), "second");
  process.kill(Number(readFileSync(pid, "utf8")));
});

test("a git that was ended leaves nothing behind that keeps the process going", async (t) => {
  const { dir } = await repo(t);
  hang.at("status");
  const code = `const { runGit } = await import(${JSON.stringify(new URL("./gitrun.ts", import.meta.url).href)});
    for (let i = 0; i < 5; i++) await runGit(["status"], { cwd: ${JSON.stringify(dir)}, env: process.env, limitMs: 200 });
    console.log("done");`;
  const out = await new Promise<string>((done, no) => execFile(process.execPath, ["--import", "tsx", "--input-type=module", "-e", code], { env: env(), timeout: 20_000 }, (e, o) => e ? no(e) : done(o)));
  assert.equal(out.trim(), "done");
});

test("git has no terminal, no editor, no pager and nobody to ask: what would have waited fails", async (t) => {
  const { dir, must } = await repo(t);
  const safe = (extra: NodeJS.ProcessEnv = {}) => gitSafe({ ...env(), ...extra });
  // A password: asked of nobody, askpass programs included.
  const asked = join(dir, "asked"), helper = join(dir, "askpass");
  writeFileSync(helper, `#!/bin/sh\ntouch '${asked}'\nsleep 60\n`); chmodSync(helper, 0o755);
  const at = Date.now();
  const fill = await runGit(["-c", "credential.helper=", "credential", "fill"], { cwd: dir, env: safe({ GIT_ASKPASS: helper, SSH_ASKPASS: helper }), input: "protocol=https\nhost=example.test\n\n" });
  assert.equal(fill.ok, false);
  assert.equal(fill.cut, undefined, "it answered by itself");
  assert.ok(!existsSync(asked));
  // A message: the editor is one that leaves it as it is.
  writeFileSync(join(dir, "a.txt"), "changed\n");
  await must(dir, ["add", "a.txt"]);
  const noMessage = await runGit(["commit"], { cwd: dir, env: safe({ GIT_EDITOR: "sleep 60", EDITOR: "sleep 60" }) });
  assert.equal(noMessage.ok, false);
  assert.equal(noMessage.cut, undefined);
  // A terminal: whatever git starts can't open one (this is how ssh asks for a passphrase).
  hook(dir, "pre-commit", "if (: < /dev/tty) 2>/dev/null; then echo tty; else echo none; fi > .git/tty");
  await must(dir, ["commit", "-qm", "second"]);
  assert.equal(readFileSync(join(dir, ".git", "tty"), "utf8").trim(), "none");
  assert.ok(Date.now() - at < 20_000);
});

test("more than there's room for, and one ended from outside, are no answer either", async (t) => {
  const { dir } = await repo(t);
  const big = await runGit(["log", "-p"], { cwd: dir, env: env(), maxBuffer: 10 });
  assert.equal(big.cut, "size");
  hang.at("status");
  const going = runGit(["status"], { cwd: dir, env: env() });
  await hang.reached();
  for (const p of hang.alive()) process.kill(p, "SIGKILL");
  const r = await going;
  assert.equal(r.cut, "killed");
  assert.equal(r.code, CUT);
});

test("the one that waits: ended at its limit with what it started, told apart from an answer", async (t) => {
  const { dir } = await repo(t);
  assert.equal(runGitSync(["rev-parse", "--verify", "-q", "no-such"], { cwd: dir, env: env() }).code, 1);
  hang.at("rev-parse");
  const r = runGitSync(["rev-parse", "HEAD"], { cwd: dir, env: env(), limitMs: 400 });
  assert.equal(r.cut, "time");
  assert.equal(r.code, CUT);
  assert.ok(await until(() => !hang.alive().length));
});
