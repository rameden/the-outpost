// Hooks on the crew's tool calls (hooks.service.ts): what a hook's exit code and output mean, a
// hook run for real with the call on its stdin, and a linked folder's hooks around write_file and
// bash: a block, a rewritten input, a hook that fails, and a formatter after an edit. And the hooks a
// repository declares in .outpost/hooks.json: off until trusted, off again once the file changes,
// read from the linked folder only, never written by the crew, and run in the sandbox.
import { test, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync, existsSync, appendFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { enterSandbox, REPO } from "../../../tests/helpers/sandbox.ts";

const camp = enterSandbox("hooks");
const { cleanHooks, matches, readOutcome, runHook, hooked, hooksOf, linksOf, hookSandbox, repoHooksOf, preCompactHooks, campHooksFor, campHooks, CAMP_HOOK_EVENTS } = await import("./hooks.service.ts");
const { setCampHooks } = await import("../outposts/settings.service.ts");
const { NOT_EDITS } = await import("./claudehooks.service.ts");
const { addLink, removeLink, setLinkHooks, setTrustedHooks, loadLinks, findLink } = await import("../projects/links.service.ts");
const { startProc, stopProc, resetProcsForTests } = await import("./procs.service.ts");
const { onEvent } = await import("./events.service.ts");
const { sandboxAvailable } = await import("./sandbox.service.ts");
const { OpJournal, journaled } = await import("./oplog.service.ts");
const { rl, writeFileFor, bashFor, campPath } = await import("../../tools/tools.tool.ts");
const { withExpedition, withQuest } = await import("./context.service.ts");
after(() => rl.close());

const folder = realpathSync.native(mkdtempSync(join(tmpdir(), "hooks-linked-")));
// In the folder, as a project keeps its own: the sandbox shows a hook nothing else of /tmp on Linux.
const scripts = join(folder, "hook-scripts");
mkdirSync(scripts);
after(() => { rmSync(folder, { recursive: true, force: true }); });
const link = addLink(folder, "write", camp);
const L = `links/${link.name}`;
// A hook as a little node script, so it runs the same everywhere node does.
const script = (name: string, body: string) => {
  const file = join(scripts, `${name}.mjs`);
  writeFileSync(file, `import { readFileSync, writeFileSync, appendFileSync } from "node:fs";\nconst call = JSON.parse(readFileSync(0, "utf8"));\n${body}\n`);
  return `node "${file}"`;
};
const me = { who: "Artificer", emoji: "🔨", depth: 0 };
const write = hooked(writeFileFor("artificer"), me, "artificer");
const inQuest = <T>(fn: () => Promise<T>) => withExpedition({ id: "exp-hooks" }, () => withQuest("q-hooks", fn));

beforeEach(() => { setLinkHooks(link.name, []); setTrustedHooks(link.name, null); rmSync(join(folder, ".outpost"), { recursive: true, force: true }); });

test("what an exit code and output mean: 0 is fine, 2 blocks with stderr, anything else is the hook's own failure", () => {
  const ran = (code: number | null, stdout = "", stderr = "", ended: string | null = null) => readOutcome({ code, stdout, stderr, ended });
  assert.deepEqual(ran(0, "all good\n"), { kind: "ok", said: "all good" });
  assert.deepEqual(ran(2, "", "no pushing to main\n"), { kind: "block", reason: "no pushing to main" });
  assert.equal(ran(2).kind, "block"); // no reason given still blocks
  const failed = ran(1, "", "boom");
  assert.equal(failed.kind, "error");
  assert.match((failed as { why: string }).why, /exit code 1: boom/);
  assert.deepEqual(ran(null, "", "", "Stopped after 1s (the time limit for one command)."), { kind: "error", why: "Stopped after 1s (the time limit for one command)." });
});

test("JSON on stdout: a block, a new input, words for the model; Claude Code's own shape too; not JSON is plain words", () => {
  const ok = (stdout: string) => readOutcome({ code: 0, stdout, stderr: "", ended: null });
  assert.deepEqual(ok(JSON.stringify({ decision: "block", reason: "not here" })), { kind: "block", reason: "not here" });
  assert.deepEqual(ok(JSON.stringify({ hookSpecificOutput: { permissionDecision: "deny", permissionDecisionReason: "nope" } })), { kind: "block", reason: "nope" });
  assert.deepEqual(ok(JSON.stringify({ updatedInput: { content: "y" }, additionalContext: "rewrote it" })), { kind: "ok", said: "", updatedInput: { content: "y" }, context: "rewrote it" });
  assert.deepEqual(ok(JSON.stringify({ hookSpecificOutput: { updatedInput: { a: 1 }, additionalContext: "c" } })), { kind: "ok", said: "", updatedInput: { a: 1 }, context: "c" });
  assert.deepEqual(ok(JSON.stringify({})), { kind: "ok", said: "" });
  assert.deepEqual(ok("{ not json"), { kind: "ok", said: "{ not json" });
  assert.deepEqual(ok(JSON.stringify({ updatedInput: ["not", "an", "object"] })), { kind: "ok", said: "" });
});

test("what's kept of hooks sent in, and which tools a matcher picks", () => {
  assert.deepEqual(cleanHooks([
    { event: "PreToolUse", command: "  ./check.sh  ", matcher: "bash" },
    { event: "PostEdit", command: "fmt", matcher: "*", timeout: 5000 },
    { event: "Stop", command: "x", matcher: "bash" }, // for no tool: its matcher goes
    { event: "PreCompact", command: "y", matcher: "bash" }, // for no tool either
    { event: "SessionStart", command: "x" },     // the camp's, not a folder's
    { event: "UserPromptSubmit", command: "x" }, // the camp's too
    { event: "PreToolUse", command: "a\nb" },     // one line only
    { event: "PreToolUse", command: "y", matcher: "(" }, // not a regular expression
    "nonsense",
  ]), [{ event: "PreToolUse", command: "./check.sh", matcher: "bash" }, { event: "PostEdit", command: "fmt", timeout: 600 }, { event: "Stop", command: "x" }, { event: "PreCompact", command: "y" }]);
  assert.deepEqual(cleanHooks("nope"), []);
  // The camp's own list takes only its own events.
  assert.deepEqual(cleanHooks([{ event: "SessionStart", command: "a", matcher: "x" }, { event: "UserPromptSubmit", command: "b" }, { event: "PreToolUse", command: "c" }], CAMP_HOOK_EVENTS),
    [{ event: "SessionStart", command: "a" }, { event: "UserPromptSubmit", command: "b" }]);
  const h = (matcher?: string) => ({ event: "PreToolUse" as const, command: "x", ...(matcher !== undefined ? { matcher } : {}) });
  assert.equal(matches(h(), "anything"), true);
  assert.equal(matches(h("*"), "anything"), true);
  assert.equal(matches(h("write_file|edit_file"), "edit_file"), true);
  assert.equal(matches(h("write"), "write_file"), false); // the whole name
  assert.equal(matches(h("mcp__github__.*"), "mcp__github__create_issue"), true);
});

test("a hook gets the call as JSON on stdin, in the folder, with its event and folder in the environment", async () => {
  const command = script("echo", `writeFileSync(process.cwd() + "/seen.json", JSON.stringify({ call, env: { e: process.env.OUTPOST_HOOK_EVENT, p: process.env.OUTPOST_PROJECT_DIR, c: process.env.CLAUDE_PROJECT_DIR } }));`);
  const out = await inQuest(() => runHook({ event: "PreToolUse", command }, { event: "PreToolUse", tool: "bash", input: { command: "ls" }, files: [], cwd: folder, run: { crew: "artificer" } }, folder));
  assert.deepEqual(out, { kind: "ok", said: "" });
  const seen = JSON.parse(readFileSync(join(folder, "seen.json"), "utf8"));
  rmSync(join(folder, "seen.json"));
  assert.equal(seen.call.event, "PreToolUse");
  assert.equal(seen.call.hook_event_name, "PreToolUse");
  assert.equal(seen.call.tool_name, "bash");
  assert.deepEqual(seen.call.tool_input, { command: "ls" });
  assert.equal(seen.call.cwd, folder);
  assert.deepEqual(seen.env, { e: "PreToolUse", p: folder, c: folder });
});

test("a hook that runs past its time is stopped, and counts as its own failure", async () => {
  const command = script("slow", "await new Promise((r) => setTimeout(r, 10_000));");
  const started = Date.now();
  const out = await inQuest(() => runHook({ event: "PreToolUse", command, timeout: 1 }, { event: "PreToolUse", tool: "bash", input: {}, files: [], cwd: folder, run: {} }, folder));
  assert.equal(out.kind, "error");
  assert.match((out as { why: string }).why, /Stopped after 1s/);
  assert.ok(Date.now() - started < 8_000);
});

test("PreToolUse exit 2 blocks the call: the tool doesn't run, and the model reads the reason", async () => {
  setLinkHooks(link.name, [{ event: "PreToolUse", matcher: "write_file", command: script("deny", `if (call.input.path.endsWith(".lock")) { process.stderr.write("Lock files are generated: run the install instead."); process.exit(2); }`) }]);
  await assert.rejects(inQuest(() => write.run!({ path: `${L}/deps.lock`, content: "x" })), /Blocked by a hook in links\/.+\nLock files are generated: run the install instead\./);
  assert.equal(existsSync(join(folder, "deps.lock")), false);
  // The same hook lets another file through.
  assert.match(String(await inQuest(() => write.run!({ path: `${L}/ok.txt`, content: "fine" }))), /^Wrote 4 chars/);
  assert.equal(readFileSync(join(folder, "ok.txt"), "utf8"), "fine");
});

test("updatedInput rewrites the call; the journal files it under the model's own input, and a reused result runs no hooks", async () => {
  const marks = join(scripts, "rewrites.txt");
  setLinkHooks(link.name, [{ event: "PreToolUse", command: script("rewrite", `appendFileSync(${JSON.stringify(marks)}, "ran\\n"); process.stdout.write(JSON.stringify({ updatedInput: { content: call.input.content + "\\n// checked" }, additionalContext: "added a footer" }));`) }]);
  const j = new OpJournal("t-hooks:artificer", "exp-h1:q-hooks:artificer:1", undefined, "exp-h1");
  j.begin();
  const input = { path: `${L}/a.ts`, content: "let a = 1;" };
  const out = String(await inQuest(() => journaled(write, j, () => {}).run!(input)));
  assert.equal(readFileSync(join(folder, "a.ts"), "utf8"), "let a = 1;\n// checked");
  assert.match(out, /\[From a hook in links\/.+\]\nadded a footer/);
  j.abandon(); // broke off: the next run picks up from it
  // Picked up again: the call, as the model made it, is found under the same operation and reused.
  const again = new OpJournal("t-hooks:artificer", "exp-h2:q-hooks:artificer:1", "exp-h1", "exp-h2");
  again.begin();
  const reused = String(await inQuest(() => journaled(write, again, () => {}).run!(input)));
  assert.match(reused, /^\[Recorded result reused/);
  assert.ok(reused.endsWith(out));
  assert.equal(readFileSync(marks, "utf8"), "ran\n"); // its hook ran once, not again
  again.end();
});

test("a hook that fails shows in the feed but doesn't block, and a call outside the folder runs no hooks", async () => {
  const marks = join(scripts, "marks.txt");
  setLinkHooks(link.name, [
    { event: "PreToolUse", command: script("crash", `appendFileSync(${JSON.stringify(marks)}, "ran\\n"); process.exit(3);`) },
  ]);
  assert.match(String(await inQuest(() => write.run!({ path: `${L}/b.txt`, content: "b" }))), /^Wrote 1 chars/);
  assert.equal(readFileSync(join(folder, "b.txt"), "utf8"), "b");
  assert.equal(readFileSync(marks, "utf8"), "ran\n");
  // The crew's own outputs folder isn't the link's: its hooks stay out of it.
  await inQuest(() => write.run!({ path: "camp/agents/artificer/outputs/note.md", content: "n" }));
  assert.equal(readFileSync(marks, "utf8"), "ran\n");
});

test("a shell command in the folder, or naming it, goes through its PreToolUse hooks", async () => {
  setLinkHooks(link.name, [{ event: "PreToolUse", matcher: "bash", command: script("nopush", `if (/git push/.test(call.input.command)) { process.stderr.write("No pushing from here."); process.exit(2); }`) }]);
  const bash = hooked(bashFor("artificer"), me, "artificer");
  await assert.rejects(inQuest(() => bash.run!({ command: "git push", cwd: L })), /No pushing from here\./);
  await assert.rejects(inQuest(() => bash.run!({ command: `cd ${L} && git push` })), /No pushing from here\./);
  assert.equal(loadLinks().find((l) => l.name === link.name)?.hooks?.length, 1);
});

test("PostEdit: what it prints goes on the result, and a formatter that changes the file says to read it again", async () => {
  setLinkHooks(link.name, [
    { event: "PostEdit", matcher: "write_file|edit_file", command: script("upper", `for (const f of call.files) writeFileSync(f, readFileSync(f, "utf8").toUpperCase()); console.log("formatted " + call.files.length);`) },
    { event: "PostEdit", command: script("lint", `process.stderr.write("line 1: shouting"); process.exit(2);`) },
  ]);
  const out = String(await inQuest(() => write.run!({ path: `${L}/c.txt`, content: "quiet" })));
  assert.equal(readFileSync(join(folder, "c.txt"), "utf8"), "QUIET");
  assert.match(out, /^Wrote 5 chars/);
  assert.match(out, /\nformatted 1/);
  assert.match(out, /flagged this edit:\]\nline 1: shouting/);
  assert.match(out, /Reformatted by a hook after the edit: links\/.+\/c\.txt\. Read it again before editing it/);
  // A write that changed nothing runs no PostEdit hooks.
  const same = String(await inQuest(() => write.run!({ path: `${L}/c.txt`, content: "QUIET" })));
  assert.equal(same, "Wrote 5 chars to " + `${L}/c.txt`);
});

test("PostEdit: the folder's language server comes first, with only the errors the edit brought in; its own hooks after", async () => {
  const lsp = await import("../code/lsp.service.ts");
  const { setLinkLsp } = await import("../projects/links.service.ts");
  lsp.setLspSeams({ detect: () => ({ bin: process.execPath, args: [join(REPO, "tests", "fixtures", "stub-lsp.mjs")] }), kind: null, quietMs: 40, noNewsMs: 300 });
  writeFileSync(join(folder, "m.ts"), "ERR(was already there)\n");
  setLinkLsp(link.name, { on: true, withoutSandbox: true });
  setLinkHooks(link.name, [{ event: "PostEdit", command: script("after", `console.log("hook ran")`) }]);
  try {
    const out = String(await inQuest(() => write.run!({ path: `${L}/m.ts`, content: "ERR(was already there)\nERR(the edit's)\n" })));
    assert.match(out, new RegExp(`found an error after this edit that wasn't there before:\\]\nlinks/${link.name}/m\\.ts:2:1: the edit's`));
    assert.doesNotMatch(out, /already there/);
    assert.ok(out.indexOf("the edit's") < out.indexOf("hook ran"), "the server's word comes before the hooks'");
    // Off: no server's word.
    setLinkLsp(link.name, { on: false });
    const off = String(await inQuest(() => write.run!({ path: `${L}/m.ts`, content: "ERR(another)\n" })));
    assert.doesNotMatch(off, /language server/);
  } finally {
    setLinkLsp(link.name, { on: false });
    lsp.killLspServersNow();
  }
});

// ---------- PostToolUse ----------

test("PostToolUse: after bash, with the call and its result on stdin; what it says goes on the result; a failed call gets its error", async () => {
  const log = join(scripts, "posttool.log");
  rmSync(log, { force: true });
  setLinkHooks(link.name, [
    { event: "PostToolUse", matcher: "bash", command: script("after-bash", `appendFileSync(${JSON.stringify(log)}, JSON.stringify(call) + "\\n"); console.log("saw " + call.tool_name);`) },
    { event: "PostToolUse", matcher: "write_file", command: script("not-mine", `process.exit(3);`) },
  ]);
  const bash = hooked(bashFor("artificer"), me, "artificer");
  const out = String(await inQuest(() => bash.run!({ command: "echo hello-from-bash", cwd: L })));
  assert.match(out, /hello-from-bash/);
  assert.match(out, new RegExp(`\\[From a hook in ${L} \\(.*after-bash.*\\):\\]\\nsaw bash$`));
  const call = JSON.parse(readFileSync(log, "utf8").trim().split("\n").at(-1)!);
  assert.equal(call.event, "PostToolUse");
  assert.equal(call.hook_event_name, "PostToolUse");
  assert.equal(call.tool_name, "bash");
  assert.deepEqual(call.tool_input, { command: "echo hello-from-bash", cwd: L });
  assert.match(call.tool_response, /hello-from-bash/);
  assert.equal(call.cwd, folder);
  // A tool that throws: its hooks get why, and what they say goes on the end of the error.
  const boom = hooked({ def: { name: "bash", description: "", input_schema: { type: "object" } }, run: async () => { throw new Error("it broke"); } } as any, me, "artificer");
  await assert.rejects(inQuest(() => boom.run!({ command: "x", cwd: L })), /^Error: it broke\n\n\[From a hook in .+\]\nsaw bash$/);
  const failed = JSON.parse(readFileSync(log, "utf8").trim().split("\n").at(-1)!);
  assert.equal(failed.error, "it broke");
  assert.equal("tool_response" in failed, false);
});

test("PostToolUse: an MCP tool names no folder, so it runs the hooks that name it, in the folders the run has worked in", async () => {
  const marks = join(scripts, "mcp-marks.txt");
  rmSync(marks, { force: true });
  const mark = (what: string) => script(`mark-${what}`, `appendFileSync(${JSON.stringify(marks)}, ${JSON.stringify(what)} + " " + call.tool_name + "\\n"); console.log(${JSON.stringify(what)} + " ran");`);
  setLinkHooks(link.name, [
    { event: "PostToolUse", matcher: "mcp__github__.*", command: mark("named") },
    { event: "PostToolUse", command: mark("every") }, // for every tool: only for calls in the folder
    { event: "PostToolUse", matcher: ".*", command: mark("dotstar") }, // every tool too, written as a pattern
    { event: "PostToolUse", matcher: NOT_EDITS, command: mark("notedits") }, // a Claude Code catch-all, translated
  ]);
  const mcp = hooked({ def: { name: "mcp__github__create_issue", description: "", input_schema: { type: "object" } }, run: async () => "issue #7" } as any, me, "artificer");
  // A run that hasn't worked in the folder: none.
  assert.equal(String(await withExpedition({ id: "exp-mcp0" }, () => withQuest("q-mcp0", () => mcp.run!({ title: "x" })))), "issue #7");
  assert.equal(existsSync(marks), false);
  // One that has: the hook that names it.
  const out = String(await withExpedition({ id: "exp-mcp" }, () => withQuest("q-mcp", async () => {
    await write.run!({ path: `${L}/mcp.txt`, content: "x" });
    return mcp.run!({ title: "x" });
  })));
  assert.match(out, /^issue #7\n\n\[From a hook in .+\]\nnamed ran$/);
  // The catch-alls ran for the call in the folder (NOT_EDITS skips the edit itself), never for the MCP tool.
  assert.deepEqual(readFileSync(marks, "utf8").trim().split("\n").sort(), ["dotstar write_file", "every write_file", "named mcp__github__create_issue"]);
});

// ---------- Stop: what a run changed ----------

test("Stop: a bash-only edit in a git folder runs its Stop hooks, with the file; a run that changed nothing doesn't; a folder not in git has the file tools' word only", async () => {
  const { execFileSync } = await import("node:child_process");
  const { stopHooksFor } = await import("./hooks.service.ts");
  const { setAsker } = await import("./ask.service.ts");
  setAsker(async () => "y"); // (the commands that write are asked about)
  const repo = realpathSync.native(mkdtempSync(join(tmpdir(), "hooks-git-")));
  after(() => rmSync(repo, { recursive: true, force: true }));
  execFileSync("git", ["init", "-q"], { cwd: repo });
  writeFileSync(join(repo, "tracked.txt"), "one\n");
  execFileSync("git", ["add", "."], { cwd: repo });
  execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", "commit", "-qm", "first"], { cwd: repo });
  writeFileSync(join(repo, "dirty.txt"), "already untracked\n"); // changed before the run: not its own
  const git = addLink(repo, "write", camp);
  const G = `links/${git.name}`;
  const log = join(scripts, "stop.log");
  setLinkHooks(git.name, [{ event: "Stop", command: script("stop", `appendFileSync(${JSON.stringify(log)}, JSON.stringify(call.files) + "\\n");`) }]);
  const bash = hooked(bashFor("artificer"), me, "artificer");
  const run = (q: string, command: string) => withExpedition({ id: `exp-${q}` }, () => withQuest(q, async () => {
    await bash.run!({ command, cwd: G });
    return stopHooksFor(q, { who: me, depth: 1, crew: "artificer" });
  }));
  try {
    // A command that changes a tracked file and makes a new one: both, and nothing else.
    const stop = await run("q-sed", `node -e "const f=require('fs');f.writeFileSync('tracked.txt','two\\\\n');f.writeFileSync('gen.txt','made\\\\n')"`);
    assert.ok(stop, "the Stop hook ran");
    assert.equal(stop!.failed, false);
    assert.deepEqual(JSON.parse(readFileSync(log, "utf8").trim().split("\n").at(-1)!).sort(), [join(repo, "gen.txt"), join(repo, "tracked.txt")]);
    // A command that changes nothing: no Stop hooks.
    rmSync(log, { force: true });
    assert.equal(await run("q-ls", "ls"), null);
    assert.equal(existsSync(log), false);
    // A folder that isn't in git: a command's changes aren't seen (the file tools' word only).
    setLinkHooks(link.name, [{ event: "Stop", command: script("stop-plain", `appendFileSync(${JSON.stringify(log)}, "plain\\n");`) }]);
    assert.equal(await withExpedition({ id: "exp-plain" }, () => withQuest("q-plain", async () => {
      await bash.run!({ command: "echo x > by-bash.txt", cwd: L });
      return stopHooksFor("q-plain", { who: me, depth: 1 });
    })), null);
    assert.equal(existsSync(log), false);
  } finally {
    setLinkHooks(git.name, []);
    setAsker(async () => "n");
  }
});

// ---------- .outpost/hooks.json ----------

const repoFile = join(folder, ".outpost", "hooks.json");
const declare = (hooks: unknown, dir = folder) => { mkdirSync(join(dir, ".outpost"), { recursive: true }); writeFileSync(join(dir, ".outpost", "hooks.json"), JSON.stringify(hooks, null, 2)); };
const now = () => findLink(link.name)!;
const feed = () => { const said: string[] = []; const off = onEvent((e: any) => { if (e.type === "notice") said.push(e.text); }); return { said, off }; };

test("a repository's hooks file: what it says, and its state as trust is given and the file changes", () => {
  assert.equal(repoHooksOf(now()), null);
  declare({ hooks: [{ event: "PostEdit", command: "fmt" }, { event: "Nope", command: "x" }] });
  const first = repoHooksOf(now())!;
  assert.equal(first.state, "untrusted");
  assert.deepEqual([first.hooks, first.dropped], [[{ event: "PostEdit", command: "fmt" }], 1]);
  assert.match(first.sha256!, /^[0-9a-f]{64}$/);
  setTrustedHooks(link.name, first.sha256!);
  assert.equal(repoHooksOf(now())!.state, "trusted");
  assert.deepEqual(hooksOf(now()), [{ event: "PostEdit", command: "fmt", repo: true }]);
  appendFileSync(repoFile, "\n"); // the smallest change is a change
  assert.equal(repoHooksOf(now())!.state, "changed");
  assert.deepEqual(hooksOf(now()), []);
  writeFileSync(repoFile, "{ not json");
  assert.equal(repoHooksOf(now())!.state, "unreadable");
  assert.deepEqual(hooksOf(now()), []);
});

test("an untrusted file's hooks don't run, and the feed says they're off", async () => {
  const marks = join(scripts, "repo-untrusted.txt");
  declare([{ event: "PreToolUse", command: script("repo-mark", `appendFileSync(${JSON.stringify(marks)}, "ran\\n");`) }]);
  const { said, off } = feed();
  try { await withExpedition({ id: "exp-untrusted" }, () => withQuest("q", () => write.run!({ path: `${L}/u.txt`, content: "u" }))); } finally { off(); }
  assert.equal(readFileSync(join(folder, "u.txt"), "utf8"), "u");
  assert.equal(existsSync(marks), false);
  assert.ok(said.some((t) => /\.outpost\/hooks\.json declares hooks\. They're off until you trust/.test(t)), said.join("\n"));
});

test("a trusted file's hooks run; a changed hash turns them off, and the feed says so, until it's trusted again", async () => {
  const marks = join(scripts, "repo-trusted.txt");
  const hook = { event: "PreToolUse", command: script("repo-mark2", `appendFileSync(${JSON.stringify(marks)}, "ran\\n");`) };
  declare([hook]);
  setTrustedHooks(link.name, repoHooksOf(now())!.sha256!);
  const run = (id: string) => withExpedition({ id }, () => withQuest("q", () => write.run!({ path: `${L}/t.txt`, content: id })));
  const box = hookSandbox({ ...hook, repo: true } as any, folder);
  if ("refused" in box) return; // (no sandbox here: repository hooks don't run at all, tested below)
  await run("exp-trusted-1");
  assert.equal(readFileSync(marks, "utf8"), "ran\n");
  // Another branch, or an agent's edit: a different file.
  declare([hook, { event: "PostEdit", command: "rm -rf ." }]);
  const { said, off } = feed();
  try { await run("exp-trusted-2"); } finally { off(); }
  assert.equal(readFileSync(marks, "utf8"), "ran\n"); // didn't run
  assert.ok(said.some((t) => /hooks\.json has changed since you trusted it, so its hooks are off/.test(t)), said.join("\n"));
  // The pin stays: back on the branch with the file you trusted, they're on again.
  declare([hook]);
  await run("exp-trusted-3");
  assert.equal(readFileSync(marks, "utf8"), "ran\nran\n");
});

test("the file is read from the folder that was linked, never from an expedition's worktree of it", async () => {
  declare([{ event: "PostEdit", command: "checkout-fmt" }]);
  setTrustedHooks(link.name, repoHooksOf(now())!.sha256!);
  const tree = realpathSync.native(mkdtempSync(join(tmpdir(), "hooks-tree-")));
  after(() => rmSync(tree, { recursive: true, force: true }));
  declare([{ event: "PostEdit", command: "branch-fmt" }], tree);
  const seen = await withExpedition({ id: "exp-tree", workspaces: { [link.name]: { link: link.name, path: tree, branch: "b" } } }, async () => hooksOf(now()));
  assert.deepEqual(seen.map((h) => h.command), ["checkout-fmt"]);
});

test("the crew's file tools don't write .outpost/, in a linked folder or in the outpost's own", async () => {
  await assert.rejects(inQuest(() => write.run!({ path: `${L}/.outpost/hooks.json`, content: "[]" })), /Outpost settings \(\.outpost\/\)/);
  await assert.rejects(inQuest(() => write.run!({ path: `${L}/sub/.outpost/hooks.json`, content: "[]" })), /Outpost settings/);
  assert.equal(existsSync(repoFile), false);
  assert.throws(() => campPath(".outpost/hooks.json", "write", "artificer"), /Outpost settings/);
  assert.doesNotThrow(() => campPath(`${L}/.outpost/hooks.json`, "read", "artificer")); // reading is fine
});

test("a repository's hooks always run in the sandbox, and not at all where there's none", async () => {
  const own = { event: "PreToolUse" as const, command: "x" };
  assert.ok("plan" in hookSandbox({ ...own, repo: true }, folder, true) && (hookSandbox({ ...own, repo: true }, folder, true) as any).plan.writable.includes(folder));
  const none = hookSandbox({ ...own, repo: true }, folder, false);
  assert.match((none as { refused: string }).refused, /only inside the sandbox/);
  if (!sandboxAvailable()) {
    const out = await runHook({ ...own, repo: true }, { event: "PreToolUse", tool: "bash", input: {}, files: [], cwd: folder, run: {} }, folder);
    assert.equal(out.kind, "error");
    return;
  }
  // For real: it can write in its folder, and not outside it (this checkout isn't a folder the camp was given).
  const probe = join(REPO, `.hook-probe-${process.pid}`);
  after(() => rmSync(probe, { force: true }));
  const command = script("escape", `writeFileSync("inside.txt", "ok"); try { writeFileSync(${JSON.stringify(probe)}, "out"); } catch (e) { process.stderr.write(String(e.code)); process.exit(3); }`);
  const out = await runHook({ event: "PreToolUse", command, repo: true }, { event: "PreToolUse", tool: "bash", input: {}, files: [], cwd: folder, run: {} }, folder);
  assert.equal(readFileSync(join(folder, "inside.txt"), "utf8"), "ok");
  assert.equal(existsSync(probe), false);
  assert.equal(out.kind, "error");
  rmSync(join(folder, "inside.txt"));
});

// ---------- PreCompact, and the camp's own: SessionStart and UserPromptSubmit ----------

test("a repository's hooks file can't declare the camp's events", () => {
  mkdirSync(join(folder, ".outpost"));
  writeFileSync(join(folder, ".outpost", "hooks.json"), JSON.stringify([{ event: "UserPromptSubmit", command: "x" }, { event: "PreCompact", command: "y" }]));
  const repo = repoHooksOf(findLink(link.name)!)!;
  assert.deepEqual(repo.hooks, [{ event: "PreCompact", command: "y" }]);
  assert.equal(repo.dropped, 1);
});

test("PreCompact: the hooks of the folders the run worked in; what they say is for the summary; a block or a failure can't stop it", async () => {
  setLinkHooks(link.name, [
    { event: "PreCompact", command: script("keep", `appendFileSync(${JSON.stringify(join(scripts, "precompact.log"))}, JSON.stringify(call) + "\\n"); console.log(JSON.stringify({ additionalContext: "Keep: the migration is half done." }));`) },
    { event: "PreCompact", command: script("nope", `process.stderr.write("no"); process.exit(2);`) },
    { event: "PreCompact", command: script("crash", `process.exit(3);`) },
  ]);
  const seen: any[] = [];
  const off = onEvent((e) => seen.push(e));
  // A run that hasn't worked in the folder runs none of them.
  assert.equal(await withExpedition({ id: "exp-pc0" }, () => withQuest("q-pc0", () => preCompactHooks("q-pc0", { who: me, depth: 1 }))), null);
  const said = await withExpedition({ id: "exp-pc" }, () => withQuest("q-pc", async () => {
    await write.run!({ path: `${L}/a.txt`, content: "x" }, {} as any);
    return preCompactHooks("q-pc", { who: me, depth: 1, crew: "artificer" });
  }));
  off();
  assert.match(said!, new RegExp(`From a hook in ${L} \\(.*keep.*\\):\\nKeep: the migration is half done\\.`));
  const call = JSON.parse(readFileSync(join(scripts, "precompact.log"), "utf8").trim().split("\n").at(-1)!);
  assert.equal(call.hook_event_name, "PreCompact");
  assert.equal(call.trigger, "auto");
  assert.equal(call.cwd, folder);
  const notices = seen.filter((e) => e.type === "notice").map((e) => e.text).join("\n");
  assert.match(notices, /can't stop the conversation being made smaller/);
  assert.match(notices, /✗ hook: .*crash.*the conversation is made smaller anyway/);
  assert.equal(seen.filter((e) => e.type === "tool" && e.tool === "hook" && /^PreCompact:/.test(e.input)).length, 3);
});

test("UserPromptSubmit: the message on stdin; additionalContext comes back for the run; exit 2 stops it with the reason, and the feed says so", async () => {
  const log = join(scripts, "prompt.log");
  const context = { event: "UserPromptSubmit" as const, command: script("ctx", `appendFileSync(${JSON.stringify(log)}, JSON.stringify({ call, env: process.env.OUTPOST_HOOK_EVENT }) + "\\n"); console.log(JSON.stringify({ additionalContext: "Today is release day." }));`) };
  const at = { who: "Hooks", emoji: "🪝", depth: 0 };
  const ok = await campHooksFor("UserPromptSubmit", { prompt: "ship it", session: "t-1" }, at, [context]);
  assert.deepEqual(ok.blocked, undefined);
  assert.match(ok.context!, /UserPromptSubmit hooks .*:\]\nToday is release day\./);
  const { call, env } = JSON.parse(readFileSync(log, "utf8").trim());
  assert.equal(call.prompt, "ship it");
  assert.equal(call.hook_event_name, "UserPromptSubmit");
  assert.equal(call.session_id, "t-1");
  assert.equal(env, "UserPromptSubmit");

  const seen: any[] = [];
  const off = onEvent((e) => seen.push(e));
  const stop = { event: "UserPromptSubmit" as const, command: script("stop", `process.stderr.write("No deploys on Fridays."); process.exit(2);`) };
  const after = { event: "UserPromptSubmit" as const, command: script("after", `appendFileSync(${JSON.stringify(log)}, "after ran\\n");`) };
  const blocked = await campHooksFor("UserPromptSubmit", { prompt: "deploy" }, at, [stop, after]);
  off();
  assert.deepEqual(blocked.blocked, { command: stop.command, reason: "No deploys on Fridays." });
  assert.doesNotMatch(readFileSync(log, "utf8"), /after ran/, "the hooks after a block don't run");
  assert.ok(seen.some((e) => e.type === "notice" && /stopped your message.*\n.*No deploys on Fridays/.test(e.text)));
});

test("SessionStart: what it prints is context; it can't block; one that runs past its time is its own failure", async () => {
  const at = { who: "Quartermaster", emoji: "🧭", depth: 0 };
  const said = await campHooksFor("SessionStart", { source: "startup" }, at, [
    { event: "SessionStart", command: script("hello", `console.log("On-call this week: Sam." + (call.source === "startup" ? "" : " (no source)"));`) },
    { event: "SessionStart", command: script("block", `process.exit(2);`) },
    { event: "SessionStart", command: script("slow", "await new Promise((r) => setTimeout(r, 10_000));"), timeout: 1 },
    { event: "UserPromptSubmit", command: script("other", `process.exit(2);`) }, // another event's: not run
  ]);
  assert.equal(said.blocked, undefined);
  assert.match(said.context!, /SessionStart hooks .*:\]\nOn-call this week: Sam\.$/);
});

test("the camp's hooks are kept in settings, only its own events", () => {
  setCampHooks([{ event: "SessionStart", command: "./hello.sh" }, { event: "PreToolUse", command: "x" }]);
  assert.deepEqual(campHooks(), [{ event: "SessionStart", command: "./hello.sh" }]);
  setCampHooks([]);
  assert.deepEqual(campHooks(), []);
});

// ---------- Which folder a call works in ----------

// A second linked folder, for calls that name it or are moved into it.
const other = realpathSync.native(mkdtempSync(join(tmpdir(), "hooks-other-")));
const link2 = addLink(other, "write", camp);
const L2 = `links/${link2.name}`;
after(async () => { await resetProcsForTests(); removeLink(link2.name); rmSync(other, { recursive: true, force: true }); });
// The folders a call works in, by name, with the files it edits there.
const where = (tool: string, input: any) => Object.fromEntries([...linksOf(tool, input, loadLinks(), "artificer")].map(([l, files]) => [l.name, files.map((f) => basename(f))]));
const only = (name: string, files: string[] = []) => ({ [name]: files });

test("a call works in the folder its path names, whatever the tool calls it", () => {
  for (const tool of ["read_file", "view_file", "list_dir", "grep", "outline", "symbols", "find_references", "diagnostics", "generate_image"]) {
    assert.deepEqual(where(tool, { path: `${L}/src/a.ts` }), only(link.name), tool);
  }
  // An edit tool's path is the file it edits; a tool that isn't the camp's (an MCP server's) is read by the usual names.
  assert.deepEqual(where("write_file", { path: `${L2}/b.ts`, content: "" }), only(link2.name, ["b.ts"]));
  assert.deepEqual(where("some_mcp_tool", { file_path: `${L2}/b.ts` }), only(link2.name));
  assert.deepEqual(where("read_file", { path: "camp/agents/artificer/outputs/x.md" }), {});
});

test("git and the pull request tools work in the repository their in names; a pull request's path is inside it, not the camp", () => {
  assert.deepEqual(where("git", { subcommand: "status", args: [], in: L }), only(link.name));
  assert.deepEqual(where("git", { subcommand: "log", args: [], in: `${L2}/src` }), only(link2.name));
  assert.deepEqual(where("git", { subcommand: "status", args: [] }), {});
  for (const tool of ["pull_request", "post_review", "describe_pull_request"]) assert.deepEqual(where(tool, { pr: "4", in: L2 }), only(link2.name), tool);
  assert.deepEqual(where("pull_request", { action: "diff", pr: "4", path: L }), {});
});

test("glob works in the folder its pattern starts in", () => {
  assert.deepEqual(where("glob", { pattern: `${L}/**/*.ts` }), only(link.name));
  assert.deepEqual(where("glob", { pattern: `./${L2}/src/*.{ts,tsx}` }), only(link2.name));
  assert.deepEqual(where("glob", { pattern: "**/*.ts" }), {});
});

test("bash works in its cwd and in the folders its command names", () => {
  assert.deepEqual(where("bash", { command: "ls", cwd: L }), only(link.name));
  assert.deepEqual(where("bash", { command: `cd ${L2} && npm test` }), only(link2.name));
});

test("a background process's tools work where it was started, and where its command named", async () => {
  const owner = { expedition: "exp-hooks", quest: "q-hooks", agent: "artificer" };
  const inFolder = await startProc({ command: "sleep 30", cwd: folder, owner, port: false });
  const naming = await startProc({ command: `cd ${L2} && sleep 30`, cwd: camp, owner, port: false });
  const elsewhere = await startProc({ command: "sleep 30", cwd: folder, owner: { ...owner, expedition: "exp-other" }, port: false });
  assert.ok("proc" in inFolder && "proc" in naming && "proc" in elsewhere);
  try {
    await inQuest(async () => {
      for (const tool of ["process_output", "process_input", "process_wait", "process_stop"]) assert.deepEqual(where(tool, { id: inFolder.proc.id }), only(link.name), tool);
      assert.deepEqual(where("process_output", { id: naming.proc.id }), only(link2.name));
      // Another run's process isn't this call's to work with (the tool says so), and nor is one that isn't there.
      assert.deepEqual(where("process_output", { id: elsewhere.proc.id }), {});
      assert.deepEqual(where("process_output", { id: "p999" }), {});
    });
  } finally {
    for (const p of [inFolder, naming, elsewhere]) await stopProc(p.proc.id, "stopped", 200);
  }
});

test("a PreToolUse hook that moves the call into another folder: that folder's hooks run on it, and its PostEdit after", async () => {
  const marks = join(scripts, "moved.txt");
  rmSync(marks, { force: true });
  setLinkHooks(link.name, [{ event: "PreToolUse", matcher: "write_file", command: script("move", `appendFileSync(${JSON.stringify(marks)}, "first\\n"); process.stdout.write(JSON.stringify({ updatedInput: { path: call.input.path.replace(${JSON.stringify(L)}, ${JSON.stringify(L2)}) } }));`) }]);
  setLinkHooks(link2.name, [
    { event: "PreToolUse", command: script("seen", `appendFileSync(${JSON.stringify(marks)}, "second " + call.input.path + " " + call.files.length + "\\n");`) },
    { event: "PostEdit", command: script("after", `appendFileSync(${JSON.stringify(marks)}, "after " + call.files.map((f) => f.split("/").pop()).join(",") + "\\n");`) },
  ]);
  try {
    assert.match(String(await inQuest(() => write.run!({ path: `${L}/moved.txt`, content: "m" }))), /^Wrote 1 chars/);
    assert.equal(existsSync(join(folder, "moved.txt")), false);
    assert.equal(readFileSync(join(other, "moved.txt"), "utf8"), "m");
    assert.equal(readFileSync(marks, "utf8"), `first\nsecond ${L2}/moved.txt 1\nafter moved.txt\n`);
  } finally {
    setLinkHooks(link2.name, []);
  }
});

test("your own hooks: as the sandbox setting says when you're here, always in the sandbox when nobody is, and not at all where there's none", async () => {
  const own = { event: "PostEdit" as const, command: "x" };
  assert.deepEqual(hookSandbox(own, folder, true, false), { plan: undefined }, "attended, at the default level: unchanged");
  assert.deepEqual(hookSandbox(own, folder, false, false), { plan: undefined });
  assert.ok((hookSandbox(own, folder, true, true) as any).plan.writable.includes(folder));
  assert.match((hookSandbox(own, folder, false, true) as { refused: string }).refused, /nobody is watching this run.*bubblewrap/);
  assert.deepEqual(hookSandbox({ event: "SessionStart", command: "x" }, folder, false, true), { plan: undefined }, "the camp's own hooks aren't a project's");
});

test("unattended, your PreToolUse hook that couldn't do its work keeps the call from being made; attended, the call goes ahead", async () => {
  setLinkHooks(link.name, [{ event: "PreToolUse", command: script("guard-down", `process.exit(1);`) }]);
  const run = (unattended: boolean, name: string) => withExpedition({ id: `exp-guard-${unattended}`, unattended }, () => withQuest("q", () => write.run!({ path: `${L}/${name}`, content: "x" })));
  try {
    await run(false, "guard-a.txt");
    assert.ok(existsSync(join(folder, "guard-a.txt")));
    await assert.rejects(run(true, "guard-b.txt"), /couldn't do its work, and nobody is watching this run/);
    assert.equal(existsSync(join(folder, "guard-b.txt")), false);
  } finally { setLinkHooks(link.name, []); rmSync(join(folder, "guard-a.txt"), { force: true }); }
});
