// How much the search index reads and writes to keep in step: rows, counted by SQLite, never time.
// Every statement the module runs is caught as it's prepared, so its plan can be looked at, and the
// ones that look rows up in docs carry a function that SQLite calls once for each row they visit.
import { test, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { mkdirSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { enterSandbox } from "../../../tests/helpers/sandbox.ts";

enterSandbox("searchindex-work");
const ix = await import("./searchindex.service.ts");
const { recordTurn, compactThreads } = await import("../../stores/threads.store.ts");
const { rl } = await import("../../tools/tools.tool.ts");

let visited = 0;
const statements = new Set<string>();
const counting = new WeakSet<DatabaseSync>();
const prepare = DatabaseSync.prototype.prepare;
const FROM_DOCS = /\b(FROM docs(?: d)? WHERE )/;
DatabaseSync.prototype.prepare = function (this: DatabaseSync, sql: string, ...more: []) {
  statements.add(sql);
  if (!FROM_DOCS.test(sql)) return prepare.call(this, sql, ...more);
  if (!counting.has(this)) { this.function("visit", (_id: unknown) => { visited++; return 1; }); counting.add(this); }
  return prepare.call(this, sql.replace(FROM_DOCS, "$1visit(id) AND "), ...more);
} as typeof prepare;
after(() => { DatabaseSync.prototype.prepare = prepare; ix.closeIndex(); rl.close(); });
beforeEach(() => { ix.closeIndex(); rmSync("camp", { recursive: true, force: true }); mkdirSync("camp"); });

const visits = (fn: () => unknown) => { visited = 0; fn(); return visited; };
type Line = { thread: string; expedition: string; time: string; task: string; reply: string };
const runs = (n: number, threads: number): Line[] => Array.from({ length: n }, (_, i) =>
  ({ thread: `t${i % threads}`, expedition: `e${i}`, time: new Date(1.7e12 + i * 1e5).toISOString(), task: `ask ${i}`, reply: `answer ${i}` }));
// As a compaction leaves it: another file in its place.
const replaceThreads = (lines: Line[]) => {
  writeFileSync("camp/threads.tmp", lines.map((l) => JSON.stringify(l) + "\n").join(""));
  renameSync("camp/threads.tmp", "camp/threads.jsonl");
};
function read<T>(sql: string): T[] {
  const db = new DatabaseSync(ix.INDEX_PATH, { readOnly: true });
  try { return prepare.call(db, sql).all() as T[]; } finally { db.close(); }
}
const turnRows = (cols = "key, seq, role, ref, time, text, extra") => read<Record<string, unknown>>(`SELECT ${cols} FROM docs WHERE kind = 'turn' ORDER BY ref`);
const sessionsFile = (n: number) => {
  mkdirSync("camp/agents/scout/sessions", { recursive: true });
  writeFileSync("camp/agents/scout/sessions/index.jsonl", Array.from({ length: n }, (_, i) =>
    JSON.stringify({ time: "2026-01-01", task: `ask ${i}`, result: `answer ${i}`, file: `camp/agents/scout/sessions/s${i}.json` }) + "\n").join(""));
};

test("every lookup of a run, a conversation or a session goes by its own index", async () => {
  sessionsFile(4);
  replaceThreads(runs(4, 2));
  assert.ok(ix.syncIndex());
  recordTurn({ thread: "t0", expedition: "new", agent: "scout", direct: false, task: "a", reply: "b", status: "done" } as any);
  assert.ok(ix.syncIndex());
  sessionsFile(2);
  assert.ok(ix.syncIndex());
  await ix.rebuildIndex();
  await ix.rebuildIndex(); // (with an old index to carry pruned sessions over from)

  const db = new DatabaseSync(ix.INDEX_PATH, { readOnly: true });
  try {
    const plan = (sql: string) => (prepare.call(db, `EXPLAIN QUERY PLAN ${sql}`).all() as { detail: string }[]).map((r) => r.detail).join("; ");
    const using = (what: RegExp) => { const found = [...statements].filter((s) => what.test(s)); assert.ok(found.length, `a statement like ${what}`); return found.map(plan); };
    for (const p of using(/FROM docs WHERE ref = \?/)) assert.match(p, /^SEARCH docs USING INDEX docs_ref \(ref=\?\)$/);
    for (const p of using(/max\(seq\)/)) assert.match(p, /^SEARCH docs USING COVERING INDEX docs_key \(kind=\? AND key=\?\)$/);
    for (const p of using(/^DELETE FROM docs WHERE kind = 'session'/)) assert.match(p, /^SEARCH docs USING INDEX docs_key \(kind=\? AND key=\?\)$/);
    // And none that keeps the index in step reads the table from end to end.
    for (const sql of statements) if (/\bdocs\b/.test(sql) && !/count\(\*\)|sqlite_master/.test(sql)) assert.doesNotMatch(plan(sql), /SCAN docs\b/, sql);
  } finally { db.close(); }
});

// Work that grows with the runs: four times as many read at most about four times the rows.
const inLine = (small: number, large: number, what: string) => {
  assert.ok(small > 0, `${what}: something was counted`);
  assert.ok(large <= small * 4 + 8, `${what}: ${small} rows visited for 100, ${large} for 400`);
};

for (const [name, threads] of [["many conversations", (n: number) => n / 5], ["one long conversation", () => 1]] as const) {
  test(`taking runs in reads rows in line with how many there are: ${name}`, async () => {
    const cost = async (n: number) => {
      ix.closeIndex();
      rmSync("camp", { recursive: true, force: true }); mkdirSync("camp");
      const lines = runs(n, threads(n));
      replaceThreads(lines);
      assert.ok(ix.syncIndex());
      replaceThreads(lines);
      const again = visits(() => assert.ok(ix.syncIndex()));
      // Every run written down once more at the end of the file, and as many new ones.
      const more = [...lines.map((l) => ({ ...l, reply: "changed" })), ...lines.map((l) => ({ ...l, expedition: `n${l.expedition}` }))];
      writeFileSync("camp/threads.jsonl", more.map((l) => JSON.stringify(l) + "\n").join(""), { flag: "a" });
      const added = visits(() => assert.ok(ix.syncIndex()));
      visited = 0;
      await ix.rebuildIndex();
      return { again, added, rebuilt: visited, rows: turnRows().length };
    };
    const small = await cost(100), large = await cost(400);
    assert.equal(large.rows, 800);
    inLine(small.again, large.again, "re-read");
    inLine(small.added, large.added, "added to the end");
    inLine(small.rebuilt, large.rebuilt, "rebuilt");
  });
}

test("sessions that go are dropped without reading all the others for each", () => {
  const cost = (n: number) => {
    sessionsFile(n);
    assert.ok(ix.syncIndex());
    sessionsFile(1);
    const seen = visits(() => assert.ok(ix.syncIndex()));
    assert.equal(read("SELECT DISTINCT key FROM docs WHERE kind = 'session'").length, 1);
    return seen;
  };
  inLine(cost(100), cost(400), "dropped");
});

test("a compaction writes no run again; one that changed, came or went is all that's written", () => {
  for (let i = 0; i < 12; i++) for (const reply of ["", `answer ${i}`])
    recordTurn({ thread: `t${i % 3}`, expedition: `e${i}`, agent: "scout", direct: false, task: `ask ${i}`, reply, status: reply ? "done" : "running" } as any);
  assert.ok(ix.syncIndex());
  const before = turnRows("id, key, seq, role, ref, time, text, extra");
  assert.equal(compactThreads(), 12);
  assert.ok(ix.syncIndex());
  assert.deepEqual(turnRows("id, key, seq, role, ref, time, text, extra"), before, "the same rows, not new ones like them");

  const lines = before.map((r) => ({ thread: String(r.key), expedition: String(r.ref), time: String(r.time), ...ix.turnParts(r as any) }))
    .sort((a, b) => Number(a.expedition.slice(1)) - Number(b.expedition.slice(1)));
  replaceThreads([...lines.slice(0, 11).map((l) => (l.expedition === "e4" ? { ...l, reply: "zirconium" } : l)), { ...lines[0], expedition: "e99", reply: "added" }]);
  assert.ok(ix.syncIndex());
  const now = turnRows("id, ref"), was = new Map(before.map((r) => [r.ref, r.id]));
  assert.deepEqual(now.filter((r) => was.get(r.ref) !== r.id).map((r) => r.ref), ["e4", "e99"]);
  assert.ok(!now.some((r) => r.ref === "e11"), "the run that went");
  // The word indexes went with the rows.
  assert.equal(ix.searchDocs(["zirconium"], { threads: ["t1"] }).length, 1);
  assert.equal(ix.searchTurns("answer 11").length, 0);
  assert.equal(ix.searchTurns("answer 4").length, 0);
});

test("read again after a compaction, added line by line or rebuilt: the same rows", async () => {
  const [a, b, c, d] = runs(4, 2);
  const lines = [
    { ...a, reply: "" }, b, { ...a, time: "2030-01-01", reply: "ended" },       // two lines for a run
    { ...c, task: "", reply: "" }, { ...c, time: "2031-01-01" },                // nothing in it at first
    { ...d, task: "x".repeat(30_000) }, { ...d, thread: "t9", expedition: "" }, // longer than is kept; no id
  ];
  replaceThreads(lines.slice(0, 1));
  assert.ok(ix.syncIndex());
  writeFileSync("camp/threads.jsonl", lines.slice(1).map((l) => JSON.stringify(l) + "\n").join("") + "null\n{torn\n", { flag: "a" });
  assert.ok(ix.syncIndex());
  const added = turnRows(), ids = turnRows("id, ref");
  assert.equal(added.length, 4);
  replaceThreads(lines);
  assert.ok(ix.syncIndex());
  assert.deepEqual(turnRows(), added);
  assert.deepEqual(turnRows("id, ref"), ids);
  await ix.rebuildIndex();
  assert.deepEqual(turnRows(), added);
});
