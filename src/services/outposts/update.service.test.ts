// Updating Outpost from the star chart (update.service.ts), against real git: a bare repository
// stands for GitHub, one clone for the checkout the app runs, and another for whoever merges.
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { headNow, runIn, updater, type Run } from "./update.service.ts";

const git = (cwd: string, ...args: string[]) => execFileSync("git", args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
const ident = ["-c", "user.name=T", "-c", "user.email=t@example.invalid"];

function world() {
  const top = mkdtempSync(join(tmpdir(), "outpost-update-"));
  const origin = join(top, "origin.git");
  git(top, "init", "--quiet", "--bare", "-b", "main", origin);
  const merger = join(top, "merger");
  git(top, "clone", "--quiet", origin, merger);
  const commit = (file: string, text: string, msg: string) => {
    mkdirSync(join(merger, file, ".."), { recursive: true });
    writeFileSync(join(merger, file), text);
    git(merger, "add", file);
    git(merger, ...ident, "commit", "--quiet", "-m", msg);
    git(merger, "push", "--quiet", "origin", "HEAD:main");
  };
  commit("README.md", "one\n", "First");
  const checkout = join(top, "checkout");
  git(top, "clone", "--quiet", origin, checkout);
  // Every command for real, but npm and node (the desktop build) are only written down.
  const ran: string[] = [];
  const real = runIn(checkout);
  const run: Run = (cmd, args, ms) => {
    if (cmd === "git") return real(cmd, args, ms);
    ran.push([cmd === process.execPath ? "node" : cmd, ...args].join(" "));
    return Promise.resolve({ ok: true, out: "" });
  };
  return { top, origin, checkout, commit, ran, run };
}

test("a checkout that's caught up says so, and updating does nothing", async () => {
  const w = world();
  const u = updater({ root: w.checkout, running: headNow(w.checkout), canRestart: true, run: w.run });
  const s = await u.status(true);
  assert.equal(s.branch, "main");
  assert.equal(s.upstream, "origin/main");
  assert.equal(s.behind, 0);
  assert.equal(s.restart, false);
  assert.equal(s.blocked, undefined);
  assert.deepEqual((await u.apply()).did, ["Already up to date."]);
});

test("what's been merged is listed, and updating moves main forward and asks for a restart", async () => {
  const w = world();
  const running = headNow(w.checkout);
  w.commit("src/a.ts", "a\n", "Adds a");
  w.commit("src/b.ts", "b\n", "Adds b");
  const u = updater({ root: w.checkout, running, canRestart: false, run: w.run });
  const s = await u.status();
  assert.equal(s.behind, 2);
  assert.deepEqual(s.commits.map((c) => c.subject), ["Adds b", "Adds a"]);
  assert.ok(s.checked);

  const r = await u.apply();
  assert.equal(r.did[0], "Moved main forward 2 commits, to origin/main.");
  assert.equal(readFileSync(join(w.checkout, "src", "b.ts"), "utf8"), "b\n");
  assert.equal(r.status.behind, 0);
  assert.equal(r.status.restart, true);
  assert.equal(r.status.running, running);
  assert.deepEqual(w.ran, [], "no packages or shell changed, so nothing else ran");
});

test("packages are installed when package.json changed, and the desktop shell built when it changed", async () => {
  const w = world();
  mkdirSync(join(w.checkout, "desktop", "dist"), { recursive: true });
  writeFileSync(join(w.checkout, "desktop", "dist", "main.cjs"), ""); // the app has been built here
  w.commit("package.json", "{}\n", "Bumps a package");
  w.commit("desktop/menu.ts", "//\n", "Changes a menu");
  const r = await updater({ root: w.checkout, running: headNow(w.checkout), canRestart: true, run: w.run }).apply();
  assert.deepEqual(w.ran, ["npm install --no-audit --no-fund", `node --import tsx ${join("scripts", "desktop-build.ts")}`]);
  assert.equal(r.did.length, 3);
  assert.equal(r.appAgain, undefined, "the bundle itself didn't change");
});

test("a change to the loader says the app's bundle has to be made again", async () => {
  const w = world();
  mkdirSync(join(w.checkout, "desktop", "dist", "Outpost.app"), { recursive: true });
  w.commit("desktop/loader.ts", "//\n", "Changes the loader");
  const r = await updater({ root: w.checkout, running: headNow(w.checkout), canRestart: true, run: w.run }).apply();
  assert.match(r.appAgain ?? "", /npm run app:install/);
  assert.deepEqual(w.ran, [], "no main.cjs here, so the shell isn't built");
});

test("a checkout on another branch is left alone, and says how far main is behind", async () => {
  const w = world();
  git(w.checkout, "switch", "--quiet", "-c", "feature");
  w.commit("src/a.ts", "a\n", "Adds a");
  const u = updater({ root: w.checkout, running: headNow(w.checkout), canRestart: true, run: w.run });
  const s = await u.status(true);
  assert.equal(s.behind, 1);
  assert.match(s.blocked ?? "", /the branch feature, not main/);
  await assert.rejects(u.apply(), /the branch feature/);
});

test("main with commits of its own isn't merged or rebased", async () => {
  const w = world();
  writeFileSync(join(w.checkout, "mine.txt"), "mine\n");
  git(w.checkout, "add", "mine.txt");
  git(w.checkout, ...ident, "commit", "--quiet", "-m", "Mine");
  w.commit("src/a.ts", "a\n", "Adds a");
  const u = updater({ root: w.checkout, running: headNow(w.checkout), canRestart: true, run: w.run });
  const s = await u.status(true);
  assert.equal(s.ahead, 1);
  assert.equal(s.behind, 1);
  assert.match(s.blocked ?? "", /can't just move forward/);
});

test("an edit that isn't committed in a file the update changes stops it, and nothing moves", async () => {
  const w = world();
  w.commit("README.md", "two\n", "Changes the readme");
  writeFileSync(join(w.checkout, "README.md"), "my edit\n");
  const before = headNow(w.checkout);
  const u = updater({ root: w.checkout, running: before, canRestart: true, run: w.run });
  await assert.rejects(u.apply(), /Git wouldn't move main forward/);
  assert.equal(headNow(w.checkout), before);
  assert.equal(readFileSync(join(w.checkout, "README.md"), "utf8"), "my edit\n");
});

test("a repository that can't be reached is said, and the fetch isn't repeated within the half hour", async () => {
  const w = world();
  renameSync(w.origin, `${w.origin}.gone`);
  let t = 1_000_000;
  let fetches = 0;
  const run: Run = (cmd, args, ms) => { if (args[0] === "fetch") fetches++; return w.run(cmd, args, ms); };
  const u = updater({ root: w.checkout, running: headNow(w.checkout), canRestart: true, run, now: () => t });
  const s = await u.status();
  assert.ok(s.error);
  await u.status();
  assert.equal(fetches, 1);
  t += 31 * 60_000;
  await u.status();
  assert.equal(fetches, 2);
  await assert.rejects(u.apply(), /Couldn't reach origin\/main/);
});

// A git that never answered (it hung, and was ended) at one step: `cut` marks that, apart from a no.
const cutAt = (run: Run, words: string[], after = false): Run => async (cmd, args, ms) => {
  if (cmd !== "git" || !words.every((x) => args.includes(x))) return run(cmd, args, ms);
  if (after) await run(cmd, args, ms);
  return { ok: false, out: "it took longer than 60 seconds, so it was ended", cut: true };
};

test("a git that never answers while looking isn't 'up to date', nor 'nowhere to update from'", async () => {
  const w = world();
  w.commit("a.txt", "1\n", "Second");
  for (const [at, says] of [[["symbolic-ref"], /couldn't say where/], [["--short=12"], /couldn't say where/], [["main@{upstream}"], /couldn't say where/], [["fetch"], /longer than/], [["rev-list"], /couldn't say how far main is behind/]] as const) {
    const u = updater({ root: w.checkout, running: headNow(w.checkout), canRestart: true, run: cutAt(w.run, [...at]) });
    const s = await u.status(true);
    assert.match(s.error ?? "", says, at[0]);
    assert.equal(s.blocked, undefined, at[0]);
    await assert.rejects(u.apply(), says, at[0]);
    assert.equal(git(w.checkout, "log", "-1", "--format=%s"), "First", at[0]);
  }
});

test("an update cut off while main moves, or before it's known what changed, says what to do", async () => {
  const w = world();
  w.commit("package.json", "{}\n", "Second");
  const from = headNow(w.checkout);
  const u = (words: string[], after = false) => updater({ root: w.checkout, running: from, canRestart: true, run: cutAt(w.run, words, after) });
  await assert.rejects(u(["merge"]).apply(), /cut off .*Run git status/);
  assert.equal(headNow(w.checkout), from);
  await assert.rejects(u(["diff"]).apply(), /couldn't say which files changed, so run npm install/);
  assert.deepEqual(w.ran, [], "nothing was skipped in silence, and nothing guessed");
});
