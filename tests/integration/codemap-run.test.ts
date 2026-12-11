// A crew member's run and its code map (repomap.service.ts, C-1): a run right after start, while
// the map is still being built, waits for it rather than going without, and every run's records
// say whether the map was sent and, if not, why. The switches that turn it off build nothing.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { enterSandbox } from "../helpers/sandbox.ts";
import { startFakeApi } from "../helpers/fake-api.ts";

enterSandbox("codemap-run");
const api = await startFakeApi(() => ({ text: "REPORT: looked." }));
process.env.ANTHROPIC_BASE_URL = api.url; // before agent.service.ts loads

// A git that's slow to list HEAD, as on a big folder or a loaded machine: the map's first build
// takes longer than the 300 ms a run used to wait.
const realGit = execFileSync("sh", ["-c", "command -v git"], { encoding: "utf8" }).trim();
const slow = mkdtempSync(join(tmpdir(), "codemap-run-bin-"));
writeFileSync(join(slow, "git"), `#!/bin/sh\nfor a in "$@"; do [ "$a" = ls-tree ] && sleep 0.8 && break; done\nexec '${realGit}' "$@"\n`);
chmodSync(join(slow, "git"), 0o755);
const PATH = process.env.PATH;

const { addLink, linkRoot, loadLinks } = await import("../../src/services/projects/links.service.ts");
const { addProject } = await import("../../src/services/projects/conversations.service.ts");
const { runDirect } = await import("../../src/services/run/quartermaster.service.ts");
const { allQuests } = await import("../../src/stores/questlog.store.ts");
const { readTrace } = await import("../../src/stores/trace.store.ts");
const M = await import("../../src/services/code/repomap.service.ts");
const { resetCodeTags, codeCacheDir } = await import("../../src/stores/codetags.store.ts");
const { rl } = await import("../../src/tools/tools.tool.ts");

const root = join(mkdtempSync(join(tmpdir(), "codemap-run-")), "shop");
const files: Record<string, string> = {
  "src/billing/invoice.ts": "import { roundToCent } from '../shared/money';\nexport function invoiceTotal(lines: number[]) {\n  return roundToCent(lines.reduce((a, b) => a + b, 0));\n}\n",
  "src/shared/money.ts": "export function roundToCent(x: number) {\n  return Math.floor(x * 100) / 100;\n}\n",
};
for (const [p, t] of Object.entries(files)) { mkdirSync(dirname(join(root, p)), { recursive: true }); writeFileSync(join(root, p), t); }
const git = (...a: string[]) => execFileSync(realGit, ["-c", "user.name=t", "-c", "user.email=t@example.invalid", ...a], { cwd: root, stdio: "ignore" });
git("init", "-q"); git("add", "-A"); git("commit", "-q", "-m", "one");
addLink(root, "write");
const link = loadLinks()[0].name;

after(async () => { process.env.PATH = PATH; resetCodeTags(); rl.close(); await api.close(); rmSync(dirname(root), { recursive: true, force: true }); rmSync(slow, { recursive: true, force: true }); });

const TASK = "invoiceTotal comes out a cent short: find the cause and fix it";
const systemSent = () => JSON.stringify(api.seen.at(-1)!.body.system);
const lastQuest = () => allQuests().at(-1)! as ReturnType<typeof allQuests>[number] & { codemap?: string };
const builtNothing = () => {
  assert.deepEqual(M.mapsHeld().graphs, [], "no graph built");
  const dir = codeCacheDir();
  assert.ok(!existsSync(dir) || readdirSync(dir).length === 0, "no code cache written");
};

test("CAMP_CODEMAP=off: no map, nothing built, and the run's records say it was off", async () => {
  process.env.CAMP_CODEMAP = "off";
  try {
    const r = await runDirect("artificer", TASK);
    assert.equal(r?.status, "done");
    assert.doesNotMatch(systemSent(), /## Code map/);
    assert.equal(lastQuest().codemap, "off");
    assert.deepEqual(readTrace(lastQuest().trace!)[0].codemap, { sent: false, why: "off", ms: readTrace(lastQuest().trace!)[0].codemap.ms });
    M.warmAtStart();
    builtNothing();
  } finally { delete process.env.CAMP_CODEMAP; }
});

test("a project that turns the map off: no map, nothing built, and the records say so", async () => {
  const p = addProject({ name: "No map", links: [link], settings: { codeMap: "off" } });
  const r = await runDirect("artificer", TASK, "direct", undefined, undefined, undefined, undefined, { project: p.id });
  assert.equal(r?.status, "done");
  assert.doesNotMatch(systemSent(), /## Code map/);
  assert.equal(lastQuest().codemap, "project");
  M.warmAtStart(); // the only project with this folder has the map off
  builtNothing();
});

test("a run right after start, while its map is still being built, waits for it and says it was sent", async () => {
  process.env.PATH = `${slow}:${PATH}`;
  try {
    M.resetMaps();
    const started = Date.now();
    const r = await runDirect("artificer", TASK);
    assert.equal(r?.status, "done");
    assert.match(systemSent(), /## Code map \(as of HEAD\)[\s\S]*roundToCent/, "the first run got its map");
    assert.equal(lastQuest().codemap, "sent");
    const note = readTrace(lastQuest().trace!)[0].codemap;
    assert.equal(note.sent, true);
    assert.ok(note.ms >= 700 && note.ms <= Date.now() - started, `it waited for the build (${note.ms} ms)`);
  } finally { process.env.PATH = PATH; }
});

test("at start, the folders a project with the map on works in are built before any run asks", async () => {
  addProject({ name: "With map", links: [link] }); // the folder is now in one project with the map on, as well as one with it off
  M.resetMaps();
  M.warmAtStart();
  for (let i = 0; i < 100 && !M.mapsHeld().graphs.length; i++) await new Promise((r) => setTimeout(r, 20));
  assert.deepEqual(M.mapsHeld().graphs, [linkRoot(loadLinks()[0])]);
});
