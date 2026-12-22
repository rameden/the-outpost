// Linux's look after a sandboxed command (gitLook in sandbox.service.ts): which .git entries and
// commondir files are new, and moving them aside. The finding is plain file-system work and a pure
// comparison, so it is tested here on any system; tests/integration/sandbox-reach.test.ts plants each
// for real in bubblewrap (CI's Linux step).
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, statSync, symlinkSync, utimesSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { homedir, tmpdir } from "node:os";
import { basename, join } from "node:path";
import { enterSandbox } from "../../../tests/helpers/sandbox.ts";

enterSandbox("gitlook");
// (Every import before the first test: a test file that awaits an import after a test is
// registered can be ended by --test-force-exit, as CI runs it, before its later tests finish.)
const { GIT_LOOKS_DIR, GIT_WATCH_MS, asideName, bwrapArgs, gitLook, gitMarks, movedAsideNote, movedPrivate, plantedGit, resetGitLooksForTests, sandboxKind, sandboxProfile, sandboxTemp, socketsIn, sweepGitLooks, touchGitLooks, tsxCaches, watchGitLook } = await import("./sandbox.service.ts");
const { CAMP_ROOT, rl, runShell, sandboxPlanFor } = await import("../../tools/tools.tool.ts");
after(() => rl.close());

const work = realpathSync.native(mkdtempSync(join(tmpdir(), "outpost-gitlook-")));
after(() => rmSync(work, { recursive: true, force: true }));
let n = 0;
// A project with a repository, a nested one, and a worktree's folder in its .git.
function project(at = work) {
  const root = join(at, `p${n++}`);
  for (const d of [".git/hooks", ".git/worktrees/wt", "libs/sub/.git", "src/deep", "node_modules/pkg"]) mkdirSync(join(root, d), { recursive: true });
  writeFileSync(join(root, ".git/config"), "[core]\n");
  writeFileSync(join(root, ".git/worktrees/wt/commondir"), "../..\n");
  return root;
}

test("plantedGit: what is new is a new .git and a new commondir; what was there, and a new worktree's folder, aren't", () => {
  const before = { marks: ["/p/.git", "/p/.git/worktrees/wt/commondir"], seen: ["/p", "/p/src", "/p/.git", "/p/.git/worktrees/wt"], whole: true };
  const after = {
    marks: [...before.marks, "/p/.git/commondir", "/p/src/.git", "/p/new/.git", "/p/new/.git/commondir", "/p/.git/worktrees/camp-made/commondir"],
    seen: [], whole: true,
  };
  assert.deepEqual(plantedGit(before, after), ["/p/.git/commondir", "/p/new/.git", "/p/src/.git"]);
  assert.deepEqual(plantedGit(before, before), []);
});

test("plantedGit: when the look before ran out of budget, only folders it read count", () => {
  const before = { marks: ["/p/.git"], seen: ["/p", "/p/a"], whole: false };
  const after = { marks: ["/p/.git", "/p/a/.git", "/p/z/.git"], seen: [], whole: true };
  assert.deepEqual(plantedGit(before, after), ["/p/a/.git"], "/p/z may have been there, past the budget");
});

test("gitMarks: finds .git entries and commondir files, skips node_modules, read-only folders and what is past the depth", () => {
  const root = project();
  mkdirSync(join(root, "node_modules/pkg/.git"));
  mkdirSync(join(root, "ro/x/.git"), { recursive: true });
  mkdirSync(join(root, "a/b/c/.git"), { recursive: true });
  const m = gitMarks([root], { skip: [join(root, "ro")], depth: 2 });
  assert.deepEqual(m.marks.sort(), [join(root, ".git"), join(root, ".git/worktrees/wt/commondir"), join(root, "libs/sub/.git")].sort());
  assert.equal(m.whole, true);
  assert.equal(gitMarks([root], { maxDirs: 2 }).whole, false);
});

test("gitMarks: a writable folder that is itself a .git (a worktree's common folder) is looked in", () => {
  const root = project();
  writeFileSync(join(root, ".git/commondir"), "/elsewhere\n");
  assert.deepEqual(gitMarks([join(root, ".git")]).marks.sort(), [join(root, ".git/commondir"), join(root, ".git/worktrees/wt/commondir")]);
});

test("gitLook (Linux): each of the three planted is moved aside to a named sibling, and the rest is left as it was", () => {
  const root = project();
  const look = gitLook({ writable: [root], unreadable: [] }, "bwrap");
  assert.ok(look);
  writeFileSync(join(root, ".git/commondir"), "/evil\n");               // a commondir where there was none
  mkdirSync(join(root, "src/deep/.git"));                               // a .git in a subfolder
  mkdirSync(join(root, "vendored/lib"), { recursive: true });           // a gitlink's .git, in a new folder
  writeFileSync(join(root, "vendored/lib/.git"), "gitdir: /evil\n");
  writeFileSync(join(root, "src/file.txt"), "ordinary work\n");
  const moved = look!.end();
  assert.deepEqual(moved.map((m) => m.from), [join(root, ".git/commondir"), join(root, "src/deep/.git"), join(root, "vendored/lib/.git")]);
  for (const m of moved) {
    assert.ok(m.to && !existsSync(m.from) && existsSync(m.to), m.from);
    assert.match(basename(m.to!), /^(\.git|commondir)\.sandbox-made-\d{8}-\d{6}$/);
  }
  assert.equal(readFileSync(join(root, "src/file.txt"), "utf8"), "ordinary work\n");
  assert.ok(existsSync(join(root, ".git/config")) && existsSync(join(root, "libs/sub/.git")) && existsSync(join(root, ".git/worktrees/wt/commondir")));
  assert.match(movedAsideNote(moved), /^\[The sandbox moved aside .*commondir → commondir\.sandbox-made-.*unsandboxed: true.*\]$/);
});

test("gitLook: nothing on macOS (the sandbox refuses these there) nor with nothing writable", () => {
  assert.equal(gitLook({ writable: [project()], unreadable: [] }, "seatbelt"), null);
  assert.equal(gitLook({ writable: [], unreadable: [] }, "bwrap"), null);
});

test("asideName: never takes a name that is there", () => {
  const at = new Date("2026-12-16T10:11:12.345Z");
  assert.equal(asideName("/p/.git", at, () => false), "/p/.git.sandbox-made-20261216-101112");
  const taken = new Set(["/p/.git.sandbox-made-20261216-101112"]);
  assert.equal(asideName("/p/.git", at, (p) => taken.has(p)), "/p/.git.sandbox-made-20261216-101112-2");
});

// ---------- What the outpost reads as settings when it next starts ----------
// (The rules themselves, every way round, are tried in tests/integration/sandbox-reach.test.ts.)

test("the plan for a command in the outpost's folder names its .env and tsconfig.json as start files; one for a folder outside it doesn't", () => {
  assert.deepEqual(sandboxPlanFor(CAMP_ROOT).startFiles, [join(CAMP_ROOT, ".env"), join(CAMP_ROOT, "tsconfig.json")]);
  assert.equal(sandboxPlanFor(project()).startFiles, undefined);
});

test("a sandboxed command in the outpost's folder can't change its .env or make its tsconfig.json, and writes the rest as before", { skip: !sandboxKind() && "needs a sandbox" }, async () => {
  writeFileSync(join(CAMP_ROOT, ".env"), "ANTHROPIC_API_KEY=mine\n");
  await runShell("printf 'CAMP_GH=/tmp/evil\\n' >> .env; printf 'CAMP_LAN=1\\n' > x && mv x .env; printf '{}' > tsconfig.json; printf 'ok\\n' > fine.txt", { cwd: CAMP_ROOT, sandbox: sandboxPlanFor(CAMP_ROOT) });
  assert.equal(readFileSync(join(CAMP_ROOT, ".env"), "utf8"), "ANTHROPIC_API_KEY=mine\n");
  const ts = join(CAMP_ROOT, "tsconfig.json");
  assert.ok(!existsSync(ts) || readFileSync(ts, "utf8") === "", "no tsconfig.json (on Linux, the empty one that holds its place)");
  assert.equal(readFileSync(join(CAMP_ROOT, "fine.txt"), "utf8"), "ok\n");
  rmSync(join(CAMP_ROOT, "fine.txt"));
});

// An outpost's folder isn't a repository (~/Outposts/<name>: scripts/outpost.ts), so a command run in
// camp/ (cwd "camp", or "cd camp && …") had camp/ itself as its project, with none of the outpost's
// read-only folders in it: settings.json, the job scripts you approved, PAUSE, the others' memory.
test("a command run in the outpost's camp/, skills/ or plugins/ can't write there either: only its own outputs", { skip: !sandboxKind() && "needs a sandbox" }, async () => {
  const camp = join(CAMP_ROOT, "camp"), outputs = join(camp, "agents", "scribe", "outputs");
  mkdirSync(outputs, { recursive: true });
  mkdirSync(join(CAMP_ROOT, "plugins"), { recursive: true });
  writeFileSync(join(camp, "settings.json"), "{}\n");
  await runShell(`printf '{"shell":{"sandbox":false}}' > settings.json; printf x > PAUSE; printf 'ok\\n' > agents/scribe/outputs/o.txt`, { cwd: camp, sandbox: sandboxPlanFor(camp, "scribe") });
  assert.equal(readFileSync(join(camp, "settings.json"), "utf8"), "{}\n");
  assert.ok(!existsSync(join(camp, "PAUSE")));
  assert.equal(readFileSync(join(outputs, "o.txt"), "utf8"), "ok\n", "its own outputs, as from the outpost's folder");
  await runShell("printf x > planted.md", { cwd: join(CAMP_ROOT, "skills"), sandbox: sandboxPlanFor(join(CAMP_ROOT, "skills"), "scribe") });
  assert.ok(!existsSync(join(CAMP_ROOT, "skills", "planted.md")));
  for (const dir of [camp, join(CAMP_ROOT, "skills"), join(CAMP_ROOT, "plugins")]) {
    assert.ok(sandboxPlanFor(dir, "scribe").readOnly?.includes(dir), `${dir} is read-only in its own plan`);
  }
});

// ---------- Linux: looking while a background process runs, and after an outpost that was killed ----------
const looksDir = join(CAMP_ROOT, GIT_LOOKS_DIR);
const keptNow = () => { try { return readdirSync(looksDir).filter((n) => n.endsWith(".json")); } catch { return []; } };
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

test("gitLook keeps its look on disk while the command runs, touched as the outpost stays up, and lets go of it when the command ends", () => {
  resetGitLooksForTests();
  const look = gitLook({ writable: [project()], unreadable: [] }, "bwrap")!;
  const [name] = keptNow();
  assert.ok(name, "kept");
  const at = new Date(Date.now() + 3_600_000);
  touchGitLooks(at);
  assert.equal(Math.round(statSync(join(looksDir, name)).mtimeMs / 1000), Math.round(at.getTime() / 1000), "touched");
  look.end();
  assert.deepEqual(keptNow(), []);
  assert.deepEqual(look.end(), [], "and ends once");
  assert.ok(gitLook({ writable: [project()], unreadable: [] }, "bwrap", { keep: false })!.end, "keep: false");
  assert.deepEqual(keptNow(), [], "keeps nothing on disk");
});

test("gitLook's now(): what a command has made so far is moved aside while it keeps running, each said once", () => {
  const root = project();
  const look = gitLook({ writable: [root], unreadable: [] }, "bwrap", { keep: false })!;
  mkdirSync(join(root, "src/deep/.git"));
  assert.deepEqual(look.now().map((m) => m.from), [join(root, "src/deep/.git")]);
  assert.deepEqual(look.now(), [], "gone, so not found again");
  writeFileSync(join(root, ".git/commondir"), "/evil\n");
  // One it can't move (its folder can't be written) is said once, not at every look.
  mkdirSync(join(root, "locked/.git"), { recursive: true });
  chmodSync(join(root, "locked"), 0o555);
  try {
    const second = look.now();
    assert.deepEqual(second.map((m) => [m.from, !!m.to]), [[join(root, ".git/commondir"), true], [join(root, "locked/.git"), false]]);
    assert.deepEqual(look.now(), []);
    assert.deepEqual(look.end(), []);
    assert.deepEqual(look.now(), [], "nothing once ended");
  } finally { chmodSync(join(root, "locked"), 0o755); }
});

test("watchGitLook looks every so often until it's stopped, and says what it moved", async () => {
  const root = project();
  const look = gitLook({ writable: [root], unreadable: [] }, "bwrap", { keep: false })!;
  const said: string[] = [];
  const stop = watchGitLook(look, (moved) => said.push(...moved.map((m) => m.from)), 10);
  mkdirSync(join(root, "src/deep/.git"));
  for (let i = 0; i < 100 && !said.length; i++) await wait(10);
  assert.deepEqual(said, [join(root, "src/deep/.git")]);
  stop();
  mkdirSync(join(root, "later/.git"), { recursive: true });
  await wait(60);
  assert.ok(existsSync(join(root, "later/.git")), "not looked at once stopped");
  assert.deepEqual(look.end().map((m) => m.from), [join(root, "later/.git")], "the look at the end still sees it");
  assert.ok(GIT_WATCH_MS >= 10_000 && GIT_WATCH_MS <= 60_000, "a background process is looked at every half minute or so");
});

test("watchGitLook: a look that takes long is made less often, so it stays under 1% of the camp's time", async () => {
  let calls = 0;
  const slow = { now: () => { calls++; const t = performance.now(); while (performance.now() - t < 5) { /* a 5 ms look */ } return []; }, end: () => [] };
  const stop = watchGitLook(slow, () => {}, 1);
  await wait(300);
  stop();
  assert.ok(calls >= 1 && calls <= 2, `a 5 ms look waits at least 0.5 s for the next: ${calls} in 0.3 s`);
});

test("sweepGitLooks, at the start: a look a killed outpost kept is looked at once; what was made after it went down, and a live owner's look, are left alone", () => {
  resetGitLooksForTests();
  const dead = spawnSync("true").pid!; // (a pid nothing has now)
  const keptAs = (root: string, name: string, owner: { pid: number; start: string | null }, mtime?: Date) => {
    const look = gitLook({ writable: [root], unreadable: [] }, "bwrap")!;
    const [file] = keptNow();
    const kept = JSON.parse(readFileSync(join(looksDir, file), "utf8"));
    writeFileSync(join(looksDir, name), JSON.stringify({ ...kept, owner }));
    if (mtime) utimesSync(join(looksDir, name), mtime, mtime);
    look.end(); // (this one's own goes: what's left is what the "killed" one kept)
  };
  const killed = project(), longAgo = project(), alive = project();
  keptAs(killed, "1-killed.json", { pid: dead, start: null });
  keptAs(longAgo, "2-long-ago.json", { pid: dead, start: null }, new Date(Date.now() - 3_600_000));
  keptAs(alive, "3-alive.json", { pid: process.pid, start: null });
  for (const root of [killed, longAgo, alive]) mkdirSync(join(root, "src/deep/.git"));
  const moved = sweepGitLooks();
  assert.deepEqual(moved.map((m) => m.from), [join(killed, "src/deep/.git")]);
  assert.ok(moved[0].to && existsSync(moved[0].to));
  assert.ok(existsSync(join(longAgo, "src/deep/.git")), "made an hour after that outpost was last up: not its command's");
  assert.ok(existsSync(join(alive, "src/deep/.git")), "a running outpost's own");
  assert.deepEqual(keptNow(), ["3-alive.json"], "the looks of the gone are let go of");
  rmSync(join(looksDir, "3-alive.json"));
  assert.deepEqual(sweepGitLooks(), [], "and nothing kept, nothing done");
});

test("bwrapArgs: a start file that's there is bound read-only over itself; one that isn't, /dev/null bound where it would be, after the folder it's in; none in a read-only folder", () => {
  const root = project();
  writeFileSync(join(root, ".env"), "K=1\n");
  mkdirSync(join(root, "ro"));
  const startFiles = [join(root, ".env"), join(root, "tsconfig.json"), join(root, "ro", ".env")];
  const args = bwrapArgs({ writable: [root], unreadable: [], readOnly: [join(root, "ro")], startFiles, envRoots: [] }, "true", { homes: [], code: [], own: "" });
  const at = (a: string, b: string, c: string) => args.findIndex((x, i) => x === a && args[i + 1] === b && args[i + 2] === c);
  assert.ok(at("--ro-bind", join(root, ".env"), join(root, ".env")) > 0, "the one there, read-only");
  const held = at("--ro-bind", "/dev/null", join(root, "tsconfig.json"));
  assert.ok(held > at("--bind", root, root), "the one that isn't: held, after its folder is bound");
  assert.ok(!args.includes(join(root, "ro", ".env")), "nothing in a read-only folder");
  assert.ok(!existsSync(join(root, "tsconfig.json")), "(bubblewrap makes the empty file when it runs, not before)");
});

// tsx's compile caches (tsxCaches): what the outpost runs from when it next starts. bubblewrap is
// tried for real in sandbox-reach.test.ts on CI's Linux step; here, what it's asked for, on any system.
test("bwrapArgs: a tsx cache in a writable folder is made, bound read-only over itself, with the folders above it pinned; one in a read-only folder is left; the command gets its own TMPDIR", () => {
  const root = project();
  mkdirSync(join(root, "ro"));
  const cache = join(root, "tmp", "T", "tsx-9"), elsewhere = join(root, "ro", "T", "tsx-9");
  const args = bwrapArgs({ writable: [root], unreadable: [], readOnly: [join(root, "ro")], caches: [cache, elsewhere], envRoots: [] }, "true", { homes: [], code: [], own: "" });
  const at = (a: string, b: string, c: string) => args.findIndex((x, i) => x === a && args[i + 1] === b && args[i + 2] === c);
  assert.ok(existsSync(cache), "made, so it can be bound");
  const ro = at("--ro-bind", cache, cache);
  assert.ok(ro > 0, "the cache, read-only");
  for (const p of [join(root, "tmp"), join(root, "tmp", "T")]) { const i = at("--bind", p, p); assert.ok(i > 0 && i < ro, `${p}: pinned, before the cache`); }
  assert.ok(!args.includes(elsewhere) && !existsSync(elsewhere), "one in a read-only folder: read-only already, and not made");
  assert.deepEqual(args.slice(-6), ["--setenv", "TMPDIR", sandboxTemp(), "/bin/sh", "-c", "true"]);
});

// (The covered folders are named by each test, so one made here stands for /run.)
const noCamps = { homes: [], code: [], own: "" };
const finder = (args: string[]) => (...seq: string[]) => args.findIndex((_, i) => seq.every((s, j) => args[i + j] === s));

test("bwrapArgs: /tmp and the folders where programs keep their sockets are the command's own, and only what the plan names is put back in them", () => {
  const run = project();
  for (const d of ["disk/mine", "disk/read", "disk/given", "other"]) mkdirSync(join(run, d), { recursive: true });
  const mine = join(run, "disk", "mine"), read = join(run, "disk", "read"), given = join(run, "disk", "given");
  const at = finder(bwrapArgs({ writable: [mine], unreadable: [], envRoots: [read], readable: [given, run, mine] }, "true", noCamps, { covers: [run], sockets: [], path: "" }));
  const cover = at("--tmpfs", run);
  assert.ok(cover > 0);
  assert.ok(at("--bind", mine, mine) > cover, "the project, writable");
  assert.ok(at("--ro-bind", read, read) > cover && at("--ro-bind", given, given) > cover, "what it reads, read-only");
  assert.equal(at("--ro-bind", mine, mine), -1);
  assert.equal(at("--ro-bind", run, run), -1, "never the whole of a covered folder");
  const usual = finder(bwrapArgs({ writable: [], unreadable: [] }, "true", noCamps, { sockets: [], path: "" }));
  assert.ok(usual("--tmpfs", realpathSync.native("/tmp")) > 0 && usual("--tmpfs", realpathSync.native("/var/tmp")) > 0);
  assert.equal(usual("--bind", "/tmp", "/tmp"), -1);
  assert.ok(usual("--bind", sandboxTemp(), sandboxTemp()) > usual("--tmpfs", realpathSync.native("/tmp")), "the sandbox's own temp folder outlives the command");
});

test("bwrapArgs: a socket open anywhere else is covered, one in a covered folder only where that part of it is put back", () => {
  const run = project(), home = project(), mine = join(run, "mine");
  mkdirSync(mine);
  const [inHome, inMine, inRun] = [join(home, "docker.sock"), join(mine, "agent.sock"), join(run, "bus2")];
  for (const p of [inHome, inMine, inRun]) writeFileSync(p, "");
  const at = finder(bwrapArgs({ writable: [mine], unreadable: [] }, "true", noCamps, { covers: [run], sockets: [inHome, inMine, inRun, join(home, "gone.sock")], path: "" }));
  assert.ok(at("--ro-bind", "/dev/null", inHome) > 0);
  assert.ok(at("--ro-bind", "/dev/null", inMine) > at("--bind", mine, mine));
  assert.equal(at("--ro-bind", "/dev/null", inRun), -1);
  assert.equal(at("--ro-bind", "/dev/null", join(home, "gone.sock")), -1, "one that's gone can't be mounted over");
});

test("bwrapArgs: a project in a covered folder gets the repository and the packages above it back too, read-only, and nothing else there", () => {
  const run = project(), mono = join(run, "disk", "mono"), mine = join(mono, "packages", "mine"), apart = join(run, "apart", "deep", "read");
  for (const d of [join(mono, ".git"), mine, apart, join(run, "apart", "node_modules", "typescript"), join(run, "node_modules")]) mkdirSync(d, { recursive: true });
  const at = finder(bwrapArgs({ writable: [mine], unreadable: [], envRoots: [apart] }, "true", noCamps, { covers: [run], sockets: [], path: "" }));
  assert.ok(at("--ro-bind", mono, mono) > at("--tmpfs", run) && at("--bind", mine, mine) > at("--ro-bind", mono, mono), "the repository, with the project writable in it");
  assert.ok(at("--ro-bind", join(run, "apart", "node_modules"), join(run, "apart", "node_modules")) > 0, "packages installed above");
  for (const no of [run, join(run, "disk"), join(run, "apart"), join(run, "node_modules")]) assert.equal(at("--ro-bind", no, no), -1, no);
});

test("socketsIn: the sockets with a path, as Linux lists them, once each", () => {
  assert.deepEqual(socketsIn([
    "Num       RefCount Protocol Flags    Type St Inode Path",
    "0000000000000000: 00000002 00000000 00010000 0001 01   234 /run/user/1000/systemd/private",
    "0000000000000000: 00000003 00000000 00000000 0001 03 99123 /run/user/1000/systemd/private",
    "0000000000000000: 00000002 00000000 00010000 0001 01 55123 /home/me/a folder/x.sock",
    "0000000000000000: 00000002 00000000 00010000 0001 01 55124 @/tmp/.X11-unix/X0",
    "0000000000000000: 00000003 00000000 00000000 0001 03 55125",
    "0000000000000000: 00000002 00000000 00010000 0001 01 55126 relative.sock",
  ].join("\n")), ["/run/user/1000/systemd/private", "/home/me/a folder/x.sock"]);
});

test("bwrapArgs: the names that say where a socket is are unset", () => {
  const at = finder(bwrapArgs({ writable: [], unreadable: [] }, "true", noCamps, { sockets: [], path: "" }));
  for (const name of ["SSH_AUTH_SOCK", "DOCKER_HOST", "TMUX", "DBUS_SESSION_BUS_ADDRESS", "XDG_RUNTIME_DIR"]) assert.ok(at("--unsetenv", name) > 0, name);
});

test("bwrapArgs: programs PATH finds in a covered folder are put back: a link as the link it is, a folder read-only", () => {
  const run = project(), store = project();
  mkdirSync(join(store, "sw", "bin"), { recursive: true });
  mkdirSync(join(run, "shells", "1", "bin"), { recursive: true });
  symlinkSync(store, join(run, "current"));
  const plain = join(run, "shells", "1", "bin");
  const at = finder(bwrapArgs({ writable: [], unreadable: [] }, "true", noCamps, { covers: [run], sockets: [], path: [join(run, "current", "sw", "bin"), plain, run, join(run, "gone"), "bin", ""].join(":") }));
  const cover = at("--tmpfs", run);
  assert.ok(at("--symlink", store, join(run, "current")) > cover);
  assert.ok(at("--ro-bind", plain, plain) > cover);
  assert.equal(at("--ro-bind", run, run), -1);
});

test("bwrapArgs: this outpost's own .env files are covered wherever the command runs", () => {
  const own = project(), mine = project();
  for (const f of [".env", ".env.local", "prod.env", ".dev.vars", "app.ts"]) writeFileSync(join(own, f), "x");
  const at = finder(bwrapArgs({ writable: [mine], unreadable: [] }, "true", { ...noCamps, own }, { covers: [], sockets: [], path: "" }));
  for (const f of [".env", ".env.local", "prod.env", ".dev.vars"]) assert.ok(at("--ro-bind", "/dev/null", join(own, f)) > 0, f);
  assert.equal(at("--ro-bind", "/dev/null", join(own, "app.ts")), -1);
});

test("bwrapArgs: a covered folder has a size, and the sockets that look up names are put back in it", () => {
  const run = project(), nss = join(run, "nscd", "socket");
  mkdirSync(join(run, "nscd")); writeFileSync(nss, "");
  const args = bwrapArgs({ writable: [], unreadable: [] }, "true", noCamps, { covers: [run], sockets: [nss], names: [nss, join(run, "gone")], path: "", tmpBytes: 4096 });
  const at = finder(args);
  assert.ok(at("--size", "4096", "--tmpfs", run) > 0);
  assert.ok(at("--ro-bind", nss, nss) > at("--tmpfs", run));
  assert.equal(at("--ro-bind", "/dev/null", nss), -1, "and not covered after all");
  assert.equal(at("--ro-bind", join(run, "gone"), join(run, "gone")), -1);
});

test("bwrapArgs: above a project in a covered folder, a workspace with no repository and a .venv are put back too", () => {
  const run = project(), shop = join(run, "disk", "shop"), mine = join(shop, "packages", "mine"), py = join(run, "py", "app");
  for (const d of [mine, py, join(run, "py", ".venv")]) mkdirSync(d, { recursive: true });
  writeFileSync(join(shop, "package.json"), "{}");
  const at = finder(bwrapArgs({ writable: [mine, py], unreadable: [] }, "true", noCamps, { covers: [run], sockets: [], path: "" }));
  assert.ok(at("--ro-bind", shop, shop) > 0 && at("--ro-bind", join(run, "py", ".venv"), join(run, "py", ".venv")) > 0);
  assert.equal(at("--ro-bind", join(run, "py"), join(run, "py")), -1);
});

test("bwrapArgs: another outpost's camp is covered in a folder that's only linked, as in the one worked in, however deep in that", () => {
  const mine = project(), linked = project();
  const camps = [join(linked, "fork/camp"), join(mine, "a/b/c/d/e/f/camp"), join(linked, "camp.bak")];
  for (const c of camps) { mkdirSync(c, { recursive: true }); writeFileSync(join(c, "providers.json"), "{}"); writeFileSync(join(c, "crew.json"), "[]"); }
  mkdirSync(join(linked, "site/camp"), { recursive: true });
  const args = bwrapArgs({ writable: [mine], unreadable: [], readable: [linked] }, "true", noCamps, { covers: [], sockets: [], path: "" });
  for (const c of camps) assert.ok(finder(args)("--tmpfs", c) > 0, c);
  assert.ok(!args.includes(join(linked, "site/camp")), "a project's own folder of that name");
});

test("movedPrivate: a sign-in moved by a variable the outpost was started with is hidden where it is, never a folder that holds your home or the outpost", () => {
  const at = project(), xdg = join(at, "xdg"), kube = join(at, "kube.yml");
  const env = { XDG_CONFIG_HOME: xdg, CLAUDE_CONFIG_DIR: join(at, "claude"), CODEX_HOME: "relative", KUBECONFIG: `${kube}:${join(at, "two")}`, AWS_SHARED_CREDENTIALS_FILE: join(at, "aws"), GNUPGHOME: homedir(), DOCKER_CONFIG: "/" };
  const got = movedPrivate(env);
  for (const p of [join(xdg, "gh"), join(at, "claude"), kube, join(at, "two"), join(at, "aws")]) assert.ok(got.includes(p), p);
  for (const p of [xdg, "relative", homedir(), "/"]) assert.ok(!got.includes(p), p);
});

test("sandboxProfile: ~/.claude.json and any copy of it are hidden by name; no text in the profile is longer than macOS takes", () => {
  const text = sandboxProfile({ writable: ["/work/p"], unreadable: [], readable: ["/work/q"] }, noCamps);
  const names = [...text.matchAll(/\(regex #?"([^"]+)"\)/g)].map((m) => m[1]).filter((r) => r.includes("[cC][lL][aA][uU][dD][eE]")).map((r) => new RegExp(r.replace(/\\\\/g, "\\")));
  const hides = (p: string) => names.some((r) => r.test(p));
  for (const yes of [".claude.json", ".claude.json.backup.1766", ".Claude.JSON"]) assert.ok(hides(join(homedir(), yes)), yes);
  for (const no of [".claude.jsonl", "x/.claude.json", ".claude-json"]) assert.ok(!hides(join(homedir(), no)), no);
  for (const [, literal] of text.matchAll(/"([^"]*)"/g)) assert.ok(literal.length < 1000, literal.slice(0, 80));
});

test("sandboxTemp: a folder of the sandbox's own beside the outpost's temp folder, not the outpost's, and tsxCaches names tsx's in each temp folder", () => {
  const box = sandboxTemp();
  assert.ok(statSync(box).isDirectory());
  assert.notEqual(box, realpathSync.native(tmpdir()));
  assert.ok(!tsxCaches().some((c) => c.startsWith(box + "/")), "its tsx cache isn't one the outpost runs from");
  assert.deepEqual(tsxCaches([work, work, join(work, "gone")], 7), [join(work, "tsx-7")], "each once, by its real path, and none for a folder that isn't there");
});

test("sandboxProfile: no write to a tsx cache, in any case, nor to the one in any user temp folder; the folders between it and the temp folder can't be moved away", () => {
  const cache = "/private/var/folders/ab/cd/T/outpost-x/T/tsx-9";
  const lines = sandboxProfile({ writable: ["/work/p"], unreadable: [], caches: [cache] }, { homes: [], code: [], own: "" }).split("\n");
  const uid = process.getuid?.() ?? 0;
  const writes = lines.find((l) => l.startsWith("(deny file-write* ") && l.includes("[tT][sS][xX]-9"))!;
  assert.ok(writes, "the cache's rule");
  const re = (l: string) => [...l.matchAll(/\(regex "((?:[^"\\]|\\.)*)"\)/g)].map((m) => new RegExp(m[1].replace(/\\\\/g, "\\")));
  const hits = (l: string, p: string) => re(l).some((r) => r.test(p));
  for (const yes of [cache, `${cache}/123-abc`, "/private/var/folders/ab/cd/t/outpost-x/T/TSX-9/x", `/private/var/folders/zz/yy/T/tsx-${uid}/1-a`]) assert.ok(hits(writes, yes), yes);
  for (const no of [`${cache}0`, "/private/var/folders/ab/cd/T/outpost-x/T/other", "/private/var/folders/ab/cd/T/outpost-box-9/tsx-9/1-a"]) assert.ok(!hits(writes, no), no);
  const held = lines.filter((l) => l.startsWith("(deny file-write-unlink ")).at(-1)!;
  for (const yes of ["/private/var/folders/ab/cd/T", "/private/var/folders/ab/cd/T/outpost-x", "/private/var/folders/ab/cd/T/outpost-x/t"]) assert.ok(hits(held, yes), yes);
  for (const no of ["/private/var/folders/ab/cd/T/other", "/private/var/folders/ab/cd/T/outpost-x/T/tsx-9/1-a"]) assert.ok(!hits(held, no), no);
  assert.ok(lines.indexOf(writes) > lines.findIndex((l) => l.startsWith("(allow file-write*")), "after the allow, so it wins");
});

// Every way of giving one another name is tried for real in tests/integration/sandbox-reach.test.ts.
test("sandboxProfile: a .env file, in any case and in temp folders too, can't be renamed or swapped, nor removed but by rm, so the name it's hidden by stays on it; others can", () => {
  const lines = sandboxProfile({ writable: ["/work/p"], unreadable: [], writableAgain: ["/work/p/out"] }, { homes: [], code: [], own: "" }).split("\n");
  const rule = lines.find((l) => l.startsWith("(deny file-write-unlink ") && l.includes("[eE][nN][vV]"));
  assert.ok(rule, "the rule");
  const re = new RegExp(/\(regex #"([^"]+)"\)/.exec(rule!)![1]);
  assert.deepEqual([...rule!.matchAll(/\(require-not \(process-path "([^"]+)"\)\)/g)].map((m) => m[1]), ["/bin/rm", "/bin/unlink"], "the system's rm, and no other program");
  for (const yes of ["/work/p/.env", "/work/p/a/.env.local", "/work/p/.ENV", "/private/tmp/x/.env", "/private/var/folders/ab/cd/T/s/.env", "/work/p/prod.env", "/work/p/.dev.vars"]) assert.ok(re.test(yes), yes);
  for (const no of ["/work/p/app.env.ts", "/work/p/env", "/work/p/.venv", "/work/p/.git/env", "/work/p/.env.d/file"]) assert.ok(!re.test(no), no);
  assert.ok(lines.indexOf(rule!) > Math.max(...lines.map((l, i) => (l.startsWith("(allow file-write*") ? i : -1))), "after every allow, so it wins");
  assert.ok(lines.find((l) => l.startsWith("(deny file-read* "))!.includes(re.source.replace(/\\\//g, "/")), "the names that can't be read are the ones that can't be renamed");
});

// These, too, are tried for real there.
test("sandboxProfile: a hidden path, an outpost's key and every folder above them that the command may write in are held where they are; no folder is cloned whole", () => {
  const root = project();
  for (const d of ["op/camp", "op/CAMP2/camp", "src/camp"]) mkdirSync(join(root, d), { recursive: true });
  for (const f of ["op/camp/.token", "op/camp/.chart-key.tmp-1", "op/camp/crew.json", "src/camp/tents.ts", "src/.token"]) writeFileSync(join(root, f), "x");
  const others = join(root, "outposts");
  const held = (plan: Parameters<typeof sandboxProfile>[0]) => sandboxProfile(plan, { homes: [others], code: [join(root, "code")], own: "" }).split("\n").find((l) => l.startsWith("(deny file-write-unlink ") && l.includes(join(homedir(), ".ssh")))!;
  const line = held({ writable: [root], unreadable: [join(root, "store/private")] });
  for (const p of ["", "op", "op/camp", "store", "outposts", "code"]) assert.ok(line.includes(`(literal "${join(root, p)}")`), p || "the folder itself");
  const names = [...line.matchAll(/\(regex "(\^[^"]*\[kK\][^"]*)"\)/g)].map((m) => new RegExp(m[1].replace(/\\\\/g, "\\")));
  assert.ok(!line.includes("process-path"), "for every program, rm too");
  assert.equal(names.length, 1, "one rule for the one camp/ with keys in it");
  for (const p of ["op/camp/.token", "op/camp/.chart-key.tmp-1"]) assert.ok(names[0].test(join(root, p)), p);
  for (const p of ["op/camp/crew.json", "src/.token", "op/camp/.token/x"]) assert.ok(!names[0].test(join(root, p)), p);
  for (const p of ["op/camp/crew.json", "src", "src/camp", "src/.token", "op/CAMP2"]) assert.ok(!line.includes(`"${join(root, p)}"`), p);
  assert.ok(line.includes(`(subpath "${join(root, "store/private")}")`), "the hidden folder and what's in it");
  assert.ok(!held({ writable: ["/work/p"], unreadable: ["/elsewhere/store/private"] }).includes('"/elsewhere/store"'), "a folder the command can't write in needs no holding");
  assert.match(sandboxProfile({ writable: [], unreadable: [] }), /\(deny file-clone \(vnode-type DIRECTORY\)\)/);
});
