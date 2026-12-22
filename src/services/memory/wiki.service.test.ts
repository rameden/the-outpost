// wiki_write's reconcile (O6): an append that started before the outpost stopped, with no outcome on
// record, is settled by looking in the page for its entry, under whatever date it was written.
// And a page that's replaced keeps a copy of what it was: a 'replace' can't take a page of facts away for good.
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { enterSandbox } from "../../../tests/helpers/sandbox.ts";

enterSandbox("wiki");
const { wikiWrite, wikiPages, saveWikiPage, removeWikiPage, WIKI_DIR } = await import("./wiki.service.ts");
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

// ---------- A replaced page keeps a copy ----------
const facts = wikiWrite(["facts", "notes"]);
const factsDir = join(WIKI_DIR, "facts");
const release = join(factsDir, "release-process.md");
const decisions = Array.from({ length: 120 }, (_, i) => `Decision ${i}: the port of service ${i} is ${3000 + i}.`).join("\n");
const fact = (content: string, mode?: string) => ({ section: "facts", page: "release-process", summary: "How we release", content, ...(mode ? { mode } : {}) });
const copies = () => readdirSync(factsDir).filter((f) => f.startsWith("release-process.md.") && f.endsWith(".bak"));

test("a 'replace' that would cut a page to a fraction of itself is refused, and nothing changes", async () => {
  assert.match(String(await facts.run!(fact(decisions))), /^Saved to/);
  const was = readFileSync(release, "utf8");
  assert.ok(was.length > 5000);
  const said = String(await facts.run!(fact("Release on Tuesdays.", "replace")));
  assert.match(said, /^Replace refused: the new page is under 40% of the old one's size \(\d+ against [\d,]+ characters\)[\s\S]*Nothing was changed\. If you meant to add to the page, use 'append'\. If most of the page really is wrong or out of date, read it and replace it in steps, each no shorter than 40% of the page before it/);
  assert.equal(readFileSync(release, "utf8"), was, "the page is as it was");
  assert.deepEqual(copies(), [], "and there was nothing to keep a copy of");
});

test("a 'replace' that goes through keeps a copy of the page it replaced, which the wiki doesn't list as a page", async () => {
  const was = readFileSync(release, "utf8");
  const shorter = decisions.split("\n").slice(0, 70).join("\n");
  assert.match(String(await facts.run!(fact(shorter, "replace"))), /^Saved to/);
  assert.ok(!readFileSync(release, "utf8").includes("Decision 119"), "replaced");
  assert.equal(copies().length, 1);
  assert.equal(readFileSync(join(factsDir, copies()[0]), "utf8"), was, "the copy is the page as it was");
  assert.deepEqual(wikiPages().filter((p) => p.section === "facts").map((p) => p.path), ["camp/wiki/facts/release-process.md"], "one page, not two");

  // The same page written again (a replace picked up after a stop) keeps no second copy of itself.
  await facts.run!(fact(shorter, "replace"));
  assert.equal(copies().length, 1);
  // An append adds to the page: nothing is replaced, so no copy.
  await facts.run!(fact("Tag before the release."));
  assert.equal(copies().length, 1);
  // A page that isn't there yet has nothing to copy.
  await facts.run!({ ...fact("A new page.", "replace"), page: "another-page" });
  assert.deepEqual(readdirSync(factsDir).filter((f) => f.startsWith("another-page")), ["another-page.md"]);
});

test("a short page may be corrected to a much shorter one, and a long one shortened in steps: a copy is kept each time", async () => {
  // Under 2,000 characters the 40% rule doesn't hold: a page that was mostly wrong is put right in one go.
  const small = { section: "facts", page: "deploy-day", summary: "When we deploy" };
  const wrong = Array.from({ length: 12 }, (_, i) => `Step ${i}: deploys go out on Friday evening after the ${i}th check.`).join("\n");
  assert.match(String(await facts.run!({ ...small, content: wrong })), /^Saved to/);
  const page = join(factsDir, "deploy-day.md");
  const was = readFileSync(page, "utf8");
  assert.ok(was.length < 2000 && was.length > 600);
  assert.match(String(await facts.run!({ ...small, content: "Deploys go out on Tuesday morning.", mode: "replace" })), /^Saved to/);
  assert.ok(!readFileSync(page, "utf8").includes("Friday"));
  const kept = readdirSync(factsDir).filter((f) => f.startsWith("deploy-day.md.") && f.endsWith(".bak"));
  assert.equal(kept.length, 1);
  assert.equal(readFileSync(join(factsDir, kept[0]), "utf8"), was, "the page as it was is kept");
  removeWikiPage("camp/wiki/facts/deploy-day.md");

  // A long page comes down the way the refusal says: each step no shorter than 40% of the one before.
  const long = { section: "facts", page: "old-ports", summary: "Ports" };
  const lines = decisions.split("\n");
  await facts.run!({ ...long, content: decisions });
  assert.match(String(await facts.run!({ ...long, content: lines.slice(0, 5).join("\n"), mode: "replace" })), /^Replace refused/);
  for (const n of [55, 25, 12]) assert.match(String(await facts.run!({ ...long, content: lines.slice(0, n).join("\n"), mode: "replace" })), /^Saved to/, `down to ${n} lines`);
  assert.equal(readdirSync(factsDir).filter((f) => f.startsWith("old-ports.md.") && f.endsWith(".bak")).length, 3);
  removeWikiPage("camp/wiki/facts/old-ports.md");
});

test("your own change to a page keeps a copy too; taking the page away takes its copies with it", () => {
  const was = readFileSync(release, "utf8");
  saveWikiPage({ path: "camp/wiki/facts/release-process.md", summary: "How we release", text: "We release on Tuesdays." });
  assert.equal(copies().length, 2);
  assert.ok(copies().some((f) => readFileSync(join(factsDir, f), "utf8") === was));
  removeWikiPage("camp/wiki/facts/release-process.md");
  assert.ok(!existsSync(release));
  assert.deepEqual(copies(), [], "gone means gone");
});
