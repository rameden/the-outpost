// The crew's own shell, as the outpost's GitHub account: a `gh` or a `git push` in a command the
// crew runs (the bash tool, a job's script) goes out as the login the outpost chose, not the
// machine's active one, and the token is never in that shell's environment or in what a command
// printed. An outpost that never chose is exactly as it was.
// The stand-in gh (tests/fixtures/fake-gh.sh) is the `gh` on the PATH here, as yours is, so the
// camp's own gh (src/shims/gh) has to find it there, past itself.
import { test as nodeTest, after } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, statSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { enterSandbox, REPO, NEEDS_SH, WINDOWS } from "./helpers/sandbox.ts";

// Every test here runs against a shell-script stand-in (see NEEDS_SH): on Windows they're left out, and say so.
const test = (name: string, fn: () => void | Promise<void>) => nodeTest(name, { skip: NEEDS_SH }, fn);

const camp = realpathSync.native(enterSandbox("github-shell"));
const scratch = realpathSync.native(mkdtempSync(join(tmpdir(), "mae-gh-shell-")));
const state = join(scratch, "active"), log = join(scratch, "gh.log");
const FAKE = join(REPO, "tests/fixtures/fake-gh.sh");
const SHIM = join(REPO, "src", "shims", "gh");
const TWO = "rameden rameden-melt";
const bin = join(scratch, "bin"), empty = join(scratch, "empty");
mkdirSync(bin); mkdirSync(empty);
if (!WINDOWS) symlinkSync(FAKE, join(bin, "gh"));
const PATH = `${bin}${delimiter}${process.env.PATH}`;
process.env.PATH = PATH;
delete process.env.CAMP_GH;
process.env.FAKE_GH_STATE = state;
process.env.FAKE_GH_LOG = log;
process.env.FAKE_GH_ACCOUNTS = TWO;
// A token of your own in the environment would be one more account: these tests start without.
delete process.env.GH_TOKEN;
delete process.env.GITHUB_TOKEN;
delete process.env.CAMP_SHELL_ENV_ALLOW;
// Run from a crew's shell in an outpost that chose an account (the crew testing the camp itself),
// these would arrive already set.
delete process.env.OUTPOST_GITHUB_LOGIN;
for (const name of Object.keys(process.env)) if (name.startsWith("GIT_CONFIG_")) delete process.env[name];

const { githubShellEnv, switchGithub } = await import("../src/github.ts");
const { setGithubLogin } = await import("../src/settings.ts");
const { childEnv, sandboxKind } = await import("../src/sandbox.ts");
const { runShell, bashFor, readOnlyPlanFor, rl } = await import("../src/tools.ts");
const { setAsker } = await import("../src/ask.ts");
const { saveJobs, loadJobs, approveScript } = await import("../src/jobs.ts");
const { runJobScript } = await import("../src/scheduler.ts");
after(() => { rl.close(); });

const ranAs = () => (existsSync(log) ? readFileSync(log, "utf8").trim().split("\n").filter(Boolean) : []);
const namesIn = (out: string) => out.split("\n").map((l) => l.split("=")[0]);
// Each test starts as an outpost that has never chosen, with both accounts signed in.
const fresh = () => { setGithubLogin(null); process.env.FAKE_GH_ACCOUNTS = TWO; rmSync(log, { force: true }); };
// …or as one that chose rameden-melt, while gh's active account is still rameden.
const chosen = async () => { fresh(); await switchGithub("rameden-melt"); rmSync(log, { force: true }); };
const signedOut = /rameden-melt is this outpost's GitHub account, but gh is no longer signed in to it, so nothing was sent to GitHub/;
// What git would send github.com: asked the way a push asks. `whose` prints only whose token it is.
const ASK_GIT = `printf 'protocol=https\\nhost=github.com\\n\\n' | git credential fill`;
const whose = `${ASK_GIT} | sed -n 's/^password=tok-//p'`;

test("an outpost that never chose: its shell is exactly as it was", async () => {
  fresh();
  const env = childEnv();
  assert.equal(githubShellEnv(env), env, "the same environment, untouched");
  const names = namesIn(await runShell("env"));
  assert.ok(!names.includes("OUTPOST_GITHUB_LOGIN"));
  assert.deepEqual(names.filter((n) => n.startsWith("GIT_CONFIG_")), [], "git is left to your own setup");
  assert.equal(await runShell('printf %s "$PATH"'), PATH);
  assert.equal(await runShell("command -v gh"), join(bin, "gh"), "your gh, not the camp's");
  assert.equal(await runShell("gh api user"), "rameden", "gh's active account, as always");
  assert.deepEqual(ranAs(), ["rameden: api user"]);
});

test("an outpost that chose: gh and git in a command the crew runs go out as its account", async () => {
  await chosen();
  assert.ok(statSync(SHIM).mode & 0o111, "the camp's gh can be run");
  assert.equal(await runShell("command -v gh"), SHIM, "the camp's gh comes first");
  assert.equal(await runShell("gh api user"), "rameden-melt");
  assert.equal(await runShell('gh pr create --title "From the shell" --body "What changed."'), "https://github.com/acme/web/pull/7");
  assert.equal(await runShell("sh -c 'gh api user'"), "rameden-melt", "a shell started by the command too");
  assert.deepEqual(ranAs(), ["rameden-melt: api user", "rameden-melt: pr create --title From the shell --body What changed.", "rameden-melt: api user"]);
  assert.match(await runShell("gh auth status"), /"login":"rameden-melt","active":true/, "it can say who it works as");

  // A push: git asks the camp's gh for github.com's sign-in, and gets the outpost's account.
  assert.equal(await runShell(whose), "rameden-melt");
  assert.match(await runShell(ASK_GIT), /^username=x-access-token$/m);
  // A remote written for ssh goes over https (an ssh key is an account the outpost has no say in). Other hosts are left alone.
  assert.equal(await runShell("git ls-remote --get-url git@github.com:acme/web.git"), "https://github.com/acme/web.git");
  assert.equal(await runShell("git ls-remote --get-url ssh://git@github.com/acme/web.git"), "https://github.com/acme/web.git");
  assert.equal(await runShell("git ls-remote --get-url git@gitlab.com:acme/web.git"), "git@gitlab.com:acme/web.git");

  // gh's own active account never moved, and the camp's gh (CAMP_GH) is the one that's used when it's named.
  assert.equal(existsSync(state), false, "`gh auth switch` never ran");
  process.env.CAMP_GH = FAKE;
  try { assert.equal(await runShell("gh api user", { env: { PATH: empty } }), "rameden-melt"); }
  finally { delete process.env.CAMP_GH; }
});

test("git settings you already had are kept, and the account's come after them", async () => {
  await chosen();
  process.env.GIT_CONFIG_COUNT = "1"; process.env.GIT_CONFIG_KEY_0 = "user.name"; process.env.GIT_CONFIG_VALUE_0 = "Someone";
  try {
    assert.equal(await runShell("git config user.name"), "Someone");
    assert.equal(await runShell("echo $GIT_CONFIG_COUNT"), "5");
    assert.equal(await runShell(whose), "rameden-melt");
  } finally {
    delete process.env.GIT_CONFIG_COUNT; delete process.env.GIT_CONFIG_KEY_0; delete process.env.GIT_CONFIG_VALUE_0;
  }
});

test("the token is never in the shell's environment, nor in a tool's result", async () => {
  await chosen();
  const env = githubShellEnv(childEnv());
  assert.equal(env.OUTPOST_GITHUB_LOGIN, "rameden-melt", "the shell is told the login, and that's all");
  assert.equal(env.GH_TOKEN, undefined);
  assert.equal(env.GITHUB_TOKEN, undefined);
  assert.ok(!JSON.stringify(env).includes("tok-"));
  const printed = await runShell("env");
  assert.ok(!printed.includes("tok-"));
  assert.deepEqual(namesIn(printed).filter((n) => /TOKEN/i.test(n)), []);
  if (sandboxKind()) assert.ok(!(await runShell("env", { sandbox: readOnlyPlanFor(camp) })).includes("tok-"), "sandboxed too");
  if (sandboxKind() === "seatbelt") assert.equal(await runShell("gh api user", { sandbox: readOnlyPlanFor(camp) }), "rameden-melt", "the camp's gh runs in the sandbox as well");

  // As a crew member runs them, through the bash tool: what comes back is what the model reads.
  setAsker(async () => "y");
  const bash = bashFor("artificer").run!;
  const run = async (command: string) => String(await bash({ command }));
  const said = {
    whoami: await run("gh api user"),
    env: await run("env"),
    status: await run("gh auth status"),
    traced: await run('sh -x "$(command -v gh)" api user'), // a shell that prints each command as it runs it
    token: await run("gh auth token"),
    another: await run("gh auth token --hostname github.com --user rameden"),
    around: await run("gh auth --hostname github.com token"),
    shown: await run("gh auth status --show-token"),
    short: await run("gh auth status -t"),
    together: await run("gh auth status -at"),
    host: await run("gh auth status -hgithub.com"), // -h takes the host: the t in it is no flag
    switched: await run("gh auth switch --user rameden"),
  };
  assert.equal(said.whoami, "rameden-melt");
  assert.match(said.traced, /rameden-melt$/);
  for (const [what, text] of Object.entries(said)) assert.ok(!text.includes("tok-"), `no token in the result of "${what}"`);
  // The ones that would print it, or move the machine's account, aren't run, and say why.
  for (const text of [said.token, said.another, said.around]) assert.match(text, /^Exit code 1\n`gh auth token` isn't run here: it would print rameden-melt's GitHub token into the conversation/);
  assert.match(said.shown, /^Exit code 1\n`gh auth status --show-token` isn't run here/);
  assert.match(said.short, /^Exit code 1\n`gh auth status -t` isn't run here/);
  assert.match(said.together, /^Exit code 1\n`gh auth status -t` isn't run here/);
  assert.match(said.host, /"login":"rameden-melt","active":true/);
  assert.match(said.switched, /^Exit code 1\n`gh auth switch` isn't run here: it changes the GitHub account for the whole machine/);
  assert.equal(existsSync(state), false, "gh's active account is as it was");
  assert.deepEqual(ranAs().filter((l) => / auth /.test(l)), [], "and none of them reached gh");
  // Words that only look like one of those are still an ordinary command.
  assert.match(await run("gh search issues auth token"), /unexpected: search issues auth token/);
  assert.equal(ranAs().at(-1), "rameden-melt: search issues auth token");
  // Nor did any of it leave a token with the camp itself.
  assert.ok(!JSON.stringify(process.env).includes("tok-"));
  assert.ok(!readFileSync(join(camp, "camp", "settings.json"), "utf8").includes("tok-"));
});

test("CAMP_SHELL_ENV_ALLOW lets through what it did, and no more", async () => {
  await chosen();
  process.env.GH_TOKEN = "tok-rameden"; // a token of your own, in the camp's environment
  process.env.SHELL_TEST_TOKEN = "leak-one";
  try {
    // Not named: left out, as before. gh still works, as the outpost's account.
    let names = namesIn(await runShell("env"));
    assert.ok(!names.includes("GH_TOKEN") && !names.includes("SHELL_TEST_TOKEN"));
    assert.equal(await runShell("gh api user"), "rameden-melt");
    // Named: passed on, as before, and only the one you named.
    process.env.CAMP_SHELL_ENV_ALLOW = "GH_TOKEN";
    assert.equal(childEnv().GH_TOKEN, "tok-rameden");
    assert.equal(childEnv().OUTPOST_GITHUB_LOGIN, undefined, "childEnv itself adds nothing");
    names = namesIn(await runShell("env"));
    assert.ok(names.includes("GH_TOKEN") && !names.includes("SHELL_TEST_TOKEN"));
    assert.equal(await runShell("echo $GH_TOKEN"), "tok-rameden");
    // The outpost's account still wins over it, for gh and for git: one outpost, one account.
    assert.equal(await runShell("gh api user"), "rameden-melt");
    assert.equal(await runShell(whose), "rameden-melt");
    // An outpost that never chose goes by the token you let through, as it did.
    setGithubLogin(null);
    rmSync(log, { force: true });
    assert.equal(await runShell("gh api user"), "rameden");
    setGithubLogin("rameden-melt");
  } finally {
    delete process.env.GH_TOKEN; delete process.env.SHELL_TEST_TOKEN; delete process.env.CAMP_SHELL_ENV_ALLOW;
  }
});

test("signed out of the chosen account: gh and a push in the shell say so, and nothing runs as another", async () => {
  await chosen();
  process.env.FAKE_GH_ACCOUNTS = "rameden"; // you ran `gh auth logout` for rameden-melt
  const opened = await runShell('gh pr create --title "Late" --body "Body."');
  assert.match(opened, /^Exit code 4\n/);
  assert.match(opened, signedOut);
  assert.match(await runShell("gh api user"), signedOut);
  assert.deepEqual(ranAs(), [], "gh was never started as the account that's still signed in");
  // git is told to stop there: no other helper is tried and nothing is asked at a terminal.
  const push = await runShell(ASK_GIT);
  assert.match(push, /^Exit code 128\n/);
  assert.match(push, signedOut);
  assert.match(push, /told us to quit/);
  assert.doesNotMatch(push, /password=/);
  assert.equal(existsSync(state), false);
  // Choosing the account that's signed in puts it right.
  await switchGithub("rameden");
  rmSync(log, { force: true });
  assert.equal(await runShell("gh api user"), "rameden");
  assert.equal(await runShell(whose), "rameden");
});

test("no gh to hand over to: it's said, instead of the camp's gh finding itself", async () => {
  await chosen();
  const out = await runShell("gh api user", { env: { PATH: empty } });
  assert.match(out, /^Exit code 127\nThe GitHub CLI \(gh\) isn't installed/);
});

test("a job's script runs as the outpost's account too", async () => {
  await chosen();
  saveJobs([{ name: "prs", schedule: "every 1h", task: "Say who opened them.", created: "2026-01-01T00:00:00.000Z", enabled: true, script: "gh api user; env" }]);
  approveScript("prs", "gh api user; env");
  const outcome = await runJobScript(loadJobs().find((j) => j.name === "prs")!);
  assert.equal(outcome.kind, "output");
  const text = outcome.kind === "output" ? outcome.text : "";
  assert.match(text, /^rameden-melt\n/);
  assert.match(text, /^OUTPOST_JOB=prs$/m);
  assert.ok(!text.includes("tok-"), "and its output, which goes into the task, has no token");
  assert.deepEqual(ranAs(), ["rameden-melt: api user"]);
});
