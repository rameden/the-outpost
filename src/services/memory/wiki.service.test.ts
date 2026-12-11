// wiki_write's reconcile (O6): an append that started before the outpost stopped, with no outcome on
// record, is settled by looking in the page for its entry, under whatever date it was written.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { enterSandbox } from "../../../tests/helpers/sandbox.ts";

enterSandbox("wiki");
const { wikiWrite, WIKI_DIR } = await import("./wiki.service.ts");
const { OpJournal, journaled } = await import("../run/oplog.service.ts");

const tool = wikiWrite(["notes"]);
const append = (content: string, sources = ["docs/release.md"]) => ({ section: "notes", page: "release-steps", summary: "Releases", content, sources });
const file = join(WIKI_DIR, "notes", "release-steps.md");

test("an append's entry is found on the page, under any date, sources and all", async () => {
  assert.deepEqual(await tool.reconcile(append("Tag first.")), { state: "not_done" }, "no page yet");
  await tool.run!(append("Tag first."));
  assert.equal((await tool.reconcile(append("Tag first."))).state, "done");
  writeFileSync(file, readFileSync(file, "utf8").replace(/^## \d.*$/m, "## 01/01/2020"));
  assert.equal((await tool.reconcile(append("Tag first."))).state, "done", "written on another day");
  assert.equal((await tool.reconcile(append("Tag first.", ["elsewhere"]))).state, "not_done", "other sources: another entry");
  assert.equal((await tool.reconcile(append("Tag"))).state, "not_done", "the start of an entry isn't the entry");
  assert.equal((await tool.reconcile({ ...append("Tag first."), section: "facts" })).state, "not_done", "one that can't be written");
});

test("a picked-up append that started with no outcome on record runs only if its entry isn't there", async () => {
  // The page has the entry: an append that crashed after writing it. The pick-up confirms it.
  const task = "t-wiki:scribe";
  const first = new OpJournal(task, "e1:q1:scribe:1", undefined, "e1");
  first.begin();
  const op = first.opId("wiki_write", append("Push the tag."));
  first.started(op, "wiki_write");
  await tool.run!(append("Push the tag."));
  first.abandon();
  const next = new OpJournal(task, "e2:q1:scribe:2", "e1", "e2");
  next.begin();
  const notes: string[] = [];
  const said = await journaled(tool, next, (t) => notes.push(t)).run!(append("Push the tag."));
  assert.match(String(said), /Confirmed already done/);
  assert.equal(readFileSync(file, "utf8").split("Push the tag.").length - 1, 1);
  next.end();

  // It crashed before writing: the pick-up writes it.
  const task2 = "t-wiki-2:scribe";
  const a = new OpJournal(task2, "e1:q1:scribe:1", undefined, "e1");
  a.begin();
  a.started(a.opId("wiki_write", append("Announce it.")), "wiki_write");
  a.abandon();
  const b = new OpJournal(task2, "e2:q1:scribe:2", "e1", "e2");
  b.begin();
  assert.match(String(await journaled(tool, b, () => {}).run!(append("Announce it."))), /Saved to/);
  assert.equal(readFileSync(file, "utf8").split("Announce it.").length - 1, 1);
  b.end();
});
