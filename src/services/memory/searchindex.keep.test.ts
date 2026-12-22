// The search index is deleted and made again only when the file itself is damaged. An error that only
// says it can't be had now (held by another process, not to be opened) leaves it where it is.
import { test, after, mock } from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { chmodSync, mkdirSync, readFileSync, renameSync, rmSync, statSync } from "node:fs";
import { enterSandbox } from "../../../tests/helpers/sandbox.ts";

enterSandbox("searchindex-keep");
const ix = await import("./searchindex.service.ts");
const { recordSession } = await import("./memory.service.ts");
const { recallFor } = await import("./recall.service.ts");
const { rl } = await import("../../tools/tools.tool.ts");
const { unreadFiles } = await import("../../utils/atomic.ts");
after(() => { ix.closeIndex(); rl.close(); });

const said = mock.method(console, "error", () => {});
const inode = () => statSync(ix.INDEX_PATH).ino;
recordSession("artificer", { source: "brief", task: "Find why the kiln overshoots", result: "The thermocouple was drifting.", status: "done", messages: [
  { role: "user", content: "Find why the kiln overshoots" },
  { role: "user", content: "Also check the relay contactor." },
  { role: "assistant", content: "The thermocouple was drifting." },
] as any });
const contactor = () => ix.searchDocs(["contactor"], { sessions: { owner: "artificer", projects: [""] } }).length;

test("an index another process holds is left alone, and used again after", () => {
  assert.ok(ix.syncIndex());
  // The transcript goes, as a pruned one does: from here only the index has the follow-up.
  const file = JSON.parse(readFileSync("camp/agents/artificer/sessions/index.jsonl", "utf8").trim().split("\n").at(-1)!).file;
  rmSync(file);
  assert.equal(contactor(), 1);
  ix.closeIndex();
  const before = inode();

  const other = new DatabaseSync(ix.INDEX_PATH);
  other.exec("PRAGMA locking_mode = EXCLUSIVE; BEGIN EXCLUSIVE; CREATE TABLE held(x); ROLLBACK;"); // (held until it's closed)
  said.mock.resetCalls();
  try {
    assert.equal(recallFor("artificer", "thermocouple drifting").length, 1, "the search reads the records instead");
    assert.equal(inode(), before, "still the same file");
    assert.match(String(said.mock.calls[0]?.arguments[0]), /couldn't be used \(database is locked\)/);
  } finally { other.close(); }

  assert.equal(contactor(), 1, "what only the index had is still there");
  assert.equal(inode(), before);
});

test("an index that can't be opened is left alone, said once, and listed as unreadable until it can", () => {
  ix.closeIndex();
  // A folder in its place: it can't be opened, whoever runs this.
  renameSync(ix.INDEX_PATH, "camp/aside.db");
  mkdirSync(ix.INDEX_PATH);
  said.mock.resetCalls();
  assert.equal(ix.syncIndex(), false);
  assert.equal(ix.syncIndex(), false);
  assert.equal(said.mock.callCount(), 1);
  assert.ok(statSync(ix.INDEX_PATH).isDirectory());
  assert.ok(unreadFiles().some((f) => f.path === ix.INDEX_PATH));
  rmSync(ix.INDEX_PATH, { recursive: true });
  renameSync("camp/aside.db", ix.INDEX_PATH);
  assert.equal(contactor(), 1);
  assert.ok(!unreadFiles().some((f) => f.path === ix.INDEX_PATH));
});

test("a rebuild that can't read the old index stops, rather than swap away what only that one has", async () => {
  ix.closeIndex();
  renameSync(ix.INDEX_PATH, "camp/aside.db");
  mkdirSync(ix.INDEX_PATH);
  await assert.rejects(ix.rebuildIndex(), /unable to open|disk I\/O/); // (which one is up to the system)
  rmSync(ix.INDEX_PATH, { recursive: true });
  renameSync("camp/aside.db", ix.INDEX_PATH);
  await ix.rebuildIndex();
  assert.equal(contactor(), 1, "and one that can read it carries it over");
});

test("while another process holds the index only the first search waits for it, and it's used as soon as it's free", () => {
  assert.equal(contactor(), 1);
  // Held under an open index, as when another process starts a long write. (WAL lets readers by, so
  // what waits is this one's own write: a new session to take in.)
  const other = new DatabaseSync(ix.INDEX_PATH);
  other.exec("BEGIN IMMEDIATE;");
  const took = () => { const t = Date.now(); recallFor("artificer", "thermocouple drifting"); return Date.now() - t; };
  recordSession("artificer", { source: "brief", task: "Reline the furnace", result: "Relined with firebrick.", status: "done", messages: [
    { role: "user", content: "Reline the furnace" }, { role: "assistant", content: "Relined with firebrick." },
  ] as any });
  const firebrick = () => ix.searchDocs(["firebrick"], { sessions: { owner: "artificer", projects: [""] } }).length;
  try {
    took();
    const next = [took(), took(), took()];
    assert.ok(next.every((ms) => ms < 1000), `the searches after it don't wait: ${next.join(", ")} ms`);
    // The same when it has to be opened again.
    ix.closeIndex();
    assert.ok(took() < 1000);
  } finally { other.exec("ROLLBACK"); other.close(); }
  assert.equal(firebrick(), 1, "the first search after it's let go takes in what was missed");
});

test("an index a newer version made is left alone by a search and by a rebuild, and said with what to do", async () => {
  ix.closeIndex();
  const set = (v: number) => { const db = new DatabaseSync(ix.INDEX_PATH); db.exec(`PRAGMA user_version = ${v}`); db.close(); };
  const v = new DatabaseSync(ix.INDEX_PATH);
  const ours = (v.prepare("PRAGMA user_version").get() as any).user_version;
  v.close();
  set(99);
  const before = inode();
  said.mock.resetCalls();
  assert.equal(recallFor("artificer", "thermocouple drifting").length, 1, "the search reads the records instead");
  await assert.rejects(ix.rebuildIndex(), /newer version of Outpost/);
  assert.equal(inode(), before);
  assert.equal(said.mock.callCount(), 1);
  assert.match(String(said.mock.calls[0]?.arguments[0]), /layout is 99.*Update this checkout/);
  set(ours);
  assert.equal(contactor(), 1, "its rows are all there");
});

test("a rebuild that may not read the index doesn't put one without the pruned transcripts in its place", { skip: process.getuid?.() === 0 && "root reads any file" }, async () => {
  ix.closeIndex();
  const before = inode();
  chmodSync(ix.INDEX_PATH, 0);
  said.mock.resetCalls();
  try {
    await assert.rejects(ix.rebuildIndex(), /unable to open|permission/i);
    assert.match(String(said.mock.calls[0]?.arguments[0]), /chmod u\+rw/);
  } finally { chmodSync(ix.INDEX_PATH, 0o600); }
  assert.equal(inode(), before);
  assert.equal(contactor(), 1);
});
