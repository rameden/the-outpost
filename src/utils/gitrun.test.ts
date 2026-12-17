// The shared git runner: what a command did, and a command that has to work.
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { gitRunner } from "./gitrun.ts";
import { GitRefused } from "./gitsafe.ts";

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

test("a git that can't be started fails with code 1 and the error's message", async () => {
  const { git } = gitRunner({ maxBuffer: 1_000_000, env: () => ({ PATH: "/nonexistent" }) });
  const r = await git(tmpdir(), ["--version"]);
  assert.equal(r.ok, false);
  assert.equal(r.code, 1);
  assert.match(r.err, /ENOENT/);
});

test("a repository whose settings couldn't be read: git isn't started, and the run failed saying why", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "gitrun-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const refused = gitRunner({ maxBuffer: 1_000_000, env: async () => { throw new GitRefused("git wasn't run here: its settings couldn't be read."); } });
  assert.deepEqual(await refused.git(dir, ["init", "-q"]), { ok: false, code: 1, out: "", err: "git wasn't run here: its settings couldn't be read." });
  assert.ok(!existsSync(join(dir, ".git")), "nothing ran");
  await assert.rejects(refused.must(dir, ["status"]), /git status failed: git wasn't run here/);
  // Anything else an environment throws is still its own error.
  const broken = gitRunner({ maxBuffer: 1_000_000, env: () => { throw new Error("no environment"); } });
  await assert.rejects(broken.git(dir, ["status"]), /no environment/);
});
