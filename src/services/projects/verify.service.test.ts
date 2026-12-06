// A linked folder's Stop hooks among its checks (verify.service.ts, hooks.service.ts): a folder with
// only Stop hooks is checked by them, a hook that fails itself is ⚠ (not held against the work), and
// hooks that just passed on the very same files aren't run over again.
import { test, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { enterSandbox, NEEDS_SH } from "../../../tests/helpers/sandbox.ts";

const camp = enterSandbox("verify");
const { checkChanges } = await import("./verify.service.ts");
const { stopHooksFor } = await import("../run/hooks.service.ts");
const { checksFailed } = await import("../run/questchecks.service.ts");
const { addLink, setLinkHooks, setLinkCommands } = await import("./links.service.ts");
const { withExpedition, withQuest } = await import("../run/context.service.ts");
const { rl, writeFileFor } = await import("../../tools/tools.tool.ts");
after(() => rl.close());

const folder = realpathSync.native(mkdtempSync(join(tmpdir(), "verify-linked-")));
const scripts = realpathSync.native(mkdtempSync(join(tmpdir(), "verify-hooks-")));
after(() => { rmSync(folder, { recursive: true, force: true }); rmSync(scripts, { recursive: true, force: true }); });
writeFileSync(join(folder, "package.json"), JSON.stringify({ scripts: { test: "node -e 1" } })); // a check the camp could find
const link = addLink(folder, "write", camp);
const L = `links/${link.name}`;
const marks = join(scripts, "marks.txt");
const hook = (body: string) => {
  const file = join(scripts, `stop-${Math.random().toString(36).slice(2)}.mjs`);
  writeFileSync(file, `import { readFileSync, appendFileSync } from "node:fs";\nconst call = JSON.parse(readFileSync(0, "utf8"));\nappendFileSync(${JSON.stringify(marks)}, call.event + "\\n");\n${body}\n`);
  return `node "${file}"`;
};
const ran = () => readFileSync(marks, "utf8").split("\n").filter(Boolean).length;
const who = { who: "Artificer", emoji: "🔨" };
let n = 0;
const inQuest = <T>(fn: (q: string) => Promise<T>) => { const q = `q-${++n}`; return withExpedition({ id: `exp-${n}` }, () => withQuest(q, () => fn(q))); };
const write = (name: string, content = "x\n") => writeFileFor("artificer").run!({ path: `${L}/${name}`, content });
beforeEach(() => { writeFileSync(marks, ""); setLinkHooks(link.name, []); setLinkCommands(link.name, "verify", []); });

test("a folder with Stop hooks and no commands is checked by its hooks alone, and isn't 'unchecked'", { skip: NEEDS_SH }, async () => {
  setLinkHooks(link.name, [{ event: "Stop", command: hook(`process.stdout.write(JSON.stringify({ additionalContext: "lint is clean" }));`) }]);
  const out = await inQuest(async (q) => { await write("a.ts"); return checkChanges(q, who); });
  assert.match(out.text, new RegExp(`^Automatic checks in ${L} \\(run by the camp after the changes\\):\\n✓ hook: node .*\\n  lint is clean$`));
  assert.deepEqual(out.unchecked, []);
  assert.equal(ran(), 1);
});

test("after the folder's commands: a Stop hook that blocks is a ✗; one that fails itself is a ⚠, not held against the work", { skip: NEEDS_SH }, async () => {
  setLinkCommands(link.name, "verify", ["node -e 1"]);
  setLinkHooks(link.name, [
    { event: "Stop", command: hook(`process.exit(1);`) },
    { event: "Stop", command: hook(`process.stderr.write("the build is red"); process.exit(2);`) },
  ]);
  const out = await inQuest(async (q) => { await write("b.ts"); return checkChanges(q, who); });
  const lines = out.text.split("\n");
  assert.equal(lines[1], "✓ node -e 1");
  assert.match(lines[2], /^⚠ hook: node .* \(the hook itself failed: exit code 1\. It isn't held against this work\.\)$/);
  assert.match(out.text, /^✗ hook: node .*\nthe build is red$/m);
  assert.equal(checksFailed(out.text), true);

  setLinkHooks(link.name, [{ event: "Stop", command: hook(`process.exit(1);`) }]);
  const alone = await inQuest(async (q) => { await write("c.ts"); return checkChanges(q, who); });
  assert.equal(checksFailed(alone.text), false, "a hook's own failure sends nobody back");
});

test("hooks that passed when the crew member stopped aren't run again on the same files; a change runs them again", { skip: NEEDS_SH }, async () => {
  setLinkHooks(link.name, [{ event: "Stop", command: hook("") }, { event: "PostEdit", command: "true" }]);
  await inQuest(async (q) => {
    await write("d.ts");
    const stop = await stopHooksFor(q, { who, depth: 1 });
    assert.equal(stop?.failed, false);
    assert.match(stop!.text, new RegExp(`^Stop hooks in ${L}:\n✓ hook: node [^\n]*$`));
    assert.match((await checkChanges(q, who)).text, /✓ hook: node .* \(it passed when Artificer stopped, and nothing has changed since\)/);
    assert.equal(ran(), 1);
    await write("d.ts", "y\n");
    assert.match((await checkChanges(q, who)).text, /✓ hook: node [^(]*$/m);
    assert.equal(ran(), 2);
  });
});

test("no Stop hooks, or no changes in the folder: nothing runs", async () => {
  setLinkHooks(link.name, [{ event: "PostEdit", command: "true" }]);
  assert.equal(await inQuest(async (q) => { await write("e.ts"); return stopHooksFor(q, { who, depth: 1 }); }), null);
  setLinkHooks(link.name, [{ event: "Stop", command: "true" }]);
  assert.equal(await inQuest((q) => stopHooksFor(q, { who, depth: 1 })), null);
});
