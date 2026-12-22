// Which branch a run works on (atwork.service.ts): a linked folder switched under a run gets
// nothing more from it, whichever way the work reaches the folder, and is worked in again once
// it's back. What the crew's own commands switch is the run's.
import { test, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join, relative } from "node:path";
import { enterSandbox } from "../../../tests/helpers/sandbox.ts";

enterSandbox("atwork");
const base = realpathSync.native(mkdtempSync(join(tmpdir(), "outpost-atwork-")));
after(() => rmSync(base, { recursive: true, force: true }));
const gitIn = (dir: string) => (...args: string[]) => execFileSync("git", args, { cwd: dir, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
function newRepo(name: string, ...init: string[]) {
  const dir = join(base, name), git = gitIn(dir);
  mkdirSync(dir, { recursive: true });
  git("init", "-q", "-b", "main", ...init);
  git("config", "user.email", "test@example.com");
  git("config", "user.name", "Test");
  writeFileSync(join(dir, "app.txt"), "v1\n");
  git("add", "-A");
  git("commit", "-qm", "first");
  git("branch", "other");
  return { dir, git };
}

const A = await import("./atwork.service.ts");
const { withExpedition, withQuest } = await import("./context.service.ts");
const { onEvent } = await import("./events.service.ts");
const { addLink } = await import("../projects/links.service.ts");
const { claiming } = await import("../projects/folderclaims.service.ts");
const { bashFor, writeFileFor, rl } = await import("../../tools/tools.tool.ts");
const { setAsker } = await import("./ask.service.ts");
const { setShellSandbox } = await import("../outposts/settings.service.ts");
const repos = await import("../projects/repos.service.ts");
rl.close();
setShellSandbox(false);
let onCard: () => void = () => {};
setAsker(async () => { onCard(); return "y"; });
const notices: string[] = [];
onEvent((e: any) => { if (e.type === "notice") notices.push(e.text); });
beforeEach(() => { notices.length = 0; onCard = () => {}; });

const app = newRepo("app"), app2 = newRepo("app-2");
const link = addLink(app.dir, "write"), link2 = addLink(app2.dir, "write");
const L = `links/${link.name}`;
const bash = (command: string, cwd?: string) => Promise.resolve(claiming(bashFor("artificer"), "artificer").run!({ command, ...(cwd ? { cwd } : {}) })).then(String);
const write = (path: string, content: string) => Promise.resolve(claiming(writeFileFor("artificer"), "artificer").run!({ path, content })).then(String);
const back = (r = app) => { r.git("reset", "-q", "--hard"); r.git("clean", "-qfd"); r.git("switch", "-q", "main"); };
const count = (r: typeof app, branch: string) => Number(r.git("rev-list", "--count", branch));
const REFUSED = /^Not done: .*was on main when this work started there, and it's on other now/;

test("the branch of a folder: a checkout, a folder in it, a worktree, no branch, and one that can't be read", (t) => {
  const r = newRepo("read"), key = join(r.dir, ".git");
  assert.deepEqual(A.repoAt(r.dir), { key, branch: "main" });
  mkdirSync(join(r.dir, "src/deep"), { recursive: true });
  assert.deepEqual(A.repoAt(join(r.dir, "src/deep")), { key, branch: "main" });
  symlinkSync(r.dir, join(base, "by-another-name"));
  assert.equal(A.repoAt(join(base, "by-another-name"))!.key, key, "one checkout, whichever way it's reached");
  r.git("worktree", "add", "-q", join(base, "read-wt"), "-b", "feature/x");
  const wt = A.repoAt(join(base, "read-wt"))!;
  assert.equal(wt.branch, "feature/x");
  assert.notEqual(wt.key, key, "a worktree is on a branch of its own");
  r.git("checkout", "-q", "--detach");
  assert.equal(A.repoAt(r.dir)!.branch, "");
  assert.equal(A.repoAt(base), null);
  mkdirSync(join(r.dir, "src/.git")); // no repository, and git looks past it
  assert.equal(A.repoAt(join(r.dir, "src/deep"))!.key, key);
  writeFileSync(join(key, "HEAD"), "");
  assert.equal(A.repoAt(r.dir)!.branch, null, "a HEAD that says nothing isn't a branch");
  if (process.getuid?.() !== 0) {
    chmodSync(join(key, "HEAD"), 0);
    assert.equal(A.repoAt(r.dir)!.branch, null);
  }
});

test("a repository that keeps its branches in a table is read through git", (t) => {
  let r;
  try { r = newRepo("table", "--ref-format=reftable"); } catch { return t.skip("this git has no reftable"); }
  assert.equal(A.repoAt(r.dir)!.branch, "main");
  r.git("switch", "-q", "other");
  assert.equal(A.repoAt(r.dir)!.branch, "other");
  r.git("checkout", "-q", "--detach");
  assert.equal(A.repoAt(r.dir)!.branch, "");
});

test("the folders a command works in: where it runs, and those it names", () => {
  const camp = process.cwd(), of = (command: string, dir = camp) => A.placesOf(command, dir).map((p) => p.shown);
  assert.deepEqual(of("ls"), []);
  assert.deepEqual([...new Set(of("git commit -m x", app.dir))], [L]);
  assert.deepEqual(of(`git -C ${L} commit -m x`), [L]);
  assert.deepEqual(of(`cd ./${L} && git commit`), [L]);
  assert.deepEqual(of(`cd "${app.dir}"; git commit`), [L]);
  assert.deepEqual(of(`cd ${L}/src && make`), [L]);
  assert.deepEqual(of(`git --work-tree=${app.dir} add .`), [L]);
  assert.deepEqual(of(`cd links/${link2.name} && make`), [`links/${link2.name}`], "app-2 isn't app");
  assert.deepEqual(of(`cp ${L}/a links/${link2.name}/a`).sort(), [L, `links/${link2.name}`].sort());
  const was = process.env.HOME;
  process.env.HOME = base;
  try {
    mkdirSync(join(base, "at-home"));
    const home = addLink(join(base, "at-home"), "write"), rest = relative(homedir(), home.path);
    assert.deepEqual(of(`cd ~/${rest} && ls`), [`links/${home.name}`]);
    assert.deepEqual(of(`cd "$HOME/${rest}" && ls`), [`links/${home.name}`]);
  } finally { process.env.HOME = was; }
});

test("which commands may leave a folder on another branch", () => {
  for (const c of ["git switch x", "git checkout -b x", "git -C links/app checkout x", "gh pr checkout 4", "git pull", "git add . && git rebase main",
    "sh -c 'git switch x'", "sudo -E git --no-pager checkout x", "for b in x y; do git switch $b; done", "git switch 'x"]) assert.ok(A.movesBranch(c), c);
  for (const c of ["git commit -m x", "git commit -m 'switch to the new pull'", "echo git checkout x", "git log --grep=rebase", "git add -A", "npm test", "make checkout", "git push"]) assert.ok(!A.movesBranch(c), c);
});

test("a folder switched under a run gets no commit and no edit from it, and is worked in again once it's back", async () => {
  await withExpedition({ id: "moved-1" }, async () => {
    assert.doesNotMatch(await bash("echo one > one.txt && git add one.txt && git commit -qm one", L), /Not done/);
    app.git("switch", "-q", "other"); // you, in your terminal
    const was = count(app, "other");
    assert.match(await bash("echo two > two.txt && git add two.txt && git commit -qm two", L), REFUSED);
    assert.match(await bash(`cd ${L} && git commit -q --allow-empty -m two`), REFUSED, "from the outpost's own folder too");
    assert.match(await bash(`git -C ${app.dir} commit -q --allow-empty -m two`), REFUSED);
    await assert.rejects(write(`${L}/three.txt`, "x\n"), (e: Error) => REFUSED.test(e.message));
    await withQuest("q1", async () => assert.match(await bash("touch four.txt", L), REFUSED), false);
    assert.equal(count(app, "other"), was, "nothing landed on the other branch");
    assert.ok(!["two.txt", "three.txt", "four.txt"].some((f) => existsSync(join(app.dir, f))));
    assert.match(await bash("git log --oneline", L), /first/, "looking goes on");
    assert.doesNotMatch(await bash("git commit -q --allow-empty -m elsewhere", `links/${link2.name}`), /Not done/, "and so does work elsewhere");
    assert.deepEqual(notices.filter((n) => /until it's switched back/.test(n)).length, 1, "you're told once");
    assert.match(notices.join("\n"), /^links\//m, "the folder is written as it's named");
    app.git("switch", "-q", "main");
    assert.doesNotMatch(await bash("echo two > two.txt && git add two.txt && git commit -qm two", L), /Not done/);
  });
  assert.equal(app.git("log", "-1", "--format=%s", "main"), "two");
  back();
});

test("a switch made while an approval card was open is seen when it's answered", async () => {
  await withExpedition({ id: "moved-card" }, async () => {
    const was = count(app, "other");
    let asked = 0;
    onCard = () => { asked++; app.git("switch", "-q", "other"); };
    assert.match(await bash("git commit -q --allow-empty -m carded", L), REFUSED);
    assert.equal(asked, 1);
    assert.equal(count(app, "other"), was);
  });
  back();
});

test("a branch that changed while the crew's own command ran is the run's, whatever the command says; one changed between commands isn't", async () => {
  await withExpedition({ id: "own-switch" }, async () => {
    assert.doesNotMatch(await bash("git switch -q -c mine", L), /Not done/);
    assert.doesNotMatch(await bash("git commit -q --allow-empty -m mine", L), /Not done/);
    assert.equal(app.git("log", "-1", "--format=%s", "mine"), "mine");
    app.git("switch", "-q", "main");
    assert.match(await bash("git commit -q --allow-empty -m wrong", L), /was on mine when .* it's on main now/);
  });
  back();
  // A script, and an alias: nothing in the command says that it switches.
  const script = join(base, "newbranch.sh");
  writeFileSync(script, "git switch -q -c \"$1\"\n");
  app.git("config", "alias.hop", "switch -q -c");
  for (const [name, command] of [["by-script", `sh ${script} by-script`], ["by-alias", "git hop by-alias"]]) {
    notices.length = 0;
    await withExpedition({ id: name }, async () => {
      assert.doesNotMatch(await bash(command, L), /Not done/);
      assert.doesNotMatch(await bash(`git commit -q --allow-empty -m ${name}`, L), /Not done/);
    });
    assert.equal(app.git("log", "-1", "--format=%s", name), name);
    assert.deepEqual(notices, [`Links/${link.name} went from main to ${name} while a command of this work was running there. What this work commits there from now on is on ${name}.`].map((n) => n.replace(/^L/, notices[0]?.[0] ?? "L")));
    back();
  }
  app.git("config", "--unset", "alias.hop");
});

test("a branch that changed during an edit, or while another conversation's command was at work there too, isn't the run's", async () => {
  await withExpedition({ id: "edit" }, async () => {
    await A.atWorkIn([{ dir: app.dir, shown: L }], null, async () => { app.git("switch", "-q", "other"); });
    assert.match(await bash("git commit -q --allow-empty -m wrong", L), REFUSED);
  });
  back();
  const started = join(base, "both"), moved = join(base, "both-moved"), was = count(app, "other");
  let done = () => {};
  const over = new Promise<void>((r) => { done = r; });
  const first = withExpedition({ id: "both-1" }, async () => {
    await bash(`touch ${started}; until [ -e ${moved} ]; do sleep 0.05; done`, L);
    assert.match(await bash("git commit -q --allow-empty -m wrong", L), REFUSED);
    done();
  });
  await withExpedition({ id: "both-2" }, async () => {
    while (!existsSync(started)) await new Promise((r) => setTimeout(r, 20));
    assert.doesNotMatch(await bash("git switch -q other", L), /Not done/);
    writeFileSync(moved, "");
    await over;
  });
  await first;
  assert.equal(count(app, "other"), was);
  back();
});

test("a switch asked for from the page: asked first while a run works there, refused while something changes it, and the run stops there", async () => {
  await withExpedition({ id: "page-1" }, async () => {
    await assert.rejects(repos.switchBranch(link.name, "other", false), (e: any) => e.status === 409 && /nothing more is changed or committed there/.test(e.message));
    assert.equal(app.git("branch", "--show-current"), "main");
    const file = join(base, "busy"), going = bash(`touch ${file}; sleep 0.6`, L);
    while (!existsSync(file)) await new Promise((r) => setTimeout(r, 20));
    await assert.rejects(repos.switchBranch(link.name, "other", false, true), (e: any) => e.status === 423 && /being changed right now/.test(e.message));
    await going;
    assert.equal(await repos.switchBranch(link.name, "other", false, true), "other");
    assert.match(await bash("git commit -q --allow-empty -m wrong", L), REFUSED);
    assert.equal(await repos.switchBranch(link.name, "other", false), "other", "already on it: nothing to ask");
  });
  // Nobody works there now: no question.
  assert.equal(await repos.switchBranch(link.name, "main", false), "main");
  // A run kept to other folders isn't in the way either.
  await withExpedition({ id: "page-2", scope: [link2.name] }, async () => { assert.equal(await repos.switchBranch(link.name, "other", false), "other"); });
  back();
});

test("another conversation's run that switches the folder stops the first one's work there, not its own", async () => {
  let go = () => {}, done = () => {};
  const switched = new Promise<void>((r) => { go = r; }), over = new Promise<void>((r) => { done = r; });
  const first = withExpedition({ id: "conv-1" }, async () => {
    assert.doesNotMatch(await bash("git commit -q --allow-empty -m first", L), /Not done/);
    await switched;
    assert.match(await bash("git commit -q --allow-empty -m wrong", L), REFUSED);
    done();
  });
  await withExpedition({ id: "conv-2" }, async () => {
    while (app.git("log", "-1", "--format=%s", "main") !== "first") await new Promise((r) => setTimeout(r, 20));
    assert.doesNotMatch(await bash("git switch -q other", L), /Not done/);
    go();
    await over;
    assert.doesNotMatch(await bash("git commit -q --allow-empty -m second", L), /Not done/);
  });
  await first;
  assert.equal(app.git("log", "-1", "--format=%s", "other"), "second");
  back();
});

test("a worktree a run works in isn't removed, and the refusal says which; once the run is over, it is", async () => {
  const ws = await repos.prepareWorkspaces({ [link.name]: { mode: "new", branch: "in-use" } }, "t", "inuse000");
  const w = ws[link.name];
  await withExpedition({ id: "wt-1", workspaces: ws }, async () => {
    await assert.rejects(repos.removeWorkspace(w), (e: any) => e.status === 409 && /can't be removed: .*Stop it, or wait/.test(e.message));
    assert.ok(existsSync(join(w.path, "app.txt")));
    assert.equal(await repos.switchBranch(link.name, "other", false), "other", "it works in its worktree, so the checkout is yours to switch");
  });
  // One that isn't its own, but that a command of the run's works in.
  await withExpedition({ id: "wt-2" }, async () => {
    A.comeTo(w.path);
    await assert.rejects(repos.removeWorkspace(w), /can't be removed/);
  });
  await withExpedition({ id: "wt-3", side: true, workspaces: ws }, async () => { assert.equal(A.runsIn(w.path).length, 0, "a side question only reads"); });
  await repos.removeWorkspace(w);
  assert.ok(!existsSync(w.path));
  back();
});

test("a folder whose branch can't be read is left alone", async () => {
  await withExpedition({ id: "unread" }, async () => {
    const head = join(app.dir, ".git/HEAD"), was = readFileSync(head, "utf8");
    writeFileSync(head, "???\n");
    try { assert.match(await bash("touch x.txt", L), /^Not done: which branch .* couldn't be read/); }
    finally { writeFileSync(head, was); }
    assert.ok(!existsSync(join(app.dir, "x.txt")));
  });
});
