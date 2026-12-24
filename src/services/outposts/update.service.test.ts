// Updating Outpost from the star chart (update.service.ts), against real git: a bare repository
// stands for GitHub, one clone for the checkout the app runs, and another for whoever merges.
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawn, spawnSync } from "node:child_process";
import { once } from "node:events";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { WorkGoing, headNow, packagesInDoubt, runIn, updater, type Run } from "./update.service.ts";
import type { Going } from "../../shared/going.ts";
import { later } from "../../utils/later.ts";

const git = (cwd: string, ...args: string[]) => execFileSync("git", args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
const ident = ["-c", "user.name=T", "-c", "user.email=t@example.invalid"];

const idle = () => [];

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
  const u = updater({ root: w.checkout, running: headNow(w.checkout), canRestart: true, work: idle, run: w.run });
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
  const u = updater({ root: w.checkout, running, canRestart: false, work: idle, run: w.run });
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
  const r = await updater({ root: w.checkout, running: headNow(w.checkout), canRestart: true, work: idle, run: w.run }).apply();
  assert.deepEqual(w.ran, ["npm install --no-audit --no-fund", `node --import tsx ${join("scripts", "desktop-build.ts")}`]);
  assert.equal(r.did.length, 3);
  assert.equal(r.appAgain, undefined, "the bundle itself didn't change");
});

test("a change to the loader says the app's bundle has to be made again", async () => {
  const w = world();
  mkdirSync(join(w.checkout, "desktop", "dist", "Outpost.app"), { recursive: true });
  w.commit("desktop/loader.ts", "//\n", "Changes the loader");
  const r = await updater({ root: w.checkout, running: headNow(w.checkout), canRestart: true, work: idle, run: w.run }).apply();
  assert.match(r.appAgain ?? "", /npm run app:install/);
  assert.deepEqual(w.ran, [], "no main.cjs here, so the shell isn't built");
});

test("a checkout on another branch is left alone, and says how far main is behind", async () => {
  const w = world();
  git(w.checkout, "switch", "--quiet", "-c", "feature");
  w.commit("src/a.ts", "a\n", "Adds a");
  const u = updater({ root: w.checkout, running: headNow(w.checkout), canRestart: true, work: idle, run: w.run });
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
  const u = updater({ root: w.checkout, running: headNow(w.checkout), canRestart: true, work: idle, run: w.run });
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
  const u = updater({ root: w.checkout, running: before, canRestart: true, work: idle, run: w.run });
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
  const u = updater({ root: w.checkout, running: headNow(w.checkout), canRestart: true, work: idle, run, now: () => t });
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
    const u = updater({ root: w.checkout, running: headNow(w.checkout), canRestart: true, work: idle, run: cutAt(w.run, [...at]) });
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
  const u = (words: string[], after = false) => updater({ root: w.checkout, running: from, canRestart: true, work: idle, run: cutAt(w.run, words, after) });
  await assert.rejects(u(["merge"]).apply(), /cut off .*Run git status/);
  assert.equal(headNow(w.checkout), from);
  await assert.rejects(u(["diff"]).apply(), /couldn't say which files changed, so run npm install/);
  assert.deepEqual(w.ran, [], "nothing was skipped in silence, and nothing guessed");
});

// npm as told: fails while `fails` is set, and written down either way.
const npmFails = (w: ReturnType<typeof world>) => {
  const o = { fails: true };
  const run: Run = async (cmd, args, ms) => { const r = await w.run(cmd, args, ms); return cmd === "npm" && o.fails ? { ok: false, out: "npm error network" } : r; };
  return { o, run };
};
const leftFile = (w: ReturnType<typeof world>) => join(w.checkout, "camp", ".update-unfinished.json");

test("an install that failed is known until one works, across a restart of the chart, and updating again tries it again", async () => {
  const w = world();
  const old = headNow(w.checkout);
  w.commit("package.json", "{}\n", "Bumps a package");
  const npm = npmFails(w);
  const chart = (running = old) => updater({ root: w.checkout, running, canRestart: true, work: idle, run: npm.run });
  const u = chart();
  await assert.rejects(u.apply(), /Moved main forward 1 commit.* But npm install failed.*Update again/s);
  assert.match((await u.status()).unfinished ?? "", /didn't finish: npm install failed/);
  assert.ok(await u.unfinished());
  await assert.rejects(u.apply(), /^Error: npm install failed/);
  assert.equal(w.ran.length, 2);

  // More merged meanwhile, none of it packages: they're still owed.
  w.commit("src/a.ts", "a\n", "Adds a");
  await assert.rejects(u.apply(), /npm install failed/);

  // The chart started again on the new commit all the same.
  const again = chart(headNow(w.checkout));
  const s = await again.status();
  assert.equal(s.behind, 0);
  assert.ok(s.unfinished);
  npm.o.fails = false;
  const r = await again.apply();
  assert.deepEqual(r.did, ["Installed packages: package.json changed."]);
  assert.equal(r.status.unfinished, undefined);
  assert.equal(r.status.restart, true, "it started without them");
  assert.equal(await again.unfinished(), undefined);
  assert.equal(w.ran.length, 4);
  assert.deepEqual((await again.apply()).did, ["Already up to date."]);
  assert.equal(w.ran.length, 4);
});

// An npm held at its install until it's let go.
const heldNpm = (w: ReturnType<typeof world>) => {
  let begun = () => {}, letGo = () => {};
  const installing = new Promise<void>((done) => { begun = done; });
  const go = new Promise<void>((done) => { letGo = done; });
  const run: Run = async (cmd, args, ms, began) => { if (cmd === "npm") { begun(); await go; } return w.run(cmd, args, ms, began); };
  return { run, installing, letGo };
};
const DEAD = { pid: spawnSync(process.execPath, ["-e", ""]).pid, start: "before" };

test("an install another updater is at is under way there too: no second one, and its note stays its own", async () => {
  const w = world();
  const running = headNow(w.checkout);
  w.commit("package.json", "{}\n", "Bumps a package");
  const npm = heldNpm(w);
  const first = updater({ root: w.checkout, running, canRestart: true, work: idle, run: npm.run });
  const second = updater({ root: w.checkout, running, canRestart: true, work: idle, run: w.run });
  const done = first.apply();
  await npm.installing;
  for (const u of [first, second]) {
    const s = await u.status();
    assert.equal(s.unfinished, "An update is under way.");
    assert.equal(s.underway, true);
    assert.ok(await u.unfinished());
  }
  assert.equal(packagesInDoubt(w.checkout), "under way");
  await assert.rejects(second.apply(), /under way already \(process \d+\)/);
  assert.deepEqual(w.ran, [], "nothing was started over it");
  assert.ok(existsSync(leftFile(w)));
  npm.letGo();
  assert.equal((await done).status.unfinished, undefined, "what it answers itself is that it's done");
  assert.deepEqual(w.ran, ["npm install --no-audit --no-fund"]);
  assert.equal(await second.unfinished(), undefined);
  assert.equal(packagesInDoubt(w.checkout), null);
});

test("an update that finds the note is somebody else's now leaves it", async () => {
  const w = world();
  w.commit("package.json", "{}\n", "Bumps a package");
  const npm = heldNpm(w);
  const done = updater({ root: w.checkout, running: "", canRestart: true, work: idle, run: npm.run }).apply();
  await npm.installing;
  const theirs = JSON.stringify({ from: "", electron: "", why: "theirs", by: { ...DEAD, token: "theirs" } });
  writeFileSync(leftFile(w), theirs);
  npm.letGo();
  await done;
  assert.equal(readFileSync(leftFile(w), "utf8"), theirs);
});

test("an install that outlives the chart that started it is waited for, and what was cut off is finished by the next", async () => {
  const w = world();
  const running = headNow(w.checkout);
  w.commit("package.json", "{}\n", "Bumps a package");
  const left = spawn(process.execPath, ["-e", "setInterval(() => {}, 1000)"], { stdio: "ignore" });
  try {
    let begun = () => {};
    const installing = new Promise<void>((done) => { begun = done; });
    void updater({ root: w.checkout, running, canRestart: true, work: idle, run: (cmd, args, ms, began) => (cmd === "npm" ? (began?.(left.pid!), begun(), new Promise(() => {})) : w.run(cmd, args, ms)) }).apply();
    await installing;
    // The chart is killed: its own process is gone, and the npm it started isn't.
    const note = JSON.parse(readFileSync(leftFile(w), "utf8"));
    assert.equal(note.child.pid, left.pid);
    writeFileSync(leftFile(w), JSON.stringify({ ...note, by: { ...DEAD, token: note.by.token } }));
    const next = updater({ root: w.checkout, running, canRestart: true, work: idle, run: w.run });
    assert.equal((await next.status()).underway, true);
    await assert.rejects(next.apply(), new RegExp(`process ${left.pid}`));
    const gone = once(left, "exit");
    left.kill("SIGKILL");
    await gone;
    const s = await next.status();
    assert.match(s.unfinished ?? "", /cut off partway/);
    assert.equal(s.underway, undefined);
    await next.apply();
    assert.deepEqual(w.ran, ["npm install --no-audit --no-fund"]);
    assert.equal(existsSync(leftFile(w)), false);
  } finally { left.kill("SIGKILL"); }
});

test("a command's pid is told as it starts", async () => {
  let pid = 0;
  const r = await runIn(tmpdir())(process.execPath, ["-e", "process.stdout.write(String(process.pid))"], 30_000, (p) => { pid = p; });
  assert.equal(r.out, String(pid));
});

test("an update that's still looking for what's new is under way already", async () => {
  const w = world();
  let begun = () => {}, letGo = () => {};
  const fetching = new Promise<void>((done) => { begun = done; }), go = new Promise<void>((done) => { letGo = done; });
  const u = updater({ root: w.checkout, running: "", canRestart: true, work: idle, run: async (cmd, args, ms) => { if (args[0] === "fetch") { begun(); await go; } return w.run(cmd, args, ms); } });
  assert.equal(await u.unfinished(), undefined);
  const done = u.apply();
  await fetching;
  assert.equal(await u.unfinished(), "An update is under way.");
  letGo();
  await done;
  assert.equal(await u.unfinished(), undefined);
});

test("with no network, what an update left is finished, and main stays where it is", async () => {
  const w = world();
  w.commit("package.json", "{}\n", "Bumps a package");
  const npm = npmFails(w);
  const u = updater({ root: w.checkout, running: headNow(w.checkout), canRestart: true, work: idle, run: npm.run });
  await assert.rejects(u.apply(), /npm install failed/);
  w.commit("src/a.ts", "a\n", "Adds a");
  await u.status(true); // known to be there, and then out of reach
  const at = headNow(w.checkout);
  renameSync(w.origin, `${w.origin}.gone`);
  npm.o.fails = false;
  const r = await u.apply();
  assert.deepEqual(r.did, ["Installed packages: package.json changed.", "Couldn't reach origin/main to look for anything newer."]);
  assert.equal(headNow(w.checkout), at);
  assert.equal(r.status.unfinished, undefined);
  assert.equal(await u.unfinished(), undefined);
  await assert.rejects(u.apply(), /Couldn't reach origin\/main/, "with nothing left, there's nothing to do offline");
});

test("a shell that didn't build, and a diff that never came, are tried again too", async () => {
  const w = world();
  mkdirSync(join(w.checkout, "desktop", "dist"), { recursive: true });
  writeFileSync(join(w.checkout, "desktop", "dist", "main.cjs"), "");
  const running = headNow(w.checkout);
  w.commit("desktop/menu.ts", "//\n", "Changes a menu");
  const u = (run: Run) => updater({ root: w.checkout, running, canRestart: true, work: idle, run });
  await assert.rejects(u(cutAt(w.run, ["diff"])).apply(), /couldn't say which files changed/);
  await assert.rejects(u((cmd, args, ms) => (cmd === process.execPath ? Promise.resolve({ ok: false, out: "broken" }) : w.run(cmd, args, ms))).apply(), /shell didn't build/);
  assert.equal(packagesInDoubt(w.checkout), null, "the packages are in: only the shell is owed");
  assert.deepEqual((await u(w.run).apply()).did, ["Built the desktop app's shell again."]);
  assert.equal(existsSync(leftFile(w)), false);
});

test("an update git refused leaves nothing to finish, and a damaged note of one does everything over", async () => {
  const w = world();
  w.commit("README.md", "two\n", "Changes the readme");
  writeFileSync(join(w.checkout, "README.md"), "my edit\n");
  const u = updater({ root: w.checkout, running: headNow(w.checkout), canRestart: true, work: idle, run: w.run });
  await assert.rejects(u.apply(), /Git wouldn't move main forward/);
  assert.equal((await u.status()).unfinished, undefined);
  git(w.checkout, "checkout", "--quiet", "--", "README.md");
  mkdirSync(join(w.checkout, "camp"), { recursive: true });
  writeFileSync(leftFile(w), "{ half");
  assert.ok((await u.status()).unfinished);
  await u.apply();
  assert.deepEqual(w.ran, ["npm install --no-audit --no-fund"]);
  assert.equal((await u.status()).unfinished, undefined);
});

test("with work going an update says what's going and moves nothing, until it's told to go ahead", async () => {
  const w = world();
  const running = headNow(w.checkout);
  w.commit("package.json", "{}\n", "Adds packages");
  let going: Going[] = [{ name: "Mae", running: 1, queued: 0 }, { name: "Lab", running: 0, queued: 0, unsure: true }];
  const u = updater({ root: w.checkout, running, canRestart: true, work: () => going, run: w.run });
  const refused = (e: unknown) => {
    assert.ok(e instanceof WorkGoing);
    assert.deepEqual(e.going, going);
    assert.equal(e.message, "A run is going in Mae. What's going in Lab can't be told. Nothing was updated.");
    return true;
  };
  await assert.rejects(u.apply(), refused);
  assert.equal(headNow(w.checkout), running);
  assert.equal(existsSync(join(w.checkout, "camp", ".update-unfinished.json")), false);
  assert.equal(w.ran.length, 0);
  assert.equal((await u.status()).behind, 1, "and it's still there to update to");

  const r = await u.apply({ anyway: true });
  assert.equal(r.status.behind, 0);
  assert.ok(w.ran.some((c) => c.startsWith("npm install")));

  // Once the work is done, nothing is asked.
  going = [];
  w.commit("src/a.ts", "a\n", "Adds a");
  assert.equal((await u.apply()).status.behind, 0);
});

test("work that begins while an update is getting ready still stops it, and what was left before is as it was", async () => {
  const w = world();
  w.commit("src/a.ts", "a\n", "Adds a");
  const running = headNow(w.checkout), note = join(w.checkout, "camp", ".update-unfinished.json");
  let looks = 0;
  const u = updater({ root: w.checkout, running, canRestart: true, work: async () => (++looks % 2 ? [] : [{ name: "Mae", running: 1, queued: 0 }]), run: w.run });
  await assert.rejects(u.apply(), WorkGoing);
  assert.equal(looks, 2);
  assert.equal(headNow(w.checkout), running);
  assert.equal(existsSync(note), false);

  mkdirSync(join(w.checkout, "camp"), { recursive: true });
  writeFileSync(note, JSON.stringify({ from: running, electron: "", why: "npm install failed" }));
  await assert.rejects(u.apply(), WorkGoing);
  assert.equal(headNow(w.checkout), running);
  assert.match((await u.status()).unfinished ?? "", /npm install failed/);
});

test("what this process has still to load is loaded before the checkout moves", async () => {
  const w = world();
  w.commit("src/a.ts", "a\n", "Adds a");
  let loaded = false, atTheMove: boolean | null = null;
  later(async () => { loaded = true; });
  const run: typeof w.run = (cmd, args, ...rest) => { if (args[0] === "merge") atTheMove = loaded; return w.run(cmd, args, ...rest); };
  await updater({ root: w.checkout, running: headNow(w.checkout), canRestart: true, work: idle, run }).apply();
  assert.equal(atTheMove, true);
});

test("a go-ahead that comes while an update is still being refused goes itself", async () => {
  const w = world();
  w.commit("src/a.ts", "a\n", "Adds a");
  const u = updater({ root: w.checkout, running: headNow(w.checkout), canRestart: true, work: () => [{ name: "Mae", running: 0, queued: 1 }], run: w.run });
  const [asked, told] = await Promise.allSettled([u.apply(), u.apply({ anyway: true })]);
  assert.equal(asked.status, "rejected");
  assert.equal(told.status, "fulfilled");
  assert.equal((await u.status()).behind, 0);
});

test("with nothing to update to, nothing is asked about what's going", async () => {
  const w = world();
  const u = updater({ root: w.checkout, running: headNow(w.checkout), canRestart: true, work: () => { throw new Error("asked"); }, run: w.run });
  assert.deepEqual((await u.apply()).did, ["Already up to date."]);
});
