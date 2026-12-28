// Working in linked repositories: shell commands run there, an expedition can have its own
// worktree and branch that the file tools follow, the project's own instructions reach the
// prompt, your checks run after changes, the sandbox holds, and a cut-off run can be resumed.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { enterSandbox } from "../helpers/sandbox.ts";

enterSandbox("workspaces");
// A project of its own, outside the camp, to link.
const repo = realpathSync.native(mkdtempSync(join(tmpdir(), "outpost-repo-")));
const git = (cwd: string, ...args: string[]) => execFileSync("git", args, { cwd, encoding: "utf8" }).trim();
git(repo, "init", "-q", "-b", "main");
git(repo, "config", "user.email", "test@example.com");
git(repo, "config", "user.name", "Test");
writeFileSync(join(repo, "app.txt"), "v1\n");
writeFileSync(join(repo, "AGENTS.md"), "Use tabs, never spaces. Run `make check` before finishing.\n");
writeFileSync(join(repo, "CLAUDE.md"), "@AGENTS.md\n");
git(repo, "add", "-A");
git(repo, "commit", "-qm", "first");

const { addLink, linksBlock, worktreeBlock, projectInstructions, setLinkVerify, setLinkSetup, findLink } = await import("../../src/services/projects/links.service.ts");
const { setUpWorkspaces } = await import("../../src/services/projects/setup.service.ts");
const { changedFiles, checkpointDiff, sealSnapshots, undoCheckpoint } = await import("../../src/services/run/checkpoints.service.ts");
const { withExpedition, withQuest, newSteering, steer } = await import("../../src/services/run/context.service.ts");
const { bashFor, readFileFor, writeFileFor, sandboxPlanFor, runShell, shellDir, shellStartDir, rl } = await import("../../src/tools/tools.tool.ts");
const { wrapUpNote } = await import("../../src/utils/run-notes.ts");
const { editFileFor } = await import("../../src/tools/codetools.tool.ts");
const repos = await import("../../src/services/projects/repos.service.ts");
const { runChecks } = await import("../../src/services/projects/verify.service.ts");
const { sandboxAvailable } = await import("../../src/services/run/sandbox.service.ts");
const { setShellSandbox, setShellLists, approvalLevel, setApprovalLevel } = await import("../../src/services/outposts/settings.service.ts");
const { setAsker } = await import("../../src/services/run/ask.service.ts");
const { recordTurn, threadFor } = await import("../../src/stores/threads.store.ts");
const { saveToFeed } = await import("../../src/stores/feed.store.ts");
after(() => rl.close());

const link = addLink(repo, "write");
const L = `links/${link.name}`;
const asked: string[] = [];
setAsker(async (q) => { asked.push(q.body); return "n"; });

test("shell commands run inside a linked repo, and read-only git there doesn't ask", async () => {
  const bash = bashFor("artificer").run!;
  assert.match(String(await bash({ command: "git log --oneline", cwd: L })), /first/);
  assert.equal(String(await bash({ command: "ls", cwd: L })).split("\n").sort().join(","), "AGENTS.md,CLAUDE.md,app.txt");
  assert.equal(asked.length, 0, "neither asked");
  assert.match(String(await bash({ command: "touch made.txt", cwd: L })), /declined/);
  assert.match(asked[0], new RegExp(`touch made\\.txt\\n\\(in ${L}\\)`), "the approval says where it would run");
  assert.throws(() => shellDir("/etc"), /outside the outpost's folder/);
});

test("an expedition can work in its own worktree and branch; file tools and the shell follow it", async () => {
  const ws = await repos.prepareWorkspaces({ [link.name]: { mode: "new" } }, "Fix the login button!", "abcd1234");
  const w = ws[link.name];
  assert.match(w.branch, /^camp\/fix-the-login-button-abcd$/);
  assert.ok(w.created && existsSync(join(w.path, "app.txt")));
  await withExpedition({ id: "exp-wt", workspaces: ws }, async () => {
    assert.equal(await readFileFor("artificer").run!({ path: `${L}/app.txt` }), "v1\n");
    await editFileFor("artificer").run!({ path: `${L}/app.txt`, old_string: "v1", new_string: "v2" });
    await writeFileFor("artificer").run!({ path: `${L}/new.txt`, content: "x\n" });
    assert.match(String(await bashFor("artificer").run!({ command: "git status --short", cwd: L })), /M app\.txt[\s\S]*\?\? new\.txt/);
    assert.match(worktreeBlock(), /a new git worktree on branch camp\/fix-the-login-button-abcd/);
    assert.doesNotMatch(linksBlock(), /worktree|camp\/fix/, "the folder list is the same whatever branch a task is on");
  });
  assert.equal(readFileSync(join(repo, "app.txt"), "utf8"), "v1\n", "the linked checkout is untouched");
  assert.equal(readFileSync(join(w.path, "app.txt"), "utf8"), "v2\n");
  assert.equal(await readFileFor("artificer").run!({ path: `${L}/app.txt` }), "v1\n", "outside that expedition, the link is the checkout again");

  let st = await repos.workspaceStatus(w);
  assert.deepEqual([st.changed, st.commits], [2, 0]);
  assert.match(await repos.commitWorkspace(w, "Fix the login button"), /Fix the login button$/);
  st = await repos.workspaceStatus(w);
  assert.deepEqual([st.changed, st.commits], [0, 1]);

  const listed = (await repos.linkedRepos())[0];
  assert.equal(listed.branch, "main");
  assert.deepEqual(listed.worktrees.map((x) => x.branch), [w.branch], "it's now one you can pick again");
  const again = await repos.prepareWorkspaces({ [link.name]: { mode: "existing", path: w.path } }, "more", "ffff0000");
  assert.equal(again[link.name].path, w.path);
  await assert.rejects(() => repos.prepareWorkspaces({ [link.name]: { mode: "existing", path: homedir() } }, "x", "1"), /isn't a worktree/);
  await assert.rejects(() => repos.commitWorkspace({ link: link.name, path: tmpdir() }, "x"), /isn't a worktree/);
  await repos.removeWorkspace(w);
  assert.ok(!existsSync(w.path));
  assert.match(git(repo, "branch", "--list", w.branch), /camp\/fix-the-login-button-abcd/, "the branch is kept");
});

test("a worktree with files git ignores isn't removed, and they're named; with only a build's, it is", async () => {
  const w = (await repos.prepareWorkspaces({ [link.name]: { mode: "new" } }, "Ignored files", "abcd0002"))[link.name];
  writeFileSync(join(w.path, ".gitignore"), ".env.local\nnode_modules/\n");
  git(w.path, "add", "-A"); git(w.path, "commit", "-qm", "ignore");
  mkdirSync(join(w.path, "node_modules"));
  writeFileSync(join(w.path, "node_modules/x.js"), "x\n");
  writeFileSync(join(w.path, ".env.local"), "K=1\n");
  await assert.rejects(() => repos.removeWorkspace(w), /holds files git doesn't keep, which would be deleted with it: \.env\.local\. Move or delete them/);
  assert.equal(readFileSync(join(w.path, ".env.local"), "utf8"), "K=1\n");
  rmSync(join(w.path, ".env.local"));
  await repos.removeWorkspace(w);
  assert.ok(!existsSync(w.path));
});

test("a worktree can commit only the files picked, taken literally; the rest stay as they were", async () => {
  const ws = await repos.prepareWorkspaces({ [link.name]: { mode: "new" } }, "Pick some files", "beef0001");
  const w = ws[link.name];
  writeFileSync(join(w.path, "app.txt"), "v3\n");
  writeFileSync(join(w.path, "[id].txt"), "picked\n");
  writeFileSync(join(w.path, "i.txt"), "not picked, though [id] as a pattern would match it\n");
  mkdirSync(join(w.path, "fresh"));
  writeFileSync(join(w.path, "fresh", "one.txt"), "1\n");
  rmSync(join(w.path, "AGENTS.md"));
  assert.match(await repos.commitWorkspace(w, "Some of it", ["[id].txt", "fresh/", "AGENTS.md"]), /Some of it$/);
  assert.deepEqual(git(w.path, "show", "--name-status", "--format=", "HEAD").split("\n").sort(), ["A\t[id].txt", "A\tfresh/one.txt", "D\tAGENTS.md"]);
  assert.deepEqual(git(w.path, "status", "--porcelain").split("\n").map((l) => l.trim()).sort(), ["?? i.txt", "M app.txt"], "what wasn't picked is still uncommitted");
  for (const bad of ["../outside.txt", "/etc/hosts", "a/../../b"]) await assert.rejects(() => repos.commitWorkspace(w, "x", [bad]), /inside the worktree/);
  await repos.removeWorkspace(w).catch(() => {});
});

test("a project's own AGENTS.md reaches every prompt, once", () => {
  const text = projectInstructions();
  assert.match(text, new RegExp(`### ${L}/AGENTS\\.md\\nUse tabs, never spaces`));
  assert.equal(text.split("Use tabs").length, 2, "CLAUDE.md that only points at AGENTS.md isn't loaded again");
  assert.match(text, /don't change who you are/);
});

test("your checks run by themselves after a quest changes files in that folder", async () => {
  setLinkVerify(link.name, ["test -f app.txt", "grep -q NEVER app.txt"]);
  const out = await withExpedition({ id: "exp-checks" }, () => withQuest("q-checks", async () => {
    assert.equal(await runChecks("q-checks", { who: "Artificer", emoji: "🔨" }), "", "nothing changed there yet: nothing runs");
    await writeFileFor("artificer").run!({ path: `${L}/app.txt`, content: "v3\n" });
    return runChecks("q-checks", { who: "Artificer", emoji: "🔨" });
  }));
  assert.match(out, new RegExp(`Automatic checks in ${L}`));
  assert.match(out, /✓ test -f app\.txt/);
  assert.match(out, /✗ grep -q NEVER app\.txt\n  Exit code 1/);
  setLinkVerify(link.name, []);
  git(repo, "checkout", "-q", "app.txt");
});

test("with nobody here a new worktree's setup runs in the sandbox, and not at all on a machine with none", async () => {
  // (Outside the worktree and the temp folders, as the sandbox probe below has it. Only ever written if the sandbox fails.)
  const outside = join(homedir(), `.outpost-setup-probe-${process.pid}`);
  const inTemp = join(realpathSync.native(mkdtempSync(join(tmpdir(), "outpost-setup-out-"))), "reached.txt");
  setLinkSetup(link.name, ["echo installed > .setup-ran", `echo out > ${outside}`, "echo never > .after-fail"]);
  const who = { who: "Artificer", emoji: "🔨" };
  const notices: string[] = [];
  const { onEvent } = await import("../../src/services/run/events.service.ts");
  const off = onEvent((e) => { if (e.type === "notice") notices.push(e.text); });
  try {
    // No sandbox: nothing runs, in an unattended run or outside any run (where nothing says who is there).
    for (const [id, unattended] of [["5e7b0x01", true], ["5e7b0x02", undefined]] as const) {
      const ws = await repos.prepareWorkspaces({ [link.name]: { mode: "new" } }, "Set it up unwatched", id);
      const note = unattended ? await withExpedition({ id: `exp-${id}`, unattended: true, workspaces: ws } as any, () => setUpWorkspaces(ws, who, { sandbox: false })) : await setUpWorkspaces(ws, who, { sandbox: false });
      assert.match(note, /wasn't run\. Nobody is watching this run, so the setup of a new worktree runs only inside the sandbox, and this machine has none\. The sandbox needs /);
      assert.match(note, /⊘ echo installed > \.setup-ran/);
      assert.ok(!existsSync(join(ws[link.name].path, ".setup-ran")));
      assert.ok(ws[link.name].ready, "once, whatever happened");
    }
    assert.match(notices.join("\n"), /^⊘ setup: echo installed > \.setup-ran \(not run: nobody is watching this run/m);
    // With one: the worktree is written, what's outside it isn't, and the crew is told the sandbox may be why.
    if (sandboxAvailable()) {
      const ws = await repos.prepareWorkspaces({ [link.name]: { mode: "new" } }, "Set it up in the sandbox", "5e7b0x03");
      const note = await withExpedition({ id: "exp-5e7b0x03", unattended: true, workspaces: ws } as any, () => setUpWorkspaces(ws, who));
      assert.equal(readFileSync(join(ws[link.name].path, ".setup-ran"), "utf8"), "installed\n");
      assert.ok(!existsSync(outside), "it wrote outside the worktree");
      assert.ok(!existsSync(join(ws[link.name].path, ".after-fail")));
      assert.match(note, /✓ echo installed[\s\S]*✗ echo out > .*\n\(This run is unattended, so the setup ran in the sandbox/);
    }
    // With you here it runs as it always did: outside the sandbox.
    setLinkSetup(link.name, ["echo installed > .setup-ran", `echo out > ${inTemp}`, "echo more > .after"]);
    const ws = await repos.prepareWorkspaces({ [link.name]: { mode: "new" } }, "Set it up watched", "5e7b0x04");
    const note = await withExpedition({ id: "exp-5e7b0x04", workspaces: ws }, () => setUpWorkspaces(ws, who, { sandbox: false }));
    assert.ok(existsSync(inTemp) && existsSync(join(ws[link.name].path, ".after")));
    assert.doesNotMatch(note, /sandbox/);
  } finally { off(); setLinkSetup(link.name, []); rmSync(outside, { force: true }); }
});

test("a new worktree gets the folder's setup once, before work starts; your checkout and picked worktrees never do", async () => {
  setLinkSetup(link.name, ["echo installed > .setup-ran", "  ", "false", "echo never > .after-fail"]);
  assert.deepEqual(findLink(link.name)!.setup, ["echo installed > .setup-ran", "false", "echo never > .after-fail"], "blank lines are dropped");
  const ws = await repos.prepareWorkspaces({ [link.name]: { mode: "new" } }, "Set it up", "5e7up000");
  const w = ws[link.name];
  const note = await withExpedition({ id: "exp-setup", workspaces: ws }, () => setUpWorkspaces(ws, { who: "Artificer", emoji: "🔨" }));
  assert.equal(readFileSync(join(w.path, ".setup-ran"), "utf8"), "installed\n", "it ran in the new worktree");
  assert.ok(!existsSync(join(w.path, ".after-fail")), "a failing command stops the rest");
  assert.match(note, /✓ echo installed[\s\S]*✗ false/);
  assert.ok(w.ready, "marked as set up");
  assert.match(withExpeditionSync(ws), /ran this folder's setup/);

  rmSync(join(w.path, ".setup-ran"));
  assert.equal(await setUpWorkspaces(ws, { who: "Artificer", emoji: "🔨" }), "", "a follow-up in the same worktree doesn't run it again");
  assert.ok(!existsSync(join(w.path, ".setup-ran")));

  const picked = await repos.prepareWorkspaces({ [link.name]: { mode: "existing", path: w.path } }, "more", "5e7up001");
  assert.equal(await setUpWorkspaces(picked, { who: "Artificer", emoji: "🔨" }), "", "a worktree you picked isn't set up by the camp");
  assert.ok(!existsSync(join(repo, ".setup-ran")), "nor is the linked checkout");
  setLinkSetup(link.name, []);
  assert.equal(findLink(link.name)!.setup, undefined);
  await repos.removeWorkspace(w);
});
test("what shell commands change in a linked repo is in View changes, and Undo puts it back unless it was changed again", async () => {
  writeFileSync(join(repo, ".env"), "TOKEN=secret\n");
  const headBefore = git(repo, "rev-parse", "HEAD"), branchesBefore = git(repo, "branch", "--list");
  setAsker(async () => "y");
  try {
    await withExpedition({ id: "exp-shell" }, async () => {
      await bashFor("artificer").run!({ command: "printf 'v9\\n' > app.txt && echo new > made.txt && rm CLAUDE.md && printf 'TOKEN=other\\n' > .env", cwd: L });
      await writeFileFor("artificer").run!({ path: `${L}/notes.txt`, content: "by the file tool\n" });
    });
  } finally { setAsker(async (q) => { asked.push(q.body); return "n"; }); }
  await sealSnapshots("exp-shell");
  const changed = changedFiles("exp-shell").map((f) => `${f.change} ${f.path}`).sort();
  assert.deepEqual(changed, [`created ${L}/made.txt`, `created ${L}/notes.txt`, `deleted ${L}/CLAUDE.md`, `modified ${L}/app.txt`], "shell changes and the file tool's, each once; .env is never in it");
  const { diff } = checkpointDiff("exp-shell");
  assert.match(diff, /Changed by shell commands in links\/[\w-]+[\s\S]*\+v9/);
  assert.doesNotMatch(diff, /TOKEN/);
  const refs = git(repo, "for-each-ref", "--format=%(refname)", "refs/outpost/checkpoints/exp-shell/").split("\n");
  assert.equal(refs.length, 2, "a before and an after snapshot");
  assert.doesNotMatch(git(repo, "ls-tree", "-r", "--name-only", refs[0]), /\.env/, "secret files aren't kept in a snapshot");
  assert.equal(git(repo, "rev-parse", "HEAD"), headBefore, "HEAD doesn't move");
  assert.equal(git(repo, "branch", "--list"), branchesBefore, "no branch is made");

  writeFileSync(join(repo, "made.txt"), "the user's own edit\n"); // changed again after the expedition
  const r = undoCheckpoint("exp-shell");
  assert.deepEqual(r.restored.sort(), [`${L}/CLAUDE.md`, `${L}/app.txt`, `${L}/notes.txt`]);
  assert.deepEqual(r.skipped, [`${L}/made.txt (changed again since)`]);
  assert.equal(readFileSync(join(repo, "app.txt"), "utf8"), "v1\n");
  assert.equal(readFileSync(join(repo, "CLAUDE.md"), "utf8"), "@AGENTS.md\n");
  assert.equal(readFileSync(join(repo, "made.txt"), "utf8"), "the user's own edit\n", "someone else's later change is left alone");
  assert.equal(readFileSync(join(repo, ".env"), "utf8"), "TOKEN=other\n", "secrets are never touched by Undo");
  assert.equal(git(repo, "status", "--short"), "?? .env\n?? made.txt".replace(/\n/g, "\n"), "the index is untouched: only the leftovers show");
  rmSync(join(repo, "made.txt")); rmSync(join(repo, ".env"));
});

test("two quests starting commands in one repo at once share one snapshot, and a file the file tools save meanwhile is kept", async () => {
  const { snapshotBeforeShell } = await import("../../src/services/run/checkpoints.service.ts");
  await withExpedition({ id: "exp-two" }, async () => {
    const show = (abs: string) => (abs === repo ? L : undefined);
    const first = snapshotBeforeShell(repo, show);
    await writeFileFor("artificer").run!({ path: `${L}/during.txt`, content: "saved while git worked\n" });
    await Promise.all([first, snapshotBeforeShell(repo, show), snapshotBeforeShell(join(repo, "."), show)]);
  });
  const refs = git(repo, "for-each-ref", "--format=%(refname)", "refs/outpost/checkpoints/exp-two/").split("\n").filter(Boolean);
  assert.equal(refs.length, 1, "one snapshot");
  const r = undoCheckpoint("exp-two");
  assert.ok(r.restored.includes(`${L}/during.txt`), "the file tool's change is still on record");
});

function withExpeditionSync(ws: Parameters<typeof setUpWorkspaces>[0]) {
  let out = "";
  withExpedition({ id: "exp-setup-block", workspaces: ws }, async () => { out = worktreeBlock(); });
  return out;
}

// How a refusal reads depends on the sandbox: sandbox-exec (macOS) says "Operation not permitted";
// bubblewrap (Linux) mounts things read-only ("Read-only file system") and hides what's private
// (an empty file, or a folder that isn't there). Either way the write doesn't land and the
// private text isn't shown.
const REFUSED = /Operation not permitted|Read-only file system|Permission denied/;
// A write that must not land: refused out loud on macOS; on Linux it's refused or goes nowhere.
function refused(out: string) { if (process.platform === "darwin") assert.match(out, /Operation not permitted/); }
function kept(out: string, secret: RegExp) {
  assert.doesNotMatch(out, secret, "the private text isn't shown");
  if (process.platform === "darwin") assert.match(out, /Operation not permitted/);
}

test("sandbox: no network, no writes outside the project, no reading secrets; commits still work", { skip: !sandboxAvailable() }, async () => {
  const sandbox = sandboxPlanFor(repo);
  const outside = join(homedir(), `.mae-sandbox-probe-${process.pid}`);
  assert.match(await runShell(`echo x > ${outside}`, { cwd: repo, sandbox }), REFUSED);
  assert.ok(!existsSync(outside));
  assert.equal(await runShell("echo ok > inside.txt && cat inside.txt", { cwd: repo, sandbox }), "ok");
  writeFileSync(join(repo, ".env"), "SECRET=1\n");
  kept(await runShell("cat .env", { cwd: repo, sandbox }), /SECRET=1/);
  assert.match(await runShell("curl -sS -m 5 https://example.com", { cwd: repo, sandbox }), /^Exit code/);
  refused(await runShell("echo x > .git/hooks/pre-commit", { cwd: repo, sandbox }));
  assert.ok(!existsSync(join(repo, ".git/hooks/pre-commit")));
  assert.match(await runShell("git add inside.txt && git commit -qm sandboxed && git log --oneline -1", { cwd: repo, sandbox }), /sandboxed/);

  // With the sandbox on, a command that would have asked runs without asking; "unsandboxed" asks.
  setShellSandbox(true);
  asked.length = 0;
  const bash = bashFor("artificer").run!;
  assert.equal(await bash({ command: "echo hi | tr a-z A-Z", cwd: L }), "HI");
  assert.equal(asked.length, 0);
  assert.match(String(await bash({ command: "false", cwd: L })), /Ran in the sandbox.*unsandboxed: true/s);
  assert.match(String(await bash({ command: "mv .env x", cwd: L })), /(not permitted|busy)\n\n\[The sandbox keeps files whose name starts with \.env .*unsandboxed: true/is);
  assert.match(String(await bash({ command: "npm install", cwd: L, unsandboxed: true })), /declined/);
  assert.equal(asked.length, 1);
  setShellSandbox(false);
});

test("the camp's own rules hold inside the sandbox when it runs in the camp folder", { skip: !sandboxAvailable() }, async () => {
  mkdirSync("camp/agents/scout", { recursive: true });
  writeFileSync("camp/agents/scout/memory.md", "private\n");
  const sandbox = sandboxPlanFor(process.cwd());
  kept(await runShell("cat camp/agents/scout/memory.md", { sandbox }), /private/);
  const settingsBefore = existsSync("camp/settings.json") ? readFileSync("camp/settings.json", "utf8") : null;
  refused(await runShell("echo x > camp/settings.json", { sandbox }));
  assert.equal(existsSync("camp/settings.json") ? readFileSync("camp/settings.json", "utf8") : null, settingsBefore);
  refused(await runShell("mkdir -p skills/shared/evil", { sandbox }));
  assert.ok(!existsSync("skills/shared/evil"));
});

test("in the sandbox an agent's command reads its own workspace and writes its own outputs, as its file tools do; the others' stay private", { skip: !sandboxAvailable() }, async () => {
  mkdirSync("camp/agents/artificer/outputs", { recursive: true });
  mkdirSync("camp/agents/scout/outputs", { recursive: true });
  writeFileSync("camp/agents/artificer/memory.md", "my own notes\n");
  writeFileSync("camp/agents/scout/memory.md", "private\n");
  writeFileSync("camp/agents/scout/outputs/report.md", "shared report\n");
  const sandbox = sandboxPlanFor(process.cwd(), "artificer");
  assert.equal(await runShell("cat camp/agents/artificer/memory.md", { sandbox }), "my own notes");
  assert.equal(await runShell("echo draft > camp/agents/artificer/outputs/note.txt && cat camp/agents/artificer/outputs/note.txt", { sandbox }), "draft");
  assert.equal(await runShell("cat camp/agents/scout/outputs/report.md", { sandbox }), "shared report");
  kept(await runShell("cat camp/agents/scout/memory.md", { sandbox }), /private/);
  refused(await runShell("echo x >> camp/agents/artificer/memory.md", { sandbox }));
  assert.equal(readFileSync("camp/agents/artificer/memory.md", "utf8"), "my own notes\n", "its memory is still written only through its own tool");
  refused(await runShell("echo x > camp/agents/scout/outputs/report.md", { sandbox }));
  assert.equal(readFileSync("camp/agents/scout/outputs/report.md", "utf8"), "shared report\n");
  // Working in a linked project, it can still leave a file in its outputs.
  const out = join(process.cwd(), "camp/agents/artificer/outputs/from-repo.txt");
  assert.equal(await runShell(`echo built > ${out} && cat ${out}`, { cwd: repo, sandbox: sandboxPlanFor(repo, "artificer") }), "built");
});

test("a command that starts with cd into a linked folder gets the sandbox for that folder", { skip: !sandboxAvailable() }, async () => {
  const here = process.cwd();
  const real = (p: string) => realpathSync.native(p);
  assert.equal(real(shellStartDir(`cd ${repo} && npm test`, here, "artificer")), repo);
  assert.equal(real(shellStartDir(`cd "${L}" && npm test`, here, "artificer")), repo);
  assert.equal(real(shellStartDir(`cd '${repo}'; npm test`, here, "artificer")), repo);
  // Anything that isn't plainly a folder the camp was given: planned for where it started.
  for (const cmd of ["npm test", "cd /etc && ls", "cd ~ && ls", "cd .. && ls", 'cd "$HOME" && ls', "cd $(pwd)/x && ls", `cd ${repo}/* && ls`, `cd ${repo}`]) {
    assert.equal(shellStartDir(cmd, here, "artificer"), here, cmd);
  }
  setShellSandbox(true);
  asked.length = 0;
  try {
    assert.equal(await bashFor("artificer").run!({ command: `cd ${repo} && echo ok > started.txt && cat started.txt` }), "ok");
    assert.equal(asked.length, 0, "it didn't have to ask to run outside the sandbox");
  } finally { setShellSandbox(false); }
});

test("god mode: commands run as they are without asking; your rules still hold, and a scheduled job gets the sandbox", async () => {
  setApprovalLevel("god");
  asked.length = 0;
  try {
    assert.equal(approvalLevel(), "god");
    const bash = bashFor("artificer").run!;
    assert.equal(await bash({ command: "echo hi | tr a-z A-Z", cwd: L }), "HI");
    const failed = String(await bash({ command: "false", cwd: L }));
    assert.match(failed, /^Exit code/);
    assert.doesNotMatch(failed, /sandbox/, "it wasn't in the sandbox");
    assert.equal(asked.length, 0, "nothing asked");
    setShellLists({ deny: ["git push*"], ask: ["npm install*"] });
    assert.match(String(await bash({ command: "cd . && git push origin main", cwd: L })), /Not run: the user's rules/);
    assert.equal(asked.length, 0);
    assert.match(String(await bash({ command: "npm install left-pad", cwd: L })), /declined/);
    assert.equal(asked.length, 1, "an always-ask rule still asks");
    assert.match(asked[0], /always ask/);
    // Nobody is there to watch a scheduled job: the sandbox where there is one, else it isn't run.
    const job = String(await withExpedition({ id: "exp-god-job", unattended: true } as any, () => bash({ command: "false", cwd: L })));
    assert.match(job, sandboxAvailable() ? /Ran in the sandbox/ : /scheduled job with nobody here/);
    assert.equal(asked.length, 1);
  } finally {
    setShellLists({ deny: [], ask: [] });
    setApprovalLevel("safe");
  }
  assert.equal(approvalLevel(), "safe");
  setApprovalLevel("god");
  setShellSandbox(true);
  assert.equal(approvalLevel(), "sandbox", "choosing the sandbox leaves god mode");
  setShellSandbox(false);
  assert.equal(approvalLevel(), "safe");
});

test("near the turn limit the agent is told to land the work", () => {
  assert.match(wrapUpNote(3)!, /3 turns left/);
  assert.match(wrapUpNote(1)!, /last turn/);
  assert.equal(wrapUpNote(2), null);
});

test("steering: what you say reaches agents that are waiting for it", async () => {
  const s = newSteering();
  let woke = 0;
  s.waiters.add(() => woke++);
  steer(s, "Use the staging API instead");
  assert.equal(woke, 1);
  assert.equal(s.messages[0].text, "Use the staging API instead");
});

test("a run that was cut off can be resumed from what the feed recorded", () => {
  const id = "exp-cut-off";
  const ev = (seq: number, body: object) => saveToFeed({ time: new Date().toISOString(), seq, expeditionId: id, ...body } as any);
  recordTurn({ thread: id, expedition: id, agent: "quartermaster", direct: false, task: "Rename the widget", reply: "", status: "running",
    workspaces: { [link.name]: { link: link.name, path: "/somewhere/wt", branch: "camp/rename" } } });
  ev(1, { type: "ask", id: "ask_1", kind: "plan", title: "t", body: "1. Artificer renames it" });
  ev(2, { type: "answered", id: "ask_1", answer: "" });
  ev(3, { type: "dispatch", who: "Artificer", emoji: "🔨", questId: "q" });
  ev(4, { type: "tool", who: "Artificer", emoji: "🔨", depth: 1, tool: "edit_file", input: '{"path":"src/widget.ts"}' });
  const t = threadFor(id)!;
  assert.ok(t.unfinished);
  assert.match(t.history, /cut off before it finished/);
  assert.match(t.history, /Plan submitted:\n1\. Artificer renames it\nThe user approved that plan\./);
  assert.match(t.history, /Artificer used edit_file \{"path":"src\/widget\.ts"\}/);
  assert.equal(t.workspaces?.[link.name].branch, "camp/rename", "the resume keeps working in the same worktree");
  // Once it has an ending, that ending is what a reply sees.
  recordTurn({ thread: id, expedition: id, agent: "quartermaster", direct: false, task: "Rename the widget", reply: "Renamed.", status: "done" });
  const done = threadFor(id)!;
  assert.ok(!done.unfinished && done.turns === 1);
  assert.match(done.history, /You answered \(done\):\nRenamed\./);
});

test("a reply whose worktree was removed gets it made again from its branch, never quietly your checkout", async () => {
  const made = await repos.prepareWorkspaces({ [link.name]: { mode: "new", branch: "restore-me" } }, "t", "rest0001");
  const w = { ...made[link.name], ready: true };
  writeFileSync(join(w.path, "app.txt"), "on the branch\n");
  git(w.path, "commit", "-qam", "branch work");
  // Still there: nothing changes.
  const same = { [link.name]: w };
  assert.deepEqual(await repos.restoreWorkspaces(same), { workspaces: same, notes: [], back: [] });
  assert.deepEqual(await repos.restoreWorkspaces(undefined), { workspaces: undefined, notes: [], back: [] });

  // Removed by hand (git still lists it until pruned): made again where it was, as a new one, so its setup runs.
  rmSync(w.path, { recursive: true, force: true });
  const again = await repos.restoreWorkspaces({ [link.name]: w });
  assert.deepEqual(again.workspaces?.[link.name], { ...w, created: true, ready: false });
  assert.equal(readFileSync(join(w.path, "app.txt"), "utf8"), "on the branch\n", "the branch's work is back");
  assert.match(again.notes[0], /made again from branch restore-me/);
  assert.deepEqual(again.back, [], "it still has a worktree");

  // The branch is checked out in another worktree now: the work goes on there.
  git(repo, "worktree", "remove", "--force", w.path);
  const other = join(tmpdir(), `outpost-other-${process.pid}`);
  git(repo, "worktree", "add", "-q", other, "restore-me");
  const moved = await repos.restoreWorkspaces({ [link.name]: w });
  assert.ok(samePathish(moved.workspaces![link.name].path, other) && moved.workspaces![link.name].created === false);
  assert.match(moved.notes[0], /checked out in .*outpost-other/);
  git(repo, "worktree", "remove", "--force", other);

  // A worktree whose branch the linked checkout is on now: no worktree, the checkout is the place.
  const onMain = await repos.restoreWorkspaces({ [link.name]: { ...w, branch: "main" } });
  assert.deepEqual(onMain.workspaces, {});
  assert.match(onMain.notes[0], /linked checkout is on that branch now/);
  assert.deepEqual(onMain.back, [link.name]);

  // The branch is gone too: the checkout, and the note says which branch it's on.
  git(repo, "branch", "-D", "restore-me");
  const gone = await repos.restoreWorkspaces({ [link.name]: w });
  assert.deepEqual(gone.workspaces, {});
  assert.match(gone.notes[0], /its branch is gone too.*on branch main: the work on restore-me isn't in these files/);
  assert.deepEqual(gone.back, [link.name]);
});

test("a worktree that's gone for good is said once: the next reply is in the linked checkout, with nothing to say", async () => {
  // As on an outpost whose camp/ came from another machine: the path was never on this one, and the branch isn't here.
  const lost = { link: link.name, path: "/Users/someone/elsewhere/app-camp/MP-1-gone", branch: "MP-1-gone" };
  const turn = { thread: "said-once", agent: "quartermaster", direct: false, task: "t", reply: "ok", status: "done" };
  recordTurn({ ...turn, expedition: "said-1", workspaces: { [link.name]: lost } });
  const first = await repos.restoreWorkspaces(threadFor("said-1")!.workspaces);
  assert.equal(first.notes.length, 1);
  assert.deepEqual(first.back, [link.name]);
  // The run that found it gone keeps that on its turn, as runExpedition and runDirect do.
  recordTurn({ ...turn, expedition: "said-2", back: first.back });
  assert.equal(threadFor("said-2")!.workspaces, undefined, "the older turn's worktree isn't taken up again");
  assert.deepEqual(await repos.restoreWorkspaces(threadFor("said-2")!.workspaces), { workspaces: undefined, notes: [], back: [] });
  // A reply to the run before it still sees what that run worked in.
  assert.equal(threadFor("said-1")!.workspaces?.[link.name].branch, "MP-1-gone");
  // A worktree picked for the folder later on is worked in from then.
  const picked = { link: link.name, path: "/somewhere/else", branch: "camp/new" };
  recordTurn({ ...turn, expedition: "said-3", workspaces: { [link.name]: picked } });
  assert.deepEqual(threadFor("said-3")!.workspaces, { [link.name]: picked });
});
const samePathish = (a: string, b: string) => realpathSync.native(a) === realpathSync.native(b);

test("your checkout can be switched to a branch, or a new one made, and git's refusals come back as they are", async () => {
  const start = git(repo, "rev-parse", "--abbrev-ref", "HEAD");
  assert.equal(await repos.switchBranch(link.name, "mp-601-new", true), "mp-601-new");
  assert.equal(git(repo, "rev-parse", "--abbrev-ref", "HEAD"), "mp-601-new");
  const listed = (await repos.linkedRepos()).find((r) => r.link === link.name)!;
  assert.equal(listed.branch, "mp-601-new");
  assert.ok(listed.branches.includes("mp-601-new") && listed.branches.includes(start), "the branches there are to switch to are listed");
  assert.equal(await repos.switchBranch(link.name, start, false), start);
  assert.equal(git(repo, "rev-parse", "--abbrev-ref", "HEAD"), start);

  await assert.rejects(repos.switchBranch(link.name, "mp-601-new", true), /already exists/);
  await assert.rejects(repos.switchBranch(link.name, "no-such-branch", false), /invalid reference|did not match|no-such-branch/);
  await assert.rejects(repos.switchBranch(link.name, "has space", true), /isn't a name git allows/);
  await assert.rejects(repos.switchBranch(link.name, "--force", true), /Give the branch a name/);
  await assert.rejects(repos.switchBranch(link.name, "  ", true), /Give the branch a name/);
  await assert.rejects(repos.switchBranch("nope", "x", true), /No linked folder/);

  // Work you haven't committed is never thrown away: git refuses, and says which file.
  git(repo, "switch", "-q", "mp-601-new");
  writeFileSync(join(repo, "app.txt"), "on the new branch\n");
  git(repo, "commit", "-qam", "diverge");
  git(repo, "switch", "-q", start);
  const before = readFileSync(join(repo, "app.txt"), "utf8");
  writeFileSync(join(repo, "app.txt"), "uncommitted work\n");
  await assert.rejects(repos.switchBranch(link.name, "mp-601-new", false), /app\.txt/);
  assert.equal(readFileSync(join(repo, "app.txt"), "utf8"), "uncommitted work\n");
  writeFileSync(join(repo, "app.txt"), before);
});

test("the default branch is never pushed and never has a pull request opened from it; other branches go on", async () => {
  // The linked checkout is on main, which has no remote at all: refused before anything else is asked.
  assert.equal(git(repo, "rev-parse", "--abbrev-ref", "HEAD"), "main");
  const here = { link: link.name, path: repo };
  const refused = /main is the repository's default branch, and the outpost never pushes to it\..*Nothing was pushed\./;
  await assert.rejects(repos.openPullRequest(here, "Straight to main", "Body."), refused);
  await assert.rejects(repos.openPullRequest(here, "Straight to main", "Body.", { draft: true }), refused);
  await assert.rejects(repos.pushWorkspace(here), refused);

  // origin/HEAD names the default branch when the remote calls it something else.
  git(repo, "remote", "add", "origin", join(tmpdir(), "no-such-remote.git"));
  try {
    git(repo, "update-ref", "refs/remotes/origin/main", "HEAD");
    git(repo, "update-ref", "refs/remotes/origin/trunk", "HEAD");
    git(repo, "symbolic-ref", "refs/remotes/origin/HEAD", "refs/remotes/origin/trunk");
    assert.deepEqual([...await repos.defaultBranches(repo)].sort(), ["main", "master", "trunk"]);
    const trunk = (await repos.prepareWorkspaces({ [link.name]: { mode: "new", branch: "trunk" } }, "x", "trunk000"))[link.name];
    assert.equal(trunk.branch, "trunk");
    await assert.rejects(repos.openPullRequest(trunk, "To trunk", "Body."), /trunk is the repository's default branch/);
    await assert.rejects(repos.pushWorkspace(trunk), /trunk is the repository's default branch/);

    // A branch of its own whose upstream is main: a plain push would land on main, so it's refused too.
    const sneaky = (await repos.prepareWorkspaces({ [link.name]: { mode: "new", branch: "tracks-main" } }, "x", "sneak000"))[link.name];
    git(sneaky.path, "branch", "-q", "--set-upstream-to=origin/main");
    await assert.rejects(repos.pushWorkspace(sneaky), /main is the repository's default branch/);

    // An ordinary branch gets past the guard to the next check (there's no real remote here, so it stops there).
    const own = (await repos.prepareWorkspaces({ [link.name]: { mode: "new", branch: "own-work" } }, "x", "own00000"))[link.name];
    await assert.rejects(repos.pushWorkspace(own), /hasn't been pushed before/);
    writeFileSync(join(own.path, "app.txt"), "not committed\n");
    await assert.rejects(repos.openPullRequest(own, "Own work", "Body.", { draft: true }), /uncommitted changes/);
    for (const w of [trunk, sneaky, own]) git(repo, "worktree", "remove", "--force", w.path);
  } finally {
    git(repo, "remote", "remove", "origin");
  }
});
