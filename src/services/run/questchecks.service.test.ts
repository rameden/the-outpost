// What tells a failed check from a passed one, the fix brief, and a folder's Stop hooks among the
// checks: one that blocks sends the crew member back, and one that never passes stops at the cap.
import { test, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { enterSandbox, NEEDS_SH } from "../../../tests/helpers/sandbox.ts";

const camp = enterSandbox("questchecks");
const { checksFailed, fixBrief, questWithChecks } = await import("./questchecks.service.ts");
const { rl, writeFileFor } = await import("../../tools/tools.tool.ts");
const { addLink, setLinkHooks } = await import("../projects/links.service.ts");
const { fixAttempts, setFixAttempts } = await import("../outposts/settings.service.ts");
const { withExpedition, withQuest } = await import("./context.service.ts");
after(() => rl.close());

const folder = realpathSync.native(mkdtempSync(join(tmpdir(), "questchecks-linked-")));
const scripts = realpathSync.native(mkdtempSync(join(tmpdir(), "questchecks-hooks-")));
after(() => { rmSync(folder, { recursive: true, force: true }); rmSync(scripts, { recursive: true, force: true }); });
const link = addLink(folder, "write", camp);
const L = `links/${link.name}`;
const marks = join(scripts, "marks.txt");
// A Stop hook as a little node script: it notes each run (and whether it was sent back already).
const hook = (body: string) => {
  const file = join(scripts, `stop-${Math.random().toString(36).slice(2)}.mjs`);
  writeFileSync(file, `import { readFileSync, appendFileSync } from "node:fs";\nconst call = JSON.parse(readFileSync(0, "utf8"));\nappendFileSync(${JSON.stringify(marks)}, call.hook_event_name + " " + call.stop_hook_active + "\\n");\n${body}\n`);
  return `node "${file}"`;
};
const runs = () => readFileSync(marks, "utf8").split("\n").filter(Boolean);
beforeEach(() => { writeFileSync(marks, ""); setLinkHooks(link.name, []); });

// A quest that writes the file once each time it's sent out, and reports.
let n = 0;
async function quest() {
  const q = `q-${++n}`;
  let sent = 0;
  const fixes: (string | undefined)[] = [];
  const run = async (fixTask?: string) => {
    fixes.push(fixTask);
    await writeFileFor("artificer").run!({ path: `${L}/f${n}.txt`, content: `v${++sent}` });
    return { text: `run ${sent}`, status: "done" as const, turns: 1, usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }, model: "test" };
  };
  const out = await withExpedition({ id: `exp-${n}` }, () => withQuest(q, () => questWithChecks({ name: "Artificer", emoji: "🔨", id: "artificer" }, q, run, () => {})));
  return { ...out, sent, fixes };
}

test("what tells a failed check from a passed one, and what the fix brief asks for", () => {
  assert.equal(checksFailed("Automatic checks in links/x:\n✓ npm test"), false);
  assert.equal(checksFailed("Automatic checks in links/x:\n✓ lint\n✗ npm test\nExit code 1"), true);
  assert.equal(checksFailed(""), false);
  assert.match(fixBrief("✗ npm test"), /Fix what your changes broke, and nothing else\.[\s\S]*✗ npm test$/);
});

test("a Stop hook that blocks sends the crew member back with its reason, and the checks pass once it's fixed", { skip: NEEDS_SH }, async () => {
  setLinkHooks(link.name, [{ event: "Stop", command: hook(`if (readFileSync(call.files[0], "utf8") !== "v2") { process.stderr.write("the file should say v2"); process.exit(2); }`) }]);
  const out = await quest();
  assert.equal(out.sent, 2);
  assert.match(out.fixes[1]!, /✗ hook: node .*\nthe file should say v2/);
  assert.match(out.checks, /^✓ hook: node /m);
  assert.equal(checksFailed(out.checks), false);
  assert.deepEqual(runs(), ["Stop false", "Stop true"], "the second run knows it was sent back (stop_hook_active)");
});

test("a Stop hook that always fails stops at the fixAttempts cap", { skip: NEEDS_SH }, async () => {
  setFixAttempts(2);
  setLinkHooks(link.name, [{ event: "Stop", command: hook(`process.stderr.write("never"); process.exit(2);`) }]);
  const out = await quest();
  assert.equal(out.sent, fixAttempts() + 1);
  assert.equal(runs().length, fixAttempts() + 1);
  assert.equal(checksFailed(out.checks), true);
});
