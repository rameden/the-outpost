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
const { setParseClock } = await import("./treesitter.service.ts");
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

test("a file too slow to parse is left out of the map once, by name, and isn't parsed for the next commit", async () => {
  const r = repo({ ...SMALL, "src/billing/chain.ts": `export const chained = x${".then(invoiceTotal)".repeat(2000)};\n` });
  let reads = 0;
  setParseClock(() => reads++);
  try {
    const store = M.storeFor(r.root), places = [{ name: "shop", root: r.root }];
    const block = () => M.codeMapBlock(places, "fix the rounding in invoiceTotal", { store: () => store });
    assert.match(await block(), /invoiceTotal[\s\S]*Not in this map, since parsing took too long: src\/billing\/chain\.ts\. grep and read_file work on it/);
    assert.deepEqual((await M.graphOf(r.root, store)).slow?.map((f) => f.path), ["src/billing/chain.ts"]);
    const told = await M.slowNews(places);
    assert.equal(told.length, 1);
    assert.match(told[0], /links\/shop\/src\/billing\/chain\.ts took too long to parse.*split it up/);
    writeFileSync(join(r.root, "README.md"), "# changed\n");
    r.git("commit", "-qam", "two");
    reads = 0;
    assert.match(await block(), /chain\.ts/);
    assert.equal(reads, 0); // nothing parsed: the chain's content is the same
    assert.deepEqual(await M.slowNews(places), []); // the user was told
  } finally { setParseClock(); r.done(); }
});

test("each re-export keeps its line, however many there are", () => {
  const { reexports } = M.parseBindings('export { a } from "./a"; export { b } from "./b";\n\n// c\nexport { c } from "./c";\nexport {\n  d,\n} from "./d";\nexport { e } from "./e";\n');
  assert.deepEqual(reexports.map((x) => [x[0], x[3]]), [["a", 1], ["b", 1], ["c", 4], ["d", 5], ["e", 8]]);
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

// R6: with more than 400 candidate files in budget, the map must keep its highest-ranked
// signatures on the first (cold) pass and produce byte-identical output on the warm pass.
test("a large repo keeps its top-ranked signatures on the cold pass and matches the warm pass byte-for-byte", async () => {
  const many: Record<string, string> = {};
  for (let i = 0; i < 450; i++) {
    const id = String(i).padStart(3, "0");
    many[`src/m${id}.ts`] = `export function sig${id}(param${id}: number) { return param${id}; }\n`;
  }
  // Include a large multi-chunk (>100 KiB) file and UTF-8 to exercise real streaming `git cat-file --batch`.
  many["src/big.ts"] = `export function bigEntry(label: string) { return label + "—é🚀"; }\n${"// padding\n".repeat(12_000)}`;
  const r = repo(many);
  try {
    M.resetMaps();
    const store = M.storeFor(r.root);
    const cold = await M.mapOf(r.root, "general overview", M.MAP_BUDGET, { store, meaning: false });
    const warm = await M.mapOf(r.root, "general overview", M.MAP_BUDGET, { store, meaning: false });
    const coldSigs = cold.text.split("\n").filter((l) => l.startsWith("  1: "));
    assert.ok(coldSigs.length >= 20, `expected at least 20 definitions, got ${coldSigs.length}`);
    const top10WithSource = coldSigs.slice(0, 10).filter((l) => /export function (?:sig\d+\(param\d+: number\)|bigEntry\(label: string\))/.test(l));
    assert.equal(top10WithSource.length, 10, `expected all top 10 definitions to keep source signatures on cold pass, got ${top10WithSource.length}/10:\n${coldSigs.slice(0, 10).join("\n")}`);
    assert.equal(cold.text, warm.text, "cold and warm map output must be byte-identical");

    // Focused lookup of the >100 KiB multi-chunk file keeps its full UTF-8 signature line.
    M.resetMaps();
    const big = await M.mapOf(r.root, "bigEntry", M.MAP_BUDGET, { store, meaning: false });
    assert.match(big.text, /export function bigEntry\(label: string\) \{ return label \+ "—é🚀"; \}/);

    // Unfocused codeMapBlock widens to 2x budget (ranked once) and stays byte-identical cold vs warm.
    M.resetMaps();
    const coldBlock = await M.codeMapBlock([{ name: "app", root: r.root }], "general overview", { store: () => store });
    const warmBlock = await M.codeMapBlock([{ name: "app", root: r.root }], "general overview", { store: () => store });
    assert.equal(coldBlock, warmBlock, "unfocused codeMapBlock must be byte-identical cold vs warm");
    assert.ok(coldBlock.length > M.MAP_BUDGET, `unfocused block should widen past MAP_BUDGET (${coldBlock.length})`);
    const blockTop10 = coldBlock.split("\n").filter((l) => l.startsWith("  1: ")).slice(0, 10);
    assert.equal(blockTop10.filter((l) => /export function /.test(l)).length, 10);
  } finally {
    M.resetMaps();
    r.done();
  }
});

test("fitRanked fetches incrementally under a byte budget, pins through fit, and evicts shared cache by bytes", async () => {
  const N = 750;
  const pad = "// " + "x".repeat(100) + "\n";
  const bodyPad = pad.repeat(200); // ~20 KiB per blob (750 blobs = ~15 MiB if read eagerly)
  const blobs = new Map<string, Buffer>();
  const files: import("./repomap.service.ts").FileTags[] = [];
  const ranked: import("./repomap.service.ts").Ranked[] = [];
  for (let i = 0; i < N; i++) {
    const id = String(i).padStart(3, "0");
    const path = `src/f${id}.ts`;
    const sha = id.padStart(40, "0");
    const src = `export function topFn${id}(value${id}: number) { return value${id}; }\n${bodyPad}`;
    const buf = Buffer.from(src, "utf8");
    blobs.set(sha, buf);
    const def = { name: `topFn${id}`, kind: "function", line: 1 };
    files.push({ path, sha, size: buf.length, defs: [def], refs: new Map() });
    ranked.push({ ...def, path, rank: N - i });
  }
  const graph: import("./repomap.service.ts").Graph = { key: "k", root: "/fake", files };

  const batches: { count: number; bytes: number; shas: string[] }[] = [];
  const streamer: import("./repomap.service.ts").BlobStreamer = async (_root, shas, onBlob) => {
    let bytes = 0;
    for (const sha of shas) {
      const b = blobs.get(sha);
      if (!b) continue;
      bytes += b.length;
      onBlob(sha, b);
    }
    batches.push({ count: shas.length, bytes, shas });
    return bytes;
  };

  try {
    // 1. Incremental fetch under a 256 KiB batch byte cap stops well short of all 750 blobs.
    M.resetMaps();
    const batchCap = 256 * 1024;
    const cold = await M.fitRanked("/fake", graph, ranked, M.MAP_BUDGET, { read: streamer, batchBytes: batchCap });
    const warm = await M.fitRanked("/fake", graph, ranked, M.MAP_BUDGET, { read: streamer, batchBytes: batchCap });

    assert.equal(cold.text, warm.text, "cold and warm fitRanked output must be byte-identical");
    assert.ok(cold.text.length > 0 && cold.text.length <= M.MAP_BUDGET);
    const shownLines = cold.text.split("\n").filter((l) => l.startsWith("  1: "));
    assert.ok(shownLines.length >= 50, `expected >= 50 definitions shown, got ${shownLines.length}`);
    assert.ok(shownLines.every((l) => /export function topFn\d+\(value\d+: number\)/.test(l)), "every shown definition keeps its source signature");
    assert.ok(cold.filesRead < 250, `incremental fetch should stop well before 750 files (read ${cold.filesRead})`);
    assert.ok(cold.bytesRead < N * blobs.get(files[0].sha)!.length / 2, `should read far less than all 750 blobs (${cold.bytesRead} bytes)`);
    assert.ok(batches.every((b) => b.bytes <= batchCap), `every batch stayed within ${batchCap} bytes: ${batches.map((b) => b.bytes).join(", ")}`);
    assert.equal(warm.filesRead, 0, "warm pass reads 0 files");
    assert.equal(warm.bytesRead, 0, "warm pass reads 0 bytes");

    // 2. Request-local pinning & byte-bounded shared LRU: even when cacheBytes only holds ~5 files,
    //    all ~80 rendered signatures stay intact during fit, and the top-ranked files stay cached.
    M.resetMaps();
    batches.length = 0;
    const tinyCache = 1800;
    const tight1 = await M.fitRanked("/fake", graph, ranked, M.MAP_BUDGET, { read: streamer, cacheBytes: tinyCache });
    assert.equal(tight1.text, cold.text, "tiny shared cache must not lose any rendered signature");
    assert.ok(M.mapsHeld().lineBytes <= tinyCache, `shared cache bytes (${M.mapsHeld().lineBytes}) exceeded ${tinyCache}`);
    assert.ok(M.mapsHeld().lineFiles > 0 && M.mapsHeld().lineFiles < 20, `expected only a handful of files to fit in ${tinyCache} bytes, got ${M.mapsHeld().lineFiles}`);

    batches.length = 0;
    const tight2 = await M.fitRanked("/fake", graph, ranked, M.MAP_BUDGET, { read: streamer, cacheBytes: tinyCache });
    assert.equal(tight2.text, cold.text, "repeated tight-cache pass stays byte-identical");
    const refetched = new Set(batches.flatMap((b) => b.shas));
    assert.ok(!refetched.has(files[0].sha), "rank #1 file stayed warm in the shared LRU cache");
    assert.ok(!refetched.has(files[1].sha), "rank #2 file stayed warm in the shared LRU cache");
    assert.ok(tight2.filesRead < tight1.filesRead, "cached top files reduced reads on second pass");
  } finally {
    M.resetMaps();
  }
});

test("extractLines reads only requested lines across UTF-8, CRLF, EOF, and caps minified lines", () => {
  const buf = Buffer.from("  first\r\nsecond — é🚀\nthird\n", "utf8");
  const got = M.extractLines(buf, [1, 2, 4, 99]);
  assert.equal(got.get(1), "first");
  assert.equal(got.get(2), "second — é🚀");
  assert.equal(got.get(4), "");
  assert.equal(got.has(3), false);
  assert.equal(got.has(99), false);

  const empty = M.extractLines(Buffer.alloc(0), [1, 2]);
  assert.equal(empty.get(1), "");
  assert.equal(empty.has(2), false);

  const huge = Buffer.from("   " + "a".repeat(20_000) + "\nsecond\n", "utf8");
  const capped = M.extractLines(huge, [1, 2], 128);
  assert.equal(capped.get(1)?.length, 128);
  assert.equal(capped.get(2), "second");
});

test("a changed file whose name isn't plain ASCII counts as changed", async () => {
  const r = repo({ "src/caf\u00e9.ts": "export const a = 1;\n", "src/a \"b\".ts": "export const b = 1;\n" });
  try {
    writeFileSync(join(r.root, "src/caf\u00e9.ts"), "export const a = 2;\n");
    writeFileSync(join(r.root, "src/a \"b\".ts"), "export const b = 2;\n");
    assert.deepEqual((await M.changedFiles(r.root)).map((n) => n.normalize("NFC")).sort(), ["src/a \"b\".ts", "src/caf\u00e9.ts"]);
  } finally { r.done(); }
});
