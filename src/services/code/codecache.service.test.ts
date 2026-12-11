// Letting go of what the code cache keeps about a worktree once it's removed, and the sweep of
// what's left over: rows of folders that are gone, files of folders no longer linked, a vacuum.
import { test, after, afterEach } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, realpathSync, rmSync, statSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { enterSandbox } from "../../../tests/helpers/sandbox.ts";

const camp = enterSandbox("codecache");
const { forgetCodeRoot, sweepCodeCache } = await import("./codecache.service.ts");
const { codeIndex, refresh, rangeOf } = await import("./tags.service.ts");
const M = await import("./repomap.service.ts");
const C = await import("./codemeaning.service.ts");
const { setEmbedder } = await import("../memory/embedder.service.ts");
const { removeWorkspace } = await import("../projects/repos.service.ts");
const { cutQuestTree, closeQuestTree } = await import("../projects/questtrees.service.ts");
const { codeCacheDir, resetCodeTags, openCodeTagStores } = await import("../../stores/codetags.store.ts");
const { resetCodeVectors } = await import("../../stores/codevectors.store.ts");
const { rl } = await import("../../tools/tools.tool.ts");
afterEach(() => { setEmbedder(undefined); M.resetMaps(); C.resetCodeMeaning(); resetCodeVectors(); resetCodeTags(); rmSync(codeCacheDir(), { recursive: true, force: true }); });
after(() => { rl.close(); });

const FILES = {
  "src/money.ts": "export function roundToCent(x: number) {\n  return Math.floor(x * 100) / 100;\n}\n",
  "src/invoice.ts": "import { roundToCent } from './money';\nexport function invoiceTotal(lines: number[]) {\n  return roundToCent(lines.reduce((a, b) => a + b, 0));\n}\n",
};

// A repository linked as "app", and a worktree of it beside it (where the camp puts a quest's).
function linkedRepo(): { main: string; tree: string; git: (cwd: string, ...a: string[]) => string; done: () => void } {
  const top = realpathSync(mkdtempSync(join(tmpdir(), "codecache-")));
  const main = join(top, "app"), tree = join(top, "app-outpost-quests", "abcd1234");
  const git = (cwd: string, ...args: string[]) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.invalid", ...args], { cwd, encoding: "utf8" });
  for (const [p, t] of Object.entries(FILES)) { mkdirSync(dirname(join(main, p)), { recursive: true }); writeFileSync(join(main, p), t); }
  git(main, "init", "-q"); git(main, "add", "-A"); git(main, "commit", "-q", "-m", "one");
  mkdirSync(dirname(tree), { recursive: true });
  git(main, "worktree", "add", "-q", "-b", "quest", tree);
  writeFileSync(join(tree, "src", "quest.ts"), "export function onlyInTheQuest() {}\n");
  git(tree, "add", "-A"); git(tree, "commit", "-q", "-m", "quest's own");
  link([{ name: "app", path: main }]);
  return { main, tree, git, done: () => rmSync(top, { recursive: true, force: true }) };
}
function link(links: { name: string; path: string }[]) {
  writeFileSync(join(camp, "camp", "links.json"), JSON.stringify(links.map((l) => ({ ...l, access: "write", added: "2026-12-10" }))));
}
const folder = (abs: string) => ({ abs, isFile: false });
const headRange = (root: string) => ({ lo: `${M.HEAD_PREFIX}${root}/`, hi: `${M.HEAD_PREFIX}${root}/￿` });
// Both folders indexed by the tools and mapped: rows of each in the repository's one file.
async function indexBoth(r: { main: string; tree: string }) {
  const ixMain = codeIndex("app", r.main), ixTree = codeIndex("app", r.tree);
  assert.equal(ixMain.store, ixTree.store, "a repository's worktrees share its file");
  await refresh(ixMain, folder(r.main), { accept: () => true });
  await refresh(ixTree, folder(r.tree), { accept: () => true });
  await M.graphOf(r.main, ixMain.store);
  await M.graphOf(r.tree, ixTree.store);
  return ixMain.store;
}
const fileBytes = (file: string) => ["", "-wal"].reduce((n, t) => n + (existsSync(file + t) ? statSync(file + t).size : 0), 0);

test("a removed worktree's rows, graph and bindings go; the checkout's stay", async () => {
  const r = linkedRepo();
  try {
    const store = await indexBoth(r);
    assert.equal(store.stamps(rangeOf(folder(r.tree))).size, 3);
    assert.equal(store.stamps(headRange(r.tree)).size, 3);
    assert.deepEqual(M.mapsHeld().graphs.sort(), [r.main, r.tree].sort());
    const bindingsBefore = M.mapsHeld().bindings;
    assert.equal(bindingsBefore, 3, "money.ts, invoice.ts (shared) and quest.ts");

    // Removed the way the camp removes one (repos.service.ts), which lets go of its code.
    await removeWorkspace({ link: "app", path: r.tree });
    assert.ok(!existsSync(r.tree));
    assert.equal(store.stamps(rangeOf(folder(r.tree))).size, 0, "its files' rows are gone");
    assert.equal(store.stamps(headRange(r.tree)).size, 0, "and its HEAD's");
    assert.equal(store.stamps(rangeOf(folder(r.main))).size, 2, "the checkout's files are untouched");
    assert.equal(store.stamps(headRange(r.main)).size, 2);
    assert.deepEqual(M.mapsHeld().graphs, [r.main], "only the checkout's graph is held");
    assert.equal(M.mapsHeld().bindings, 2, "the bindings only the worktree had are let go of");
    assert.ok(!store.hasBlob(execFileSync("git", ["rev-parse", "quest:src/quest.ts"], { cwd: r.main, encoding: "utf8" }).trim()), "and the tags only it had");
    // The checkout still answers.
    const g = await M.graphOf(r.main, store);
    assert.deepEqual(g.files.map((f) => f.path).sort(), ["src/invoice.ts", "src/money.ts"]);
  } finally { r.done(); }
});

test("a quest's worktree, closed and removed, lets go of its rows (as the quartermaster does it)", async () => {
  const r = linkedRepo();
  try {
    const store = await indexBoth(r);
    const tree = (await cutQuestTree({ id: "feedc0de-0000", link: "app", root: r.main, lockKey: r.main, who: "Scout" }))!;
    await refresh(codeIndex("app", tree.path), folder(tree.path), { accept: () => true });
    await M.graphOf(tree.path, store);
    assert.equal(store.stamps(headRange(tree.path)).size, 2);
    const end = await closeQuestTree(tree, "Scout");
    assert.equal(end.state, "unchanged");
    assert.ok(!existsSync(tree.path));
    assert.equal(await forgetCodeRoot(tree.path), 4, "its two files' rows and two HEAD rows");
    assert.equal(store.stamps(rangeOf(folder(tree.path))).size, 0);
    assert.equal(store.stamps(headRange(tree.path)).size, 0);
    assert.ok(!M.mapsHeld().graphs.includes(tree.path));
    assert.equal(store.stamps(rangeOf(folder(r.main))).size, 2, "the checkout's stay");
  } finally { r.done(); }
});

test("a linked folder, the outpost's own, or a folder holding one is never let go of", async () => {
  const r = linkedRepo();
  try {
    const store = await indexBoth(r);
    assert.equal(await forgetCodeRoot(r.main), 0);
    assert.equal(await forgetCodeRoot(dirname(r.main)), 0, "a folder holding a linked one");
    assert.equal(await forgetCodeRoot(camp), 0, "the outpost's own folder");
    assert.equal(store.stamps(rangeOf(folder(r.main))).size, 2);
    assert.ok(M.mapsHeld().graphs.includes(r.main));
  } finally { r.done(); }
});

test("the worktrees of one repository share one vector store; a removed one's leaves the checkout's", async () => {
  // Every definition gets a vector of its own: what matters here is which are kept.
  setEmbedder(async (texts: string[]) => texts.map((_, i) => { const v = new Float32Array(8); v[i % 8] = 1; return v; }));
  const r = linkedRepo();
  try {
    const store = await indexBoth(r);
    const vMain = C.vectorsFor(store.file, r.main), vTree = C.vectorsFor(store.file, r.tree);
    assert.equal(vMain, vTree, "one handle and one copy per file, not per worktree");
    const read = (root: string) => (shas: string[]) => Promise.resolve(new Map(shas.map((s) => [s, Buffer.from(execFileSync("git", ["cat-file", "blob", s], { cwd: root }))])));
    const gMain = await M.graphOf(r.main, store), gTree = await M.graphOf(r.tree, store);
    await C.embedFiles(gMain.files, vMain, read(r.main), r.main);
    await C.embedFiles(gTree.files, vTree, read(r.tree), r.tree);
    // Before: the worktree's embedding dropped every blob the checkout had that it didn't.
    await C.embedFiles(gMain.files, vMain, read(r.main), r.main);
    for (const f of [...gMain.files, ...gTree.files]) assert.ok(vMain.has(f.sha), `${f.path} kept: each folder's blobs stay while it's there`);
    const questSha = gTree.files.find((f) => f.path === "src/quest.ts")!.sha;

    await removeWorkspace({ link: "app", path: r.tree });
    const again = C.vectorsFor(store.file, r.main);
    await C.embedFiles(gMain.files, again, read(r.main), r.main);
    assert.ok(!again.has(questSha), "the worktree's own blob goes once it's gone");
    for (const f of gMain.files) assert.ok(again.has(f.sha), `${f.path} still kept`);
  } finally { r.done(); }
});

test("the sweep drops rows of a folder that's gone, and keeps a linked folder's whatever the disk says", async () => {
  const r = linkedRepo();
  try {
    const store = await indexBoth(r);
    // A worktree removed by hand, while the camp wasn't looking: its rows are still there.
    rmSync(r.tree, { recursive: true, force: true });
    // And a folder inside the linked one that isn't there any more: it's linked, so it stays.
    store.setFile(join(r.main, "gone", "old.ts"), { size: 1, mtime: 1, sha: "0".repeat(40) });
    // A worktree that is there, but not linked (a conversation's, in use): it stays.
    const other = join(dirname(r.main), "app-camp", "convo");
    r.git(r.main, "worktree", "add", "-q", "-b", "convo", other);
    await refresh(codeIndex("app", other), folder(other), { accept: () => true });

    const s = await sweepCodeCache();
    assert.equal(s.rows, 6, "the removed worktree's three files and three HEAD rows");
    assert.equal(store.stamps(rangeOf(folder(r.tree))).size, 0);
    assert.equal(store.stamps(headRange(r.tree)).size, 0);
    assert.equal(store.stamps(rangeOf(folder(r.main))).size, 3, "the linked folder's, the missing one's included");
    assert.equal(store.stamps(rangeOf(folder(other))).size, 2, "the worktree that's there");
    assert.equal((await sweepCodeCache()).rows, 0, "nothing more the next time");

    // A linked folder on a disk that isn't mounted just now: its rows aren't looked at, its file stays.
    const unmounted = join(dirname(r.main), "elsewhere");
    link([{ name: "app", path: unmounted }]);
    store.setFile(join(dirname(r.main), "app-outpost-quests", "gone2", "x.ts"), { size: 1, mtime: 1, sha: "1".repeat(40) });
    const files = readdirSync(codeCacheDir());
    const t = await sweepCodeCache({ now: Date.now() + 2 * 60 * 60 * 1000 });
    assert.equal(t.rows + t.files, 0);
    assert.deepEqual(readdirSync(codeCacheDir()), files);
  } finally { r.done(); }
});

test("files of folders no longer linked go, after an hour untouched; a missing link's never", async () => {
  const r = linkedRepo();
  try {
    await indexBoth(r);
    const dir = codeCacheDir();
    const made = (name: string, old: boolean) => {
      for (const tail of ["", "-wal", "-shm"]) {
        writeFileSync(join(dir, name + tail), "x".repeat(1000));
        if (old) utimesSync(join(dir, name + tail), new Date(Date.now() - 3 * 60 * 60 * 1000), new Date(Date.now() - 3 * 60 * 60 * 1000));
      }
    };
    made("unlinked-0123456789.db", true);
    made("unlinked-0123456789.meaning.db", true);
    made("app-aaaaaaaaaa.db", true);           // the same link, a repository it no longer is (cloned again)
    made("fresh-bbbbbbbbbb.db", false);        // changed a moment ago: something may be using it
    made("away-cccccccccc.db", true);          // a link whose folder can't be found
    writeFileSync(join(dir, "notes.txt"), ""); // not the cache's: left alone
    link([{ name: "app", path: r.main }, { name: "away", path: join(dirname(r.main), "not-mounted") }]);
    const ours = openCodeTagStores()[0].file.split("/").pop()!;

    const s = await sweepCodeCache();
    assert.equal(s.files, 2);
    assert.equal(s.bytes, 9000);
    assert.deepEqual(readdirSync(dir).filter((n) => !n.startsWith(ours)).sort(),
      ["away-cccccccccc.db", "away-cccccccccc.db-shm", "away-cccccccccc.db-wal", "fresh-bbbbbbbbbb.db", "fresh-bbbbbbbbbb.db-shm", "fresh-bbbbbbbbbb.db-wal", "notes.txt"]);
    assert.ok(existsSync(join(dir, ours)), "the linked folder's own file stays");
  } finally { r.done(); }
});

test("nothing is swept when the links can't be read", async () => {
  const r = linkedRepo();
  try {
    await indexBoth(r);
    rmSync(r.tree, { recursive: true, force: true });
    writeFileSync(join(codeCacheDir(), "unlinked-0123456789.db"), "x");
    utimesSync(join(codeCacheDir(), "unlinked-0123456789.db"), new Date(0), new Date(0));
    writeFileSync(join(camp, "camp", "links.json"), "{ not json");
    const s = await sweepCodeCache();
    assert.deepEqual(s, { rows: 0, files: 0, bytes: 0, vacuumed: 0, more: false });
    assert.ok(existsSync(join(codeCacheDir(), "unlinked-0123456789.db")));
  } finally { r.done(); }
});

test("the sweep looks up a bounded number of folders, and the next one goes on", async () => {
  const r = linkedRepo();
  try {
    const store = await indexBoth(r);
    rmSync(r.tree, { recursive: true, force: true });
    const s = await sweepCodeCache({ maxLooks: 1 });
    assert.ok(s.more);
    assert.equal((await sweepCodeCache()).rows + s.rows, 6);
    assert.equal(store.stamps(rangeOf(folder(r.tree))).size, 0);
  } finally { r.done(); }
});

test("a file that's mostly a removed worktree's is vacuumed, and shrinks", async () => {
  const r = linkedRepo();
  try {
    const store = await indexBoth(r);
    // A big worktree's worth of rows, each file with tags of its own.
    const big = join(dirname(r.main), "app-outpost-quests", "big");
    store.batch(() => {
      for (let i = 0; i < 4000; i++) {
        const sha = i.toString(16).padStart(40, "0");
        store.putBlob(sha, "typescript", Array.from({ length: 20 }, (_, k) => ({ name: `name${i}_${k}`, kind: "function", def: k % 2 === 0, line: k + 1, col: 0, endLine: k + 2, depth: 0 })));
        store.setFile(join(big, "src", `f${i}.ts`), { size: 100, mtime: 1, sha });
        store.setFile(`${M.HEAD_PREFIX}${big}/src/f${i}.ts`, { size: 100, mtime: 0, sha });
      }
    });
    const before = fileBytes(store.file);
    assert.ok(before > 6_000_000, `big enough to be worth it (${before} bytes)`);
    const s = await sweepCodeCache();
    assert.equal(s.rows, 8000);
    assert.equal(s.vacuumed, 1);
    const afterBytes = fileBytes(store.file);
    assert.ok(afterBytes < before / 4, `shrank from ${before} to ${afterBytes} bytes`);
    // Still the same file, still answering.
    assert.equal(store.stamps(rangeOf(folder(r.main))).size, 2);
    assert.equal((await sweepCodeCache()).vacuumed, 0, "not on every sweep");
  } finally { r.done(); }
});
