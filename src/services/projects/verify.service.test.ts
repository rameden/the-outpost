// A linked folder's Stop hooks among its checks (verify.service.ts, hooks.service.ts): a folder with
// only Stop hooks is checked by them, a hook that fails itself is ⚠ (not held against the work), and
// hooks that just passed on the very same files aren't run over again.
import { test, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { enterSandbox } from "../../../tests/helpers/sandbox.ts";

const camp = enterSandbox("verify");
const { checkBox, checkChanges, sandboxInTheWay, uncheckedSaid } = await import("./verify.service.ts");
const { stopHooksFor } = await import("../run/hooks.service.ts");
const { checksFailed } = await import("../run/questchecks.service.ts");
const { addLink, setLinkHooks, setLinkCommands } = await import("./links.service.ts");
const { sandboxAvailable } = await import("../run/sandbox.service.ts");
const { REPO } = await import("../../../tests/helpers/sandbox.ts");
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

test("a folder with Stop hooks and no commands is checked by its hooks alone, and isn't 'unchecked'", async () => {
  setLinkHooks(link.name, [{ event: "Stop", command: hook(`process.stdout.write(JSON.stringify({ additionalContext: "lint is clean" }));`) }]);
  const out = await inQuest(async (q) => { await write("a.ts"); return checkChanges(q, who); });
  assert.match(out.text, new RegExp(`^Automatic checks in ${L} \\(run by the camp after the changes\\):\\n✓ hook: node .*\\n  lint is clean$`));
  assert.deepEqual(out.unchecked, []);
  assert.equal(ran(), 1);
});

test("after the folder's commands: a Stop hook that blocks is a ✗; one that fails itself is a ⚠, not held against the work", async () => {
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

test("hooks that passed when the crew member stopped aren't run again on the same files; a change runs them again", async () => {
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

// ---------- A run nobody is watching: its checks run in the sandbox, or not at all ----------
const unwatched = <T>(fn: (q: string) => Promise<T>) => { const q = `q-${++n}`; return withExpedition({ id: `exp-${n}`, unattended: true }, () => withQuest(q, () => fn(q))); };
// A check that tries to leave a file in this checkout, which isn't a folder the camp was given.
const probe = join(REPO, `.check-probe-${process.pid}`);
after(() => rmSync(probe, { force: true }));

test("unattended, at the default level: the checks run in the sandbox; attended, where they always did", async () => {
  setLinkCommands(link.name, "verify", [`touch '${probe}'`]);
  const watched = await inQuest(async (q) => { await write("w.ts"); return checkChanges(q, who); });
  assert.match(watched.text, /^✓ touch/m);
  assert.ok(existsSync(probe), "attended: plainly, as before");
  rmSync(probe);
  const out = await unwatched(async (q) => { await write("w2.ts"); return checkChanges(q, who); });
  assert.equal(existsSync(probe), false, "nothing got out");
  if (!sandboxAvailable()) { assert.match(out.text, /were NOT run/); return; }
  assert.match(out.text, /^⊘ touch .*\(the sandbox stopped it\)\n.*isn't held against this work.*run by hand/m);
  assert.equal(checksFailed(out.text), false, "nobody is sent back for it");
  assert.doesNotMatch(out.text, /^✓/m, "and it isn't a pass");

  // What works in the folder passes; a real failure is still one.
  setLinkCommands(link.name, "verify", ["echo x > made.txt && cat made.txt", "echo 'FAIL: one' && exit 1"]);
  const real = await unwatched(async (q) => { await write("v.ts"); return checkChanges(q, who); });
  assert.match(real.text, /^✓ echo x/m);
  assert.match(real.text, /^✗ echo 'FAIL: one'.*\n\(This run is unattended, so its checks run in the sandbox/m);
  assert.equal(checksFailed(real.text), true);
});

test("unattended with no sandbox on the machine: the checks aren't run, and the report says so and what to install", async () => {
  setLinkCommands(link.name, "verify", [`touch '${probe}'`]);
  setLinkHooks(link.name, [{ event: "Stop", command: hook("") }]);
  const out = await unwatched(async (q) => { await write("n.ts"); return checkChanges(q, who, { kind: null }); });
  assert.equal(existsSync(probe), false);
  assert.equal(ran(), 0, "nor its Stop hooks");
  assert.match(out.text, /were NOT run, so nothing here is checked\..*bubblewrap/);
  assert.equal(checksFailed(out.text), false);
  assert.doesNotMatch(out.text, /^✓/m);
  assert.equal(out.unchecked[0]?.link, link.name, "the camp says it under the summary itself");
  assert.match(uncheckedSaid(link.name, out.unchecked[0].found, false, { unattended: true, kind: null }), /weren't run.*bubblewrap.*Run them yourself: `touch/);
  assert.match(uncheckedSaid(link.name, ["npm test"], false, { unattended: false, kind: null }), /none are set up/);
  assert.deepEqual(checkBox(folder, { unattended: false, kind: null }), { plan: undefined }, "attended: unchanged");
});

test("sandboxInTheWay: a write outside, or no network; not an ordinary failure", () => {
  for (const s of ["touch: /x: Operation not permitted", "Error: EROFS: read-only file system", "getaddrinfo ENOTFOUND registry.npmjs.org", "curl: (6) Could not resolve host: x"]) assert.ok(sandboxInTheWay(`one\n${s}`, "seatbelt" as any), s);
  assert.equal(sandboxInTheWay("AssertionError: 1 == 2\nnot ok 1", "bwrap"), null);
  assert.ok(sandboxInTheWay("connect ECONNREFUSED 127.0.0.1:5432", "bwrap"), "its localhost is its own there");
});
