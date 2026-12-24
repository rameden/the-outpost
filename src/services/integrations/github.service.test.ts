// The GitHub account an outpost works as: its own choice among the accounts gh is signed in to,
// kept with its settings, and used for every gh the camp runs and every push, without ever
// changing gh's active account (which your terminal and your other outposts go by).
// A stand-in gh has two accounts with a token each ("tok-<login>") and writes down which one each
// command ran as, so your real gh sign-in is never touched.
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { enterSandbox, REPO } from "../../../tests/helpers/sandbox.ts";


const camp = enterSandbox("github");
const scratch = realpathSync.native(mkdtempSync(join(tmpdir(), "outpost-gh-")));
const state = join(scratch, "active"), log = join(scratch, "gh.log");
const FAKE = join(REPO, "tests/fixtures/fake-gh.sh");
const TWO = "rameden rameden-melt";
process.env.CAMP_GH = FAKE;
process.env.FAKE_GH_STATE = state;
process.env.FAKE_GH_LOG = log;
process.env.FAKE_GH_ACCOUNTS = TWO;
// A token of your own in the environment would be one more account: these tests start without.
delete process.env.GH_TOKEN;
delete process.env.GITHUB_TOKEN;
delete process.env.CAMP_SHELL_ENV_ALLOW;

const { gh, githubCrewEnv, githubEnv, githubGitEnv, githubIdentity, githubStatus, switchGithub } = await import("./github.service.ts");
const { githubLogin, setApprovalLevel, setGithubLogin, setShellLists, setShellReviewer } = await import("../outposts/settings.service.ts");
const { childEnv, sandboxAvailable } = await import("../run/sandbox.service.ts");
const { OpJournal, OPS_DIR, journaled } = await import("../run/oplog.service.ts");
const procs = await import("../run/procs.service.ts");
const { setReviewModel } = await import("../run/reviewer.service.ts");
const { setAsker } = await import("../run/ask.service.ts");
const { withExpedition, withQuest } = await import("../run/context.service.ts");
const { addLink } = await import("../projects/links.service.ts");
const repos = await import("../projects/repos.service.ts");
const { pullRequestFor } = await import("../../tools/prtool.tool.ts");
// The crew's tools bring the terminal's line reader with them: closed at the end, so the run can finish.
const { bashFor, rl } = await import("../../tools/tools.tool.ts");
after(async () => { await procs.resetProcsForTests(); rl.close(); });

const ACCOUNTS = [{ login: "rameden", active: true, ok: true }, { login: "rameden-melt", active: false, ok: true }];
const ranAs = () => (existsSync(log) ? readFileSync(log, "utf8").trim().split("\n").filter(Boolean) : []);
const whoAmI = async () => (await gh(["api", "user"])).trim();
const settingsFile = () => readFileSync(join(camp, "camp", "settings.json"), "utf8");
// Each test starts as an outpost that has never chosen, with both accounts signed in.
const fresh = () => { setGithubLogin(null); process.env.FAKE_GH_ACCOUNTS = TWO; rmSync(log, { force: true }); };
const signedOut = /rameden-melt is this outpost's GitHub account, but gh is no longer signed in to it/;

test("an outpost that never chose goes by gh's active account, with nothing added to what its commands see", async () => {
  fresh();
  assert.deepEqual(await githubStatus(), { available: true, accounts: ACCOUNTS, login: "rameden", pinned: false, signedOut: false });
  assert.equal(await whoAmI(), "rameden");
  const env = await githubEnv();
  assert.equal(env.GH_TOKEN, undefined);
  assert.equal(env.GH_PROMPT_DISABLED, "1");
  const forGit = await githubGitEnv();
  assert.equal(forGit.GIT_CONFIG_COUNT, process.env.GIT_CONFIG_COUNT, "git is left to your own setup");
  assert.deepEqual(await githubIdentity(), { login: "rameden" });
});

test("choosing an account changes this outpost only: gh's active account is never switched", async () => {
  fresh();
  const now = await switchGithub(); // with two, no name means the other one
  assert.deepEqual(now, { available: true, accounts: ACCOUNTS, login: "rameden-melt", pinned: true, signedOut: false });
  assert.equal(githubLogin(), "rameden-melt");
  assert.equal(JSON.parse(settingsFile()).githubLogin, "rameden-melt", "kept with this outpost's settings");
  assert.equal(existsSync(state), false, "`gh auth switch` never ran: the machine's active account is as it was");
  assert.equal(await whoAmI(), "rameden-melt", "and gh runs as the chosen one");
  // Back again, by name this time (any case: logins aren't case-sensitive). It stays a choice.
  const back = await switchGithub("Rameden");
  assert.deepEqual([back.available && back.login, back.available && back.pinned], ["rameden", true]);
  assert.equal(await whoAmI(), "rameden");
  assert.equal(existsSync(state), false);
  assert.deepEqual(ranAs(), ["rameden-melt: api user", "rameden: api user"]);
});

test("only accounts gh is signed in to; with three, you name one", async () => {
  fresh();
  await assert.rejects(() => switchGithub("someone-else"), /isn't one of the accounts gh is signed in to \(rameden, rameden-melt\)/);
  await assert.rejects(() => switchGithub("--help"), /isn't one of the accounts/);
  assert.equal(githubLogin(), null, "nothing was chosen");
  process.env.FAKE_GH_ACCOUNTS = "rameden rameden-melt rameden-oss";
  await assert.rejects(() => switchGithub(), /Say which account/);
  const now = await switchGithub("rameden-oss");
  assert.equal(now.available && now.login, "rameden-oss");
  assert.throws(() => setGithubLogin("-u evil"), /isn't a GitHub login/);
});

test("the chosen account's token goes to the one gh or git child, and nowhere else", async () => {
  fresh();
  await switchGithub("rameden-melt");
  process.env.GITHUB_TOKEN = "tok-from-your-shell";
  // You already have a setting of your own in the environment, and a helper that answers as someone else.
  process.env.GIT_CONFIG_COUNT = "1";
  process.env.GIT_CONFIG_KEY_0 = "credential.https://github.com.helper";
  process.env.GIT_CONFIG_VALUE_0 = "!f() { echo username=someone-else; echo password=tok-someone-else; }; f";
  try {
    const env = await githubEnv();
    assert.equal(env.GH_TOKEN, "tok-rameden-melt");
    assert.equal(env.GITHUB_TOKEN, undefined, "no second token for the child to go by instead");

    // The camp's own environment never holds it, so nothing it starts can see it: a connector, a
    // language server and a sandboxed command get childEnv and no more.
    assert.equal(process.env.GH_TOKEN, undefined);
    assert.ok(!JSON.stringify(process.env).includes("tok-rameden-melt"));
    assert.ok(!JSON.stringify(childEnv()).includes("tok-rameden"), "what every command starts from has no GitHub token at all");
    assert.equal(childEnv().GH_TOKEN, undefined);
    // Nor is it written down: the setting is the login, and that's all.
    assert.ok(!settingsFile().includes("tok-"));

    // For a push: git asks gh, which answers with the token it was given. Your other helper is forgotten.
    const forGit = await githubGitEnv();
    assert.equal(forGit.GH_TOKEN, "tok-rameden-melt");
    assert.equal(forGit.GIT_CONFIG_COUNT, "5", "added after the one you had");
    assert.equal(forGit.GIT_CONFIG_KEY_0, "credential.https://github.com.helper");
    const answer = execFileSync("git", ["credential", "fill"], { cwd: scratch, env: forGit, input: "protocol=https\nhost=github.com\n\n", encoding: "utf8" });
    assert.match(answer, /^username=x-access-token$/m);
    assert.match(answer, /^password=tok-rameden-melt$/m);
    // A remote written for ssh goes over https (an ssh key is an account the outpost has no say in). Other hosts are left alone.
    const goesTo = (address: string) => execFileSync("git", ["ls-remote", "--get-url", address], { cwd: scratch, env: forGit, encoding: "utf8" }).trim();
    assert.equal(goesTo("git@github.com:acme/web.git"), "https://github.com/acme/web.git");
    assert.equal(goesTo("ssh://git@github.com/acme/web.git"), "https://github.com/acme/web.git");
    assert.equal(goesTo("git@gitlab.com:acme/web.git"), "git@gitlab.com:acme/web.git");
    for (const [name, value] of Object.entries(forGit)) if (name.startsWith("GIT_CONFIG_")) assert.ok(!String(value).includes("tok-rameden-melt"), `${name} holds no token`);
  } finally {
    delete process.env.GITHUB_TOKEN;
    delete process.env.GIT_CONFIG_COUNT; delete process.env.GIT_CONFIG_KEY_0; delete process.env.GIT_CONFIG_VALUE_0;
  }
});

test("signed out of the chosen account: it's said, and nothing runs as another account", async () => {
  fresh();
  await switchGithub("rameden-melt");
  rmSync(log, { force: true });
  process.env.FAKE_GH_ACCOUNTS = "rameden"; // you ran `gh auth logout` for rameden-melt
  assert.deepEqual(await githubStatus(), { available: true, accounts: [{ login: "rameden", active: true, ok: true }], login: "rameden-melt", pinned: true, signedOut: true });
  await assert.rejects(() => gh(["api", "user"]), signedOut);
  await assert.rejects(() => githubEnv(), signedOut);
  await assert.rejects(() => githubGitEnv(), signedOut);
  assert.deepEqual(ranAs(), [], "gh was never started as the account that's still signed in");
  const who = await githubIdentity();
  assert.equal(who?.login, "rameden-melt");
  assert.match(who?.problem ?? "", /no longer signed in to it, so nothing can be pushed or opened as it/);
  // Signed out of everything: still said, since this outpost chose an account.
  process.env.FAKE_GH_ACCOUNTS = "";
  assert.deepEqual(await githubStatus(), { available: true, accounts: [], login: "rameden-melt", pinned: true, signedOut: true });
  await assert.rejects(() => switchGithub("rameden"), /gh isn't signed in to any account/);
  // The way out is yours: choose the one that's signed in (or sign in again).
  process.env.FAKE_GH_ACCOUNTS = "rameden";
  const now = await switchGithub();
  assert.deepEqual([now.available && now.login, now.available && now.signedOut], ["rameden", false]);
  assert.equal(await whoAmI(), "rameden");
});

test("no gh, or not signed in and nothing chosen: the button stays hidden", async () => {
  fresh();
  process.env.CAMP_GH = join(REPO, "tests/fixtures/no-such-gh");
  try {
    assert.deepEqual(await githubStatus(), { available: false, reason: "The GitHub CLI (gh) isn't installed." });
    assert.equal(await githubIdentity(), null);
  } finally {
    process.env.CAMP_GH = FAKE;
  }
  process.env.FAKE_GH_ACCOUNTS = "";
  assert.match((await githubStatus() as { reason: string }).reason, /isn't signed in to github.com/);
});

// ---------- Pushes and pull requests ----------
const repo = join(scratch, "web");
mkdirSync(repo);
const git = (cwd: string, ...args: string[]) => execFileSync("git", args, { cwd, encoding: "utf8" }).trim();
git(scratch, "init", "-q", "--bare", "remote.git");
git(repo, "init", "-q", "-b", "main");
git(repo, "config", "user.email", "test@example.com");
git(repo, "config", "user.name", "Test");
git(repo, "config", "user.signingkey", ""); // no key here, whatever this computer signs with: these commits aren't signed
writeFileSync(join(repo, "app.txt"), "v1\n");
git(repo, "add", "-A");
git(repo, "commit", "-qm", "first");
git(repo, "remote", "add", "origin", join(scratch, "remote.git"));
const link = addLink(repo, "write");
const w = { link: link.name, path: repo };
// The last commit the remote has on a branch, or null when it doesn't have the branch.
const onRemote = (branch: string) => {
  try { return execFileSync("git", ["log", "-1", "--format=%s", branch, "--"], { cwd: join(scratch, "remote.git"), encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim(); }
  catch { return null; }
};
const change = (branch: string | null, text: string) => {
  if (branch) git(repo, "switch", "-q", "-c", branch);
  writeFileSync(join(repo, "app.txt"), `${text}\n`);
  git(repo, "commit", "-qam", text);
};

test("a pull request is pushed and opened as the chosen account", async () => {
  fresh();
  await switchGithub("rameden-melt");
  rmSync(log, { force: true });
  change("open-button", "Add the Open button");
  assert.equal(await repos.openPullRequest(w, "Add the Open button", "What changed."), "https://github.com/acme/web/pull/7");
  assert.equal(onRemote("open-button"), "Add the Open button");
  assert.deepEqual(ranAs(), ["rameden-melt: pr create --head open-button --title Add the Open button --body What changed."]);
  assert.equal(existsSync(state), false, "and gh's active account is still the other one");
  change(null, "Handle the keyboard");
  assert.match(await repos.pushWorkspace(w), /^[0-9a-f]{7,} to origin\/open-button$/);
  assert.equal(onRemote("open-button"), "Handle the keyboard");
});

test("signed out of the chosen account: no push and no pull request, rather than going out as another", async () => {
  fresh();
  await switchGithub("rameden-melt");
  rmSync(log, { force: true });
  process.env.FAKE_GH_ACCOUNTS = "rameden";
  git(repo, "switch", "-q", "open-button");
  change(null, "Not to be pushed");
  await assert.rejects(repos.pushWorkspace(w), signedOut);
  assert.equal(onRemote("open-button"), "Handle the keyboard", "the remote has nothing new");
  change("second-branch", "Another change");
  await assert.rejects(repos.openPullRequest(w, "Another change", "Body."), signedOut);
  assert.equal(onRemote("second-branch"), null, "the branch was never pushed");
  assert.deepEqual(ranAs(), [], "and no pull request was opened as rameden");
  // Choose the account that is signed in, and it goes out as that one.
  await switchGithub("rameden");
  assert.equal(await repos.openPullRequest(w, "Another change", "Body."), "https://github.com/acme/web/pull/7");
  assert.equal(onRemote("second-branch"), "Another change");
  assert.deepEqual(ranAs(), ["rameden: pr create --head second-branch --title Another change --body Body."]);
});

test("a pull request can open as a draft", async () => {
  fresh();
  await switchGithub("rameden");
  rmSync(log, { force: true });
  change("draft-branch", "Half done");
  assert.equal(await repos.openPullRequest(w, "Half done", "Body.", { draft: true }), "https://github.com/acme/web/pull/7");
  assert.equal(onRemote("draft-branch"), "Half done");
  assert.deepEqual(ranAs(), ["rameden: pr create --head draft-branch --title Half done --body Body. --draft"]);
});

// The crew's own pull_request tool (prtool.tool.ts) reads through the same gh. With your personal
// account active, a repository only the work account can see used to come back "Could not resolve
// to a Repository"; now the outpost's account does the asking.
test("the crew's pull_request tool reads as the outpost's account, and says why when it's signed out", async () => {
  fresh();
  const read = pullRequestFor("warden").run!;
  const where = `links/${link.name}`;
  await switchGithub("rameden-melt");
  rmSync(log, { force: true });
  await read({ action: "view", pr: "42", in: where });
  await read({ action: "diff", pr: "42", in: where });
  assert.equal(ranAs().length, 2);
  assert.ok(ranAs().every((l) => /^rameden-melt: pr (view|diff) 42\b/.test(l)), ranAs().join("\n"));
  // Signed out: the tool's answer is the reason, gh isn't started, and no token is in the answer.
  rmSync(log, { force: true });
  process.env.FAKE_GH_ACCOUNTS = "rameden";
  const said = String(await read({ action: "view", pr: "42", in: where }));
  assert.match(said, /rameden-melt is this outpost's GitHub account, but gh is no longer signed in to it/);
  assert.ok(!said.includes("tok-"));
  assert.deepEqual(ranAs(), [], "nothing was asked as rameden");
});

// ---------- What the crew runs in its shell ----------
// (By its own name, as the crew types it: the stand-in is the first gh on PATH.)
mkdirSync(join(scratch, "bin"));
symlinkSync(FAKE, join(scratch, "bin", "gh"));
process.env.PATH = `${join(scratch, "bin")}${delimiter}${process.env.PATH}`;
const TOKEN = "tok-rameden-melt";
const MASKED = "[redacted:github-token]";
const crewRuns = async (input: object, tool = bashFor("artificer")) => String(await tool.run!(input));
const inGodMode = async (work: () => Promise<void>) => {
  setApprovalLevel("god");
  try { await work(); } finally { setApprovalLevel("ask"); }
};
const asked = "git ls-remote --get-url git@github.com:acme/web.git";
const forGithub = "printf 'protocol=https\\nhost=github.com\\n\\n' | git credential fill | sed 's/^password=tok-/signed in as /'";

test("a command the crew runs works as the chosen account, for gh and for git, with nothing typed in front", () => inGodMode(async () => {
  fresh();
  await switchGithub("rameden-melt");
  rmSync(log, { force: true });
  assert.equal(await crewRuns({ command: 'gh api user' }), "rameden-melt");
  assert.deepEqual(ranAs(), ["rameden-melt: api user"]);
  assert.match(await crewRuns({ command: forGithub }), /^signed in as rameden-melt$/m, "git is handed the same account");
  assert.equal(await crewRuns({ command: asked + " && true" }), "https://github.com/acme/web.git");
  assert.equal(existsSync(state), false, "gh's active account was never switched");
  // The line the crew used to need still does what it did.
  assert.equal(await crewRuns({ command: 'export GH_TOKEN=$(gh auth token --user rameden); gh api user' }), "rameden");
}));

test("one it starts in the background does too, and its record, its output and its log never hold the token", () => inGodMode(async () => {
  fresh();
  await switchGithub("rameden-melt");
  rmSync(log, { force: true });
  await withExpedition({ id: "e-gh" }, () => withQuest("q-gh", async () => {
    const said = await crewRuns({ command: `: ${TOKEN}; gh api user; echo "$GH_TOKEN"; printf 'tok-rame'; sleep 0.3; echo 'den-melt'; sleep 30`, background: true });
    assert.match(said, /^Started (p\d+) in the background/);
    assert.deepEqual(ranAs(), ["rameden-melt: api user"]);
    const id = said.match(/^Started (p\d+)/)![1];
    const proc = procs.listProcs().find((p) => p.id === id)!;
    const shown = procs.readOutput(id, "test", { from: 0 })!.text;
    const kept = [said, shown, readFileSync(proc.log, "utf8"), readFileSync(procs.PROCS_FILE, "utf8"), proc.command];
    for (const text of kept) assert.ok(!text.includes(TOKEN), text);
    assert.equal(shown, `rameden-melt\n${MASKED}\n${MASKED}\n`, "cut in two as it was printed, and masked all the same");
    assert.ok(proc.command.startsWith(`: ${MASKED};`));
    await procs.stopProc(id, "done", 300);
  }));
}));

test("the token is masked in what a command prints before anything records it: the answer, and the run's journal", () => inGodMode(async () => {
  fresh();
  await switchGithub("rameden-melt");
  const j = new OpJournal("t-gh:artificer", "e1:q1:artificer:1", undefined, "e1");
  j.begin();
  const tool = journaled(bashFor("artificer"), j, () => {});
  assert.equal(await crewRuns({ command: 'echo "$GH_TOKEN"; echo "$GH_TOKEN" >&2; exit 3' }, tool), `Exit code 3\n${MASKED}\n${MASKED}`);
  // Also when it fetches one by hand, as it was told to before.
  assert.equal(await crewRuns({ command: 'gh auth token --user rameden-melt' }, tool), MASKED);
  // And the record kept of a command while it runs, for a start after the outpost is killed.
  await crewRuns({ command: `: ${TOKEN}; sleep 0.2; cp camp/foreground/*.json kept.json` }, tool);
  const running = readFileSync("kept.json", "utf8");
  assert.ok(running.includes(`: ${MASKED};`) && !running.includes(TOKEN), running);
  const journal = readFileSync(`${OPS_DIR}/t-gh_artificer.jsonl`, "utf8");
  assert.ok(journal.includes(MASKED), "the results are in it");
  assert.ok(!journal.includes(TOKEN));
  j.end();
}));

test("an outpost that never chose: its commands and what the crew is told of the shell are as they were", () => inGodMode(async () => {
  fresh();
  const before = { ...childEnv() };
  assert.equal(await githubCrewEnv(before), null);
  assert.equal(await crewRuns({ command: 'echo "[$GH_TOKEN][$GIT_CONFIG_COUNT]"' }), `[][${before.GIT_CONFIG_COUNT ?? ""}]`);
  assert.equal(await crewRuns({ command: 'gh api user' }), "rameden", "gh's own active account");
  assert.equal(await crewRuns({ command: "echo tok-rameden-melt" }), TOKEN, "and nothing is masked");
  const tool = bashFor("artificer");
  const said = () => (tool.def as { description: string }).description;
  const plain = said();
  assert.doesNotMatch(plain, /GitHub/);
  // Chosen while the outpost is up: the crew's next look at the tool says so.
  await switchGithub("rameden-melt");
  assert.ok(said().startsWith(plain));
  assert.match(said(), /works on GitHub as rameden-melt.*don't fetch a token, set GH_TOKEN or switch accounts/);
  setGithubLogin(null);
  assert.equal(said(), plain);
}));

test("signed out of the chosen account: a command still runs, never as another account, and a gh or git one that fails says why", () => inGodMode(async () => {
  fresh();
  await switchGithub("rameden-melt");
  rmSync(log, { force: true });
  process.env.FAKE_GH_ACCOUNTS = "rameden";
  assert.equal(await crewRuns({ command: "echo built" }), "built");
  const failed = await crewRuns({ command: 'gh pr view 12' });
  assert.match(failed, /^Exit code 1/);
  assert.match(failed, /no longer signed in to it, so gh and git commands here have no sign-in to GitHub\. .*Don't use another account's sign-in instead\.\]$/s);
  assert.deepEqual(ranAs(), ["signed-out: pr view 12"], "not as rameden, who is signed in");
  assert.doesNotMatch(await crewRuns({ command: "echo no; exit 1" }), /signed in/, "one that had nothing to do with GitHub isn't told");
}));

test("in the sandbox a command gets no token, unless you let GH_TOKEN through", { skip: !sandboxAvailable() && "needs a sandbox" }, async () => {
  fresh();
  await switchGithub("rameden-melt");
  setApprovalLevel("sandbox");
  const see = { command: 'echo "[${GH_TOKEN:-none}]" && true' };
  try {
    assert.equal(await crewRuns(see), "[none]");
    process.env.CAMP_SHELL_ENV_ALLOW = "NPM_TOKEN, GH_TOKEN";
    assert.equal(await crewRuns(see), `[${MASKED}]`, "it has it, and what it prints of it is masked");
  } finally {
    delete process.env.CAMP_SHELL_ENV_ALLOW;
    setApprovalLevel("ask");
  }
});

// ---------- Who said yes to it ----------
// What a program the command starts finds: a sign-in, or the word a signed-out one gets.
const FINDS = 'case "$GH_TOKEN" in tok-*) echo a sign-in;; signed-out) echo no sign-in;; *) echo nothing;; esac';
const withReviewer = async (work: (asked: () => number) => Promise<void>) => {
  fresh();
  await switchGithub("rameden-melt");
  let asked = 0;
  setShellReviewer(true);
  setReviewModel(async () => '{"verdict":"clear","reason":"A plain local command."}');
  setAsker(async () => { asked++; return "y"; });
  try { await withExpedition({ id: "e-cleared" }, () => work(() => asked)); }
  finally { setShellReviewer(false); setApprovalLevel("ask"); }
};
writeFileSync("finds.sh", `${FINDS}\n`);
writeFileSync("asks-gh.sh", "gh api user\n");
writeFileSync("fails.sh", 'echo "gh: Bad credentials (HTTP 401)" >&2; exit 1\n');

test("a command only the reviewer cleared has no sign-in, in front, in the background or out of the sandbox", () => withReviewer(async (asked) => {
  const tool = bashFor("artificer", "Artificer", { sandbox: () => true });
  assert.equal(await crewRuns({ command: "sh finds.sh" }, tool), "no sign-in");
  assert.match(await crewRuns({ command: "sh finds.sh; sleep 0.1", background: true }, tool), /no sign-in/);
  setApprovalLevel("sandbox");
  assert.equal(await crewRuns({ command: "sh finds.sh", unsandboxed: true }, tool), "no sign-in");
  setApprovalLevel("ask");
  // gh goes as nobody, never as whichever account it has active.
  rmSync(log, { force: true });
  await crewRuns({ command: "sh asks-gh.sh" }, tool);
  assert.deepEqual(ranAs(), ["signed-out: api user"]);
  // One that fetches a token by hand has it masked in what it prints, as ever.
  writeFileSync("prints.sh", "gh auth token --user rameden-melt\n");
  assert.equal(await crewRuns({ command: "sh prints.sh" }, tool), MASKED);
  assert.equal(asked(), 0, "none of them was put to you");
  // You let the token through on purpose: then it's there.
  process.env.CAMP_SHELL_ENV_ALLOW = "GH_TOKEN";
  try { assert.equal(await crewRuns({ command: "sh finds.sh" }, tool), "a sign-in"); }
  finally { delete process.env.CAMP_SHELL_ENV_ALLOW; }
}));

test("a cleared script that fails over GitHub says why, and what to do about it; any other failure doesn't", () => withReviewer(async () => {
  assert.match(await crewRuns({ command: "sh fails.sh" }), /The approval reviewer cleared this command, not the user, so gh and git commands here have no sign-in to GitHub\. .*command of its own: the user is asked/s);
  assert.doesNotMatch(await crewRuns({ command: "echo no; false" }), /sign-in/);
}));

test("one you said yes to works as the account: on its card, always allowed, or in God mode", () => withReviewer(async (asked) => {
  setReviewModel(async () => '{"verdict":"ask","reason":"Look at it."}');
  assert.equal(await crewRuns({ command: "sh finds.sh" }), "a sign-in");
  assert.equal(asked(), 1);
  setApprovalLevel("safe");
  setShellLists({ exact: ["sh finds.sh"] });
  try { assert.equal(await crewRuns({ command: "sh finds.sh" }), "a sign-in"); }
  finally { setShellLists({ exact: [] }); }
  assert.equal(asked(), 1, "you'd allowed it already");
  setApprovalLevel("god");
  assert.equal(await crewRuns({ command: "sh finds.sh" }), "a sign-in");
}));
