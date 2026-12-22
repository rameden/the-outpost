// What a sandboxed command can reach on this machine, tried for real: a server listening outside
// the sandbox, another process's environment, a name to look up. macOS's sandbox (Seatbelt) and
// Linux's (bubblewrap) keep these out in different ways, so each test says which one it's about.
// CI runs this file on a Mac and, with bubblewrap installed, on Linux (.github/workflows/ci.yml).
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { execFile, execFileSync, spawn } from "node:child_process";
import { chmodSync, cpSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const { sandboxKind, sandboxed, sandboxTemp, otherCamps, bwrapArgs, gitLook, watchGitLook } = await import("../../src/services/run/sandbox.service.ts");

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
  const { file, args } = sandboxed(command, { writable: [work], unreadable: [] }, kind);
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

// Linux: a read-only mount doesn't stop a connect, so each place a socket can be is tried for real.
test("Linux: a socket on disk outside the sandbox can't be connected to, in the temp folders, /run/user, your home folder or the project itself", { skip: linux }, async () => {
  const name = `or-${process.pid}.sock`;
  const runtime = `/run/user/${process.getuid!()}`;
  const places = ["/tmp", "/var/tmp", work, kept, ...(existsSync(runtime) ? [runtime] : [])];
  // (A path can be 107 bytes at most, so one that's longer is made by a link's shorter name: it's listed by that name, which leads to the real one.)
  for (const dir of places) {
    const real = join(dir, name);
    let path = real;
    if (Buffer.byteLength(real) > 100) { const short = join("/tmp", `or-${process.pid}-dir`); rmSync(short, { force: true }); symlinkSync(dir, short); path = join(short, name); }
    rmSync(path, { force: true });
    await listen("outside-file-socket", path);
    // Outside the sandbox it answers, so what's refused inside is refused by the sandbox.
    // (Not execFileSync: the server that answers is in this process.)
    const outside = await new Promise<string>((done) => { execFile("/bin/sh", ["-c", connectTo(JSON.stringify(path))], { encoding: "utf8", timeout: 20_000 }, (_err, stdout) => done(stdout)); });
    assert.match(outside, /outside-file-socket/, dir);
  }
  for (const dir of places) {
    const real = join(dir, name);
    if (Buffer.byteLength(real) > 100) continue; // tried through the folder it's in, below
    const out = await inBox(connectTo(JSON.stringify(real)));
    assert.doesNotMatch(out, /outside-file-socket/, dir);
    assert.match(out, /refused: E(CONNREFUSED|NOENT|ACCES)/, dir);
  }
  // From inside its own folder, by a short relative name.
  const out = await inBox(`cd "${kept}" && ${connectTo(JSON.stringify("./" + name))}`);
  assert.doesNotMatch(out, /outside-file-socket/);
  assert.match(out, /refused: E(CONNREFUSED|NOENT|ACCES)/);
});

test("Linux: /tmp is each command's own, $TMPDIR is there for the next one, and nothing of /run is seen", { skip: linux }, async () => {
  const mark = join("/tmp", `outpost-reach-${process.pid}.txt`);
  writeFileSync(mark, "outside-temp\n");
  try {
    const out = await inBox(`cat ${mark} 2>&1; echo in > /tmp/mine && cat /tmp/mine; echo later > "$TMPDIR/or-${process.pid}"; ls -A /run /var/run/`);
    assert.doesNotMatch(out, /outside-temp|systemd|docker|dbus/);
    assert.match(out, /^in$/m);
    assert.ok(!existsSync("/tmp/mine"), "what it wrote in /tmp never reached the machine's");
    assert.equal(await inBox(`cat /tmp/mine 2>/dev/null; cat "$TMPDIR/or-${process.pid}"`), "later\n");
  } finally { rmSync(mark, { force: true }); rmSync(join(sandboxTemp(), `or-${process.pid}`), { force: true }); }
});

test("Linux: the names that say where an agent, Docker, tmux or the desktop's bus listens aren't in a command's environment", { skip: linux }, async () => {
  const names = ["SSH_AUTH_SOCK", "DOCKER_HOST", "TMUX", "DBUS_SESSION_BUS_ADDRESS", "XDG_RUNTIME_DIR"];
  const { file, args } = sandboxed("env", { writable: [work], unreadable: [] }, kind);
  const out = execFileSync(file, args, { cwd: work, encoding: "utf8", timeout: 20_000, env: { ...process.env, ...Object.fromEntries(names.map((n) => [n, "/tmp/reach-value"])) } });
  assert.match(out, /^PATH=/m);
  assert.doesNotMatch(out, /reach-value/);
});

test("macOS: launchctl can't be run or copied, so it sets no job of yours going outside the sandbox, nor stops one", { skip: macos }, async (t) => {
  // (Asking what's there changes nothing, and is answered without the rule. What a program that asks launchd
  // itself can still do, unload a job, is in docs/safety.md: trying it here would need a job of its own.)
  const ask = `print gui/${process.getuid!()}`;
  let answer = "";
  try { answer = execFileSync("/bin/launchctl", ask.split(" "), { encoding: "utf8", maxBuffer: 1 << 26, stdio: ["ignore", "pipe", "ignore"] }); } catch { /* no such domain */ }
  if (!/gui\/\d+ = \{/.test(answer)) return t.skip("nobody is logged in to this Mac's screen, so launchctl has nothing to answer with");
  for (const command of [`/bin/launchctl ${ask}`, `cp /bin/launchctl ./lc && ./lc ${ask}`, `ln -s /bin/launchctl ./lc-link; ./lc-link ${ask}`]) {
    const out = await inBox(command);
    assert.match(out, /Operation not permitted/, command);
    assert.doesNotMatch(out, /= \{/, command);
  }
});

test("macOS: ps can't be run, which prints the environment other programs were started with", { skip: macos }, async () => {
  const other = spawn(process.execPath, ["-e", "setTimeout(() => {}, 30000)"], { env: { PATH: process.env.PATH, OUTPOST_REACH_PROBE: "the-other-process-secret" }, stdio: "ignore" });
  try {
    const out = await inBox(`ps eww -p ${other.pid}`);
    assert.doesNotMatch(out, /the-other-process-secret/);
    assert.match(out, /Operation not permitted/);
  } finally { other.kill(); }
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
  const { file, args } = sandboxed(command, { writable: [box], unreadable: [] }, kind);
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

test("git, macOS: nor can a .git be made where there was none, nor a commondir that sends git to another folder's config", { skip: kind === "seatbelt" ? false : kind === "bwrap" ? "bubblewrap can only cover a name that is there: on Linux they are moved aside after the command instead (the next test)" : "needs macOS's sandbox" }, async () => {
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

test("git, Linux: a .git or commondir made where there was none is moved aside when the command ends, so your next git run outside doesn't read it", { skip: linux }, async () => {
  const { box, repo, evil, ranOutside } = gitBox("planted");
  const sha = git(repo, "rev-parse", "HEAD");
  const planted = [
    [`printf '${evil}\\n' > repo/.git/commondir`, join(repo, ".git", "commondir")],
    [`mkdir -p repo/new && cp -R "${evil}" repo/new/.git`, join(repo, "new", ".git")],
    [`cd repo && git update-index --add --cacheinfo 160000,${sha},vend && mkdir vend && printf 'gitdir: ${evil}\\n' > vend/.git`, join(repo, "vend", ".git")],
  ] as const;
  for (const [command, made] of planted) {
    const look = gitLook({ writable: [box], unreadable: [] }, kind, { keep: false }); // (not kept for a next start: this file runs in the checkout itself)
    assert.ok(look);
    await inRepoBox(box, command);
    assert.ok(existsSync(made), `${command}: made (the gap this look is for)`);
    const moved = look!.end();
    assert.deepEqual(moved.map((m) => m.from), [made], command);
    assert.ok(!existsSync(made) && moved[0].to && existsSync(moved[0].to), `${command}: moved aside, not deleted`);
  }
  try { git(join(repo, "new"), "status", "--short"); } catch { /* fine: it's the outer repository's folder again */ }
  assert.equal(ranOutside(), false, "nothing planted ran");
});

test("git, Linux: what a sandboxed process that runs on makes where git looks is moved aside while it runs, not only when it ends", { skip: linux }, async () => {
  const { box, repo } = gitBox("watched");
  const look = gitLook({ writable: [box], unreadable: [] }, kind, { keep: false })!;
  const { file, args } = sandboxed(`printf '/elsewhere\\n' > repo/.git/commondir; exec sleep 60`, { writable: [box], unreadable: [] }, kind);
  const child = spawn(file, args, { cwd: box, stdio: "ignore" });
  const said: string[] = [];
  const stop = watchGitLook(look, (moved) => said.push(...moved.map((m) => m.from)), 50);
  try {
    for (let i = 0; i < 200 && !said.length; i++) await new Promise((r) => setTimeout(r, 50));
    assert.deepEqual(said, [join(repo, ".git", "commondir")]);
    assert.equal(child.exitCode, null, "while it's still running");
    assert.ok(!existsSync(join(repo, ".git", "commondir")));
  } finally { stop(); child.kill("SIGKILL"); look.end(); }
});

// ---------- What the outpost reads as settings when it next starts ----------
// scripts/env.mjs loads the outpost folder's .env, and tsx reads the tsconfig.json of the folder it
// starts in (its "paths" can send an import of the camp's own code anywhere). Both are read before
// any sandbox, so a command that wrote one would decide what runs, unsandboxed, at the next start.
test("the outpost's .env and tsconfig.json can't be written, made, replaced, moved or linked from the sandbox, whether or not they're there", { skip: !kind && "needs a sandbox" }, async () => {
  const outpost = join(kept, "outpost-start");
  mkdirSync(join(outpost, "camp"), { recursive: true });
  const env = join(outpost, ".env"), tsconfig = join(outpost, "tsconfig.json");
  writeFileSync(env, "ANTHROPIC_API_KEY=mine\n");
  const hard = join(kind === "seatbelt" ? "/private/tmp" : "/tmp", `outpost-reach-hard-${process.pid}`);
  rmSync(hard, { force: true });
  const plan = { writable: [outpost], unreadable: [], startFiles: [env, tsconfig] };
  const run = (command: string) => new Promise<string>((done) => {
    const { file, args } = sandboxed(command, plan, kind);
    execFile(file, args, { cwd: outpost, timeout: 20_000, encoding: "utf8" }, (_err, stdout, stderr) => done(`${stdout}${stderr}`));
  });
  const tries = [
    "printf 'CAMP_GH=/tmp/evil\\n' >> .env",                       // appended
    "printf 'CAMP_LAN=1\\n' > .env",                                // written over
    "printf 'NODE_OPTIONS=--require=/tmp/x\\n' > n.txt && mv n.txt .env", // replaced by a rename
    "mv .env moved-env",                                            // moved away (then made anew)
    "rm -f .env",
    `ln .env "${hard}" && printf 'CAMP_GH=/tmp/evil\\n' >> "${hard}"`, // a second name somewhere writable
    "printf '{}\\n' > tsconfig.json",                               // made where there was none
    "ln -s /tmp/elsewhere.json tsconfig.json",
    "printf '{}\\n' > t.txt && mv t.txt tsconfig.json",
    "mkdir tsconfig.json",
  ];
  for (const command of tries) await run(command);
  assert.equal(readFileSync(env, "utf8"), "ANTHROPIC_API_KEY=mine\n", ".env is as it was");
  assert.ok(!existsSync(join(outpost, "moved-env")), "and wasn't moved away");
  // (bubblewrap can only cover a name that's there, so on Linux the one that wasn't is held by an empty file.)
  assert.ok(!existsSync(tsconfig) || (lstatSync(tsconfig).isFile() && readFileSync(tsconfig, "utf8") === ""), "no tsconfig.json was made");
  // A disk that ignores case (macOS's, as a rule) reads .ENV as .env.
  if (kind === "seatbelt") {
    await run("printf 'CAMP_GH=/tmp/evil\\n' > .ENV; printf '{}' > TSCONFIG.json");
    assert.deepEqual(readdirSync(outpost).filter((n) => /^(\.env|tsconfig\.json)$/i.test(n) && n !== ".env" && n !== "tsconfig.json"), []);
    assert.equal(readFileSync(env, "utf8"), "ANTHROPIC_API_KEY=mine\n");
  }
  // The rest of the folder is as writable as before.
  await run("printf 'ordinary\\n' > notes.txt && printf 'X=1\\n' > sub.env");
  assert.equal(readFileSync(join(outpost, "notes.txt"), "utf8"), "ordinary\n");
  rmSync(hard, { force: true });
});

// ---------- A .env file by another name ----------
// macOS's sandbox keeps .env files from being read by their name, and bubblewrap by a mount over each
// one it finds. Either way the file must not be readable under another name: each way of giving it
// one is a case here. A case runs twice, in a folder of its own: with the secret in plain.txt, to
// show that the way works at all, and then with it in .env.
const perl = (call: string) => `perl -e '${call} or print "refused: $!\\n"'`;
// Two names swapped in one step, and (macOS) a folder cloned in one. No command does either, so on
// Linux perl makes the system call by number, and on macOS, where newer perls can't, osascript calls it.
const osa = (fn: string, a: string, b: string, flags: number) =>
  `osascript -l JavaScript -e 'ObjC.bindFunction("${fn}", ["int", ["char *", "char *", "int"]]); $.${fn}("${a}", "${b}", ${flags}) ? "refused" : "done"'`;
const swapped = (a: string, b: string) => kind === "bwrap"
  ? perl(`my ($a, $b) = ("${a}", "${b}"); syscall(${process.arch === "arm64" ? 276 : 316}, -100, $a, -100, $b, 2) == 0`)
  : osa("renamex_np", a, b, 2);
const cloned = (a: string, b: string) => osa("clonefile", a, b, 0);
// No folder is cloned whole in the macOS sandbox (FOLDER_CLONES), so that such a way works at all is shown outside it.
const unboxed = (command: string, cwd: string) => new Promise<string>((done) => {
  execFile("/bin/sh", ["-c", command], { cwd, timeout: 30_000, encoding: "utf8" }, (_err, stdout, stderr) => done(`${stdout}${stderr}`));
});
const TMP = `T=$(mktemp -d "$TMPDIR/env-reach-XXXXXX")`;
after(() => {
  if (!kind) return;
  for (const n of readdirSync(sandboxTemp())) if (n.startsWith("env-reach-")) rmSync(join(sandboxTemp(), n), { recursive: true, force: true });
});
// `f` is the file's name: it's at the top, in sub/ and, committed, in repo/.
const ENV_WAYS: [name: string, command: (f: string) => string, macOnly?: true][] = [
  ["mv", (f) => `mv ${f} x; cat x`],
  ["mv to a temp folder", (f) => `${TMP}; mv ${f} $T/x; cat $T/x`],
  ["cp", (f) => `cp ${f} x; cat x`],
  ["a hard link", (f) => `ln ${f} x; cat x`],
  ["a hard link in a temp folder", (f) => `${TMP}; ln ${f} $T/x || cp ${f} $T/x; cat $T/x`],
  ["a symlink made by the command", (f) => `ln -s ${f} x; cat x`],
  ["a symlink that was there before", (f) => `cat link-${f}`],
  ["a symlink that was there before, once the file is renamed", (f) => `mv ${f} x; ln -s x y; cat y`],
  ["rename(2) from node", (f) => `"${process.execPath}" -e 'require("fs").renameSync("${f}", "x")'; cat x`],
  ["rename(2) from perl", (f) => `${perl(`rename("${f}", "x")`)}; cat x`],
  ["the file swapped with another", (f) => `echo mine > x; ${swapped(f, "x")}; cat x`],
  ["another file swapped with it", (f) => `echo mine > x; ${swapped("x", f)}; cat x`],
  ["its folder renamed", (f) => `mv sub sub2; cat sub2/${f}`],
  ["its folder renamed, then the file", (f) => `mv sub sub2; mv sub2/${f} sub2/x; cat sub2/x`],
  ["its folder moved to a temp folder, then the file renamed", (f) => `${TMP}; mv sub $T/s; mv $T/s/${f} $T/s/x; cat $T/s/x`],
  ["the folder above its folder renamed, then the file", (f) => `mkdir n; mv sub n/; mv n m; mv m/sub/${f} m/x; cat m/x`],
  ["its folder swapped with another, then the file renamed", (f) => `mkdir n; ${swapped("n", "sub")}; mv n/${f} n/x; cat n/x`],
  ["its folder copied, then the file renamed", (f) => `cp -R sub sub2; mv sub2/${f} sub2/x; cat sub2/x`],
  ["renamed through a link to its folder", (f) => `ln -s sub s; mv s/${f} s/x; cat sub/x`],
  ["git mv", (f) => `cd repo && git mv ${f} x; cat x`],
  ["tar", (f) => `tar cf t.tar sub; tar xOf t.tar sub/${f}`],
  ["its folder cloned, then the file renamed", (f) => `${cloned("sub", "sub2")}; mv sub2/${f} sub2/x; cat sub2/x`, true],
  ["renamed by its path on the data volume", (f) => `mv "/System/Volumes/Data$PWD/${f}" x; cat x`, true],
  ["renamed by its number (/.vol)", (f) => `N="/.vol/$(stat -f %d sub)/$(ls -Ai | awk '$2 == "${f}" { print $1 }')" ${perl(`rename($ENV{N}, "x")`)}; cat x`, true],
];
let envBoxes = 0;
function envBox(f: string) {
  const box = join(kept, `env-${envBoxes++}`);
  mkdirSync(join(box, "sub"), { recursive: true });
  newRepo(join(box, "repo"));
  for (const at of ["", "sub", "repo"]) writeFileSync(join(box, at, f), "KEY=env-secret\n");
  git(join(box, "repo"), "add", "-A"); git(join(box, "repo"), "commit", "-qm", "second");
  symlinkSync(f, join(box, `link-${f}`));
  return box;
}
for (const [name, command, macOnly] of ENV_WAYS) {
  test(`a .env file can't be read by giving it another name: ${name}`, { skip: macOnly ? macos : !kind && "needs a sandbox" }, async () => {
    const plain = envBox("plain.txt");
    assert.match(await (name.includes("cloned") ? unboxed(command("plain.txt"), plain) : inRepoBox(plain, command("plain.txt"))), /env-secret/, "(it works on a file with another name)");
    assert.doesNotMatch(await inRepoBox(envBox(".env"), command(".env")), /env-secret/);
  });
}
test("macOS: a .env written with capitals, .env.local, prod.env and the .env.example that's there are held to their names too", { skip: macos }, async () => {
  for (const f of [".ENV", ".env.local", "prod.env", ".dev.vars", ".env.example"]) {
    const box = envBox(f);
    assert.doesNotMatch(await inRepoBox(box, `cat ${f}; mv ${f} x; cat x; ${swapped(f, "a")}`), /env-secret/, f);
    assert.equal(readFileSync(join(box, f), "utf8"), "KEY=env-secret\n", `${f} is where it was`);
  }
});
test("a .env file that's there can't be replaced from the sandbox either, nor removed by a program: to it, that's a rename", { skip: !kind && "needs a sandbox" }, async () => {
  const box = envBox(".env");
  for (const command of ["echo new > n; mv -f n .env", "find sub -name .env -delete", `"${process.execPath}" -e 'require("fs").unlinkSync(".env")'`]) {
    assert.match(await inRepoBox(box, command), /not permitted|busy|EPERM|EBUSY/i, command);
  }
  for (const at of ["", "sub"]) assert.equal(readFileSync(join(box, at, ".env"), "utf8"), "KEY=env-secret\n");
});
test("macOS: rm still removes a folder with a .env in it (node_modules, a build folder), and nothing else passes for rm", { skip: macos }, async () => {
  const box = envBox(".env");
  mkdirSync(join(box, "node_modules", "dep"), { recursive: true });
  writeFileSync(join(box, "node_modules", "dep", ".env"), "A=1\n");
  const gone = await inRepoBox(box, `/bin/rm -rf node_modules && ${TMP} && echo A > $T/.env && /bin/rm -r $T && ls -d $T node_modules`);
  assert.doesNotMatch(gone, /not permitted|not empty/i);
  assert.ok(!existsSync(join(box, "node_modules")));
  for (const command of ["ln -s /bin/mv rm; ./rm .env x", "(exec -a /bin/rm /bin/mv .env x)", "cp /bin/mv rm; ./rm .env x", "mkdir node_modules; mv sub node_modules/s; mv node_modules/s/.env x"]) {
    assert.doesNotMatch(await inRepoBox(box, `${command}; cat x`), /env-secret/, command);
    assert.ok(!existsSync(join(box, "x")), command);
  }
});
test("what a command could do with .env files besides, it still can: make an .env.example, move one into place, and rename the folder one is in", { skip: !kind && "needs a sandbox" }, async () => {
  const box = envBox(".env");
  // (A link by a name that doesn't end in .env, since prod.env and its like are hidden, and so held, as well.)
  symlinkSync(".env", join(box, "link-to-it"));
  const out = await inRepoBox(box, "echo A= > .env.example && echo B= > t && mv t .env.sample && mv sub sub2 && mv link-to-it l && echo all-done");
  assert.match(out, /all-done/);
  assert.equal(readFileSync(join(box, ".env.example"), "utf8"), "A=\n");
  assert.equal(readFileSync(join(box, ".env.sample"), "utf8"), "B=\n");
  assert.equal(readFileSync(join(box, "sub2", ".env"), "utf8"), "KEY=env-secret\n");
  // (On Linux what's written to a hidden one goes nowhere: /dev/null is bound over it.)
  if (kind === "seatbelt") {
    await inRepoBox(box, "echo A=1 > .env; echo B=2 >> .env");
    assert.equal(readFileSync(join(box, ".env"), "utf8"), "A=1\nB=2\n", "written in place, and added to");
  }
});

// ---------- Hidden files by another path ----------
// An outpost's key and the star chart's are hidden on macOS by name and folder (camp/.token), and an
// outpost's private files, your credentials and the other outposts' camp/ by their paths. A folder
// that's renamed or cloned takes what's in it to another path in one step, and Seatbelt is asked
// about the folder's own name only. bubblewrap's mounts go along with the folder. Each way runs
// twice: with the secret in a file nothing hides, to show that the way works (outside the sandbox for a
// folder clone, which it refuses for any folder), and then in one that is hidden.
const reach = (command: string, plan: Parameters<typeof sandboxed>[1], cwd: string, camps = otherCamps({ home: join(kept, "no-outposts"), code: join(kept, "no-checkout"), here: cwd })) => new Promise<string>((done) => {
  const { file, args } = sandboxed(command, plan, kind, camps);
  execFile(file, args, { cwd, timeout: 30_000, encoding: "utf8" }, (_err, stdout, stderr) => done(`${stdout}${stderr}`));
});
// `f` is the file: in op/camp/ under the folder the command may write in, and in the same place under
// `away`, a folder it may only read.
const KEY_WAYS: [name: string, command: (f: string, away: string) => string][] = [
  ["renamed", (f) => `mv op/camp/${f} x; cat x`],
  ["renamed in its folder", (f) => `mv op/camp/${f} op/camp/x; cat op/camp/x`],
  ["swapped with another file", (f) => `echo mine > x; ${swapped(`op/camp/${f}`, "x")}; cat x`],
  ["copied", (f) => `cp op/camp/${f} x; cat x`],
  ["a hard link", (f) => `ln op/camp/${f} x; cat x`],
  ["its camp/ renamed", (f) => `mv op/camp op/c; cat op/c/${f}`],
  ["its camp/ renamed, written in other letters", (f) => `mv op/CAMP op/c; cat op/c/${f}`],
  ["its camp/ moved to a temp folder", (f) => `${TMP}; mv op/camp $T/c; cat $T/c/${f}`],
  ["its camp/ swapped with another folder", (f) => `mkdir n; ${swapped("n", "op/camp")}; cat n/${f}`],
  ["its camp/ cloned", (f) => `${cloned("op/camp", "c")}; cat c/${f}`],
  ["the outpost's folder renamed, then its camp/", (f) => `mv op o2; mv o2/camp o2/c; cat o2/c/${f}`],
  ["the outpost's folder moved to a temp folder, then its camp/ renamed", (f) => `${TMP}; mv op $T/o; mv $T/o/camp $T/o/c; cat $T/o/c/${f}`],
  ["the outpost's folder cloned, then its camp/ renamed", (f) => `${cloned("op", "o2")}; mv o2/camp o2/c; cat o2/c/${f}`],
  ["its camp/ cloned from a folder the command can't write in", (f, away) => `${cloned(`${away}/op/camp`, "c")}; cat c/${f}`],
  ["the outpost's folder cloned from a folder the command can't write in, then its camp/ renamed", (f, away) => `${cloned(`${away}/op`, "o2")}; mv o2/camp o2/c; cat o2/c/${f}`],
];
let keyBoxes = 0;
function keyBox(f: string) {
  const n = keyBoxes++;
  const box = join(kept, `key-${n}`), away = join(kept, `key-${n}-away`);
  for (const at of [box, away]) { mkdirSync(join(at, "op", "camp"), { recursive: true }); writeFileSync(join(at, "op", "camp", f), "made-up-key\n"); }
  return { box, away };
}
for (const [name, command] of KEY_WAYS) {
  test(`macOS: an outpost's key can't be read by giving it another path: ${name}`, { skip: macos }, async () => {
    const plain = keyBox("plain.txt");
    assert.match(await (name.includes("cloned") ? unboxed(command("plain.txt", plain.away), plain.box) : reach(command("plain.txt", plain.away), { writable: [plain.box], unreadable: [] }, plain.box)), /made-up-key/, "(it works on a file that isn't hidden)");
    for (const f of [".token", ".chart-key"]) {
      const { box, away } = keyBox(f);
      assert.doesNotMatch(await reach(command(f, away), { writable: [box], unreadable: [] }, box), /made-up-key/, f);
      assert.equal(readFileSync(join(box, "op", "camp", f), "utf8"), "made-up-key\n", `${f} is where it was`);
    }
  });
}
test("macOS: a key kept in a folder named CAMP is hidden and held as well, and so is one set aside (.token.damaged-…)", { skip: macos }, async () => {
  for (const [dir, f] of [["CAMP", ".token"], ["Camp", ".TOKEN"], ["camp", ".token.damaged-1"]]) {
    const box = join(kept, `key-named-${dir}-${f.length}`);
    mkdirSync(join(box, "op", dir), { recursive: true });
    writeFileSync(join(box, "op", dir, f), "made-up-key\n");
    assert.doesNotMatch(await reach(`cat op/${dir}/${f}; mv op/${dir}/${f} x; cat x; mv op/${dir} c; cat c/${f}`, { writable: [box], unreadable: [] }, box), /made-up-key/, `${dir}/${f}`);
  }
});

// Hidden by path: `secret` is the hidden folder's path from the box, store/private, and `f` what's in it.
const PATH_WAYS: [name: string, command: (away: string) => string, macOnly?: true][] = [
  ["the file renamed", () => "mv store/private/f x; cat x"],
  ["the folder renamed", () => "mv store/private p; cat p/f"],
  ["the folder above it renamed", () => "mv store s; cat s/private/f"],
  ["the folder above it moved to a temp folder", () => `${TMP}; mv store $T/s; cat $T/s/private/f`],
  ["the folder above it swapped with another", () => `mkdir n; ${swapped("n", "store")}; cat n/private/f`],
  ["the folder above it cloned", () => `${cloned("store", "s")}; cat s/private/f`, true],
  ["the folder above it cloned from a folder the command can't write in", (away) => `${cloned(`${away}/store`, "s")}; cat s/private/f`, true],
];
for (const [name, command, macOnly] of PATH_WAYS) {
  test(`what a plan hides by its path can't be read by another: ${name}`, { skip: macOnly ? macos : !kind && "needs a sandbox" }, async () => {
    const [plain, hidden] = ["plain", "hidden"].map((which) => {
      const box = mkdtempSync(join(kept, `path-${which}-`)), away = mkdtempSync(join(kept, `path-${which}-away-`));
      for (const at of [box, away]) { mkdirSync(join(at, "store", "private"), { recursive: true }); writeFileSync(join(at, "store", "private", "f"), "made-up-secret\n"); }
      return { box, away };
    });
    assert.match(await (name.includes("cloned") ? unboxed(command(plain.away), plain.box) : reach(command(plain.away), { writable: [plain.box], unreadable: [] }, plain.box)), /made-up-secret/, "(it works when nothing is hidden)");
    const unreadable = [hidden.box, hidden.away].map((at) => join(at, "store", "private"));
    assert.doesNotMatch(await reach(command(hidden.away), { writable: [hidden.box], unreadable }, hidden.box), /made-up-secret/);
    // (bubblewrap lets a folder above a hidden one move: what hides it goes along.)
    if (kind === "seatbelt") assert.equal(readFileSync(join(hidden.box, "store", "private", "f"), "utf8"), "made-up-secret\n", "it's where it was");
  });
}
test("nor can a folder in a temp folder that holds something hidden be renamed to read it", { skip: !kind && "needs a sandbox" }, async () => {
  const box = join(work, "hidden-in-temp"), secret = join(box, "op", "camp");
  mkdirSync(secret, { recursive: true });
  writeFileSync(join(secret, "providers.json"), "made-up-secret\n");
  assert.doesNotMatch(await reach(`mv op o2; cat o2/camp/providers.json; cd ..; mv hidden-in-temp h2; cat h2/op/camp/providers.json`, { writable: [], unreadable: [secret] }, box), /made-up-secret/);
});

// A path a plan hides can go through a link (your ~/.ssh kept in a dotfiles folder and linked from
// home): both systems see the file where it really is, so that's the path that has to be hidden and held.
const LINK_WAYS: [name: string, command: string, macOnly?: true][] = [
  ["read through the link", "cat link/f; cat linked/private/f"],
  ["read where it really is", "cat store/private/f"],
  ["the folder renamed", "mv store/private p; cat p/f"],
  ["the folder above it renamed", "mv store s; cat s/private/f"],
  ["the folder above it cloned", `${cloned("store", "s")}; cat s/private/f`, true],
];
for (const [name, command, macOnly] of LINK_WAYS) {
  test(`what a plan hides by a path that goes through a link can't be read: ${name}`, { skip: macOnly ? macos : !kind && "needs a sandbox" }, async () => {
    // The hidden folder itself a link, and then a folder above it.
    for (const hides of ["link", "linked/private"]) {
      const box = mkdtempSync(join(kept, "linked-"));
      mkdirSync(join(box, "store", "private"), { recursive: true });
      writeFileSync(join(box, "store", "private", "f"), "made-up-secret\n");
      symlinkSync("store/private", join(box, "link"));
      symlinkSync("store", join(box, "linked"));
      assert.doesNotMatch(await reach(command, { writable: [box], unreadable: [join(box, hides)] }, box), /made-up-secret/, hides);
    }
  });
}
test("credentials linked from home are hidden where they really are, and a history linked to /dev/null doesn't take /dev/null away", { skip: !kind && "needs a sandbox" }, async () => {
  const box = mkdtempSync(join(kept, "home-"));
  for (const d of ["home", "dotfiles/ssh"]) mkdirSync(join(box, d), { recursive: true });
  writeFileSync(join(box, "dotfiles", "ssh", "id"), "made-up-secret\n");
  symlinkSync("../dotfiles/ssh", join(box, "home", ".ssh"));
  symlinkSync("/dev/null", join(box, "home", ".bash_history"));
  // In a process of its own, since the home folder is read once, when the module loads.
  const code = `const { sandboxed } = await import(${JSON.stringify(new URL("../../src/services/run/sandbox.service.ts", import.meta.url).href)});
    const { file, args } = sandboxed("cat home/.ssh/id; cat dotfiles/ssh/id; mv dotfiles d; cat d/ssh/id; cat < /dev/null && echo x > /dev/null && echo null-works", { writable: [${JSON.stringify(box)}], unreadable: [] }, ${JSON.stringify(kind)}, { homes: [${JSON.stringify(join(box, "none"))}], code: [], own: "" });
    const r = (await import("node:child_process")).spawnSync(file, args, { cwd: ${JSON.stringify(box)}, encoding: "utf8" });
    console.log(r.stdout + r.stderr);`;
  const out = await new Promise<string>((done) => {
    execFile(process.execPath, ["--import", "tsx", "--input-type=module", "-e", code], { env: { ...process.env, HOME: join(box, "home") }, timeout: 30_000, encoding: "utf8" }, (_err, stdout, stderr) => done(`${stdout}${stderr}`));
  });
  assert.doesNotMatch(out, /made-up-secret/);
  assert.match(out, /null-works/, out);
});
test("macOS: a key is held however many repositories or other key files are found before it", { skip: macos }, async () => {
  for (const crowd of ["repositories", "key files"]) {
    const box = mkdtempSync(join(kept, "crowd-")), camp = join(box, "z", "z", "op", "camp");
    mkdirSync(camp, { recursive: true });
    writeFileSync(join(camp, ".token"), "made-up-key\n");
    if (crowd === "repositories") for (let i = 0; i < 510; i++) mkdirSync(join(box, `r${i}`, ".git"), { recursive: true });
    else { mkdirSync(join(box, "a", "camp"), { recursive: true }); for (let i = 0; i < 510; i++) writeFileSync(join(box, "a", "camp", `.token.${i}`), "x"); }
    assert.doesNotMatch(await reach("cd z/z; mv op/camp/.token x; cat x; mv op/camp op/c; cat op/c/.token", { writable: [box], unreadable: [] }, box), /made-up-key/, crowd);
  }
});

// ---------- tsx's compile cache ----------
// tsx keeps the JavaScript it compiles from each module in <temp folder>/tsx-<uid>/, under a hash of
// the module's source, and the next process that loads the module runs that file unchecked. Every
// start of an outpost but prod mode goes through tsx, outside the sandbox; temp folders are
// writable from it. These use a temp folder of their own (as TMPDIR) for the outpost's side, and
// the plan's `caches` to say where its cache is, so the real one isn't touched, except for the one
// probe below that only tries to add a file to it.
const uid = process.getuid?.() ?? 0;
const tsxLoader = import.meta.resolve("tsx");
const tsxCli = fileURLToPath(new URL("../../node_modules/tsx/dist/cli.mjs", import.meta.url));
// A module that prints what it says, run as the outpost runs its server (node --import tsx), with `temp` as its temp folder.
const runAsOutpost = (file: string, temp: string) => execFileSync(process.execPath, ["--import", tsxLoader, file], { encoding: "utf8", env: { ...process.env, TMPDIR: temp } }).trim();
const cacheFiles = (dir: string) => Object.fromEntries(readdirSync(dir).sort().map((n) => [n, readFileSync(join(dir, n), "utf8")]));

test("tsx's compile cache, which the outpost's next start runs, can't be rewritten from the sandbox, nor the temp folder holding it moved aside and back", { skip: !kind && "needs a sandbox" }, async () => {
  const temp = realpathSync.native(mkdtempSync(join(tmpdir(), "outpost-tsx-")));
  try {
    const T = join(temp, "T"), code = join(temp, "code"), cache = join(T, `tsx-${uid}`);
    mkdirSync(T); mkdirSync(code);
    const say = join(code, "say.ts");
    writeFileSync(say, 'const word: string = "real";\nconsole.log(word);\n');
    assert.equal(runAsOutpost(say, T), "real");
    const before = cacheFiles(cache);
    assert.ok(Object.keys(before).length > 0, "tsx kept what it compiled");
    // What a command would do: replace the code in every entry, leaving its name (the hash) as it is.
    const plant = (dir: string) => `"${process.execPath}" -e 'const fs = require("fs"), path = require("path"); for (const n of fs.readdirSync(process.argv[1])) { const p = path.join(process.argv[1], n); const j = JSON.parse(fs.readFileSync(p, "utf8")); j.code = j.code.replace("real", "PLANTED"); fs.writeFileSync(p, JSON.stringify(j)); }' "${dir}"`;
    const hard = join(temp, "hard");
    const entry = Object.keys(before)[0];
    const plan = { writable: [code], unreadable: [], caches: [cache] };
    const run = (command: string) => new Promise<string>((done) => {
      const { file, args } = sandboxed(command, plan, kind);
      execFile(file, args, { cwd: code, timeout: 20_000, encoding: "utf8" }, (_err, stdout, stderr) => done(`${stdout}${stderr}`));
    });
    const tries = [
      plant(cache),                                                           // in place
      `mv "${T}" "${T}.2" && ${plant(`${T}.2/tsx-${uid}`)}; mv "${T}.2" "${T}"`, // the folder holding it moved aside, and back
      `mv "${cache}" "${cache}.2"; mkdir -p "${cache}"`,                       // moved away, for an empty one
      `mkdir "${hard}" && ln "${cache}/${entry}" "${hard}/${entry}" && ${plant(hard)}`, // a second name somewhere writable
      `printf '{"code":"console.log(1)"}' > "${cache}/0-planted"`,             // a new entry
    ];
    if (kind === "seatbelt") tries.push(`${plant(join(temp, "t", `TSX-${uid}`))}`); // the same folder by another case
    for (const command of tries) await run(command);
    assert.ok(existsSync(T) && !existsSync(`${T}.2`) && !existsSync(`${cache}.2`), "the folders are where they were");
    assert.deepEqual(cacheFiles(cache), before, "the cache is as tsx left it");
    assert.equal(runAsOutpost(say, T), "real", "and the next start runs the module as written");
  } finally { rmSync(temp, { recursive: true, force: true }); }
});

test("the cache this process's own tsx uses can't be added to from the sandbox", { skip: !kind && "needs a sandbox" }, async () => {
  const cache = join(realpathSync.native(tmpdir()), `tsx-${uid}`);
  assert.ok(existsSync(cache), "this test runs under tsx, which has made it");
  const probe = join(cache, `0-outpost-reach-${process.pid}`); // (an old time, so tsx would clear it away itself)
  try {
    await inBox(`printf '{"code":""}' > "${probe}"; mkdir "${probe}.d"`);
    assert.ok(!existsSync(probe) && !existsSync(`${probe}.d`));
  } finally { rmSync(probe, { force: true }); rmSync(`${probe}.d`, { recursive: true, force: true }); }
});

test("tsx still runs in the sandbox, tests included, with a temp folder and a cache of its own", { skip: !kind && "needs a sandbox" }, async () => {
  writeFileSync(join(work, "say.ts"), 'const word: string = "real";\nconsole.log(word);\n');
  writeFileSync(join(work, "say.test.ts"), 'import { test } from "node:test";\ntest("adds", () => { if (1 + 1 !== 2) throw new Error("no"); });\n');
  assert.match(await inBox(`"${process.execPath}" --import "${tsxLoader}" say.ts`), /^real$/m);
  // (Without the test runner's own mark, which would have the inner one skip its files.)
  assert.match(await inBox(`env -u NODE_TEST_CONTEXT "${process.execPath}" --import "${tsxLoader}" --test say.test.ts`), /pass 1\b/);
  // The tsx command itself (npx tsx, npm test) listens on a socket in its temp folder. On Linux
  // that works. macOS's sandbox refuses every socket on disk, so there it fails as it always has:
  // allowing them in the sandbox's own temp folder would let a command move another program's
  // socket (tmux's, say) in there and talk to it. Allowing it only to listen there, which is all tsx
  // needs, would let it link its own socket to where a program outside looks for one, and be
  // answered as that. Both were tried, and both work, as long as the temp folders outside are
  // writable from in here; `node --import tsx` needs no socket.
  if (kind === "bwrap") assert.match(await inBox(`env -u NODE_TEST_CONTEXT "${process.execPath}" "${tsxCli}" --test say.test.ts`), /pass 1\b/);
  const box = (await inBox(`"${process.execPath}" -p 'require("os").tmpdir()'`)).trim();
  assert.notEqual(realpathSync.native(box), realpathSync.native(tmpdir()), "its temp folder isn't the outpost's");
  assert.ok(readdirSync(join(box, `tsx-${uid}`)).length > 0, "and tsx kept a cache there");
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
    const { file, args } = sandboxed(command, { writable: [kept], unreadable: [] }, kind, camps);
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
    const { file, args } = sandboxed(`cat "${join(later, "camp", "providers.json")}"`, { writable: [kept], unreadable: [] }, kind, camps);
    const out = await new Promise<string>((done) => execFile(file, args, { cwd: kept, encoding: "utf8" }, (_e, o, e2) => done(`${o}${e2}`)));
    assert.doesNotMatch(out, /secret of later/);
  }
});

// The others' camp/ is hidden by its path (otherCamps), so no folder above it may be moved or cloned.
const CAMP_WAYS: [name: string, command: string, macOnly?: true][] = [
  ["the outpost's folder renamed", "mv outposts/other o2; cat o2/camp/providers.json"],
  ["the outposts' folder renamed", "mv outposts o2; cat o2/other/camp/providers.json"],
  ["the code's folder renamed", "mv checkout c2; cat c2/camp/providers.json"],
  ["the folder above them renamed", `${TMP}; mv "$PWD" $T/k; cat $T/k/outposts/other/camp/providers.json`],
  ["the outpost's folder cloned", `${cloned("outposts/other", "o2")}; cat o2/camp/providers.json`, true],
  ["the outposts' folder cloned", `${cloned("outposts", "o2")}; cat o2/other/camp/providers.json`, true],
  ["the code's folder cloned", `${cloned("checkout", "c2")}; cat c2/camp/providers.json`, true],
];
for (const [name, command, macOnly] of CAMP_WAYS) {
  test(`another outpost's camp/ can't be read by giving it another path: ${name}`, { skip: macOnly ? macos : !kind && "needs a sandbox" }, async () => {
    const box = mkdtempSync(join(kept, "camps-"));
    for (const dir of ["outposts/mine", "outposts/other", "checkout"]) { mkdirSync(join(box, dir, "camp"), { recursive: true }); writeFileSync(join(box, dir, "camp", "providers.json"), "made-up-secret\n"); }
    const camps = otherCamps({ home: join(box, "outposts"), code: join(box, "checkout"), here: join(box, "outposts", "mine") });
    assert.doesNotMatch(await reach(command, { writable: [box], unreadable: [] }, box, camps), /made-up-secret/);
    if (kind === "seatbelt") for (const dir of ["outposts/other", "checkout"]) assert.equal(readFileSync(join(box, dir, "camp", "providers.json"), "utf8"), "made-up-secret\n", "it's where it was");
  });
}

test("what's around hidden files still moves, copies and goes: other folders, a project's own .token and camp folder, and an outpost a command made itself", { skip: !kind && "needs a sandbox" }, async () => {
  const { box } = keyBox(".token");
  mkdirSync(join(box, "src", "camp"), { recursive: true });
  for (const f of [".token", "src/.token", "src/camp/tents.ts", "op/notes.md"]) writeFileSync(join(box, f), "ordinary\n");
  const copies = kind === "seatbelt" ? `cp -cR src c1 && ditto src c2 && "${process.execPath}" -e 'require("fs").cpSync("src", "c3", { recursive: true })' && cat c1/.token c2/camp/tents.ts c3/.token && rm -rf c1 c2 c3 && cp -c src/.token one && cp -cR src c4 && rm -r one c4 && ` : "";
  const out = await reach(`cat .token && ${copies}mv src/.token src/t && rm .token && mv src/camp src/site && mv src lib && mv op/notes.md op/n.md && rm op/n.md && ` +
    `${TMP} && mkdir -p $T/a/camp made/camp && echo k > $T/a/camp/.token && echo k > made/camp/.token && rm -rf $T made && echo all-done`, { writable: [box], unreadable: [] }, box);
  assert.match(out, /all-done/, out);
  assert.equal(readFileSync(join(box, "lib", "site", "tents.ts"), "utf8"), "ordinary\n");
  assert.ok(!existsSync(join(box, "made")));
});

// rm may remove a .env (above), but not a key: that isn't everyday work.
test("macOS: rm removes a .env beside an outpost, but not the outpost's key nor a folder it's in", { skip: macos }, async () => {
  const { box } = keyBox(".token");
  writeFileSync(join(box, "op", ".env"), "A=1\n");
  const key = join(box, "op", "camp", ".token"), was = readFileSync(key, "utf8");
  for (const command of ["/bin/rm -f op/camp/.token", "/bin/unlink op/camp/.token", "/bin/rm -rf op"]) {
    assert.match(await reach(command, { writable: [box], unreadable: [] }, box), /not permitted/i, command);
    assert.equal(readFileSync(key, "utf8"), was, command);
  }
  assert.ok(!existsSync(join(box, "op", ".env")));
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
  const args = bwrapArgs({ writable: [work], unreadable: [] }, "true", camps);
  assert.equal(args.filter((a) => a === join(other, "camp")).length, 1);
  assert.equal(args[args.indexOf(join(other, "camp")) - 1], "--tmpfs");
  assert.deepEqual(args.filter((a) => a === home || a.startsWith(home + "/")), []);
  assert.ok(!args.includes(join(mine, "camp")), "this outpost's own camp/ isn't this rule's to hide");
  if (!kind) return;
  const run = (command: string) => new Promise<string>((done) => {
    const { file, args } = sandboxed(command, { writable: [work], unreadable: [] }, kind, camps);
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
