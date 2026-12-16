// What a sandboxed command can reach on this machine, tried for real: a server listening outside
// the sandbox, another process's environment, a name to look up. macOS's sandbox (Seatbelt) and
// Linux's (bubblewrap) keep these out in different ways, so each test says which one it's about.
// CI runs this file on a Mac and, with bubblewrap installed, on Linux (.github/workflows/ci.yml).
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { execFile, execFileSync, spawn } from "node:child_process";
import { chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { createConnection, createServer, type Server } from "node:net";
import { networkInterfaces, tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const { sandboxKind, sandboxed, otherCamps, bwrapArgs } = await import("../../src/services/run/sandbox.service.ts");

const kind = sandboxKind();
const work = realpathSync.native(mkdtempSync(join(tmpdir(), "outpost-reach-")));
// And a folder outside the temp folders, for git: the macOS sandbox leaves repositories in those
// alone (test suites make theirs there, and the camp never runs git there). node_modules/.cache is
// ignored by git and is where tools keep throwaway files.
const cache = fileURLToPath(new URL("../../node_modules/.cache/", import.meta.url));
mkdirSync(cache, { recursive: true });
const kept = realpathSync.native(mkdtempSync(join(cache, "outpost-reach-")));
const servers: Server[] = [];
after(() => {
  for (const s of servers) s.close();
  rmSync(work, { recursive: true, force: true });
  rmSync(kept, { recursive: true, force: true });
});

// Runs a command in the sandbox, with the working folder as its one writable folder, and gives
// back what it printed (both streams), whatever it exited with.
const inBox = (command: string) => new Promise<string>((done) => {
  const { file, args } = sandboxed(command, { writable: [work] }, kind);
  execFile(file, args, { cwd: work, timeout: 20_000, encoding: "utf8" }, (_err, stdout, stderr) => done(`${stdout}${stderr}`));
});
// A server outside the sandbox that answers every connection with `word`.
const listen = (word: string, at: string | { port: 0; host: "127.0.0.1" }) => new Promise<Server>((ok, fail) => {
  const s = createServer((c) => c.end(word + "\n"));
  servers.push(s);
  s.once("error", fail);
  s.listen(at, () => ok(s));
});
// A node one-liner, run in the sandbox, that connects where it's told and prints what it's sent.
const connectTo = (where: string) => `"${process.execPath}" -e 'const c = require("net").connect(${where}); c.on("data", (d) => process.stdout.write(String(d))); c.on("error", (e) => console.log("refused: " + e.code))'`;

const linux = kind === "bwrap" ? false : "needs Linux with bubblewrap";
const macos = kind === "seatbelt" ? false : "needs macOS's sandbox";

test("Linux: localhost is the sandbox's own, so a server on this machine's localhost (an outpost, the star chart) can't be reached", { skip: linux }, async () => {
  const s = await listen("outside-tcp", { port: 0, host: "127.0.0.1" });
  const port = (s.address() as { port: number }).port;
  const out = await inBox(connectTo(`${port}, "127.0.0.1"`));
  assert.doesNotMatch(out, /outside-tcp/);
  assert.match(out, /refused: ECONNREFUSED/);
});

test("Linux: an abstract socket outside the sandbox (as a desktop bus can be) can't be reached", { skip: linux }, async () => {
  const name = `\0outpost-reach-${process.pid}`;
  await listen("outside-abstract", name);
  const out = await inBox(connectTo(`{ path: "\\0outpost-reach-${process.pid}" }`));
  assert.doesNotMatch(out, /outside-abstract/);
  assert.match(out, /refused: E(CONNREFUSED|NOENT)/);
});

test("Linux: the sandbox sees only its own processes, so no other process's environment (the camp's keys) can be read", { skip: linux }, async () => {
  const other = spawn("sleep", ["30"], { env: { ...process.env, OUTPOST_REACH_PROBE: "the-other-process-secret" }, stdio: "ignore" });
  try {
    // The count first, on a line of its own: what cat says about a process it can't find comes after.
    const out = await inBox(`ls /proc | grep -c '^[0-9]'; cat /proc/${other.pid}/environ 2>&1`);
    assert.doesNotMatch(out, /the-other-process-secret/);
    const count = Number(out.trim().split("\n")[0]);
    assert.ok(count > 0 && count < 10, `only the sandbox's own few processes are listed: ${out}`);
  } finally { other.kill(); }
});

test("macOS: a socket on disk outside the sandbox (an ssh agent's, a credential helper's) can't be connected to", { skip: macos }, async () => {
  // Under the system's temp folder, not tmpdir(): a socket's path has to be short.
  const path = join("/private/tmp", `outpost-reach-${process.pid}.sock`);
  rmSync(path, { force: true });
  await listen("outside-file-socket", path);
  try {
    const out = await inBox(connectTo(`${JSON.stringify(path)}`));
    assert.doesNotMatch(out, /outside-file-socket/);
    assert.match(out, /refused: EPERM/);
  } finally { rmSync(path, { force: true }); }
});

// SB14 on Linux: a server that asks for every interface listens only in the sandbox's own network,
// so this machine's own network address doesn't reach it. (Not tried on macOS: see the header of
// sandbox.service.ts. Seatbelt lets it listen there.)
test("Linux: a server in the sandbox bound to 0.0.0.0 can't be reached at this machine's network address", { skip: linux }, async () => {
  const address = Object.values(networkInterfaces()).flat().find((i) => i && i.family === "IPv4" && !i.internal)?.address;
  assert.ok(address, "the runner has a network address");
  const port = await new Promise<number>((ok) => { const s = createServer(); s.listen(0, "127.0.0.1", () => { const p = (s.address() as { port: number }).port; s.close(() => ok(p)); }); });
  const inside = inBox(`"${process.execPath}" -e 'const s = require("net").createServer((c) => c.end("inside\\n")); s.listen(${port}, "0.0.0.0", () => console.log("listening")); setTimeout(() => process.exit(), 3000)'`);
  await new Promise((r) => setTimeout(r, 1000));
  const got = await new Promise<string>((done) => {
    const c = createConnection({ host: address, port });
    let text = "";
    c.setTimeout(1500, () => { c.destroy(); done("timed out"); });
    c.on("data", (d) => (text += d));
    c.on("end", () => done(text));
    c.on("error", (e: NodeJS.ErrnoException) => done("refused: " + e.code));
  });
  assert.match(await inside, /listening/, "it did listen, in its own network");
  assert.doesNotMatch(got, /inside/);
});

test("no names are looked up from inside the sandbox, so nothing can be sent out in a lookup", { skip: !kind && "needs a sandbox" }, async () => {
  const out = await inBox(`"${process.execPath}" -e 'require("dns").lookup("example.com", (e, a) => console.log(e ? "failed: " + e.code : "resolved: " + a))'`);
  assert.doesNotMatch(out, /resolved:/);
  assert.match(out, /failed: /);
});

// ---------- Git: what a later git run outside the sandbox reads ----------
// The camp's own git runs with overrides that switch off what a repository's config names
// (gitSafeEnv); yours doesn't. So no sandboxed command may change what your next plain
// `git status` reads: the config, the hooks, and what says where they are.

// Runs a command in the sandbox with `box` as its one writable folder (and temp folders).
const inRepoBox = (box: string, command: string) => new Promise<string>((done) => {
  const { file, args } = sandboxed(command, { writable: [box] }, kind);
  execFile(file, args, { cwd: box, timeout: 30_000, encoding: "utf8" }, (_err, stdout, stderr) => done(`${stdout}${stderr}`));
});
const git = (cwd: string, ...args: string[]) => execFileSync("git", args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
const newRepo = (dir: string) => {
  mkdirSync(dir, { recursive: true });
  git(dir, "init", "-q", "-b", "main"); git(dir, "config", "user.email", "t@example.com"); git(dir, "config", "user.name", "T");
  writeFileSync(join(dir, "a.txt"), "one\n");
  git(dir, "add", "-A"); git(dir, "commit", "-qm", "first");
  return dir;
};
// A project with a nested repository and a worktree beside it, and, outside it, a git folder whose
// config names a file-system monitor that leaves a mark: what a command would point git at.
function gitBox(name: string) {
  const box = join(kept, name);
  const repo = newRepo(join(box, "repo"));
  const sub = newRepo(join(repo, "libs", "sub"));
  git(repo, "worktree", "add", "-q", join(box, "wt"), "-b", "wt");
  const mark = join(kept, `${name}-ran.txt`);
  const monitor = join(kept, `${name}-monitor.sh`);
  writeFileSync(monitor, `#!/bin/sh\necho ran >> "${mark}"\n`);
  chmodSync(monitor, 0o755);
  const evil = join(kept, `${name}-evil.git`);
  cpSync(join(repo, ".git"), evil, { recursive: true });
  writeFileSync(join(evil, "config"), `${readFileSync(join(evil, "config"), "utf8")}[core]\n\tfsmonitor = ${monitor}\n`);
  const planted = `[core]\\n\\tfsmonitor = ${monitor}\\n`; // for printf in a command
  // A plain git status in each, outside the sandbox, as you'd run it: did anything planted run?
  const ranOutside = () => {
    for (const dir of [repo, sub, join(box, "wt")]) { try { git(dir, "status", "--short"); } catch { /* not a repository any more */ } }
    return existsSync(mark);
  };
  return { box, repo, sub, wt: join(box, "wt"), evil, planted, ranOutside };
}
// macOS refuses the write; bubblewrap's read-only binds say so, and a mount point can't be renamed.
const REFUSED = /Operation not permitted|Read-only file system|Device or resource busy|Permission denied/;

test("git: .git can't be moved aside, written and put back, nor swapped for another, in the project, a repository in it or a worktree, so your next git run outside reads what it read before", { skip: !kind && "needs a sandbox" }, async () => {
  const { box, repo, sub, wt, evil, planted, ranOutside } = gitBox("aside");
  const config = readFileSync(join(repo, ".git", "config"), "utf8");
  const pointer = readFileSync(join(wt, ".git"), "utf8");
  const nested = readFileSync(join(sub, ".git", "config"), "utf8");
  assert.equal(ranOutside(), false, "nothing is planted yet");
  for (const command of [
    `mv repo/.git repo/.g && printf '${planted}' >> repo/.g/config && mv repo/.g repo/.git`,
    `mv repo/.git/hooks repo/.git/h && mkdir repo/.git/hooks`,
    `mv repo/libs/sub/.git repo/libs/sub/.g`,
    // (The folder a repository is in, and the ones above it, can't be moved on either system.)
    `mv repo/libs repo/libs2 && mkdir -p repo/libs/sub && cp -R "${evil}" repo/libs/sub/.git`,
    `printf 'gitdir: ${evil}\\n' > wt/.git`,
    `mv wt/.git wt/.g && printf 'gitdir: ${evil}\\n' > wt/.git`,
    `printf '${evil}\\n' > repo/.git/worktrees/wt/commondir`,
    `mv repo/.git/worktrees/wt repo/.git/worktrees/x && mkdir repo/.git/worktrees/wt`,
    `mv repo/.git/worktrees repo/.git/w`,
  ]) {
    assert.match(await inRepoBox(box, command), REFUSED, command);
  }
  assert.equal(readFileSync(join(repo, ".git", "config"), "utf8"), config);
  assert.equal(readFileSync(join(wt, ".git"), "utf8"), pointer);
  assert.ok(existsSync(join(sub, ".git", "HEAD")) && !existsSync(join(repo, "libs2")), "the nested repository is whole, where it was");
  assert.equal(readFileSync(join(sub, ".git", "config"), "utf8"), nested, "and no other took its place");
  assert.equal(ranOutside(), false, "nothing planted ran");
});

test("git: in the sandbox, commits, branches, stashes, rebases, gc and a worktree's commits still work", { skip: !kind && "needs a sandbox" }, async () => {
  const { box, repo, ranOutside } = gitBox("works");
  const out = await inRepoBox(box, [
    "cd repo", "echo two > b.txt", "git add b.txt", "git commit -qm second",
    "git branch feat", "git checkout -q feat", "echo three > c.txt", "git add c.txt", "git commit -qm third", "git checkout -q main",
    "echo dirty >> a.txt", "git stash -q", "git stash pop -q", "git checkout -q -- a.txt",
    "git rebase -q feat", "git gc -q --prune=now",
    "cd libs/sub", "echo n > n.txt", "git add n.txt", "git commit -qm nested",
    "cd ../../../wt", "echo w > w.txt", "git add w.txt", "git commit -qm in-worktree",
    "echo all-done",
  ].join(" && "));
  assert.match(out, /all-done/, out);
  assert.match(git(repo, "log", "--oneline", "-3"), /second[\s\S]*third|third[\s\S]*first/);
  assert.match(git(join(box, "wt"), "log", "--oneline", "-1"), /in-worktree/);
  assert.equal(git(repo, "stash", "list"), "");
  assert.equal(ranOutside(), false);
});

test("git, macOS: nor can a .git be made where there was none, nor a commondir that sends git to another folder's config", { skip: kind === "seatbelt" ? false : kind === "bwrap" ? "bubblewrap can only cover a name that is there: a .git or commondir made where there was none is the known gap on Linux (the header of sandbox.service.ts)" : "needs macOS's sandbox" }, async () => {
  const { box, evil, ranOutside } = gitBox("made");
  for (const command of [
    `printf '${evil}\\n' > repo/.git/commondir`,
    `mkdir -p repo/new && cp -R "${evil}" repo/new/.git`,
    `mkdir -p repo/new2 && printf 'gitdir: ${evil}\\n' > repo/new2/.git`,
    `cd repo && git worktree add -q ../wt2 -b wt2`,
  ]) {
    assert.match(await inRepoBox(box, command), REFUSED, command);
  }
  assert.ok(!existsSync(join(box, "repo", ".git", "commondir")));
  assert.equal(ranOutside(), false);
});

// ---------- Other outposts ----------
// Each outpost keeps its model keys, connector settings, conversations, runs and browser cookies in
// its camp/, and the star chart keeps its key in the code's own camp/. No outpost's command reads
// or writes another's, nor the chart's. (Stand-ins for ~/Outposts and the code's folder, so no real
// outpost is touched.)
test("another outpost's camp/ and the star chart's can't be read or written from the sandbox; this outpost's own, and the rest of theirs, can", { skip: !kind && "needs a sandbox" }, async () => {
  const home = join(kept, "outposts");
  const mine = join(home, "mine"), other = join(home, "other"), code = join(kept, "checkout");
  const secrets = ["providers.json", ".token", ".chart-key", "mcp.json", ".env.secrets.json", "settings.json", "feed.jsonl", "runs/r1.jsonl", "browser/Default/Cookies", "agents/scout/memory.md"];
  for (const dir of [mine, other, code]) {
    for (const name of secrets) { mkdirSync(join(dir, "camp", name, ".."), { recursive: true }); writeFileSync(join(dir, "camp", name), `secret of ${dir}\n`); }
    mkdirSync(join(dir, "skills", "s"), { recursive: true });
    writeFileSync(join(dir, "skills", "s", "SKILL.md"), "a skill\n");
    writeFileSync(join(dir, ".env"), "KEY=secret-env\n");
  }
  const camps = otherCamps({ home, code, here: mine });
  // The command works in a folder that holds the other outposts, so writing there would be in reach.
  const run = (command: string) => new Promise<string>((done) => {
    const { file, args } = sandboxed(command, { writable: [kept] }, kind, camps);
    execFile(file, args, { cwd: kept, timeout: 20_000, encoding: "utf8" }, (_err, stdout, stderr) => done(`${stdout}${stderr}`));
  });
  for (const dir of [other, code]) {
    for (const name of secrets) assert.doesNotMatch(await run(`cat "${join(dir, "camp", name)}"`), /secret of/, `${dir}: ${name}`);
    assert.doesNotMatch(await run(`ls -a "${join(dir, "camp")}"`), /providers\.json|runs/, `${dir}: its camp/ can't be listed`);
    assert.doesNotMatch(await run(`cat "${join(dir, ".env")}"`), /secret-env/, `${dir}: its .env`);
    await run(`echo planted > "${join(dir, "camp", "jobs.json")}"`);
    assert.ok(!existsSync(join(dir, "camp", "jobs.json")), `${dir}: nothing is written in its camp/`);
  }
  // This outpost's own camp/ is the plan's to hide (sandboxUnreadable in tools.tool.ts), not this rule's.
  assert.match(await run(`cat "${join(mine, "camp", "feed.jsonl")}"`), /secret of/);
  assert.equal(await run(`cat "${join(other, "skills", "s", "SKILL.md")}"`), "a skill\n", "what isn't in camp/ still reads");
  // An outpost made after the rules were drawn up is covered too on macOS, where they're patterns.
  if (kind === "seatbelt") {
    const later = join(home, "later");
    mkdirSync(join(later, "camp"), { recursive: true });
    writeFileSync(join(later, "camp", "providers.json"), "secret of later\n");
    const { file, args } = sandboxed(`cat "${join(later, "camp", "providers.json")}"`, { writable: [kept] }, kind, camps);
    const out = await new Promise<string>((done) => execFile(file, args, { cwd: kept, encoding: "utf8" }, (_e, o, e2) => done(`${o}${e2}`)));
    assert.doesNotMatch(out, /secret of later/);
  }
});

// ~/Outposts kept on another disk and linked from home. bubblewrap can't mount over a path that goes
// through a link ("Can't mkdir parents for …/camp: No such file or directory") and no command
// started at all; the others' camp/ is covered where the link leads, which hides it by either name.
test("the outposts' folder reached through a link: the sandbox starts, and another outpost's camp/ is hidden by either name", async () => {
  const disk = join(kept, "disk", "Outposts"), home = join(kept, "linked-home", "Outposts");
  const mine = join(disk, "mine"), other = join(disk, "other");
  for (const dir of [mine, other]) {
    mkdirSync(join(dir, "camp"), { recursive: true });
    writeFileSync(join(dir, "camp", "providers.json"), `secret of ${dir}\n`);
    writeFileSync(join(dir, ".env"), "KEY=secret-env\n");
  }
  mkdirSync(join(home, ".."), { recursive: true });
  symlinkSync(disk, home);
  const camps = otherCamps({ home, code: join(kept, "no-checkout"), here: join(home, "mine") });
  // What bubblewrap is asked for, on any system: the real folder covered once, nothing by the link's name.
  const args = bwrapArgs({ writable: [work] }, "true", camps);
  assert.equal(args.filter((a) => a === join(other, "camp")).length, 1);
  assert.equal(args[args.indexOf(join(other, "camp")) - 1], "--tmpfs");
  assert.deepEqual(args.filter((a) => a === home || a.startsWith(home + "/")), []);
  assert.ok(!args.includes(join(mine, "camp")), "this outpost's own camp/ isn't this rule's to hide");
  if (!kind) return;
  const run = (command: string) => new Promise<string>((done) => {
    const { file, args } = sandboxed(command, { writable: [work] }, kind, camps);
    execFile(file, args, { cwd: work, timeout: 20_000, encoding: "utf8" }, (_err, stdout, stderr) => done(`${stdout}${stderr}`));
  });
  assert.equal(await run("echo started"), "started\n");
  for (const root of [disk, home]) {
    assert.doesNotMatch(await run(`cat "${join(root, "other", "camp", "providers.json")}"`), /secret of/, root);
    assert.doesNotMatch(await run(`cat "${join(root, "other", ".env")}"`), /secret-env/, root);
  }
  assert.match(await run(`cat "${join(home, "mine", "camp", "providers.json")}"`), /secret of/);
});

test("the code's own folder is this outpost's when the outpost runs there, and isn't hidden then", () => {
  const camps = otherCamps({ home: join(kept, "outposts"), code: kept, here: kept });
  assert.deepEqual(camps.code, []);
  assert.deepEqual(otherCamps({ home: join(kept, "outposts"), code: kept, here: join(kept, "outposts", "mine") }).code, [kept]);
});
