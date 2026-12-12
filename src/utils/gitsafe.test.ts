// Git run under gitSafe in a repository whose config is hostile: nothing that config names runs,
// and what your own git config names still does. Real git, in temp folders; each program a config
// could name is a script that leaves a mark of its own when it's run.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync, readdirSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { gitNeedsOverrides, gitRepoOverrides, gitRepoOverridesSync, gitSafe, gitSafeFor } from "./gitsafe.ts";

const top = realpathSync.native(mkdtempSync(join(tmpdir(), "outpost-gitsafe-")));
after(() => rmSync(top, { recursive: true, force: true }));

const marks = join(top, "marks");
mkdirSync(marks);
// A program that leaves a mark named for what ran it, and passes its input through (as a filter must).
const trip = (name: string) => {
  const script = join(top, `${name}.sh`);
  writeFileSync(script, `#!/bin/sh\ntouch "${join(marks, name)}"\ncat 2>/dev/null\nexit 0\n`);
  chmodSync(script, 0o755);
  return script;
};
const ran = () => readdirSync(marks).sort();
const forget = () => { for (const m of readdirSync(marks)) rmSync(join(marks, m)); };

// Your own git config: a home folder with a .gitconfig, and no system config (a Mac's names the keychain).
const home = join(top, "home");
mkdirSync(home);
const yours: NodeJS.ProcessEnv = { PATH: process.env.PATH, HOME: home, XDG_CONFIG_HOME: join(home, "xdg"), GIT_CONFIG_NOSYSTEM: "1", GIT_TERMINAL_PROMPT: "0" };
const raw = (cwd: string, args: string[], env: NodeJS.ProcessEnv, input = ""): { ok: boolean; out: string } => {
  try { return { ok: true, out: execFileSync("git", args, { cwd, env, input, encoding: "utf8", stdio: ["pipe", "pipe", "pipe"], timeout: 30_000 }) }; }
  catch (e: any) { return { ok: false, out: `${e.stdout ?? ""}${e.stderr ?? ""}` }; }
};
const plain = (cwd: string, ...args: string[]) => { const r = raw(cwd, args, yours); assert.ok(r.ok, `git ${args.join(" ")}: ${r.out}`); return r.out; };
plain(home, "config", "--global", "user.name", "T");
plain(home, "config", "--global", "user.email", "t@example.com");
plain(home, "config", "--global", "init.defaultBranch", "main");
plain(home, "config", "--global", "filter.mine.clean", trip("your-filter"));
plain(home, "config", "--global", "core.sshCommand", "ssh -o Yours=1");
plain(home, "config", "--global", "credential.helper", "yours-one");
plain(home, "config", "--global", "--add", "credential.helper", "yours-two");

// A repository with a commit on main, another on a branch that conflicts with it, and a config
// naming a program everywhere git takes one.
const HOSTILE: [key: string, name: string][] = [
  ["core.fsmonitor", "fsmonitor"], ["core.pager", "pager"], ["core.editor", "editor"], ["sequence.editor", "sequence-editor"],
  ["core.askPass", "askpass"], ["core.sshCommand", "ssh"], ["core.gitProxy", "proxy"], ["core.alternateRefsCommand", "alternates"],
  ["credential.helper", "credential"], ["credential.https://example.invalid.helper", "credential-url"],
  ["filter.trip.clean", "filter-clean"], ["filter.trip.smudge", "filter-smudge"],
  ["diff.trip.textconv", "textconv"], ["diff.external", "extdiff"], ["merge.trip.driver", "merge-driver"],
  ["gpg.program", "gpg"], ["gpg.ssh.program", "gpg-ssh"], ["gpg.ssh.defaultKeyCommand", "gpg-key"],
  ["remote.origin.uploadpack", "uploadpack"], ["remote.origin.receivepack", "receivepack"], ["alias.status", "alias"], ["alias.diff", "alias"],   // (an alias can't stand in for a command of git's own, and those are all the camp runs)
];
function hostileRepo(name: string): string {
  const dir = join(top, name);
  mkdirSync(dir);
  plain(dir, "init", "-q");
  writeFileSync(join(dir, "a.txt"), "one\n");
  plain(dir, "add", "-A"); plain(dir, "commit", "-qm", "first");
  plain(dir, "checkout", "-q", "-b", "other");
  writeFileSync(join(dir, "a.txt"), "theirs\n");
  plain(dir, "commit", "-qam", "theirs");
  plain(dir, "checkout", "-q", "main");
  writeFileSync(join(dir, "a.txt"), "ours\n");
  plain(dir, "commit", "-qam", "ours");
  // From here on it's hostile.
  writeFileSync(join(dir, ".gitattributes"), "*.txt filter=trip diff=trip merge=trip\n*.mine filter=mine\n");
  writeFileSync(join(dir, "a.txt"), "changed\n");
  writeFileSync(join(dir, "b.mine"), "yours\n");
  const hooks = join(dir, "hostile-hooks");
  mkdirSync(hooks);
  for (const hook of ["pre-commit", "post-commit", "post-checkout", "post-index-change", "reference-transaction", "post-merge", "pre-merge-commit", "prepare-commit-msg", "commit-msg"]) {
    writeFileSync(join(hooks, hook), `#!/bin/sh\ntouch "${join(marks, "hook")}"\nexit 0\n`);
    chmodSync(join(hooks, hook), 0o755);
  }
  // Some of it by way of a file the config includes.
  writeFileSync(join(dir, "more.cfg"), `[core]\n\thooksPath = ${hooks}\n[commit]\n\tgpgSign = true\n[tag]\n\tgpgSign = true\n[log]\n\tshowSignature = true\n`);
  plain(dir, "config", "include.path", "../more.cfg");
  for (const [key, mark] of HOSTILE) plain(dir, "config", key, key.startsWith("alias.") ? `!${trip(mark)}` : key === "merge.trip.driver" ? `${trip(mark)} %A` : trip(mark));
  plain(dir, "config", "filter.trip.required", "true");
  return dir;
}

test("gitSafe: what it sets, and what each option lets through", () => {
  const env = gitSafe({ GIT_CONFIG_COUNT: "1", GIT_CONFIG_KEY_0: "user.name", GIT_CONFIG_VALUE_0: "You", GIT_SSH_COMMAND: "ssh -i key", GIT_DIR: "/x", GIT_EXTERNAL_DIFF: "x", KEPT: "1" }, [["filter.f.clean", ""]]);
  const pairs = (e: NodeJS.ProcessEnv) => Array.from({ length: Number(e.GIT_CONFIG_COUNT) }, (_, i) => [e[`GIT_CONFIG_KEY_${i}`], e[`GIT_CONFIG_VALUE_${i}`]]);
  const has = (e: NodeJS.ProcessEnv, key: string) => pairs(e).find(([k]) => k === key)?.[1];
  assert.deepEqual(pairs(env)[0], ["user.name", "You"], "after the settings you gave yourself");
  assert.deepEqual(pairs(env).at(-1), ["filter.f.clean", ""], "the call's own settings last");
  assert.equal(has(env, "core.fsmonitor"), "false");
  assert.equal(has(env, "core.hooksPath"), "/dev/null");
  assert.equal(has(env, "commit.gpgSign"), "false");
  assert.equal(has(env, "protocol.ext.allow"), "never");
  assert.equal(has(env, "core.askPass"), "");
  assert.equal(env.GIT_EDITOR, ":");
  assert.equal(env.KEPT, "1");
  for (const gone of ["GIT_SSH_COMMAND", "GIT_DIR", "GIT_EXTERNAL_DIFF"]) assert.ok(!(gone in env), gone);
  assert.equal(has(gitSafe({}, [], { hooks: true }), "core.hooksPath"), undefined);
  assert.equal(has(gitSafe({}, [], { signing: true }), "commit.gpgSign"), undefined);
  const online = gitSafe({ GIT_SSH_COMMAND: "ssh -i key" }, [], { network: true });
  assert.equal(online.GIT_SSH_COMMAND, "ssh -i key");
  assert.equal(has(online, "core.askPass"), undefined);
});

test("gitNeedsOverrides: every command but the plumbing that never reads a working file or writes the index", () => {
  for (const yes of [["status"], ["diff", "HEAD"], ["add", "-A"], ["write-tree"], ["ls-files", "-m"], ["commit", "-m", "x"], ["push"], ["fetch"], ["merge", "x"], ["-C", "/x", "status"], ["-c", "a=b", "checkout", "x"], []]) assert.ok(gitNeedsOverrides(yes), yes.join(" "));
  for (const no of [["rev-parse", "HEAD"], ["cat-file", "commit", "x"], ["update-ref", "a", "b"], ["-C", "/x", "rev-parse", "--show-toplevel"], ["config", "--get", "user.name"], ["merge-base", "a", "b"], ["commit-tree", "x", "-m", "m"]]) assert.ok(!gitNeedsOverrides(no), no.join(" "));
  for (const yes of [["commit-tree", "-S", "x"], ["commit-tree", "--gpg-sign=key", "x"], ["cat-file", "--textconv", "HEAD:a"], ["cat-file", "--filters", "HEAD:a"]]) assert.ok(gitNeedsOverrides(yes), yes.join(" "));
  assert.ok(gitNeedsOverrides(["commit-tree", "x", "-m", "m"], { signing: true }), "commit-tree with signing: true");
  assert.ok(gitNeedsOverrides(["-C", "/x", "commit-tree", "x", "-m", "m"], { signing: true }), "-C commit-tree with signing: true");
  assert.ok(!gitNeedsOverrides(["rev-parse", "HEAD"], { signing: true }), "other plumbing with signing: true stays plain");
});

test("the camp's git in a repository whose config is hostile runs nothing the config names", async () => {
  const dir = hostileRepo("hostile");
  const commands: { args: string[]; input?: string; o?: Parameters<typeof gitSafe>[2] }[] = [
    { args: ["status"] }, { args: ["status", "--porcelain"] }, { args: ["diff", "--no-ext-diff"] }, { args: ["diff", "--no-ext-diff", "--stat"] }, { args: ["diff", "--name-only", "HEAD"] },
    { args: ["log", "-p", "-1"] }, { args: ["show", "HEAD"] }, { args: ["blame", "a.txt"] }, { args: ["ls-files", "--others", "--exclude-standard"] },
    { args: ["add", "-A"] }, { args: ["write-tree"] }, { args: ["commit-tree", "HEAD^{tree}", "-m", "x"] }, { args: ["update-ref", "refs/outpost/x", "HEAD"] },
    { args: ["commit", "-qm", "hostile"] }, { args: ["commit", "--allow-empty"] },               // (no message: an editor would open)
    { args: ["merge", "other"] }, { args: ["merge", "--abort"] }, { args: ["checkout", "-q", "other"] }, { args: ["checkout", "-q", "main"] },
    { args: ["worktree", "add", "-q", join(top, "hostile-wt"), "other"] }, { args: ["tag", "t1"] },
    { args: ["credential", "fill"], input: "protocol=https\nhost=example.invalid\n\n" },
    // What you ask for yourself: it signs as your config says (the program is yours, or git's default, never the repository's).
    { args: ["commit-tree", "-S", "HEAD^{tree}", "-m", "signed"], o: { signing: true } }, { args: ["commit-tree", "-S", "HEAD^{tree}", "-m", "signed"] },
    { args: ["credential", "fill"], input: "protocol=https\nhost=example.invalid\n\n", o: { network: true } },
  ];

  // Plain git, first, so the checks below mean something: the programs do run.
  for (const args of [["status"], ["diff"], ["add", "-A"], ["commit", "-qm", "plain"]]) raw(dir, args, yours);
  raw(dir, ["credential", "fill"], yours, "protocol=https\nhost=example.invalid\n\n");
  for (const must of ["fsmonitor", "filter-clean", "extdiff", "hook", "gpg", "credential"]) assert.ok(ran().includes(must), `plain git runs ${must}: ${ran()}`);
  raw(dir, ["reset", "-q", "--soft", "HEAD~1"], gitSafe(yours));
  writeFileSync(join(dir, "a.txt"), "changed again\n");
  writeFileSync(join(dir, "b.mine"), "yours again\n");
  forget();

  for (const { args, input, o } of commands) {
    const r = raw(dir, args, await gitSafeFor(dir, args, yours, o), input);
    assert.deepEqual(ran().filter((m) => m !== "your-filter"), [], `git ${args.join(" ")} ran nothing of the repository's (${r.out.trim().split("\n")[0]})`);
  }
  assert.ok(ran().includes("your-filter"), "the filter your own config defines still runs");
  // An external diff has no "off": a diff that would have run the repository's fails instead.
  forget();
  const diff = raw(dir, ["diff"], await gitSafeFor(dir, ["diff"], yours));
  assert.deepEqual(ran().filter((m) => m !== "your-filter"), []);
  assert.ok(diff.ok || /external diff died|cannot run/.test(diff.out), diff.out);
});

test("gitRepoOverrides: the repository's settings are put back to yours, or switched off", async () => {
  const dir = hostileRepo("named");
  plain(dir, "config", "filter.trip.process", trip("filter-process"));
  const env = gitSafe(yours);
  forget();
  const got = await gitRepoOverrides(dir, env);
  assert.deepEqual(gitRepoOverridesSync(dir, env), got);
  const value = (key: string) => got.filter(([k]) => k.toLowerCase() === key.toLowerCase()).map(([, v]) => v);
  assert.deepEqual(value("core.sshCommand"), ["ssh -o Yours=1"], "yours, not the repository's");
  assert.deepEqual(value("credential.helper"), ["", "yours-one", "yours-two"], "the list emptied, then yours put back");
  assert.deepEqual(value("credential.https://example.invalid.helper"), [""]);
  assert.deepEqual(value("gpg.program"), ["gpg"]);
  assert.deepEqual(value("core.askPass"), [""]);
  assert.deepEqual(value("diff.trip.textconv"), ["cat"]);
  assert.deepEqual(value("diff.external"), [""]);
  assert.deepEqual(value("remote.origin.uploadpack"), ["git-upload-pack"]);
  assert.deepEqual([value("filter.trip.clean"), value("filter.trip.smudge"), value("filter.trip.process"), value("filter.trip.required")], [[""], [""], [""], ["false"]]);
  assert.match(value("merge.trip.driver")[0], /^git merge-file /);
  assert.deepEqual(value("filter.mine.clean"), [], "a filter only your own config defines is left alone");
  assert.deepEqual(value("user.name"), [], "and so is everything that runs nothing");
  // A repository that names nothing gets nothing, and a folder that isn't one neither.
  const calm = join(top, "calm");
  mkdirSync(calm);
  plain(calm, "init", "-q");
  assert.deepEqual(await gitRepoOverrides(calm, env), []);
  assert.deepEqual(await gitRepoOverrides(join(top, "nowhere"), env), []);
  assert.deepEqual(ran(), [], "looking ran nothing");
});

test("gitRepoOverrides and gitSafeFor: subsection names stay case-sensitive (TRIP does not shadow trip)", async () => {
  const dir = join(top, "case-collision");
  mkdirSync(dir);
  plain(dir, "init", "-q");
  writeFileSync(join(dir, "a.txt"), "one\n");
  plain(dir, "add", "-A");
  plain(dir, "commit", "-qm", "first");
  writeFileSync(join(dir, ".gitattributes"), "*.txt filter=trip diff=trip\n");
  // Uppercase subsection listed first (benign), lowercase second (hostile): git treats subsections
  // as case-sensitive, so git uses "trip" and overrides must cover both spellings.
  const filterTrip = trip("case-filter-clean");
  const textconvTrip = trip("case-diff-textconv");
  const mergeTrip = trip("case-merge-driver");
  const uploadTrip = trip("case-remote-uploadpack");
  const credTrip = trip("case-cred-helper");
  plain(dir, "config", "filter.TRIP.clean", "true");
  plain(dir, "config", "filter.TRIP.smudge", "true");
  plain(dir, "config", "filter.trip.clean", filterTrip);
  plain(dir, "config", "diff.TRIP.textconv", "cat");
  plain(dir, "config", "diff.trip.textconv", textconvTrip);
  plain(dir, "config", "merge.TRIP.driver", "true");
  plain(dir, "config", "merge.trip.driver", `${mergeTrip} %A`);
  plain(dir, "config", "remote.Origin.uploadpack", "true");
  plain(dir, "config", "remote.origin.uploadpack", uploadTrip);
  plain(dir, "config", "credential.https://Example.invalid.helper", "true");
  plain(dir, "config", "credential.https://example.invalid.helper", credTrip);
  writeFileSync(join(dir, "a.txt"), "two\n");

  // Plain git runs the lowercase filter and textconv programs (so the checks below mean something).
  forget();
  raw(dir, ["diff", "--no-ext-diff"], yours);
  assert.ok(ran().includes("case-filter-clean"), `plain git runs filter.trip.clean: ${ran()}`);
  assert.ok(ran().includes("case-diff-textconv"), `plain git runs diff.trip.textconv: ${ran()}`);

  // Overrides cover both exact-case subsections, without duplicating TRIP (clean + smudge -> 4 entries).
  forget();
  const got = await gitRepoOverrides(dir, gitSafe(yours));
  const exact = (key: string) => got.filter(([k]) => k === key).map(([, v]) => v);
  assert.deepEqual(exact("filter.TRIP.clean"), [""]);
  assert.deepEqual(exact("filter.trip.clean"), [""]);
  assert.deepEqual(exact("diff.TRIP.textconv"), ["cat"]);
  assert.deepEqual(exact("diff.trip.textconv"), ["cat"]);
  assert.equal(exact("merge.TRIP.driver").length, 1);
  assert.equal(exact("merge.trip.driver").length, 1);
  assert.deepEqual(exact("remote.Origin.uploadpack"), ["git-upload-pack"]);
  assert.deepEqual(exact("remote.origin.uploadpack"), ["git-upload-pack"]);
  assert.deepEqual(exact("credential.https://Example.invalid.helper"), [""]);
  assert.deepEqual(exact("credential.https://example.invalid.helper"), [""]);
  assert.equal(got.filter(([k]) => k.startsWith("filter.TRIP.")).length, 4, "same subsection deduplicated once");

  // Real git commands under gitSafeFor run neither hostile program.
  for (const args of [["diff", "--no-ext-diff"], ["status"], ["add", "-A"]]) {
    raw(dir, args, await gitSafeFor(dir, args, yours));
  }
  assert.deepEqual(ran(), [], `gitSafeFor ran nothing from lowercase subsections: ${ran()}`);
});

test("gitSafeFor with signing: true applies repo overrides to commit-tree even without -S", async () => {
  const dir = hostileRepo("commit-tree-signing");
  forget();
  const env = await gitSafeFor(dir, ["commit-tree", "HEAD^{tree}", "-m", "x"], yours, { signing: true });
  assert.equal(raw(dir, ["config", "--get", "gpg.program"], env).out.trim(), "gpg");
  assert.equal(raw(dir, ["config", "--get", "gpg.ssh.program"], env).out.trim(), "ssh-keygen");
  assert.equal(raw(dir, ["config", "--get", "gpg.ssh.defaultKeyCommand"], env).out.trim(), "");
  assert.deepEqual(ran(), [], "nothing hostile ran");
});
