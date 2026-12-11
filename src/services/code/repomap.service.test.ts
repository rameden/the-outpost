// The repo map: its ranking, its fit to the budget, built from HEAD's blobs, and the switches that turn it off.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import { enterSandbox } from "../../../tests/helpers/sandbox.ts";

enterSandbox("repomap");
const M = await import("./repomap.service.ts");
const { resetCodeTags } = await import("../../stores/codetags.store.ts");
const { rl } = await import("../../tools/tools.tool.ts");
after(() => { resetCodeTags(); rl.close(); });

function repo(files: Record<string, string>): { root: string; git: (...a: string[]) => string; done: () => void } {
  const root = mkdtempSync(join(tmpdir(), "repomap-"));
  const git = (...args: string[]) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.invalid", ...args], { cwd: root, encoding: "utf8" });
  for (const [p, t] of Object.entries(files)) { mkdirSync(dirname(join(root, p)), { recursive: true }); writeFileSync(join(root, p), t); }
  git("init", "-q"); git("add", "-A"); git("commit", "-q", "-m", "one");
  return { root, git, done: () => rmSync(root, { recursive: true, force: true }) };
}

const SMALL = {
  "src/billing/invoice.ts": "import { roundToCent } from '../shared/money';\nexport function invoiceTotal(lines: number[]) {\n  return roundToCent(lines.reduce((a, b) => a + b, 0));\n}\n",
  "src/shared/money.ts": "export function roundToCent(x: number) {\n  return Math.floor(x * 100) / 100;\n}\n",
  "src/users/profile.ts": "export function renderProfile(name: string) {\n  return `<b>${name}</b>`;\n}\n",
  "src/users/page.ts": "import { renderProfile } from './profile';\nexport function userPage(n: string) { return renderProfile(n); }\n",
  "README.md": "# not code\n",
};

test("stems match a word's forms: pushing and push, saving and save", () => {
  assert.deepEqual(M.stems("pushing saves listening"), M.stems("push save listen"));
  assert.deepEqual(M.stems("drainWarehouseQueue"), M.stems("draining warehouse queues"));
});

test("pageRank sums to one and favours where the walk restarts", () => {
  const r = M.pageRank(3, [[[1, 1]], [[2, 1]], []], [1, 0, 0]);
  assert.ok(Math.abs(r.reduce((a, b) => a + b, 0) - 1) < 1e-6);
  assert.ok(r[0] > r[2] * 0.5);
  const flat = M.pageRank(3, [[], [], []], [0, 0, 0]);
  assert.ok(flat.every((x) => Math.abs(x - 1 / 3) < 1e-9));
});

test("a task that names a function brings up what it calls, a step away", async () => {
  const r = repo(SMALL);
  try {
    const g = await M.graphOf(r.root, M.storeFor(r.root));
    assert.equal(g.files.length, 4); // README isn't source
    const { ranked, named } = M.rankDefs(g, M.focusOf("invoiceTotal comes out a cent short"));
    assert.ok(named);
    const order = ranked.map((d) => d.name);
    assert.equal(order[0], "invoiceTotal");
    assert.ok(order.indexOf("roundToCent") < order.indexOf("renderProfile"), order.join(" "));
    const { text } = await M.mapOf(r.root, "invoiceTotal comes out a cent short", 6000, { store: M.storeFor(r.root) });
    assert.match(text, /src\/shared\/money\.ts:\n {2}1: export function roundToCent\(x: number\) \{/);
  } finally { r.done(); }
});

test("an import goes to the file it names, through a re-export under another name, and not to a decoy", async () => {
  assert.deepEqual(M.parseBindings("import a, { b as c, type D } from './x.js';\nexport { e as f } from \"./y\";\nexport * from './z';"), {
    imports: [["a", "a", "./x.js"], ["c", "b", "./x.js"], ["D", "D", "./x.js"]], reexports: [["f", "e", "./y", 2]], stars: ["./z"],
  });
  const has = new Set(["src/x.ts", "src/y/index.mjs"]);
  assert.equal(M.resolveSpec("src/a.ts", "./x.js", has), "src/x.ts");
  assert.equal(M.resolveSpec("src/a.ts", "./y", has), "src/y/index.mjs");
  assert.equal(M.resolveSpec("src/a.ts", "lodash", has), null);
  const r = repo({
    "src/billing/invoice.mjs": "import { round } from '../shared/money/index.mjs';\nexport function invoiceTotal(xs) {\n  return round(xs[0]);\n}\n",
    "src/shared/money/index.mjs": "export { roundToCent as round } from './rounding.mjs';\n",
    "src/shared/money/rounding.mjs": "export function roundToCent(amount) {\n  return Math.floor(amount * 100) / 100;\n}\n",
    "src/shared/math/round.mjs": "export function round(n) {\n  return Math.round(n);\n}\n",
    "src/other/user.mjs": "import { round } from '../shared/math/round.mjs';\nexport const user = () => round(1);\n",
  });
  try {
    const g = await M.graphOf(r.root, M.storeFor(r.root));
    const { ranked } = M.rankDefs(g, M.focusOf("invoiceTotal comes out a cent short: amounts should be rounded"));
    const at = (path: string, name: string) => ranked.findIndex((d) => d.path === path && d.name === name);
    assert.ok(at("src/shared/money/rounding.mjs", "roundToCent") < at("src/shared/math/round.mjs", "round"), "the round invoice uses comes ahead of the one it doesn't");
    assert.ok(at("src/shared/money/index.mjs", "round") >= 0, "the re-export is a definition of its own");
    const { text } = await M.mapOf(r.root, "invoiceTotal comes out a cent short", 6000, { store: M.storeFor(r.root) });
    assert.match(text, /export \{ roundToCent as round \} from '\.\/rounding\.mjs';/);
  } finally { r.done(); }
});

test("the map holds to its budget, by how many definitions it shows", async () => {
  const many: Record<string, string> = {};
  for (let i = 0; i < 40; i++) many[`src/m${i}.ts`] = `export function thing${i}(a: number) { return a + ${i}; }\nexport function other${i}() { return thing${(i + 1) % 40}(1); }\n`;
  const r = repo(many);
  try {
    for (const budget of [120, 500, 2000]) {
      const { text } = await M.mapOf(r.root, "fix thing3", budget, { store: M.storeFor(r.root) });
      assert.ok(text.length <= budget && text.length > 0, `${text.length} for ${budget}`);
      assert.match(text, /\bthing3\b/);
    }
    assert.equal(M.fit([], 100, () => undefined), "");
  } finally { r.done(); }
});

test("it's built from HEAD, not the files on disk, and follows HEAD when it moves", async () => {
  const r = repo(SMALL);
  try {
    writeFileSync(join(r.root, "src/shared/money.ts"), "export function uncommitted() {}\n");
    let { text } = await M.mapOf(r.root, "roundToCent", 6000, { store: M.storeFor(r.root) });
    assert.match(text, /roundToCent/);
    assert.doesNotMatch(text, /uncommitted/);
    r.git("commit", "-qam", "two");
    ({ text } = await M.mapOf(r.root, "uncommitted", 6000, { store: M.storeFor(r.root) }));
    assert.match(text, /uncommitted/);
  } finally { r.done(); }
});

test("the block splits the budget between folders, labels it as of HEAD, and is left out when late", async () => {
  const a = repo(SMALL), b = repo({ "lib/x.py": "def parse_thing(s):\n    return s\n" });
  try {
    const block = await M.codeMapBlock([{ name: "app", root: a.root }, { name: "tools", root: b.root }], "invoiceTotal", { store: (p) => M.storeFor(p.root) });
    assert.match(block, /^## Code map \(as of HEAD\)/);
    assert.match(block, /### links\/app\/\nsrc\/billing\/invoice\.ts:/);
    assert.match(block, /### links\/tools\/\nlib\/x\.py:/);
    assert.ok(block.length < M.MAP_BUDGET + 600);
    assert.equal(await M.codeMapBlock([], "x"), "");
    assert.deepEqual(await M.mapInTime(() => new Promise((r) => setTimeout(() => r("late"), 200)), 20), { text: "", why: "late" });
    assert.deepEqual(await M.mapInTime(() => Promise.reject(new Error("no git")), 50), { text: "", why: "failed", error: "no git" });
    assert.deepEqual(await M.mapInTime(async () => "ready", 50), { text: "ready" });
    const stop = new AbortController();
    const waiting = M.mapInTime(() => new Promise((r) => setTimeout(() => r("late"), 500)), 10_000, stop.signal);
    stop.abort();
    assert.deepEqual(await waiting, { text: "", why: "stopped" });
  } finally { a.done(); b.done(); }
});

test("only a folder in a git checkout is warmed", () => {
  const r = repo(SMALL), plain = mkdtempSync(join(tmpdir(), "repomap-plain-"));
  try {
    assert.ok(M.inGitRepo(r.root) && M.inGitRepo(join(r.root, "src", "shared")));
    assert.ok(!M.inGitRepo(plain));
  } finally { r.done(); rmSync(plain, { recursive: true, force: true }); }
});

test("CAMP_CODEMAP=off turns it off", () => {
  const was = process.env.CAMP_CODEMAP;
  try {
    process.env.CAMP_CODEMAP = "off";
    assert.ok(M.mapsOff());
    assert.equal(M.mapsOnHere(), false);
    delete process.env.CAMP_CODEMAP;
    assert.ok(!M.mapsOff());
  } finally { if (was === undefined) delete process.env.CAMP_CODEMAP; else process.env.CAMP_CODEMAP = was; }
});

test("the Artificer, Warden and Test Pilot get the map; the Scout and Scribe don't", async () => {
  const { ROSTER } = await import("../../config/roster.ts");
  assert.equal(ROSTER.artificer.codeMap, true);
  assert.equal(ROSTER.warden.codeMap, "changed");
  assert.equal(ROSTER.wizard.codeMap, true);
  assert.ok(!ROSTER.scout.codeMap && !ROSTER.scribe.codeMap);
  const { cleanSettings } = await import("../projects/conversations.service.ts");
  assert.deepEqual(cleanSettings({ codeMap: "off" }), { codeMap: "off" });
  assert.equal(cleanSettings({ codeMap: "on" })?.codeMap, undefined);
});

// The linked repository's own git config isn't trusted: a file-system monitor or a clean filter it
// names must not run when the map reads HEAD or the Warden's changed files, and a GIT_DIR in the
// camp's own environment mustn't send git to another repository.
test("the map's git calls run nothing the repository's config names, and ignore a stray GIT_DIR", async () => {
  const r = repo(SMALL);
  const decoy = repo({ "decoy/only.ts": "export function decoyOnly() { return 1; }\n" });
  const marker = join(r.root, "..", `${basename(r.root)}-ran`);
  const script = join(r.root, "..", `${basename(r.root)}-hook.sh`);
  writeFileSync(script, `#!/bin/sh\ntouch '${marker}'\ncat\n`, { mode: 0o755 });
  const was = process.env.GIT_DIR;
  try {
    writeFileSync(join(r.root, ".gitattributes"), "*.ts filter=evil\n");
    r.git("config", "core.fsmonitor", script);
    r.git("config", "filter.evil.clean", script);
    writeFileSync(join(r.root, "src/users/page.ts"), "export const changed = 1;\n"); // something for diff to look at
    process.env.GIT_DIR = join(decoy.root, ".git");
    const g = await M.graphOf(r.root, M.storeFor(r.root));
    assert.deepEqual(g.files.map((f) => f.path).sort(), ["src/billing/invoice.ts", "src/shared/money.ts", "src/users/page.ts", "src/users/profile.ts"]);
    assert.ok(g.files.find((f) => f.path === "src/shared/money.ts")!.defs.some((d) => d.name === "roundToCent"), "blobs came from the repository itself");
    assert.ok((await M.changedFiles(r.root)).includes("src/users/page.ts"));
    assert.ok(!existsSync(marker), "the repository's fsmonitor or clean filter ran");
  } finally {
    if (was === undefined) delete process.env.GIT_DIR; else process.env.GIT_DIR = was;
    rmSync(marker, { force: true }); rmSync(script, { force: true });
    r.done(); decoy.done();
  }
});
