// The shared git runner: what a command did, and a command that has to work.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { gitRunner } from "../src/utils/gitrun.ts";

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
