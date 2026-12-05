// The note archive (Phase 6): which notes go (the age limits by place, counted from no earlier than
// the recall log's start), which never do (evidence for a waiting proposal or a rule), the night's
// step at level 1 with its undo, restoring one, and recall still finding them. The notes are made up.
import { test, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { enterSandbox } from "../../../tests/helpers/sandbox.ts";

enterSandbox("notearchive");
const A = await import("./notearchive.service.ts");
const S = await import("../../stores/notearchive.store.ts");
const k = await import("./keeping.service.ts");
const R = await import("../../stores/rules.store.ts");
const c = await import("../projects/conversations.service.ts");
const { fullMemory, writeMemory } = await import("./memory.service.ts");
const { readAbout, writeAbout } = await import("../../stores/memlog.store.ts");
const { projectNotes, setProjectNotes } = await import("../projects/projects.service.ts");
const { setMemoryCare } = await import("../outposts/settings.service.ts");
const { loadAuto } = await import("../../stores/memauto.store.ts");
const { RECALL_LOG } = await import("../../stores/recalllog.store.ts");
const { recallFor } = await import("./recall.service.ts");
const { searchDocs, syncIndex, resetIndexDriver } = await import("./searchindex.service.ts");
const { rl } = await import("../../tools/tools.tool.ts");
const { dayOf } = await import("../../utils/helpers.ts");
after(() => rl.close());

const DAY = 86_400_000;
const NOW = Date.now();
const ago = (days: number) => dayOf(new Date(NOW - days * DAY));
const at = (days: number) => new Date(NOW - days * DAY).toISOString();
const garden = c.addProject({ name: "Garden planner" });
const G = `project:${garden.id}`;
// The recall log, as a test says it: [where, note words, days ago][]. The first entry is when it begins.
const logged = (...rows: [string, string, number][]) =>
  writeFileSync(RECALL_LOG, rows.map(([where, key, days]) => JSON.stringify({ time: at(days), where, key: key.toLowerCase(), how: "relevant" })).join("\n") + "\n");
const began = (days: number) => logged(["about", "an entry that only starts the log", days]);

beforeEach(() => {
  writeFileSync(R.RULES_PATH, JSON.stringify({ version: 1, rules: [], archive: [], tombstones: [] }));
  writeFileSync("camp/memory-proposals.json", "[]");
  for (const f of ["camp/memory-auto.json", S.RESTORED_PATH, RECALL_LOG, "camp/agents/scout/memory.archive.md", "camp/about-you.archive.md", `camp/projects/${garden.id}/notes.archive.md`]) rmSync(f, { force: true });
  writeMemory("scout", ""); writeMemory("scribe", ""); writeAbout(""); setProjectNotes(garden.id, "");
  setMemoryCare({ auto: "notes+rules" });
});
const due = () => A.dueNotes(NOW).map((n) => `${n.where} ${n.text}`);

test("the archive file reads like the notes it came from, and parses back", () => {
  const notes = [{ text: "Seed trays go on the top shelf", date: "2026-08-01", archived: "2026-12-05", why: "not used in 45 days" }, { text: "An undated one", archived: "2026-12-06", why: "not used in 45 days" }];
  const file = S.formatArchive(notes);
  assert.match(file, /^# Archived notes\n/);
  assert.match(file, /\n- 2026-08-01 Seed trays go on the top shelf\n  archived 2026-12-05: not used in 45 days\n/);
  assert.match(file, /\n- An undated one\n  archived 2026-12-06: not used in 45 days\n$/);
  assert.deepEqual(S.parseArchive(file), notes);
  assert.equal(S.archiveFile("agent:scout"), "camp/agents/scout/memory.archive.md");
  assert.equal(S.archiveFile(G), `camp/projects/${garden.id}/notes.archive.md`);
  assert.equal(S.archiveFile("about"), "camp/about-you.archive.md");
  assert.equal(S.archiveFile("agent:../x"), null);
});

test("the age limits by place: 45 days for a crew member's note or a line about you, 90 for a project's", () => {
  assert.deepEqual([A.limitFor("agent:scout"), A.limitFor("about"), A.limitFor(G)], [45, 45, 90]);
  began(400);
  writeMemory("scout", `- ${ago(50)} Water the tomatoes at dawn\n- ${ago(40)} Mulch keeps the beds damp`);
  writeAbout(`- ${ago(50)} Likes a plan before any digging`);
  setProjectNotes(garden.id, `- ${ago(100)} Beds rotate every spring\n- ${ago(50)} The shed key is under the pot`);
  assert.deepEqual(due().sort(), [`${G} Beds rotate every spring`, "about Likes a plan before any digging", "agent:scout Water the tomatoes at dawn"].sort());
});

test("the clock starts no earlier than the recall log: a new log archives nothing", () => {
  writeMemory("scout", `- ${ago(300)} Water the tomatoes at dawn`);
  setProjectNotes(garden.id, `- ${ago(300)} Beds rotate every spring`);
  assert.deepEqual(due(), [], "no log at all: nothing can be said to be unused");
  began(30);
  assert.deepEqual(due(), [], "the log began a month ago: too soon for either");
  began(60);
  assert.deepEqual(due(), ["agent:scout Water the tomatoes at dawn"], "two months: past 45 days, not yet 90");
  assert.equal(A.clockStart({ date: "2026-01-01", began: Date.parse("2026-03-01") }), Date.parse("2026-03-01"));
  assert.equal(A.clockStart({ date: "2026-05-01", began: Date.parse("2026-03-01"), used: Date.parse("2026-06-01T10:00:00Z") }), Date.parse("2026-06-01T10:00:00Z"));
});

test("a note used within its limit stays", () => {
  writeMemory("scout", `- ${ago(200)} Water the tomatoes at dawn\n- ${ago(200)} Mulch keeps the beds damp`);
  logged(["about", "starts the log", 300], ["agent:scout", "water the tomatoes at dawn", 10], ["agent:scout", "mulch keeps the beds damp", 50]);
  assert.deepEqual(due(), ["agent:scout Mulch keeps the beds damp"]);
});

test("a note that is evidence for a waiting proposal or a rule is never archived", () => {
  began(400);
  writeMemory("scout", [`- ${ago(100)} Water the tomatoes at dawn`, `- ${ago(100)} Mulch keeps the beds damp`, `- ${ago(100)} Frost cloth lives in the shed`, `- ${ago(100)} Compost turns weekly`].join("\n"));
  R.addRule({ place: "agent:scout", text: "Water early, before the heat", evidence: [{ kind: "note", ref: "agent:scout", text: "Water the tomatoes at dawn", time: at(100) }] });
  writeFileSync("camp/memory-proposals.json", JSON.stringify([
    { id: "m1", kind: "merge", where: "agent:scout", name: "Scout's memory", created: at(1), lines: ["Mulch keeps the beds damp", "Compost turns weekly"], text: "Mulch and compost" },
    { id: "r1", kind: "rule", change: "add", where: "agent:scout", name: "Scout's memory", created: at(1), place: "agent:scout", before: [], after: "Keep frost cloth handy", evidence: [{ kind: "note", ref: "agent:scout", text: "Frost cloth lives in the shed", time: at(100) }], replaces: [] },
  ]));
  assert.deepEqual(due(), []);
  // A tidy waiting for a place holds all of it: approving it writes the place whole.
  writeFileSync("camp/memory-proposals.json", JSON.stringify([{ id: "t1", kind: "tidy", where: "agent:scout", name: "Scout's memory", created: at(1), before: "", after: "" }]));
  assert.deepEqual(due(), []);
  const { notes, held } = A.protectedNotes([{ id: "k1", kind: "keep", where: "about", name: "About you", created: at(1), text: "x", updates: "Likes a plan" } as any], []);
  assert.deepEqual([[...notes], [...held]], [["about\nlikes a plan"], []]);
});

test("the night's step: each note a level-1 change, undone back where it stood and out of the archive", () => {
  began(400);
  writeMemory("scout", [`- ${ago(100)} Water the tomatoes at dawn`, `- ${ago(100)} Mulch keeps the beds damp`, `- ${ago(5)} Netting keeps the birds off`].join("\n"));
  const r = A.archiveDue(NOW);
  assert.deepEqual([r.archived.map((n) => n.text), r.waiting], [["Water the tomatoes at dawn", "Mulch keeps the beds damp"], 0]);
  assert.equal(fullMemory("scout"), `- ${ago(5)} Netting keeps the birds off`);
  assert.deepEqual(S.readArchive("agent:scout").map((n) => [n.text, n.date, n.why]), [["Water the tomatoes at dawn", ago(100), "not used in 45 days"], ["Mulch keeps the beds damp", ago(100), "not used in 45 days"]]);
  const changes = loadAuto().changes;
  assert.deepEqual(changes.map((x) => [x.kind, x.level, x.how]), [["note-archive", 1, "auto"], ["note-archive", 1, "auto"]]);
  assert.match(changes[1].says, /^Archived "Mulch keeps the beds damp": not used in 45 days$/);

  k.undoChange(changes[1].id);
  assert.equal(fullMemory("scout"), `- ${ago(100)} Mulch keeps the beds damp\n- ${ago(5)} Netting keeps the birds off`, "back where it stood, between the others");
  assert.deepEqual(S.readArchive("agent:scout").map((n) => n.text), ["Water the tomatoes at dawn"]);
  assert.deepEqual(due(), [], "undone, its clock starts again: it isn't archived the next night");
  assert.ok(loadAuto().decisions.some((d) => d.kind === "note-archive" && d.by === "undo"));
});

test("a night archives at most what the day's automatic changes allow; the rest wait", () => {
  began(400);
  writeMemory("scout", Array.from({ length: 23 }, (_, i) => `- ${ago(100)} Old garden note number ${i}`).join("\n"));
  const r = A.archiveDue(NOW);
  assert.deepEqual([r.archived.length, r.waiting], [20, 3]);
  assert.match(r.why!, /limit/);
  assert.equal(fullMemory("scout").split("\n").length, 3);
  setMemoryCare({ auto: "off" });
  rmSync("camp/memory-auto.json");
  assert.deepEqual(A.archiveDue(NOW).archived, [], "with changes on their own turned off, nothing is archived");
});

test("restore: back among the notes with its own date, in date order, and out of the archive", () => {
  began(400);
  setProjectNotes(garden.id, [`- ${ago(200)} Beds rotate every spring`, `- ${ago(150)} The shed key is under the pot`, `- ${ago(3)} Order seeds in January`].join("\n"));
  A.archiveDue(NOW);
  assert.equal(projectNotes(garden.id).trim(), `- ${ago(3)} Order seeds in January`);
  const page = A.archivedNotes(G);
  assert.deepEqual(page.lines.map((l) => l.text), ["The shed key is under the pot", "Beds rotate every spring"], "the newest archived first");
  assert.deepEqual(Object.keys(page.lines[0]).sort(), ["archived", "date", "text", "why"]);
  assert.equal(k.describe(G).archived, 2, "the place says how many it has archived");
  assert.equal(k.describe("agent:scout").archived, undefined, "and says nothing when there are none");

  assert.deepEqual(A.restoreNote(G, "Beds rotate every spring"), { ok: true, restored: "Beds rotate every spring" });
  assert.equal(projectNotes(garden.id).trim(), `- ${ago(200)} Beds rotate every spring\n- ${ago(3)} Order seeds in January`);
  assert.deepEqual(A.archivedNotes(G).lines.map((l) => l.text), ["The shed key is under the pot"]);
  assert.throws(() => A.restoreNote(G, "Beds rotate every spring"), /isn't in this place's archive/);
  assert.throws(() => A.archivedNotes("agent:nobody"), /no such memory/i);
  assert.deepEqual(due(), [], "restored, it isn't archived again the next night");
});

test("recall still finds an archived note, marked as archived, and other searches of memory leave it out", () => {
  began(400);
  writeMemory("scout", `- ${ago(100)} The rain barrel overflows past the downspout\n- ${ago(2)} Peppers want more sun`);
  A.archiveDue(NOW);
  assert.equal(existsSync("camp/agents/scout/memory.archive.md"), true);
  assert.ok(readFileSync("camp/agents/scout/memory.archive.md", "utf8").includes("The rain barrel overflows"));

  const check = (how: string) => {
    const found = recallFor("scout", "rain barrel downspout");
    assert.equal(found.length, 1, how);
    assert.equal(found[0].archived, true, how);
    assert.equal(found[0].from, "your memory (archived)", how);
    assert.match(found[0].line!.text, /The rain barrel overflows/, how);
    const fresh = recallFor("scout", "peppers sun");
    assert.equal(fresh[0].archived, undefined, `${how}: a note still in place isn't marked`);
  };
  check("through the index");
  if (syncIndex()) {
    assert.equal(searchDocs(["barrel"], { memory: ["agent:scout"] }).length, 0, "a search of the notes alone (near-duplicates, the map) doesn't see the archive");
    assert.equal(searchDocs(["barrel"], { memory: ["agent:scout"], archived: true }).length, 1);
  }
  process.env.CAMP_SEARCH_INDEX = "off";
  resetIndexDriver();
  try { check("reading the files"); } finally { delete process.env.CAMP_SEARCH_INDEX; resetIndexDriver(); }
});

test("the archive of the note about you and of a crew member are their own", () => {
  began(400);
  writeAbout(`- ${ago(60)} Prefers raised beds`);
  writeMemory("scribe", `- ${ago(60)} Keep the planting log in a table`);
  A.archiveDue(NOW);
  assert.equal(readAbout(), "");
  assert.deepEqual(S.readArchive("about").map((n) => n.text), ["Prefers raised beds"]);
  assert.deepEqual(S.readArchive("agent:scribe").map((n) => n.text), ["Keep the planting log in a table"]);
  assert.equal(existsSync("camp/about-you.archive.md"), true);
});
