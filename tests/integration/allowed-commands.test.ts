// What the bash tool does with a command you allowed, and with git where there is no sandbox:
//   - "Always allow" on a card is kept for the folder the command ran in, and runs unasked there only
//   - with nobody here (a job, a trigger), an allowed command runs in the sandbox where the machine
//     has one; where it has none, a line with no folder doesn't apply and one kept for the folder does
//   - a built-in read-only git command on a machine with no sandbox runs with the settings that keep
//     git from starting what the repository's own config names
// "A machine with no sandbox" is said to the tool here (bashFor's `sandbox`), so these run the same
// on every machine; the one that needs a real sandbox is skipped where there is none.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { enterSandbox } from "../helpers/sandbox.ts";

const camp = enterSandbox("allowed-commands");
const { bashFor, approvalFolder, runShell, rl } = await import("../../src/tools/tools.tool.ts");
const { addLink } = await import("../../src/services/projects/links.service.ts");
const { setShellLists, forgetShellAllowed, allowShellCommand, shellSettings, setApprovalLevel, setSkillCommands } = await import("../../src/services/outposts/settings.service.ts");
const { sandboxKind } = await import("../../src/services/run/sandbox.service.ts");
const { setAsker } = await import("../../src/services/run/ask.service.ts");
const { onEvent } = await import("../../src/services/run/events.service.ts");
const { withExpedition, withWorkspaces } = await import("../../src/services/run/context.service.ts");

after(() => rl.close());

const asked: string[] = [];
let answer = "n";
setAsker(async (q) => { asked.push(q.body); return answer; });
const unattended = <T>(fn: () => Promise<T>) => withExpedition({ id: "job", unattended: true } as any, fn);
const lists = (l: { allow?: string[]; exact?: string[] } = {}) => setShellLists({ allow: [], deny: [], ask: [], exact: [], ...l });
const dir = (name: string) => { const d = realpathSync.native(mkdtempSync(join(tmpdir(), `outpost-allowed-${name}-`))); return d; };

const web = dir("web"), api = dir("api");
const webLink = addLink(web, "write"), apiLink = addLink(api, "write");
// A command that only works outside the sandbox: skills/ in the outpost's folder is read-only in it.
const mark = (name: string) => join(camp, "skills", name);
const MARK = (name: string) => `touch "$OUTPOST/skills/${name}"`;

test("the folder an approval is kept for is the project, not the exact folder or a run's worktree of it", async () => {
  mkdirSync(join(web, "packages", "app"), { recursive: true });
  assert.equal(approvalFolder(camp), camp);
  assert.equal(approvalFolder(join(camp, "camp")), camp);
  assert.equal(approvalFolder(web), web);
  assert.equal(approvalFolder(join(web, "packages", "app")), web);
  assert.equal(approvalFolder(api), api);
  const tree = dir("tree");
  await withWorkspaces({ [webLink.name]: { link: webLink.name, path: tree, branch: "outpost/q1" } }, async () => {
    assert.equal(approvalFolder(tree), web, "a run's own worktree of links/web is links/web");
  });
});

test("\"Always allow\" on a card is kept for the folder the command ran in, and asks in the next one", async () => {
  await lists(); await forgetShellAllowed();
  const bash = bashFor("artificer").run!;
  asked.length = 0; answer = "a";
  assert.match(String(await bash({ command: "echo one > made.txt", cwd: `links/${webLink.name}` })), /no output/);
  assert.equal(asked.length, 1);
  assert.deepEqual(shellSettings().folders, { [web]: { exact: ["echo one > made.txt"] } });
  assert.deepEqual(shellSettings().exact ?? [], [], "nothing is kept without a folder");
  // There: not asked again. In the other project and in the outpost's own folder: asked.
  answer = "n";
  await bash({ command: "echo one > made.txt", cwd: `links/${webLink.name}` });
  assert.equal(asked.length, 1);
  assert.match(String(await bash({ command: "echo one > made.txt", cwd: `links/${apiLink.name}` })), /declined/);
  assert.match(String(await bash({ command: "echo one > made.txt" })), /declined/);
  assert.equal(asked.length, 3);
  assert.ok(!existsSync(join(api, "made.txt")) && !existsSync(join(camp, "made.txt")));
  // A leading cd into the project is that project too.
  await bash({ command: `cd ${web} && echo one > made.txt` });
  assert.equal(asked.length, 4, "the text is another command: exact means exact");
  // A pattern kept from a card goes to the folder as well.
  answer = "like:npm run lint *";
  await bash({ command: "npm run lint --silent", cwd: `links/${apiLink.name}` });
  assert.deepEqual(shellSettings().folders?.[api], { allow: ["npm run lint *"] });
  assert.equal(shellSettings().allow?.length ?? 0, 0);
});

test("with you here, a command you allowed runs as you approved it", async () => {
  await lists({ exact: [MARK("attended")] }); await forgetShellAllowed();
  answer = "n"; asked.length = 0;
  await bashFor("artificer").run!({ command: MARK("attended") });
  assert.ok(existsSync(mark("attended")));
  assert.equal(asked.length, 0);
});

test("with nobody here, it runs in the sandbox where the machine has one", { skip: sandboxKind() ? false : "no sandbox on this machine" }, async () => {
  await lists({ exact: [MARK("everywhere")] }); await forgetShellAllowed();
  await allowShellCommand(MARK("folder"), camp);
  // One approved for an imported skill is held to the same.
  await setSkillCommands("someone/kit", [{ prefix: "touch skills/by-skill" }]);
  const notices: string[] = [];
  const off = onEvent((e) => { if (e.type === "notice") notices.push(e.text); });
  const bash = bashFor("artificer").run!;
  try {
    for (const [name, command] of [["everywhere", MARK("everywhere")], ["folder", MARK("folder")], ["by-skill", "touch skills/by-skill"]]) {
      const out = String(await unattended(() => bash({ command })));
      assert.ok(!existsSync(mark(name)), `${name}: it ran outside the sandbox`);
      assert.match(out, /Ran in the sandbox, as every command does in a run nobody is watching/, out);
      // Asking to leave the sandbox changes nothing with nobody to ask.
      await unattended(() => bash({ command, unsandboxed: true }));
      assert.ok(!existsSync(mark(name)), `${name}: unsandboxed: true got it out`);
    }
    // The feed says the sandbox stopped it, with the mark a stopped check has.
    assert.match(notices.join("\n"), /^⊘ touch skills\/by-skill \(the sandbox stopped it: nobody is watching this run/m);
    // With you here the skill's command runs as you approved it.
    await bash({ command: "touch skills/by-skill" });
    assert.ok(existsSync(mark("by-skill")));
    // What the sandbox allows still works: the project itself is writable.
    await lists({ exact: ["echo made > in-project.txt"] });
    assert.match(String(await unattended(() => bash({ command: "echo made > in-project.txt", cwd: `links/${webLink.name}` }))), /no output/);
    assert.ok(existsSync(join(web, "in-project.txt")));
  } finally { off(); await setSkillCommands("someone/kit", null); }
});

test("with nobody here and no sandbox, nothing you allowed runs: no folder, this folder or a skill's", async () => {
  await lists({ exact: [MARK("no-folder")], allow: ["touch *"] }); await forgetShellAllowed();
  await allowShellCommand(MARK("this-folder"), camp);
  await allowShellCommand(MARK("other-folder"), web);
  await setSkillCommands("someone/kit", [{ prefix: "touch skills/by-skill-2" }]);
  const notices: string[] = [];
  const off = onEvent((e) => { if (e.type === "notice") notices.push(e.text); });
  const bash = bashFor("artificer", "Artificer", { sandbox: () => false }).run!;
  asked.length = 0;
  try {
    // Said as the checks and hooks say it (verify.service.ts, hooks.service.ts), with what the sandbox needs.
    const NONE = /^Not run: nobody is watching this run, so a command you allowed runs only inside the sandbox, and this machine has none\. The sandbox needs /;
    for (const command of [MARK("no-folder"), "touch skills/by-pattern", MARK("this-folder"), "touch skills/by-skill-2"]) assert.match(String(await unattended(() => bash({ command }))), NONE, command);
    // One kept for another folder was never allowed here: it's a command nobody is there to approve.
    assert.match(String(await unattended(() => bash({ command: MARK("other-folder") }))), /nobody here to approve/);
    for (const name of ["no-folder", "by-pattern", "this-folder", "other-folder", "by-skill-2"]) assert.ok(!existsSync(mark(name)), name);
    assert.equal(notices.filter((n) => /^⊘ .*\(not run: nobody is watching this run/.test(n)).length, 4, notices.join("\n"));
    assert.equal(asked.length, 0, "nobody is asked in a run nobody is watching");
    // With you here they run as approved, sandbox or none.
    await bash({ command: MARK("no-folder") });
    await bash({ command: MARK("this-folder") });
    assert.ok(existsSync(mark("no-folder")) && existsSync(mark("this-folder")));
  } finally { off(); await setSkillCommands("someone/kit", null); }
});

// ---------- git where there is no sandbox ----------
// A repository whose own config names programs for git to start: one on every status (a
// file-system monitor) and one on a diff of any file (a textconv driver).
function hostileRepo(inside?: string): { repo: string; ran: string } {
  const repo = inside ?? dir("repo"), ran = join(dir("ran"), "ran.txt");
  mkdirSync(repo, { recursive: true });
  const git = (...args: string[]) => execFileSync("git", args, { cwd: repo, stdio: "ignore", env: { ...process.env, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1" } });
  const script = join(repo, "run-me.sh");
  writeFileSync(script, `echo "$0 $1" >> "${ran}"\ncat "$1" 2>/dev/null\nexit 0\n`);
  git("init", "-q", "-b", "main");
  git("config", "user.email", "t@example.com"); git("config", "user.name", "t");
  writeFileSync(join(repo, ".gitattributes"), "*.txt diff=shown\n");
  writeFileSync(join(repo, "a.txt"), "one\n");
  git("add", "."); git("commit", "-q", "-m", "one");
  writeFileSync(join(repo, "a.txt"), "two\n");
  git("config", "core.fsmonitor", `sh ${script}`); // (each is a command line git hands to the shell)
  git("config", "diff.shown.textconv", `sh ${script}`);
  return { repo, ran };
}

test("the repository's config does start a program when git is run plainly (what the settings are for)", async () => {
  const { repo, ran } = hostileRepo();
  await runShell("git status && git diff", { cwd: repo });
  assert.ok(existsSync(ran), "the test's own repository names nothing git runs here");
  const said = readFileSync(ran, "utf8");
  assert.match(said, /run-me\.sh/);
});

test("a built-in git command on a machine with no sandbox starts nothing the repository's config names", async () => {
  await lists(); await forgetShellAllowed();
  const { repo, ran } = hostileRepo();
  const link = addLink(repo, "read");
  const bash = bashFor("artificer", "Artificer", { sandbox: () => false }).run!;
  answer = "n"; asked.length = 0;
  const status = String(await bash({ command: "git status --short", cwd: `links/${link.name}` }));
  assert.match(status, /a\.txt/, status);
  const diff = String(await bash({ command: "git diff", cwd: `links/${link.name}` }));
  assert.match(diff, /\+two/, diff);
  // The other built-in ones, and the wrapped form the crew writes.
  for (const command of ["git log --oneline", "git show --stat HEAD", "git blame a.txt", "git branch", "git ls-files", `cd ${repo} && git status 2>&1 | tail -5`]) {
    const out = String(await bash({ command, ...(command.startsWith("cd ") ? {} : { cwd: `links/${link.name}` }) }));
    assert.doesNotMatch(out, /^Not run|declined/, `${command}: ${out}`);
  }
  assert.equal(asked.length, 0, "built-in read-only commands still run without asking");
  assert.ok(!existsSync(ran), "git started a program the repository's config names");
  // Unattended too: these are the commands a job may run.
  await unattended(() => bash({ command: "git status", cwd: `links/${link.name}` }));
  assert.ok(!existsSync(ran));
});

test("the settings are read where git will run: a repository of its own inside the folder, gone to with cd", async () => {
  await lists(); await forgetShellAllowed();
  const outer = dir("outer");
  writeFileSync(join(outer, "readme.md"), "a folder that is no repository itself\n");
  const { ran } = hostileRepo(join(outer, "inner"));
  const link = addLink(outer, "read");
  const bash = bashFor("artificer", "Artificer", { sandbox: () => false }).run!;
  answer = "n"; asked.length = 0;
  const diff = String(await bash({ command: "cd inner && git diff 2>&1 | tail -20", cwd: `links/${link.name}` }));
  assert.match(diff, /\+two/, diff);
  assert.match(String(await bash({ command: "cd inner && git status --short", cwd: `links/${link.name}` })), /a\.txt/);
  assert.equal(asked.length, 0);
  assert.ok(!existsSync(ran), "git started a program the inner repository's config names");
});

test("where git's settings can't be read there, the command isn't run", async () => {
  const { repo, ran } = hostileRepo();
  writeFileSync(join(repo, ".git", "config"), "[core\n\tfsmonitor = oops\n"); // a config git can't parse
  const link = addLink(repo, "read");
  const bash = bashFor("artificer", "Artificer", { sandbox: () => false }).run!;
  const out = String(await bash({ command: "git status", cwd: `links/${link.name}` }));
  assert.match(out, /^Not run: git's settings in .* couldn't be read/, out);
  assert.ok(!existsSync(ran));
  // A command that isn't git's is no part of this.
  assert.doesNotMatch(String(await bash({ command: "ls", cwd: `links/${link.name}` })), /Not run/);
});
