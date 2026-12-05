// The remember tool's gates: a note about the user is put to the user, a rewrite archives the lines
// whose specifics it leaves out (and keeps the last five copies), and an append that says what a line
// already says, or changes one, isn't added. The smallest model and meaning are stood in for by functions.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { enterSandbox } from "../../../tests/helpers/sandbox.ts";

enterSandbox("remember");
const { rememberTool, fullMemory, writeMemory, workspace } = await import("./memory.service.ts");
const { readAbout } = await import("../../stores/memlog.store.ts");
const { readArchive } = await import("../../stores/notearchive.store.ts");
const k = await import("./keeping.service.ts");
const { rl } = await import("../../tools/tools.tool.ts");
after(() => rl.close());

type Ask = (system: string, prompt: string, max?: number) => Promise<string>;
type Near = (text: string, others: string[]) => Promise<(number | undefined)[]>;
// asked: how many times the model was asked; says: its one word.
function rememberWith(id: string, o: { says?: string; near?: Near } = {}) {
  const seen = { asked: 0 };
  const ask: Ask = async () => { seen.asked++; if (!o.says) throw new Error("no model in this test"); return o.says; };
  const tool = rememberTool(id, { ...k.keeper, ask, near: o.near ?? (async (_t, others) => others.map(() => undefined)) });
  return { seen, remember: (input: object) => tool.run!(input).then(String) };
}
const lines = (id: string) => fullMemory(id).split("\n").filter(Boolean);

test("about: user writes nothing to the note about the user: it's a proposal from remember, waiting for the user", async () => {
  const before = readAbout();
  const said = await rememberWith("scribe").remember({ entry: "Likes a TL;DR at the top", about: "user" });
  assert.match(said, /^Put to the user: .*NOT there yet/);
  assert.equal(readAbout(), before, "the note about the user is untouched");
  const p = k.proposals().find((x) => x.kind === "keep" && x.where === "about" && x.text === "Likes a TL;DR at the top");
  assert.ok(p && p.kind === "keep");
  assert.equal(p.from, "remember");
  assert.ok(!p.hold, "it asks (level 3): remember hasn't earned trust");
  assert.ok(!fullMemory("scribe").includes("TL;DR"), "nor is it put in the crew member's own memory");
  // The same again isn't put to the user twice.
  assert.match(await rememberWith("scribe").remember({ entry: "Likes a TL;DR at the top", about: "user" }), /already waiting/);
});

test("a rewrite that drops a port archives that line, goes ahead, and says what it archived", async () => {
  writeMemory("artificer", [
    "- 2026-01-01 The dev server runs on port 3000",
    "- 2026-01-02 Run the linter before committing anything",
    "- 2026-01-03 Keep pull requests small and focused on one change",
  ].join("\n"));
  const next = "- 2026-01-02 Run the linter before committing anything at all\n- 2026-01-03 Keep pull requests small and focused on one change";
  const said = await rememberWith("artificer").remember({ mode: "rewrite", entry: next });
  assert.match(said, /^Memory rewritten\. These lines had specifics the new text leaves out \(3000\).*archived notes.*\n- The dev server runs on port 3000/s);
  assert.equal(fullMemory("artificer"), next, "the rewrite went ahead");
  const archived = readArchive("agent:artificer");
  assert.deepEqual(archived.map((a) => [a.text, a.date, a.why]), [["The dev server runs on port 3000", "2026-01-01", "left out of a rewrite"]]);

  // A rewrite that keeps every specific archives nothing.
  const kept = await rememberWith("artificer").remember({ mode: "rewrite", entry: "- 2026-01-02 Lint before committing\n- 2026-01-03 Keep pull requests small, one change each" });
  assert.match(kept, /^Memory rewritten\.$/);
  assert.equal(readArchive("agent:artificer").length, 1);
});

test("six rewrites leave five backups, the newest kept", async () => {
  const { remember } = rememberWith("warden");
  const dir = dirname(workspace("warden").memory);
  writeMemory("warden", "- 2026-01-01 Version 0 of the review notes, long enough to rewrite");
  for (let i = 1; i <= 6; i++) assert.match(await remember({ mode: "rewrite", entry: `- 2026-01-01 Version ${i} of the review notes, long enough to rewrite` }), /^Memory rewritten/);
  const baks = readdirSync(dir).filter((f) => /^memory\.md\..+\.bak$/.test(f)).sort();
  assert.equal(baks.length, 5);
  assert.ok(!baks.includes("memory.md.bak"), "no single .bak any more");
  assert.match(readFileSync(`${dir}/${baks[0]}`, "utf8"), /Version 1 of/, "the oldest copy (version 0) is gone");
  assert.match(readFileSync(`${dir}/${baks[4]}`, "utf8"), /Version 5 of/, "the newest copy is what the last rewrite replaced");

  // A copy stamped ahead of the clock (it was set back since): the next is stamped just after it, at once.
  writeFileSync(`${dir}/memory.md.2099-01-01T00-00-00-000Z.bak`, "from the future");
  const started = Date.now();
  assert.match(await remember({ mode: "rewrite", entry: "- 2026-01-01 Version 7 of the review notes, long enough to rewrite" }), /^Memory rewritten/);
  assert.ok(Date.now() - started < 1000);
  const after = readdirSync(dir).filter((f) => /^memory\.md\..+\.bak$/.test(f)).sort();
  assert.equal(after.length, 5);
  assert.equal(after.at(-1), "memory.md.2099-01-01T00-00-00-001Z.bak");
  assert.match(readFileSync(`${dir}/${after.at(-1)}`, "utf8"), /Version 6 of/);
});

test("a near-duplicate append is skipped, with the line it matches; the model isn't asked when nothing looks changed", async () => {
  writeMemory("scout", "- 2026-01-01 Cite every source with a link to the page");
  const { remember, seen } = rememberWith("scout", { says: "same" });
  const said = await remember({ entry: "Cite every source with a link to its page" });
  assert.match(said, /^Not added: your memory already says this:\n- Cite every source with a link to the page\n/);
  assert.equal(seen.asked, 0);
  assert.deepEqual(lines("scout").length, 1);

  // By meaning too: no words in common, but it means the same.
  const byMeaning = rememberWith("scout", { near: async (_t, others) => others.map(() => 0.8) });
  assert.match(await byMeaning.remember({ entry: "Always give references for what you found" }), /^Not added: your memory already says this/);
  assert.equal(lines("scout").length, 1);

  // Something new is added as before.
  assert.equal(await rememberWith("scout").remember({ entry: "The payments team owns the billing dashboards" }), "Remembered.");
  assert.equal(lines("scout").length, 2);
});

test("a line that says more than the one it's like is appended, not refused, without asking the model", async () => {
  for (const [had, more] of [
    ["Ryley prefers small PRs", "Ryley prefers dark mode in the editor"],
    ["Run npm test before committing", "Run npm test and npm run typecheck before committing"],
    ["Dev server runs on port 3000", "Dev server runs on port 3000, API server on port 4000"],
  ]) {
    writeMemory("warden", `- 2026-01-01 ${had}`);
    const { remember, seen } = rememberWith("warden", { says: "same" });
    assert.match(await remember({ entry: more }), /^Remembered\./, more);
    assert.deepEqual(lines("warden").map((l) => l.replace(/^- \d{4}-\d{2}-\d{2} /, "")), [had, more]);
    assert.equal(seen.asked, 0, more);
  }
});

test("an append asks the model about one line at most, however many read alike", async () => {
  writeMemory("artificer", Array.from({ length: 12 }, (_, i) => `- 2026-01-01 The dev server for app ${i + 1} runs on port 3000`).join("\n"));
  const { remember, seen } = rememberWith("artificer", { says: "adds" });
  assert.match(await remember({ entry: "The dev server for app 1 now runs on port 8080 too" }), /^Remembered\./);
  assert.equal(seen.asked, 1);
  assert.equal(lines("artificer").length, 13);
});

test("an append that updates a line returns the replaces hint; one that adds to it is appended", async () => {
  writeMemory("scribe", "- 2026-01-01 The docs site builds with npm run docs");
  const updates = rememberWith("scribe", { says: "updates" });
  const said = await updates.remember({ entry: "The docs site now builds with pnpm docs:build instead" });
  assert.match(said, /^Not added: it looks like it changes a line already in your memory:\n- The docs site builds with npm run docs\nIf it does, call remember again with the same entry and replaces set to that line's text/);
  assert.equal(updates.seen.asked, 1);
  assert.equal(lines("scribe").length, 1, "nothing was written");
  // Called again as the hint says: the old line goes.
  assert.equal(await updates.remember({ entry: "The docs site now builds with pnpm docs:build instead", replaces: "The docs site builds with npm run docs" }), "Remembered, in place of the old line.");
  assert.match(fullMemory("scribe"), /^- \d{4}-\d{2}-\d{2} The docs site now builds with pnpm docs:build instead$/);

  // The model says it adds to the line, which stays true: appended.
  writeMemory("scribe", "- 2026-01-01 The docs site builds with npm run docs");
  const adds = rememberWith("scribe", { says: "adds" });
  assert.match(await adds.remember({ entry: "The docs site builds with npm run docs and now uses the dark theme" }), /^Remembered\./);
  assert.equal(adds.seen.asked, 1);
  assert.equal(lines("scribe").length, 2);
});
