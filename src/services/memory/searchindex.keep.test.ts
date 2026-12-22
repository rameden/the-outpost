// The search index is deleted and made again only when the file itself is damaged. An error that only
// says it can't be had now (held by another process, not to be opened) leaves it where it is.
import { test, after, mock } from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { mkdirSync, readFileSync, renameSync, rmSync, statSync } from "node:fs";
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
    assert.match(String(said.mock.calls[0]?.arguments[0]), /couldn't be opened \(database is locked\)/);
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
