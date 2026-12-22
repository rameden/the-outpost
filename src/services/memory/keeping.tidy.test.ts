// Tidying and archiving never lose a note quietly: a memory too long to read in one go keeps the
// notes the model didn't see, the card says which lines a tidy takes away, and a note leaves its
// place for the archive only once the archive has it. The model is a function here; nothing is called.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { chmodSync, existsSync, mkdirSync, readFileSync, rmSync } from "node:fs";
import { enterSandbox } from "../../../tests/helpers/sandbox.ts";

enterSandbox("keeping-tidy");
const { fullMemory, writeMemory } = await import("./memory.service.ts");
const { readAbout, writeAbout } = await import("../../stores/memlog.store.ts");
const { archiveFile, readArchive, appendArchive, formatArchive } = await import("../../stores/notearchive.store.ts");
const { writeAtomic } = await import("../../utils/atomic.ts");
const { setMemoryCare } = await import("../outposts/settings.service.ts");
const k = await import("./keeping.service.ts");
const { rl } = await import("../../tools/tools.tool.ts");
after(() => rl.close());

const notesIn = (text: string) => text.split("\n").filter((l) => l.startsWith("- "));

test("what one tidy reads is whole lines, the newest, and a note keeps the lines under it", () => {
  assert.deepEqual(k.newestWhole("- a\n- b", 100), { read: "- a\n- b", unread: "" }, "short enough: all of it");
  const rows = ["- 2026-01-01 one", "- 2026-01-02 two", "  more about two", "- 2026-01-03 three"];
  // Room for the last two lines only: the cut would fall between a note and the line under it.
  const cut = k.newestWhole(rows.join("\n"), rows[2].length + rows[3].length + 2);
  assert.deepEqual(cut, { read: rows[3], unread: rows.slice(0, 3).join("\n") });
  const each = k.newestWhole(rows.join("\n"), 1);
  assert.equal(each.read, rows[3], "never less than the last line, and never part of a line");
  assert.equal(`${each.unread}\n${each.read}`, rows.join("\n"), "nothing falls between the two");
});

test("a memory longer than one tidy reads: the newest notes are tidied, the rest stay as they are, and the proposal says how many", async () => {
  const rows = Array.from({ length: 220 }, (_, i) => `- 2026-0${1 + Math.floor(i / 40)}-01 Note ${i + 1} about subject${i} keeps value${i} ${"z".repeat(100)}`);
  writeMemory("artificer", rows.join("\n"));
  assert.ok(fullMemory("artificer").length > 30_000);
  const merged = Array.from({ length: 20 }, (_, i) => `- 2026-06-01 Merged ${i}`);
  let seen = "";
  const p = await k.proposeTidy("agent:artificer", async (_s, prompt) => { seen ||= prompt; return merged.join("\n"); });
  assert.ok(p.kind === "tidy");
  if (p.kind !== "tidy") return;

  const given = notesIn(seen);
  assert.equal(given.at(-1), rows[219], "the newest note is read");
  assert.ok(given.length < 220 && given.every((l) => rows.includes(l)), "and only whole notes, as written");
  const unread = rows.slice(0, 220 - given.length);
  assert.equal(given[0], rows[unread.length], "what's read starts where what isn't ends");
  assert.equal(p.unread, unread.length, "the card is told how many notes weren't read");
  assert.equal(p.after, [...unread, ...merged].join("\n"), "they're in the draft as they were, above the tidied ones");
  assert.equal(p.leftOut, undefined);

  k.settleProposal(p.id, "approve");
  assert.equal(fullMemory("artificer"), [...unread, ...merged].join("\n"), "approved, none of the unread notes is gone");

  // The next tidy reaches them: what's left is short enough to read whole.
  let next = "";
  const p2 = await k.proposeTidy("agent:artificer", async (_s, prompt) => { next ||= prompt; return "- 2026-06-02 All of it"; });
  assert.equal(notesIn(next)[0], rows[0], "the oldest note is read this time");
  assert.ok(p2.kind === "tidy" && p2.unread === undefined);
});

test("a tidy lists the lines that aren't notes and that it would take away", async () => {
  writeAbout("Call the product Mira, never 'the chatbot'.\n## Style\nAnswers come first.\n- 2026-01-01 Likes short answers\n- 2026-01-02 Likes answers that are short\n- 2026-01-03 Eastern time\n- 2026-01-04 Works in Eastern time zone");
  const draft = "- 2026-01-02 Likes short answers\n- 2026-01-04 Eastern time; answers come first.";
  const p = await k.proposeTidy("about", async () => draft);
  assert.ok(p.kind === "tidy");
  if (p.kind !== "tidy") return;
  assert.deepEqual(p.prose, ["Call the product Mira, never 'the chatbot'.", "## Style"], "your prose and the heading; not the line a note of the draft says");
  assert.equal(k.proposals().find((x) => x.id === p.id && x.kind === "tidy" && x.prose?.length === 2)?.id, p.id, "kept on the waiting proposal, for its card");
  k.settleProposal(p.id, "approve");
  assert.equal(readAbout(), draft, "approved as drafted, it does what the card said");

  // Nothing to list when every line was a note.
  writeMemory("scribe", "- 2026-01-01 a one\n- 2026-01-02 a two\n- 2026-01-03 a three\n- 2026-01-04 a four");
  const plain = await k.proposeTidy("agent:scribe", async () => "- 2026-01-04 a one to four");
  assert.ok(plain.kind === "tidy" && plain.prose === undefined && plain.unread === undefined);
  assert.deepEqual(k.proseLeftOut("# Title\n\nLoose line\n- 2026-01-01 A note", "- 2026-01-01 A note; loose line"), ["# Title"]);
});

test("a note leaves its place for the archive only once the archive has it", () => {
  const where = "agent:warden", precious = "- 2026-01-01 Old but precious note about the vault";
  writeMemory("warden", `${precious}\n- 2026-01-02 Another one`);
  const file = archiveFile(where)!;
  mkdirSync(file, { recursive: true }); // an archive that can't be written: a folder where the file goes

  // On its own, at night.
  assert.throws(() => k.archiveNote(where, precious, "not used in 45 days", "2026-12-21"));
  assert.equal(fullMemory("warden"), `${precious}\n- 2026-01-02 Another one`, "the note is still in memory");

  // Approved by hand, from a proposal.
  setMemoryCare({ auto: "off" });
  const ask = k.proposeArchive(where, [{ row: precious, text: "Old but precious note about the vault", date: "2026-01-01", idle: 50, why: "not used in 45 days" }])!;
  assert.throws(() => k.settleProposal(ask.id, "approve"));
  assert.ok(fullMemory("warden").includes(precious), "still there");
  assert.ok(k.proposals().some((p) => p.id === ask.id), "and still waiting, to approve once the archive can be written");
  setMemoryCare({ auto: "notes+rules" });

  rmSync(file, { recursive: true });
  k.settleProposal(ask.id, "approve");
  assert.equal(fullMemory("warden"), "- 2026-01-02 Another one");
  assert.deepEqual(readArchive(where).map((n) => [n.date, n.text]), [["2026-01-01", "Old but precious note about the vault"]]);
});

test("a note left in both places by a stop between the two writes is archived once, not twice", () => {
  const where = "agent:scout", row = "- 2026-02-01 The old staging box is called heron";
  writeMemory("scout", `${row}\n- 2026-02-02 Something newer`);
  appendArchive(where, { text: "The old staging box is called heron", date: "2026-02-01", archived: "2026-12-20", why: "not used in 45 days" });
  assert.ok(k.archiveNote(where, row, "not used in 45 days", "2026-12-21"));
  assert.equal(fullMemory("scout"), "- 2026-02-02 Something newer");
  assert.equal(readArchive(where).length, 1, "the archive has it once");
});

test("an archive that's there and can't be read is never written again from nothing", { skip: process.getuid?.() === 0 }, () => {
  const where = "agent:wizard", row = "- 2026-03-01 The vault key rotates on the first";
  writeMemory("wizard", `${row}\n- 2026-03-02 Something newer`);
  const file = archiveFile(where)!;
  const held = formatArchive([{ text: "An older archived note", date: "2025-01-01", archived: "2026-01-01", why: "not used in 45 days" }]);
  writeAtomic(file, held);
  chmodSync(file, 0o000);
  try {
    assert.throws(() => k.archiveNote(where, row, "not used in 45 days", "2026-12-21"));
  } finally { chmodSync(file, 0o644); }
  assert.ok(existsSync(file) && readFileSync(file, "utf8") === held, "the archive is as it was");
  assert.ok(fullMemory("wizard").includes(row), "and the note is still in memory");
});
