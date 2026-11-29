// Two outposts running at once on one machine, each as its own GitHub account: two camp servers
// started for real in two folders, sharing one gh (a stand-in with two accounts signed in, which
// writes down the account each command ran as). Choosing an account in one changes nothing in the
// other, nor gh's own active account, and each opens its pull request as its own.
import { test as nodeTest, after } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawn, type ChildProcess } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { enterSandbox, REPO, NEEDS_SH } from "./helpers/sandbox.ts";

const test = (name: string, fn: () => void | Promise<void>) => nodeTest(name, { skip: NEEDS_SH }, fn);

const scratch = realpathSync.native(mkdtempSync(join(tmpdir(), "mae-gh-two-")));
const state = join(scratch, "active"), log = join(scratch, "gh.log");
const GH = { CAMP_GH: join(REPO, "tests/fixtures/fake-gh.sh"), FAKE_GH_STATE: state, FAKE_GH_LOG: log, FAKE_GH_ACCOUNTS: "rameden rameden-melt", GH_TOKEN: "", GITHUB_TOKEN: "", CAMP_SHELL_ENV_ALLOW: "" };
const ranAs = () => (existsSync(log) ? readFileSync(log, "utf8").trim().split("\n").filter(Boolean) : []);

const freePort = () => new Promise<number>((ok) => {
  const s = createServer();
  s.listen(0, "127.0.0.1", () => { const { port } = s.address() as { port: number }; s.close(() => ok(port)); });
});

type Camp = { port: number; token: string; dir: string; out: () => string };
const started: ChildProcess[] = [];
after(() => { for (const c of started) if (c.exitCode === null) c.kill("SIGKILL"); });
// One outpost: a camp server in a folder of its own, signed in to the way the page does.
async function outpost(name: string, env: Record<string, string> = {}): Promise<Camp> {
  const dir = enterSandbox(name);
  const port = await freePort();
  const child = spawn(process.execPath, ["--import", "tsx", join(REPO, "src", "server.ts")], {
    cwd: dir, stdio: ["ignore", "pipe", "pipe"],
    env: { ...process.env, CAMP_SIGN_IN_LINK: "1", CAMP_PORT: String(port), CAMP_RUNTIME: "api", ANTHROPIC_API_KEY: "test-key-not-real", ANTHROPIC_BASE_URL: "http://127.0.0.1:9", ...GH, ...env },
  });
  started.push(child);
  let text = "";
  child.stderr!.on("data", (d) => (text += d));
  const code = await new Promise<string>((ok, no) => {
    const giveUp = setTimeout(() => no(new Error(`the camp didn't start:\n${text}`)), 30_000);
    child.stdout!.on("data", (d) => {
      text += d;
      const m = text.match(/\/#k=([0-9a-f]+)/);
      if (m) { clearTimeout(giveUp); ok(m[1]); }
    });
    child.on("exit", () => { clearTimeout(giveUp); no(new Error(`the camp exited before it was up:\n${text}`)); });
  });
  const r = await fetch(`http://127.0.0.1:${port}/api/login`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ code }) });
  return { port, token: ((await r.json()) as { token: string }).token, dir, out: () => text };
}
const get = async (c: Camp, path: string) => (await fetch(`http://127.0.0.1:${c.port}${path}`, { headers: { "x-camp-token": c.token } })).json() as Promise<any>;
const post = async (c: Camp, path: string, body: unknown, token: string | null = c.token) => {
  const r = await fetch(`http://127.0.0.1:${c.port}${path}`, { method: "POST", headers: { "content-type": "application/json", ...(token ? { "x-camp-token": token } : {}) }, body: JSON.stringify(body) });
  return { status: r.status, body: (await r.json().catch(() => ({}))) as any };
};

// A repository with a remote, on a branch with one commit to send, for an outpost to link.
const git = (cwd: string, ...args: string[]) => execFileSync("git", args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
function project(name: string, branch: string) {
  const repo = join(scratch, name), remote = join(scratch, `${name}.git`);
  mkdirSync(repo);
  git(scratch, "init", "-q", "--bare", `${name}.git`);
  git(repo, "init", "-q", "-b", "main");
  git(repo, "config", "user.email", "test@example.com");
  git(repo, "config", "user.name", "Test");
  writeFileSync(join(repo, "app.txt"), "v1\n");
  git(repo, "add", "-A");
  git(repo, "commit", "-qm", "first");
  git(repo, "remote", "add", "origin", remote);
  git(repo, "switch", "-q", "-c", branch);
  writeFileSync(join(repo, "app.txt"), "v2\n");
  git(repo, "commit", "-qam", `Work on ${branch}`);
  const has = (b: string) => { try { git(remote, "rev-parse", "--verify", "-q", `refs/heads/${b}`); return true; } catch { return false; } };
  return { repo, has };
}

test("two outposts at once: each keeps its own GitHub account, and opens its pull request as it", async () => {
  const home = await outpost("gh-home"), work = await outpost("gh-work");

  // Neither has chosen: both go by gh's active account.
  for (const c of [home, work]) {
    const st = await get(c, "/api/github");
    assert.deepEqual([st.login, st.pinned, st.signedOut], ["rameden", false, false]);
  }

  // The switch needs this launch's key, and takes only an account gh is signed in to.
  assert.equal((await post(work, "/api/github/switch", { login: "rameden-melt" }, null)).status, 401);
  const wrong = await post(work, "/api/github/switch", { login: "someone-else" });
  assert.equal(wrong.status, 400);
  assert.match(wrong.body.error, /isn't one of the accounts gh is signed in to/);

  // Work chooses its account. Home is as it was, and so is gh's own active account.
  const chosen = await post(work, "/api/github/switch", {});
  assert.equal(chosen.status, 200);
  assert.deepEqual([chosen.body.login, chosen.body.pinned], ["rameden-melt", true]);
  assert.deepEqual(chosen.body.accounts.map((a: any) => [a.login, a.active]), [["rameden", true], ["rameden-melt", false]], "gh's active account didn't move");
  assert.equal(existsSync(state), false, "`gh auth switch` never ran");
  const atHome = await get(home, "/api/github");
  assert.deepEqual([atHome.login, atHome.pinned], ["rameden", false]);
  assert.equal(JSON.parse(readFileSync(join(work.dir, "camp", "settings.json"), "utf8")).githubLogin, "rameden-melt");
  assert.equal(existsSync(join(home.dir, "camp", "settings.json")) && "githubLogin" in JSON.parse(readFileSync(join(home.dir, "camp", "settings.json"), "utf8")), false);

  // Each links a repository and opens a pull request from the page: the dialog says who as, and it goes out as them.
  const mine = project("site", "home-change"), theirs = project("api", "work-change");
  const send = async (c: Camp, p: { repo: string }, title: string) => {
    const link = await post(c, "/api/links", { path: p.repo, access: "write" });
    assert.equal(link.status, 200, JSON.stringify(link.body));
    const w = { link: link.body.name, path: p.repo };
    return { draft: (await post(c, "/api/repo/pr/draft", w)).body, opened: await post(c, "/api/repo/pr", { ...w, title, body: "What changed." }) };
  };
  const [a, b] = await Promise.all([send(home, mine, "From home"), send(work, theirs, "From work")]);
  assert.deepEqual(a.draft.as, { login: "rameden" });
  assert.deepEqual(b.draft.as, { login: "rameden-melt" });
  assert.equal(a.opened.status, 200, JSON.stringify(a.opened.body));
  assert.equal(b.opened.status, 200, JSON.stringify(b.opened.body));
  assert.ok(mine.has("home-change") && theirs.has("work-change"), "both branches were pushed");
  const created = ranAs().filter((l) => / pr create /.test(l)).sort();
  assert.deepEqual(created, [
    "rameden-melt: pr create --head work-change --title From work --body What changed.",
    "rameden: pr create --head home-change --title From home --body What changed.",
  ]);
  // Nothing either outpost ran for Work went out as Home's account, or the other way round.
  assert.ok(ranAs().filter((l) => /work-change/.test(l)).every((l) => l.startsWith("rameden-melt: ")));
  assert.ok(ranAs().filter((l) => /home-change/.test(l)).every((l) => l.startsWith("rameden: ")));
  assert.equal(existsSync(state), false);
  // The token is never printed by either server.
  for (const c of [home, work]) assert.ok(!c.out().includes("tok-rameden"), "no token in what the server printed");
});

test("signed out of the account an outpost chose: the page is told, and its pull request is refused", async () => {
  const work = await outpost("gh-gone", { FAKE_GH_ACCOUNTS: "rameden" });
  // It chose rameden-melt on an earlier launch; since then you signed out of it.
  writeFileSync(join(work.dir, "camp", "settings.json"), JSON.stringify({ githubLogin: "rameden-melt" }));
  const st = await get(work, "/api/github");
  assert.deepEqual([st.available, st.login, st.pinned, st.signedOut], [true, "rameden-melt", true, true]);
  const p = project("gone", "late-change");
  const link = await post(work, "/api/links", { path: p.repo, access: "write" });
  const w = { link: link.body.name, path: p.repo };
  const before = ranAs().length;
  const draft = (await post(work, "/api/repo/pr/draft", w)).body;
  assert.match(draft.as.problem, /rameden-melt is this outpost's GitHub account, but gh is no longer signed in to it/);
  const opened = await post(work, "/api/repo/pr", { ...w, title: "Late", body: "Body." });
  assert.equal(opened.status, 400);
  assert.match(opened.body.error, /rameden-melt is this outpost's GitHub account, but gh is no longer signed in to it, so nothing was sent to GitHub/);
  assert.equal(p.has("late-change"), false, "nothing was pushed");
  assert.deepEqual(ranAs().slice(before), [], "and gh never ran as the account that is signed in");
  // Choosing the account that's signed in puts it right.
  const now = await post(work, "/api/github/switch", {});
  assert.deepEqual([now.body.login, now.body.signedOut], ["rameden", false]);
  const again = await post(work, "/api/repo/pr", { ...w, title: "Late", body: "Body." });
  assert.equal(again.status, 200, JSON.stringify(again.body));
  assert.ok(p.has("late-change"));
});
