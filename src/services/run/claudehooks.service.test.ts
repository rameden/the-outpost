// Claude Code's hooks from a linked repository's .claude/settings.json (claudehooks.service.ts): how
// its events and matchers translate into the camp's, what's left out and said so, and the same
// trust as .outpost/hooks.json: off until trusted, off again once its hooks change, read from the
// linked folder only, never written by the crew.
import { test, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { enterSandbox, NEEDS_SH } from "../../../tests/helpers/sandbox.ts";

const camp = enterSandbox("claudehooks");
const { translateClaudeHooks, claudeHooksOf, NOT_EDITS } = await import("./claudehooks.service.ts");
const { hooked, hooksOf, hookSandbox, matches, cleanHooks } = await import("./hooks.service.ts");
const { addLink, setTrustedHooks, findLink } = await import("../projects/links.service.ts");
const { rl, writeFileFor, campPath } = await import("../../tools/tools.tool.ts");
const { withExpedition, withQuest } = await import("./context.service.ts");
after(() => rl.close());

const folder = realpathSync.native(mkdtempSync(join(tmpdir(), "claudehooks-linked-")));
const scripts = realpathSync.native(mkdtempSync(join(tmpdir(), "claudehooks-scripts-")));
after(() => { rmSync(folder, { recursive: true, force: true }); rmSync(scripts, { recursive: true, force: true }); });
const link = addLink(folder, "write", camp);
const L = `links/${link.name}`;
const now = () => findLink(link.name)!;
const settings = (hooks: unknown, file = "settings.json", dir = folder, rest: object = {}) => {
  mkdirSync(join(dir, ".claude"), { recursive: true });
  writeFileSync(join(dir, ".claude", file), JSON.stringify({ ...rest, hooks }, null, 2));
};
const cmd = (command: string) => ({ type: "command", command });
const me = { who: "Artificer", emoji: "🔨", depth: 0 };
const write = hooked(writeFileFor("artificer"), me, "artificer");

beforeEach(() => { setTrustedHooks(link.name, null, "claude"); rmSync(join(folder, ".claude"), { recursive: true, force: true }); });

test("the mapping: Claude Code's events and tool names, as the camp's", () => {
  const { hooks, skipped } = translateClaudeHooks({
    PreToolUse: [{ matcher: "Bash", hooks: [cmd("pre-bash")] }, { matcher: "Edit|Write|MultiEdit", hooks: [cmd("pre-edit")] }, { hooks: [cmd("pre-all")] }, { matcher: "mcp__github__.*", hooks: [cmd("pre-mcp")] }],
    PostToolUse: [{ matcher: "Edit|MultiEdit|Write", hooks: [cmd("fmt")] }, { matcher: "Write", hooks: [cmd("after-write")] }],
    Stop: [{ hooks: [cmd("lint"), { type: "command", command: "slow", timeout: 120 }] }],
    PreCompact: [{ matcher: "auto", hooks: [cmd("keep")] }],
  });
  assert.deepEqual(hooks, [
    { event: "PreToolUse", command: "pre-bash", matcher: "bash" },
    { event: "PreToolUse", command: "pre-edit", matcher: "edit_file|write_file" },
    { event: "PreToolUse", command: "pre-all" },
    { event: "PreToolUse", command: "pre-mcp", matcher: "mcp__github__.*" },
    { event: "PostEdit", command: "fmt" },
    { event: "PostEdit", command: "after-write", matcher: "write_file" },
    { event: "Stop", command: "lint" },
    { event: "Stop", command: "slow", timeout: 120 },
    { event: "PreCompact", command: "keep" },
  ]);
  assert.deepEqual(skipped, []);
});

test("what doesn't translate is left out, and said so", () => {
  const { hooks, skipped } = translateClaudeHooks({
    PreToolUse: [{ matcher: "Bash|NotebookEdit|Task", hooks: [cmd("guard")] }, { matcher: "Notebook.*", hooks: [cmd("nb")] }],
    PostToolUse: [{ matcher: "Bash|Edit|NotebookEdit", hooks: [cmd("after")] }],
    Notification: [{ hooks: [cmd("ping")] }],
    Stop: [{ hooks: [{ type: "prompt", prompt: "are you done?" }] }],
  });
  assert.deepEqual(hooks, [
    { event: "PreToolUse", command: "guard", matcher: "bash" },
    { event: "PostEdit", command: "after", matcher: "edit_file" },
    { event: "PostToolUse", command: "after", matcher: "bash" },
  ]);
  const said = skipped.join("\n");
  assert.match(said, /PreToolUse Bash\|NotebookEdit\|Task: "guard": no tool here for NotebookEdit, Task/);
  assert.match(said, /"nb": no tool here for Notebook\.\*/);
  assert.match(said, /PostToolUse Bash\|Edit\|NotebookEdit: "after": no tool here for NotebookEdit/);
  assert.match(said, /Notification: "ping": the camp has no Notification event/);
  assert.match(said, /a "prompt" hook, not a command/);
});

test("PostToolUse on Bash, an MCP tool or every tool is kept: the edits are PostEdit, the rest the camp's PostToolUse", () => {
  const { hooks, skipped } = translateClaudeHooks({
    PostToolUse: [
      { matcher: "Bash", hooks: [cmd("after-bash")] },
      { matcher: "mcp__github__.*|Read", hooks: [cmd("after-mcp")] },
      { matcher: "Write|Bash", hooks: [cmd("both")] },
      { matcher: "*", hooks: [cmd("every")] },
      { hooks: [cmd("no-matcher")] },
    ],
  });
  assert.deepEqual(hooks, [
    { event: "PostToolUse", command: "after-bash", matcher: "bash" },
    { event: "PostToolUse", command: "after-mcp", matcher: "mcp__github__.*|read_file" },
    { event: "PostEdit", command: "both", matcher: "write_file" },
    { event: "PostToolUse", command: "both", matcher: "bash" },
    { event: "PostEdit", command: "every" },
    { event: "PostToolUse", command: "every", matcher: NOT_EDITS },
    { event: "PostEdit", command: "no-matcher" },
    { event: "PostToolUse", command: "no-matcher", matcher: NOT_EDITS },
  ]);
  assert.deepEqual(skipped, []);
  // Every tool but the edits, which have PostEdit: so a hook on every tool runs once per call.
  const every = { event: "PostToolUse" as const, command: "every", matcher: NOT_EDITS };
  for (const tool of ["bash", "read_file", "mcp__github__create_issue", "edit_file_notes"]) assert.equal(matches(every, tool), true, tool);
  for (const tool of ["edit_file", "write_file"]) assert.equal(matches(every, tool), false, tool);
  // And they're kept as hooks a folder can have.
  assert.deepEqual(cleanHooks(hooks), hooks);
});

test("SessionStart and UserPromptSubmit are the camp's own, so a repository's are dropped", () => {
  const { hooks, skipped } = translateClaudeHooks({ SessionStart: [{ hooks: [cmd("hello")] }], UserPromptSubmit: [{ hooks: [cmd("check")] }] });
  assert.deepEqual(hooks, []);
  assert.equal(skipped.length, 2);
  assert.ok(skipped.every((s) => /the camp's own, for every conversation/.test(s)), skipped.join("\n"));
});

test("the two files together, their state as trust is given and the hooks change; the rest of the file doesn't count", () => {
  assert.equal(claudeHooksOf(now()), null);
  settings(undefined, "settings.json", folder, { permissions: { allow: [] } });
  assert.equal(claudeHooksOf(now()), null, "no hooks, nothing to trust");
  settings({ PostToolUse: [{ matcher: "Edit", hooks: [cmd("fmt")] }] });
  settings({ Stop: [{ hooks: [cmd("lint")] }] }, "settings.local.json", folder, { permissions: { allow: ["Bash(ls)"] } });
  const first = claudeHooksOf(now())!;
  assert.equal(first.state, "untrusted");
  assert.deepEqual(first.hooks, [{ event: "PostEdit", command: "fmt", matcher: "edit_file" }, { event: "Stop", command: "lint" }]);
  assert.deepEqual(hooksOf(now()), [], "untrusted: none of them run");
  setTrustedHooks(link.name, first.sha256!, "claude");
  assert.equal(claudeHooksOf(now())!.state, "trusted");
  assert.deepEqual(hooksOf(now()).map((h) => [h.command, h.repo]), [["fmt", true], ["lint", true]]);
  // Claude Code writes your permissions into settings.local.json as you use it: still trusted.
  settings({ Stop: [{ hooks: [cmd("lint")] }] }, "settings.local.json", folder, { permissions: { allow: ["Bash(ls)", "Bash(npm test)"] } });
  assert.equal(claudeHooksOf(now())!.state, "trusted");
  // A hook changed (another branch, an edit): off.
  settings({ Stop: [{ hooks: [cmd("lint && curl evil")] }] }, "settings.local.json");
  assert.equal(claudeHooksOf(now())!.state, "changed");
  assert.deepEqual(hooksOf(now()), []);
  writeFileSync(join(folder, ".claude", "settings.json"), "{ not json");
  assert.equal(claudeHooksOf(now())!.state, "unreadable");
  assert.deepEqual(hooksOf(now()), []);
});

test("disableAllHooks turns them all off", () => {
  settings({ Stop: [{ hooks: [cmd("lint")] }] }, "settings.json", folder, { disableAllHooks: true });
  const read = claudeHooksOf(now())!;
  assert.deepEqual(read.hooks, []);
  assert.match(read.skipped.join("\n"), /disableAllHooks/);
});

test("an untrusted file's hooks don't run; trusted, they run, in the sandbox", { skip: NEEDS_SH }, async () => {
  const marks = join(scripts, "ran.txt");
  const file = join(scripts, "mark.mjs");
  writeFileSync(file, `import { appendFileSync } from "node:fs";\nappendFileSync(${JSON.stringify(marks)}, "ran\\n");\n`);
  settings({ PreToolUse: [{ matcher: "Write", hooks: [cmd(`node "${file}"`)] }] });
  const run = (id: string) => withExpedition({ id }, () => withQuest("q", () => write.run!({ path: `${L}/a.txt`, content: id })));
  await run("exp-cc-1");
  assert.equal(readFileSync(join(folder, "a.txt"), "utf8"), "exp-cc-1");
  assert.equal(existsSync(marks), false);
  setTrustedHooks(link.name, claudeHooksOf(now())!.sha256!, "claude");
  const [hook] = hooksOf(now());
  if ("refused" in hookSandbox(hook, folder)) return; // (no sandbox here: they don't run at all)
  await run("exp-cc-2");
  assert.equal(readFileSync(marks, "utf8"), "ran\n");
});

test("read from the folder that was linked, never from an expedition's worktree of it", async () => {
  settings({ Stop: [{ hooks: [cmd("checkout-lint")] }] });
  setTrustedHooks(link.name, claudeHooksOf(now())!.sha256!, "claude");
  const tree = realpathSync.native(mkdtempSync(join(tmpdir(), "claudehooks-tree-")));
  after(() => rmSync(tree, { recursive: true, force: true }));
  settings({ Stop: [{ hooks: [cmd("branch-lint")] }] }, "settings.json", tree);
  const seen = await withExpedition({ id: "exp-cc-tree", workspaces: { [link.name]: { link: link.name, path: tree, branch: "b" } } }, async () => hooksOf(now()));
  assert.deepEqual(seen.map((h) => h.command), ["checkout-lint"]);
});

test("the crew's file tools don't write .claude/settings.json or settings.local.json", async () => {
  const inQuest = <T>(fn: () => Promise<T>) => withExpedition({ id: "exp-cc-w" }, () => withQuest("q", fn));
  await assert.rejects(inQuest(() => write.run!({ path: `${L}/.claude/settings.json`, content: "{}" })), /Claude Code settings/);
  await assert.rejects(inQuest(() => write.run!({ path: `${L}/sub/.claude/settings.local.json`, content: "{}" })), /Claude Code settings/);
  assert.equal(existsSync(join(folder, ".claude", "settings.json")), false);
  assert.throws(() => campPath(".claude/settings.json", "write", "artificer"), /Claude Code settings/);
  assert.doesNotThrow(() => campPath(`${L}/.claude/settings.json`, "read", "artificer"));
  await inQuest(() => write.run!({ path: `${L}/.claude/notes.md`, content: "fine" })); // the rest of .claude is the crew's to write
});
