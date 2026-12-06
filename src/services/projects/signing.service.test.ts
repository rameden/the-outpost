// Signing with a throwaway SSH key, in repositories that see none of this computer's git setup.
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, mkdirSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const scratch = realpathSync.native(mkdtempSync(join(tmpdir(), "outpost-signing-")));
writeFileSync(join(scratch, "gitconfig"), "");
process.env.GIT_CONFIG_GLOBAL = join(scratch, "gitconfig");
process.env.GIT_CONFIG_NOSYSTEM = "1";
delete process.env.GIT_CONFIG_COUNT;

const { canSign, signFlags, signUnpushed, unsignedUnpushed } = await import("./signing.service.ts");

const key = join(scratch, "key");
const keygen = spawnSync("ssh-keygen", ["-q", "-t", "ed25519", "-N", "", "-f", key]);
const NO_KEYGEN: string | false = keygen.status === 0 ? false : "needs ssh-keygen to make a key to sign with";

const git = (cwd: string, ...args: string[]) => execFileSync("git", args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
const signed = (cwd: string, rev: string) => /^gpgsig /m.test(git(cwd, "cat-file", "commit", rev));
function repo(name: string, withKey: boolean): string {
  const dir = join(scratch, name);
  mkdirSync(dir);
  git(dir, "init", "-q", "-b", "main");
  git(dir, "config", "user.email", "you@example.com");
  git(dir, "config", "user.name", "You");
  if (withKey) { git(dir, "config", "gpg.format", "ssh"); git(dir, "config", "user.signingkey", `${key}.pub`); }
  return dir;
}
const commit = (dir: string, file: string, ...more: string[]) => {
  writeFileSync(join(dir, file), `${file}\n`);
  git(dir, "add", "-A");
  git(dir, ...more, "commit", "-q", "-m", file);
  return git(dir, "rev-parse", "HEAD");
};

test("with no signing key nothing is signed and nothing is rewritten", async () => {
  const dir = repo("plain", false);
  const head = commit(dir, "a");
  assert.equal(await canSign(dir), false);
  assert.deepEqual(await signFlags(dir), []);
  assert.deepEqual(await unsignedUnpushed(dir), [head]);
  assert.equal(await signUnpushed(dir), 0);
  assert.equal(git(dir, "rev-parse", "HEAD"), head);
});

test("a key that is set, or signing switched on, means commits are signed", { skip: NO_KEYGEN }, async () => {
  const dir = repo("keyed", true);
  assert.equal(await canSign(dir), true);
  assert.deepEqual(await signFlags(dir), ["-S"]);
  const always = repo("always", false);
  git(always, "config", "commit.gpgsign", "true");
  assert.equal(await canSign(always), true);
});

test("unsigned commits no remote has are signed before a push: merges stay, authors stay, pushed ones are left alone", { skip: NO_KEYGEN }, async () => {
  const dir = repo("work", true);
  git(scratch, "init", "-q", "--bare", "remote.git");
  git(dir, "remote", "add", "origin", join(scratch, "remote.git"));
  const pushed = commit(dir, "pushed");            // unsigned, but already out: never rewritten
  git(dir, "push", "-q", "-u", "origin", "main");
  const mine = commit(dir, "mine", "-c", "commit.gpgsign=true");
  git(dir, "switch", "-q", "-c", "side");
  commit(dir, "side");
  git(dir, "switch", "-q", "main");
  commit(dir, "main-too");
  git(dir, "merge", "-q", "--no-ff", "-m", "merge side", "side");
  commit(dir, "crew", "-c", "user.name=Mae", "-c", "user.email=mae@localhost");
  writeFileSync(join(dir, "pushed"), "edited, not committed\n");

  assert.equal((await unsignedUnpushed(dir)).length, 4);
  assert.equal(await signUnpushed(dir), 4);

  assert.deepEqual(await unsignedUnpushed(dir), []);
  assert.equal(git(dir, "merge-base", "HEAD", "origin/main"), pushed, "what was pushed is still underneath");
  assert.equal(signed(dir, pushed), false);
  assert.equal(git(dir, "rev-parse", "HEAD~3"), mine, "a commit that was signed already, before the first unsigned one, is the same commit");
  assert.equal(git(dir, "log", "--format=%s", "--first-parent", "origin/main..HEAD"), "crew\nmerge side\nmain-too\nmine");
  assert.equal(git(dir, "rev-list", "--count", "--merges", "origin/main..HEAD"), "1");
  assert.equal(git(dir, "log", "-1", "--format=%an <%ae> / %cn <%ce>"), "Mae <mae@localhost> / You <you@example.com>", "its author is kept; the signer is its committer");
  assert.match(git(dir, "status", "--porcelain"), /^M pushed$|^ M pushed$/, "an edit that wasn't committed is still there");
  assert.equal(await signUnpushed(dir), 0, "a second time there's nothing to do");
});

test("commits that came in with a merge of a pushed branch are left as they are", { skip: NO_KEYGEN }, async () => {
  const dir = repo("merged", true);
  git(scratch, "init", "-q", "--bare", "merged.git");
  git(dir, "remote", "add", "origin", join(scratch, "merged.git"));
  commit(dir, "base");
  git(dir, "push", "-q", "-u", "origin", "main");
  git(dir, "switch", "-q", "-c", "feature");
  commit(dir, "mine");
  git(dir, "switch", "-q", "main");
  const theirs = commit(dir, "theirs");            // unsigned, and on the remote
  git(dir, "push", "-q", "origin", "main");
  git(dir, "switch", "-q", "feature");
  git(dir, "merge", "-q", "--no-ff", "-m", "merge main\n\nwith a second paragraph", "origin/main");
  commit(dir, "after");
  const tree = git(dir, "rev-parse", "HEAD^{tree}");

  assert.equal(await signUnpushed(dir), 3);
  assert.deepEqual(await unsignedUnpushed(dir), []);
  assert.equal(git(dir, "rev-parse", "HEAD~1^2"), theirs, "the merge still joins the very commit that was pushed");
  assert.equal(git(dir, "rev-parse", "HEAD^{tree}"), tree);
  assert.equal(git(dir, "log", "-1", "--format=%B", "HEAD~1").trim(), "merge main\n\nwith a second paragraph");
  assert.equal(git(dir, "status", "--porcelain"), "");
  assert.equal(git(dir, "symbolic-ref", "--short", "HEAD"), "feature");
});

test("a first commit with no signature is signed too", { skip: NO_KEYGEN }, async () => {
  const dir = repo("fresh", true);
  commit(dir, "start");
  commit(dir, "next");
  assert.equal(await signUnpushed(dir), 2);
  assert.equal(signed(dir, "HEAD"), true);
  assert.equal(signed(dir, "HEAD~1"), true);
});

test("when signing fails the branch is put back and the push is told why", { skip: NO_KEYGEN }, async () => {
  const dir = repo("broken", true);
  const head = commit(dir, "a");
  git(dir, "config", "user.signingkey", join(scratch, "no-such-key.pub"));
  await assert.rejects(signUnpushed(dir), /1 commit has no signature and couldn't be signed .*Nothing was pushed\./s);
  assert.equal(git(dir, "rev-parse", "HEAD"), head);
  assert.equal(git(dir, "status", "--porcelain"), "");
});
