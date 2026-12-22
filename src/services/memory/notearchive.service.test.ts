// The note archive (Phase 6): which notes go (the age limits by place, counted from no earlier than
// the recall log's start), which never do (evidence for a waiting proposal or a rule), the night's
// step at level 1 with its undo, restoring one, and recall still finding them. The notes are made up.
import { test, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, readFileSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { enterSandbox } from "../../../tests/helpers/sandbox.ts";
import { handClock, HOUR } from "../../../tests/helpers/held-day.ts";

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
const { RECALL_LOG, RECALL_MAX, logRecalls, readRecalls } = await import("../../stores/recalllog.store.ts");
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
// Each write gets a time of its own: the store knows the file by its time and size, and two logs of
// one size written within a tick of each other (Windows) would read as the first.
let writes = 0;
const logged = (...rows: [string, string, number][]) => {
  writeFileSync(RECALL_LOG, rows.map(([where, key, days]) => JSON.stringify({ time: at(days), where, key: key.toLowerCase(), how: "relevant" })).join("\n") + "\n");
  const t = new Date(NOW + ++writes * 1000);
  utimesSync(RECALL_LOG, t, t);
};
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

test("however quickly a busy outpost fills the log, an unused note is due on time, and a used one isn't", () => {
  writeMemory("scout", `- ${ago(200)} The old staging box is called heron\n- ${ago(200)} Mulch keeps the beds damp`);
  // 60 days of log, cut to its newest again and again: those only go back a few days.
  const busy = (from: number, to: number, n: number, name: string) => Array.from({ length: n }, (_, i): [string, string, number] => ["agent:scribe", `${name} ${i}`, from - ((from - to) * i) / n]);
  logged(["about", "starts the log", 60], ["agent:scout", "mulch keeps the beds damp", 30], ...busy(20, 10, RECALL_MAX, "a"), ...busy(9, 5, 600, "b"));
  logRecalls("agent:scribe", [{ text: "one more" }], "relevant", "r1");
  const now = readRecalls();
  assert.equal(now.filter((r) => !r.carried).length, RECALL_MAX, "it was cut");
  assert.ok(now.filter((r) => !r.carried).every((r) => r.time > at(20)), "to lines newer than either date that counts");
  assert.deepEqual(due(), ["agent:scout The old staging box is called heron"]);
  // Again, from the log as the first cut left it.
  logRecalls("agent:scribe", Array.from({ length: 501 }, (_, i) => ({ text: `later ${i}` })), "relevant", "r2");
  assert.deepEqual(due(), ["agent:scout The old staging box is called heron"]);
  assert.deepEqual(A.dueNotes(NOW + 16 * DAY).map((n) => n.text).sort(), ["Mulch keeps the beds damp", "The old staging box is called heron"], "its own time comes 45 days after its use");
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

test("a night whose archive can't be written leaves that place's notes where they are, says so, and goes on with the other places", () => {
  began(400);
  const rows = [`- ${ago(100)} Water the tomatoes at dawn`, `- ${ago(100)} Mulch keeps the beds damp`];
  writeMemory("scout", rows.join("\n"));
  writeMemory("artificer", `- ${ago(100)} Seed packets are filed by month`);
  mkdirSync("camp/agents/scout/memory.archive.md"); // a folder where the archive file goes
  try {
    const r = A.archiveDue(NOW);
    assert.deepEqual([r.archived.map((n) => n.text), r.waiting], [["Seed packets are filed by month"], 2]);
    assert.match(r.why ?? "", /^a note of .* couldn't be moved to its archive \(/);
    assert.equal(fullMemory("scout"), rows.join("\n"), "neither note left memory");
    assert.equal(fullMemory("artificer"), "", "the other place's note was archived the same night");
    assert.deepEqual(loadAuto().changes.map((x) => x.says), ['Archived "Seed packets are filed by month": not used in 45 days'], "and only that one is logged as archived");
  } finally { rmSync("camp/agents/scout/memory.archive.md", { recursive: true }); }
});

test("a night archives at most what the day's automatic changes allow; the rest wait", () => {
  began(400);
  writeMemory("scout", Array.from({ length: 23 }, (_, i) => `- ${ago(100)} Old garden note number ${i}`).join("\n"));
  const r = A.archiveDue(NOW);
  assert.deepEqual([r.archived.length, r.waiting], [20, 3]);
  assert.match(r.why!, /limit/);
  assert.equal(fullMemory("scout").split("\n").length, 3);
  assert.deepEqual(r.proposed, [], "over the day's cap they wait for another night: nothing is put to you");
  assert.deepEqual(k.proposals(), []);
  setMemoryCare({ auto: "off" });
  rmSync("camp/memory-auto.json");
  assert.deepEqual(A.archiveDue(NOW).archived, [], "with changes on their own turned off, nothing is archived");
});

// ---------- Held back by the levels: put to you ----------
const archiveAsks = () => k.proposals().filter((p): p is Extract<typeof p, { kind: "archive" }> => p.kind === "archive");
const tripBreaker = () => writeFileSync("camp/memory-auto.json", JSON.stringify({ changes: [], decisions: [], breakers: [{ key: "kind:note-archive", time: at(1) }], raised: {} }));

test("held back by the setting: one proposal per place, asking, with each note and how long it has gone unused", () => {
  began(400);
  setMemoryCare({ auto: "off" });
  writeMemory("scout", [`- ${ago(100)} Water the tomatoes at dawn`, `- ${ago(60)} Mulch keeps the beds damp`, `- ${ago(5)} Netting keeps the birds off`].join("\n"));
  setProjectNotes(garden.id, `- ${ago(120)} Beds rotate every spring`);
  const r = A.archiveDue(NOW);
  assert.deepEqual([r.archived, r.waiting], [[], 0]);
  assert.deepEqual(r.proposed.map((p) => [p.where, p.notes, p.level]).sort(), [["agent:scout", 2, 3], [G, 1, 3]].sort());
  const asks = archiveAsks();
  assert.equal(asks.length, 2);
  const scout = asks.find((p) => p.where === "agent:scout")!;
  assert.deepEqual(scout.notes.map((n) => [n.text, n.date, n.why]), [["Water the tomatoes at dawn", ago(100), "not used in 45 days"], ["Mulch keeps the beds damp", ago(60), "not used in 45 days"]]);
  assert.ok(scout.notes.every((n) => n.idle >= 59), "each with the days it has gone unused");
  assert.equal(scout.level, 3);
  assert.match(scout.levelWhy!, /off in Settings/);
  assert.equal(scout.hold, undefined);
  assert.equal(fullMemory("scout").split("\n").length, 3, "nothing moved until you say so");

  // The next night: what's waiting isn't put to you again.
  assert.deepEqual(A.archiveDue(NOW + DAY).proposed, []);
  assert.equal(archiveAsks().length, 2);
});

test("approving archives: one note on its own, then the rest; restore brings one back", () => {
  began(400);
  setMemoryCare({ auto: "off" });
  writeMemory("scout", [`- ${ago(100)} Water the tomatoes at dawn`, `- ${ago(90)} Mulch keeps the beds damp`, `- ${ago(80)} Compost turns weekly`, `- ${ago(5)} Netting keeps the birds off`].join("\n"));
  A.archiveDue(NOW);
  const [p] = archiveAsks();
  k.settleProposal(p.id, "approve", undefined, { note: "Mulch keeps the beds damp" });
  assert.deepEqual(S.readArchive("agent:scout").map((n) => [n.text, n.date, n.why]), [["Mulch keeps the beds damp", ago(90), "not used in 45 days"]]);
  assert.deepEqual(archiveAsks()[0].notes.map((n) => n.text), ["Water the tomatoes at dawn", "Compost turns weekly"], "the rest still wait");
  k.settleProposal(p.id, "approve");
  assert.deepEqual(archiveAsks(), [], "answered whole, it's gone");
  assert.equal(fullMemory("scout"), `- ${ago(5)} Netting keeps the birds off`);
  assert.deepEqual(S.readArchive("agent:scout").map((n) => n.text), ["Mulch keeps the beds damp", "Water the tomatoes at dawn", "Compost turns weekly"]);
  assert.deepEqual(loadAuto().changes, [], "yours, not the levels': not in the log of automatic changes");
  assert.deepEqual(loadAuto().decisions.map((d) => [d.kind, d.ok, d.by]), [["note-archive", true, "you"], ["note-archive", true, "you"]]);
  A.restoreNote("agent:scout", "Compost turns weekly");
  assert.match(fullMemory("scout"), /Compost turns weekly/);
  assert.throws(() => k.settleProposal(p.id, "approve"), /no longer waiting/);
});

test("turning one down is remembered: its clock starts again, so it isn't put to you until it has gone unused as long again", () => {
  began(400);
  setMemoryCare({ auto: "off" });
  writeMemory("scout", [`- ${ago(100)} Water the tomatoes at dawn`, `- ${ago(100)} Mulch keeps the beds damp`].join("\n"));
  A.archiveDue(NOW);
  const [p] = archiveAsks();
  k.settleProposal(p.id, "dismiss", undefined, { note: "Water the tomatoes at dawn" });
  assert.deepEqual(archiveAsks()[0].notes.map((n) => n.text), ["Mulch keeps the beds damp"]);
  assert.equal(S.readArchive("agent:scout").length, 0);
  assert.ok(S.restoredTimes().has("agent:scout\nwater the tomatoes at dawn"), "kept in notes-restored.json");
  k.settleProposal(p.id, "dismiss");
  assert.deepEqual(archiveAsks(), []);
  assert.equal(fullMemory("scout").split("\n").length, 2, "both kept");
  assert.deepEqual(A.archiveDue(NOW + 10 * DAY).proposed, [], "ten days on: neither is put to you again");
  assert.deepEqual(A.dueNotes(Date.now() + 46 * DAY).map((n) => n.text).sort(), ["Mulch keeps the beds damp", "Water the tomatoes at dawn"], "after another 45 days unused, they're due again");
  assert.throws(() => k.settleProposal("nope", "dismiss", undefined, { note: "x" }), /no longer waiting/);
});

test("a note already in another waiting proposal isn't put to you for the archive", () => {
  began(400);
  setMemoryCare({ auto: "off" });
  writeMemory("scout", [`- ${ago(100)} Water the tomatoes at dawn`, `- ${ago(100)} Mulch keeps the beds damp`, `- ${ago(100)} Compost turns weekly`].join("\n"));
  writeFileSync("camp/memory-proposals.json", JSON.stringify([
    { id: "m1", kind: "merge", where: "agent:scout", name: "Scout's memory", created: at(1), lines: ["Mulch keeps the beds damp", "Compost turns weekly"], text: "Mulch and compost" },
  ]));
  A.archiveDue(NOW);
  assert.deepEqual(archiveAsks().map((p) => p.notes.map((n) => n.text)), [["Water the tomatoes at dawn"]]);
  assert.throws(() => k.settleProposal(archiveAsks()[0].id, "approve", undefined, { note: "Compost turns weekly" }), /isn't in this proposal/);
});

test("held back by the breaker: level 2, archived after its 24 hours unless you say no, each note undoable", () => {
  began(400);
  tripBreaker();
  writeMemory("scout", [`- ${ago(100)} Water the tomatoes at dawn`, `- ${ago(100)} Mulch keeps the beds damp`, `- ${ago(5)} Netting keeps the birds off`].join("\n"));
  const r = A.archiveDue(NOW);
  assert.deepEqual([r.archived, r.proposed.map((p) => p.level)], [[], [2]]);
  const [p] = archiveAsks();
  const clock = handClock();
  k.markShown([p.id], "page", clock.at);
  assert.ok(p.hold && Date.parse(archiveAsks()[0].hold!.until!) > clock.at.wall + 23 * 3_600_000);
  assert.match(k.autoState().held[0].says, /^Archive 2 unused notes: "Water the tomatoes at dawn", "Mulch keeps the beds damp"$/);
  assert.equal(clock.open(23 * HOUR, (at) => k.applyDue(at)), 0, "not before its 24 hours");
  assert.equal(clock.open(HOUR, (at) => k.applyDue(at)), 1);
  assert.equal(fullMemory("scout"), `- ${ago(5)} Netting keeps the birds off`);
  const changes = loadAuto().changes;
  assert.deepEqual(changes.map((x) => [x.kind, x.level, x.how]), [["note-archive", 2, "unvetoed"], ["note-archive", 2, "unvetoed"]]);
  k.undoChange(changes[0].id);
  assert.equal(fullMemory("scout"), `- ${ago(100)} Water the tomatoes at dawn\n- ${ago(5)} Netting keeps the birds off`);
  assert.deepEqual(S.readArchive("agent:scout").map((n) => n.text), ["Mulch keeps the beds damp"]);
});

test("a veto turns the whole proposal down; one note kept on its own isn't a veto", () => {
  began(400);
  tripBreaker();
  writeMemory("scout", [`- ${ago(100)} Water the tomatoes at dawn`, `- ${ago(100)} Mulch keeps the beds damp`].join("\n"));
  A.archiveDue(NOW);
  const [p] = archiveAsks();
  k.settleProposal(p.id, "dismiss", undefined, { note: "Water the tomatoes at dawn" });
  k.settleProposal(p.id, "dismiss");
  assert.deepEqual(loadAuto().decisions.map((d) => [d.ok, d.by]), [[false, "you"], [false, "veto"]]);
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
