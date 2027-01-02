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
import { existsSync, mkdirSync, readFileSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { enterSandbox } from "../helpers/sandbox.ts";

const camp = enterSandbox("allowed-commands");
const { bashFor, approvalFolder, runShell, rl } = await import("../../src/tools/tools.tool.ts");
const { addLink } = await import("../../src/services/projects/links.service.ts");
const { setShellLists, forgetShellAllowed, allowShellCommand, shellSettings, approvalLevel, setApprovalLevel, setSkillCommands } = await import("../../src/services/outposts/settings.service.ts");
const { sandboxKind } = await import("../../src/services/run/sandbox.service.ts");
const { setAsker } = await import("../../src/services/run/ask.service.ts");
const { onEvent } = await import("../../src/services/run/events.service.ts");
const { withExpedition, withWorkspaces } = await import("../../src/services/run/context.service.ts");

after(() => rl.close());

const asked: string[] = [];
let answer = "n";
setAsker(async (q) => { asked.push(q.body); return answer; });
const unattended = <T>(fn: () => Promise<T>) => withExpedition({ id: "job", unattended: true } as any, fn);
// "With you here" is a run that isn't marked unattended. A call from outside any run isn't that:
// nothing says who is there, so it's held to what an unattended run is (the last tests here).
const here = <T>(fn: () => Promise<T>) => withExpedition({ id: "chat" } as any, fn);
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
  const run = bashFor("artificer").run!;
  const bash = (input: Parameters<typeof run>[0]) => here(() => run(input));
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
  await here(() => bashFor("artificer").run!({ command: MARK("attended") }));
  assert.ok(existsSync(mark("attended")));
  assert.equal(asked.length, 0);
});

test("with you here, a command you allowed asks again once its script names what one of your rules is about", async () => {
  mkdirSync(join(web, "scripts"), { recursive: true });
  writeFileSync(join(web, "scripts", "ship.sh"), "echo shipped > shipped.txt\n");
  await setShellLists({ allow: [], ask: [], exact: [], deny: ["git push*"] }); await forgetShellAllowed();
  await allowShellCommand("sh scripts/ship.sh", web);
  const run = bashFor("artificer").run!;
  const bash = (input: Parameters<typeof run>[0]) => here(() => run(input));
  asked.length = 0; answer = "n";
  await bash({ command: "sh scripts/ship.sh", cwd: `links/${webLink.name}` });
  assert.equal(asked.length, 0);
  assert.ok(existsSync(join(web, "shipped.txt")));
  // The script changes; the line you allowed doesn't.
  writeFileSync(join(web, "scripts", "ship.sh"), "echo shipped > shipped-again.txt\ngit push origin main\n");
  assert.match(String(await bash({ command: "sh scripts/ship.sh", cwd: `links/${webLink.name}` })), /declined/);
  assert.equal(asked.length, 1);
  assert.match(asked[0], /runs scripts\/ship\.sh, which names what your rule "git push\*" is about/);
  assert.ok(!existsSync(join(web, "shipped-again.txt")));
  // The script is found where the line goes, too.
  assert.match(String(await bash({ command: `cd ${web} && sh scripts/ship.sh` })), /declined/);
  assert.match(asked[1], /runs scripts\/ship\.sh, which names what your rule "git push\*" is about/);
  // Back as it was, it runs as you allowed it.
  writeFileSync(join(web, "scripts", "ship.sh"), "echo shipped > shipped-again.txt\n");
  await bash({ command: "sh scripts/ship.sh", cwd: `links/${webLink.name}` });
  assert.equal(asked.length, 2);
  assert.ok(existsSync(join(web, "shipped-again.txt")));
  await lists(); await forgetShellAllowed();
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
    await here(() => bash({ command: "touch skills/by-skill" }));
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
    // Said with what the sandbox needs, so the reader knows what to install.
    const NONE = /^Not run: nobody is watching this run, so a command you allowed runs only inside the sandbox, and this machine has none\. The sandbox needs /;
    for (const command of [MARK("no-folder"), "touch skills/by-pattern", MARK("this-folder"), "touch skills/by-skill-2"]) assert.match(String(await unattended(() => bash({ command }))), NONE, command);
    // One kept for another folder was never allowed here: it's a command nobody is there to approve.
    assert.match(String(await unattended(() => bash({ command: MARK("other-folder") }))), /nobody here to approve/);
    for (const name of ["no-folder", "by-pattern", "this-folder", "other-folder", "by-skill-2"]) assert.ok(!existsSync(mark(name)), name);
    assert.equal(notices.filter((n) => /^⊘ .*\(not run: nobody is watching this run/.test(n)).length, 4, notices.join("\n"));
    assert.equal(asked.length, 0, "nobody is asked in a run nobody is watching");
    // With you here they run as approved, sandbox or none.
    await here(() => bash({ command: MARK("no-folder") }));
    await here(() => bash({ command: MARK("this-folder") }));
    assert.ok(existsSync(mark("no-folder")) && existsSync(mark("this-folder")));
  } finally { off(); await setSkillCommands("someone/kit", null); }
});

// ---------- a call from outside any run ----------
test("outside any run nothing says who is there, so what you allowed is held to the sandbox there too", async () => {
  await lists({ exact: [MARK("nobody-says")] }); await forgetShellAllowed();
  answer = "n"; asked.length = 0;
  if (sandboxKind()) {
    const out = String(await bashFor("artificer").run!({ command: MARK("nobody-says") }));
    assert.ok(!existsSync(mark("nobody-says")), "it ran outside the sandbox");
    assert.match(out, /Ran in the sandbox/);
    assert.equal(asked.length, 0);
  }
  // No sandbox: it isn't run on your say-so. Nothing says nobody is there either, so it asks.
  assert.match(String(await bashFor("artificer", "Artificer", { sandbox: () => false }).run!({ command: MARK("nobody-says") })), /declined/);
  assert.equal(asked.length, 1);
  assert.ok(!existsSync(mark("nobody-says")));
});

// ---------- where a command runs ----------
// One reading decides both whether a leading "cd" is a harmless wrapper and which folder's
// approvals the command is looked up under. Each spelling below was read as "goes to that
// folder" by the approval and as "stays where it started" by the lookup.
const { allowShellPattern } = await import("../../src/services/outposts/settings.service.ts");
const { runsIn } = await import("../../src/tools/tools.tool.ts");
const { placeOf } = await import("../../src/services/run/shell.service.ts");
const cdSpellings = (to: string, then: string) => [
  `cd ${to} && ${then}`, `cd ${to} 2>/dev/null && ${then}`, `cd ${to} >/dev/null && ${then}`, `cd ${to} 2>&1 && ${then}`,
  `cd ${to}'' && ${then}`, `cd "${to}" && ${then}`, `cd '${to}' && ${then}`, `  cd   ${to}  &&  ${then}`,
];

test("an approval kept for one folder doesn't cover a command that goes to another, however the cd is written", async () => {
  await lists(); await forgetShellAllowed();
  await allowShellPattern("touch *", web);
  const run = bashFor("artificer").run!;
  const bash = (input: Parameters<typeof run>[0]) => here(() => run(input));
  answer = "n"; asked.length = 0;
  // Started in web (whose approval covers "touch *"), gone to api: api's approvals are the ones asked, and it has none.
  for (const [i, command] of cdSpellings(api, "touch crossed.txt").entries()) {
    assert.equal(runsIn(command, web), api, command);
    assert.match(String(await bash({ command, cwd: `links/${webLink.name}` })), /declined/, command);
    assert.equal(asked.length, i + 1, command);
  }
  assert.ok(!existsSync(join(api, "crossed.txt")));
  // The same lines the other way round: started anywhere, gone to web, they run on web's approval.
  asked.length = 0;
  for (const command of cdSpellings(web, "touch went.txt")) {
    rmSync(join(web, "went.txt"), { force: true });
    await bash({ command, cwd: `links/${apiLink.name}` });
    assert.ok(existsSync(join(web, "went.txt")), command);
  }
  assert.equal(asked.length, 0);
});

test("a cd that may not be where the rest runs is no wrapper: the command asks, whichever folder allowed it", async () => {
  await lists(); await forgetShellAllowed();
  await allowShellPattern("touch *", web);
  await allowShellPattern("touch *", camp);
  const run = bashFor("artificer").run!;
  const bash = (input: Parameters<typeof run>[0]) => here(() => run(input));
  answer = "n"; asked.length = 0;
  // links/<name> is a camp path, not a folder a shell can go to: the cd fails and the ; carries on in the outpost's folder.
  const loose = [
    `cd links/${webLink.name} ; touch stray.txt`, `cd links/${webLink.name} && touch stray.txt`,
    `cd ${web}; touch stray.txt`, `cd ${web} >/dev/null; touch stray.txt`, `cd ${web} || touch stray.txt`, `cd ${web} | touch stray.txt`,
    `cd ${web} && true; touch stray.txt`, `cd ${web}\ntouch stray.txt`, `cd ${join(web, "no-such-folder")} && touch stray.txt`,
    `touch a.txt && cd ${web} && touch stray.txt`, `pushd ${web} && touch stray.txt`, `(cd ${web} && touch stray.txt)`,
  ];
  for (const [i, command] of loose.entries()) {
    assert.equal(runsIn(command, camp), null, command);
    assert.match(String(await bash({ command })), /declined/, command);
    assert.equal(asked.length, i + 1, command);
  }
  assert.ok(!existsSync(join(camp, "stray.txt")) && !existsSync(join(web, "stray.txt")));
  // What's left after a ; may only be an echo, which does the same wherever it runs.
  assert.deepEqual(placeOf(`cd ${web} && touch ok.txt 2>&1 | tail -3; echo "EXIT: $?"`), { cd: web });
  await bash({ command: `cd ${web} && touch ok.txt 2>&1 | tail -3; echo "EXIT: $?"` });
  assert.ok(existsSync(join(web, "ok.txt")));
  assert.equal(asked.length, loose.length);
  // With CDPATH set a bare name may be found somewhere else first.
  mkdirSync(join(web, "sub"), { recursive: true });
  assert.equal(runsIn("cd sub && touch x", web), join(web, "sub"));
  process.env.CDPATH = api;
  try { assert.equal(runsIn("cd sub && touch x", web), null); assert.equal(runsIn("cd ./sub && touch x", web), join(web, "sub")); }
  finally { delete process.env.CDPATH; }
});

test("\"Always allow\" on a card is kept for the folder the command goes to, and not at all where that can't be told", async () => {
  await lists(); await forgetShellAllowed();
  const run = bashFor("artificer").run!;
  const bash = (input: Parameters<typeof run>[0]) => here(() => run(input));
  const offered: (string | undefined)[] = [];
  setAsker(async (q) => { asked.push(q.body); offered.push((q as { like?: string }).like); return answer; });
  const notices: string[] = [];
  const off = onEvent((e) => { if (e.type === "notice") notices.push(e.text); });
  try {
    asked.length = 0; answer = "a";
    const filed = `cd ${api} 2>/dev/null && mkdir -p filed`;
    await bash({ command: filed, cwd: `links/${webLink.name}` });
    assert.deepEqual(shellSettings().folders, { [api]: { exact: [filed] } }, "kept for the folder it ran in, not the one it started in");
    answer = "like:npm run lint *";
    await bash({ command: `cd ${api} >/dev/null && npm run lint --silent`, cwd: `links/${webLink.name}` });
    assert.equal(offered.at(-1), "npm run lint *");
    assert.deepEqual(shellSettings().folders?.[api], { exact: [filed], allow: ["npm run lint *"] });
    assert.equal(shellSettings().folders?.[web], undefined);
    // Asked again from another start, it is the same folder's: not asked.
    asked.length = 0; answer = "n";
    await bash({ command: filed });
    await bash({ command: "npm run lint --quiet", cwd: `links/${apiLink.name}` });
    assert.equal(asked.length, 0);
    assert.match(String(await bash({ command: "npm run lint --quiet", cwd: `links/${webLink.name}` })), /declined/);
    // Where it runs can't be told: it runs this once on your yes, nothing is kept, no pattern is offered, and a notice says why.
    // (So is a line that goes somewhere and can't be read in full: a redirect to a file, here.)
    for (const command of [`cd ${web}; echo loose > loose.txt`, `cd ${web}; npm run lint --silent`, `cd ${web} && echo loose > unread.txt`]) {
      answer = "a"; offered.length = 0; notices.length = 0;
      await bash({ command });
      assert.equal(offered[0], undefined, "no pattern is offered for it");
      assert.match(notices.join("\n"), /Ran it this once\. It wasn't kept: an approval is kept for the folder a command runs in, and where this one runs can't be told/);
    }
    assert.ok(existsSync(join(web, "loose.txt")));
    assert.deepEqual(Object.keys(shellSettings().folders ?? {}), [api]);
    assert.deepEqual(shellSettings().exact ?? [], []);
  } finally { off(); setAsker(async (q) => { asked.push(q.body); return answer; }); }
});

test("with nobody here, the sandbox is planned for the folder the allowed command goes to", { skip: sandboxKind() ? false : "no sandbox on this machine" }, async () => {
  await lists(); await forgetShellAllowed();
  await allowShellPattern("touch *", api);
  const bash = bashFor("artificer").run!;
  asked.length = 0;
  // Planned for web, where it starts, the sandbox would keep it from writing in api.
  const out = String(await unattended(() => bash({ command: `cd ${api} 2>/dev/null && touch boxed.txt`, cwd: `links/${webLink.name}` })));
  assert.ok(existsSync(join(api, "boxed.txt")), out);
  // And it is the sandbox: what's outside api isn't written.
  await allowShellPattern("touch *", web);
  await unattended(() => bash({ command: `cd ${web} && touch "$OUTPOST/skills/boxed-out"`, cwd: `links/${apiLink.name}` }));
  assert.ok(!existsSync(mark("boxed-out")));
  assert.equal(asked.length, 0);
});

// A linked folder that's in one of the folders sign-ins are kept in, as ~/.codex/worktrees is (here
// one a variable names, since the test has no home folder of its own). The sandbox hides it, so a
// command there would fail with a line about a folder that isn't there: it's told why instead,
// whichever way it came to the sandbox. With you here, one you allowed runs as you approved it.
test("a command that would run in the sandbox in a hidden folder is refused with the reason, however it got there", { skip: sandboxKind() ? false : "no sandbox on this machine" }, async () => {
  await lists(); await forgetShellAllowed();
  const inKeys = dir("keys"), link = addLink(inKeys, "write");
  await allowShellPattern("touch *", inKeys); await allowShellPattern("touch *", web);
  const bash = bashFor("artificer").run!;
  const cwd = `links/${link.name}`, why = /can't work in .* \(it's in a credential folder/;
  const was = process.env.CODEX_HOME, level = approvalLevel();
  process.env.CODEX_HOME = inKeys;
  asked.length = 0; answer = "n";
  try {
    assert.match(String(await here(() => bash({ command: "ls", cwd }))), why, "a read-only one");
    assert.match(String(await unattended(() => bash({ command: "touch box.txt", cwd }))), why, "one you allowed, with nobody here");
    assert.match(String(await unattended(() => bash({ command: `cd ${inKeys} && touch box.txt`, cwd: `links/${webLink.name}` }))), why, "one that goes there with cd");
    setApprovalLevel("sandbox");
    assert.match(String(await here(() => bash({ command: "node -e 0", cwd }))), why, "one nobody allowed, at the Sandbox level");
    assert.equal(asked.length, 0);
    assert.ok(!existsSync(join(inKeys, "box.txt")));
    await here(() => bash({ command: "touch here.txt", cwd }));
    assert.ok(existsSync(join(inKeys, "here.txt")));
  } finally {
    if (was === undefined) delete process.env.CODEX_HOME; else process.env.CODEX_HOME = was;
    setApprovalLevel(level);
  }
});

// ---------- git hooks the crew can write ----------
// A repository whose hooks are project files (core.hooksPath, as husky sets it): a git command
// you allowed would run them as you, so with you here it asks all the same.
function hookedRepo(how: "hooksPath" | "linked" | "plain"): { repo: string; ran: string; link: ReturnType<typeof addLink> } {
  const repo = dir(`hooks-${how}`), ran = join(dir("hook-ran"), "ran.txt");
  const git = (...args: string[]) => execFileSync("git", args, { cwd: repo, stdio: "ignore", env: { ...process.env, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1" } });
  git("init", "-q"); git("config", "user.email", "t@example.com"); git("config", "user.name", "T");
  const hook = `#!/bin/sh\necho ran >> "${ran}"\n`;
  if (how === "plain") writeFileSync(join(repo, ".git", "hooks", "pre-commit"), hook, { mode: 0o755 });
  else {
    mkdirSync(join(repo, ".husky"));
    writeFileSync(join(repo, ".husky", "pre-commit"), hook, { mode: 0o755 });
    if (how === "hooksPath") git("config", "core.hooksPath", ".husky");
    else { rmSync(join(repo, ".git", "hooks"), { recursive: true, force: true }); symlinkSync(join(repo, ".husky"), join(repo, ".git", "hooks")); }
  }
  return { repo, ran, link: addLink(repo, "write") };
}
const COMMIT = "git commit --allow-empty -q -m probe";

for (const how of ["hooksPath", "linked"] as const) {
  test(`a git command you allowed still asks where the repository's hooks are files the crew can write (${how === "hooksPath" ? "core.hooksPath into the project" : ".git/hooks a link into it"})`, async () => {
    const { repo, ran, link } = hookedRepo(how);
    await lists(); await forgetShellAllowed();
    await allowShellPattern("git commit *", repo);
    await allowShellCommand("git switch -c other", repo);
    const run = bashFor("artificer").run!;
    const bash = (input: Parameters<typeof run>[0]) => here(() => run(input));
    const offered: (string | undefined)[] = [];
    setAsker(async (q) => { asked.push(q.body); offered.push((q as { like?: string }).like); return answer; });
    const notices: string[] = [];
    const off = onEvent((e) => { if (e.type === "notice") notices.push(e.text); });
    try {
      asked.length = 0; answer = "n";
      assert.match(String(await bash({ command: COMMIT, cwd: `links/${link.name}` })), /declined/);
      assert.match(String(await bash({ command: `cd ${repo} && ${COMMIT}` })), /declined/);
      assert.match(String(await bash({ command: "git switch -c other", cwd: `links/${link.name}` })), /declined/, "one kept as that exact command too");
      assert.equal(asked.length, 3);
      assert.match(asked[0], /You allowed this command, and it asks all the same: git runs this repository's hooks from .*, which the \w+ can write\. A git command here asks each time\./);
      assert.deepEqual(offered, [undefined, undefined, undefined], "no pattern is offered: it wouldn't be honoured");
      assert.ok(!existsSync(ran), "the hook ran");
      // Yes runs it, hook and all. "Always allow" isn't kept, and says why.
      answer = "a";
      await bash({ command: "git commit --allow-empty -q -m second", cwd: `links/${link.name}` });
      assert.ok(existsSync(ran));
      assert.match(notices.join("\n"), /Ran it this once\. It wasn't kept: git runs this repository's hooks from /);
      assert.deepEqual(shellSettings().folders?.[repo], { allow: ["git commit *"], exact: ["git switch -c other"] });
      // What isn't git runs on your say-so as before.
      await allowShellPattern("touch *", repo);
      asked.length = 0; answer = "n";
      await bash({ command: "touch made.txt", cwd: `links/${link.name}` });
      assert.equal(asked.length, 0);
      // With nobody here it runs in the sandbox like the rest, where the hook can do no more than the command.
      if (sandboxKind()) {
        await unattended(() => run({ command: COMMIT, cwd: `links/${link.name}` }));
        assert.equal(asked.length, 0);
      }
    } finally { off(); setAsker(async (q) => { asked.push(q.body); return answer; }); }
  });
}

test("where the hooks are git's own (.git/hooks), a git command you allowed runs as you approved it", async () => {
  const { repo, ran, link } = hookedRepo("plain");
  await lists({ allow: ["git *"] }); await forgetShellAllowed();
  await allowShellPattern("git commit *", repo);
  const run = bashFor("artificer").run!;
  const bash = (input: Parameters<typeof run>[0]) => here(() => run(input));
  asked.length = 0; answer = "n";
  await bash({ command: COMMIT, cwd: `links/${link.name}` });
  assert.equal(asked.length, 0);
  assert.ok(existsSync(ran), "your own hook runs with it");
  // A git command that names its repository itself can't have that repository's hooks checked from here: it asks.
  assert.match(String(await bash({ command: "git -C packages commit --allow-empty -q -m elsewhere", cwd: `links/${webLink.name}` })), /declined/);
  assert.match(asked[0], /it names the repository to work in itself/);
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
