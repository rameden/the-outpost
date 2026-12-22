// The day a held memory change waits for your no, on a clock moved by hand: it starts when you're first
// shown the change, it's 24 real hours, and it doesn't end while the outpost is closed. The clocks
// (the wall's, and how long the machine has been up) are given, so nothing here waits on real time.
import { test, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { enterSandbox } from "../../../tests/helpers/sandbox.ts";
import { handClock, HOUR, MINUTE } from "../../../tests/helpers/held-day.ts";

enterSandbox("vetoclock");
const k = await import("./keeping.service.ts");
const V = await import("./vetoclock.service.ts");
const R = await import("../../stores/rules.store.ts");
const { VETO_HOURS } = await import("./levels.service.ts");
const { onEvent } = await import("../run/events.service.ts");
const { rl } = await import("../../tools/tools.tool.ts");
after(() => rl.close());

const CLOCK = "camp/memory-clock.json", PROPOSALS = "camp/memory-proposals.json", DAY = 24 * HOUR;
beforeEach(() => {
  rmSync(CLOCK, { recursive: true, force: true });
  rmSync(PROPOSALS, { force: true });
  for (const f of ["memory-auto.json", "memory-dismissed.json"]) rmSync(`camp/${f}`, { force: true });
  writeFileSync(R.RULES_PATH, JSON.stringify({ version: 1, rules: [], archive: [], tombstones: [] }));
});

// A strong rule from the engine, held at level 2, and its id.
function held(text = "Say which file a change is in"): string {
  const evidence = [1, 2, 3, 4, 5].map((d) => ({ kind: d === 1 ? "correction" : "note", time: new Date(Date.now() - d * DAY).toISOString() }));
  const p = k.proposeRule({ change: "add", place: "camp", text, evidence, by: "engine" });
  assert.equal(k.gateProposal(p.id, { kind: "rule-add", lossless: true, evidence: { pieces: 5, days: 5, strong: true }, underCap: true, from: "engine" }), 2);
  return p.id;
}
const look = (at: { wall: number; up: number }) => k.applyDue(at);
const live = () => R.loadRules().rules.length;
const holdOf = (id: string) => k.proposals().find((p) => p.id === id)?.hold;
const onDisk = () => JSON.parse(readFileSync(PROPOSALS, "utf8"));

test("the wait is still 24 hours", () => assert.equal(VETO_HOURS, 24));

test("never shown, it's held for good: neither open nor closed time starts its day", () => {
  const id = held(), clock = handClock();
  assert.equal(clock.open(3 * DAY, look, HOUR), 0);
  clock.pass(30 * DAY);
  assert.equal(clock.open(3 * DAY, look, HOUR), 0);
  assert.equal(live(), 0);
  assert.equal(holdOf(id)!.until, undefined, "no time is given for one that isn't running");
});

test("its day runs from when it was first shown, not from when it was proposed, and showing it again doesn't start it over", () => {
  const id = held(), clock = handClock();
  clock.pass(5 * DAY);
  assert.equal(k.markShown([id], "page", clock.at), 1);
  const until = holdOf(id)!.until!;
  assert.equal(Date.parse(until), clock.at.wall + DAY);
  assert.equal(clock.open(12 * HOUR, look), 0);
  assert.equal(k.markShown([id], "phone", clock.at), 0, "already shown");
  assert.equal(holdOf(id)!.until, until);
  assert.equal(clock.open(12 * HOUR - 4 * MINUTE, look), 0, "a tick early isn't enough");
  assert.equal(clock.open(4 * MINUTE, look), 1);
  assert.equal(live(), 1);
});

test("a no in that day stops it, however long goes by after", () => {
  const id = held(), clock = handClock();
  k.markShown([id], "page", clock.at);
  clock.open(23 * HOUR, look);
  k.settleProposal(id, "dismiss");
  assert.equal(clock.open(2 * DAY, look), 0);
  assert.equal(live(), 0);
});

test("the clock set forward gives nothing away, by a day, a year or many small steps", () => {
  const id = held(), clock = handClock();
  k.markShown([id], "page", clock.at);
  for (const by of [DAY + HOUR, 365 * DAY]) { clock.set(by); assert.equal(look(clock.at), 0); }
  for (let i = 0; i < 200; i++) { clock.set(HOUR); clock.pass(MINUTE); assert.equal(look(clock.at), 0); }
  assert.equal(live(), 0);
  // 200 minutes really went by, with an hour's worth of steps: the rest of the day is still to come.
  assert.equal(clock.open(DAY - 210 * MINUTE, look), 0);
  assert.equal(clock.open(30 * MINUTE, look), 1);
});

test("the clock set back doesn't keep it waiting: it still applies a day after it was shown", () => {
  const id = held(), clock = handClock();
  k.markShown([id], "page", clock.at);
  assert.equal(clock.open(6 * HOUR, look), 0);
  clock.set(-400 * DAY);
  assert.equal(look(clock.at), 0);
  assert.equal(clock.open(18 * HOUR - 4 * MINUTE, look), 0);
  assert.equal(clock.open(8 * MINUTE, look), 1);
});

test("closed the whole day: it isn't applied as the outpost opens, but after an hour with it open", () => {
  const id = held(), clock = handClock();
  k.markShown([id], "page", clock.at);
  clock.pass(10 * DAY);
  assert.equal(look(clock.at), 0, "the first look after opening");
  assert.equal(Date.parse(holdOf(id)!.until!), clock.at.wall + V.LATE_MS, "and the page says when");
  assert.equal(clock.open(V.LATE_MS - 4 * MINUTE, look), 0);
  assert.equal(live(), 0);
  assert.equal(clock.open(4 * MINUTE, look), 1);
});

test("opened only for a few minutes at a time after its day: the hour adds up over them", () => {
  const id = held(), clock = handClock();
  k.markShown([id], "page", clock.at);
  let applied = 0, openings = 0;
  while (!applied && openings < 20) {
    clock.pass(2 * DAY);
    applied += look(clock.at); // opening
    applied += clock.open(12 * MINUTE, look);
    openings++;
  }
  assert.deepEqual([applied, openings], [1, 5], "five openings of twelve minutes are the hour");
});

test("closed for part of the day and open at its end: the closed time counts, with an hour open after it", () => {
  const a = held(), clock = handClock();
  k.markShown([a], "page", clock.at);
  clock.open(4 * HOUR, look);
  clock.pass(10 * HOUR); // overnight
  assert.equal(clock.open(10 * HOUR - 4 * MINUTE, look), 0);
  assert.equal(clock.open(8 * MINUTE, look), 1);

  const b = held("Round prices to the cent");
  k.markShown([b], "page", clock.at);
  clock.pass(23 * HOUR + 50 * MINUTE); // back ten minutes before it ends
  assert.equal(look(clock.at), 0);
  assert.equal(clock.open(56 * MINUTE, look), 0);
  assert.equal(clock.open(4 * MINUTE, look), 1);
});

test("the machine restarted: what it was off for isn't counted, since a clock set forward looks the same", () => {
  const id = held(), clock = handClock();
  k.markShown([id], "page", clock.at);
  clock.open(20 * HOUR, look);
  clock.reboot(30 * DAY);
  assert.equal(look(clock.at), 0);
  assert.equal(clock.open(3 * HOUR + 50 * MINUTE, look), 0);
  assert.equal(clock.open(12 * MINUTE, look), 1, "the four hours that were left");
});

test("a restart of the outpost doesn't start the day over: it's read back from the disk", () => {
  const id = held(), clock = handClock();
  k.markShown([id], "page", clock.at);
  clock.open(20 * HOUR, look);
  const kept = [readFileSync(CLOCK, "utf8"), readFileSync(PROPOSALS, "utf8")];
  writeFileSync(CLOCK, kept[0]); writeFileSync(PROPOSALS, kept[1]);
  clock.pass(3 * MINUTE); // an update: closed and open again
  assert.equal(clock.open(3 * HOUR + 50 * MINUTE, look), 0);
  assert.equal(clock.open(12 * MINUTE, look), 1);
});

test("a change held before this was counted (an end time, never shown) reads as not shown yet", () => {
  const id = held(), clock = handClock();
  const old = onDisk();
  old.find((p: any) => p.id === id).hold = { until: new Date(clock.at.wall - 30 * DAY).toISOString(), why: "strong evidence" };
  writeFileSync(PROPOSALS, JSON.stringify(old));
  assert.deepEqual(holdOf(id), { why: "strong evidence" }, "its old end time isn't believed");
  assert.equal(clock.open(2 * DAY, look, HOUR), 0);
  assert.equal(k.markShown([id], "page", clock.at), 1);
  assert.equal(clock.open(DAY - 4 * MINUTE, look), 0);
  assert.equal(clock.open(8 * MINUTE, look), 1);
});

test("a file from a backup or another outpost, with an old date: a stamp this clock didn't make isn't one", () => {
  const id = held(), clock = handClock();
  k.markShown([id], "page", clock.at);
  const stamped = onDisk();
  for (const shown of [
    { clock: "another-one", run: 0, at: "2025-01-01T00:00:00.000Z", by: "page" },
    { clock: JSON.parse(readFileSync(CLOCK, "utf8")).id, run: 9e12, at: "2025-01-01T00:00:00.000Z", by: "page" }, // ahead of this clock
    { clock: "", run: -1, at: 7, by: "nobody" }, "yesterday", null,
  ]) {
    stamped.find((p: any) => p.id === id).hold = { why: "x", shown };
    writeFileSync(PROPOSALS, JSON.stringify(stamped));
    assert.equal(holdOf(id)!.until, undefined, JSON.stringify(shown));
    clock.pass(MINUTE);
    assert.equal(look(clock.at), 0);
  }
  assert.equal(clock.open(2 * DAY, look, HOUR), 0);
});

test("the clock's own file gone or damaged: the change waits to be shown again, and is never applied early", () => {
  const id = held(), clock = handClock();
  for (const spoil of [() => rmSync(CLOCK), () => writeFileSync(CLOCK, "{ half"), () => writeFileSync(CLOCK, JSON.stringify({ id: "x", run: "lots" }))]) {
    k.markShown([id], "page", clock.at);
    clock.open(23 * HOUR, look);
    spoil();
    assert.equal(holdOf(id)!.until, undefined);
    assert.equal(clock.open(2 * HOUR, look), 0);
    assert.equal(live(), 0);
  }
  k.markShown([id], "page", clock.at);
  assert.equal(clock.open(DAY, look), 1);
});

test("the clock's file can't be opened: nothing is applied", () => {
  const id = held(), clock = handClock();
  k.markShown([id], "page", clock.at);
  rmSync(CLOCK);
  mkdirSync(CLOCK); // a folder in its place, which no permission bit gets round
  clock.pass(2 * DAY);
  try { assert.equal(look(clock.at), 0); } catch (e) { assert.ok(!(e instanceof assert.AssertionError), String(e)); }
  assert.equal(live(), 0);
  assert.ok(holdOf(id), "and it's still held");
});

test("the neighbours on the same wait: a gone rule's retirement and a review's notes start their day when shown too", async () => {
  // A rule the engine would retire.
  const rule = R.addRule({ place: "camp", text: "Name the tool that was used" });
  const p = k.proposeRule({ change: "retire", rules: [rule.id], by: "engine" });
  const level = k.gateProposal(p.id, { kind: "rule-retire-gone", lossless: true, from: "engine" } as any);
  // A note from the weekly retro, whose notes had earned going in on their own until two undos took it down a level.
  writeFileSync("camp/memory-auto.json", JSON.stringify({ changes: [], raised: {}, decisions: Array.from({ length: 20 }, () => ({ time: new Date().toISOString(), kind: "note-keep", from: "retro", ok: true, by: "you" })), breakers: [{ key: "from:retro", since: new Date().toISOString(), why: "two undos" }] }));
  const [note] = await k.proposeKeeps([{ where: "agent:scout", text: "Date every figure" }], "r9", { from: "retro", near: async () => [] } as any);
  const waiting = [p.id, note.id];
  assert.deepEqual([level, note.level, waiting.every((id) => holdOf(id))], [2, 2, true]);
  const clock = handClock();
  assert.equal(clock.open(3 * DAY, look, HOUR), 0, "not shown, so not applied");
  k.markShown(waiting, "page", clock.at);
  assert.equal(clock.open(23 * HOUR, look), 0);
  assert.equal(clock.open(HOUR, look), waiting.length);
});

test("nothing shown is waiting: the minute's look writes no clock", () => {
  held();
  look(handClock().at);
  assert.equal(existsSync(CLOCK), false);
});

test("the page is told when a day starts, so it can say when the change applies, and not each time it's shown again", () => {
  const id = held(), clock = handClock(), said: any[] = [];
  const off = onEvent((e) => said.push(e));
  k.markShown([id], "page", clock.at);
  k.markShown([id], "phone", clock.at);
  k.markShown(["nope"], "page", clock.at);
  off();
  assert.deepEqual(said.filter((e) => e.type === "changed").map((e) => e.what), ["memory"]);
  assert.ok(k.proposals().find((p) => p.id === id)?.hold?.until);
});

test("twenty held and never shown don't stop the upkeep that needs no yes, for days: only another held one is put to you, with the true reason", () => {
  const evidence = { pieces: 5, days: 5, strong: true }, clock = handClock();
  const ids = ["Name the file a change is in", "Run the linter before committing", "Ask before deleting a branch", "Quote prices in euros", "Keep pull requests under 400 lines",
    "Write dates month first", "Prefer tabs in Makefiles", "Never email customers on Sunday", "Reply in British spelling", "Start servers on port 4747",
    "Cite the ticket in each commit", "Use metric units for lengths", "Draw icons as outlines", "Store secrets in the keychain", "Round percentages to whole numbers",
    "Put screenshots beside their caption", "Translate menus into French", "Check contrast on dark backgrounds", "Archive finished spreadsheets monthly", "Call the warehouse before shipping"].map((t) => held(t));
  for (let day = 0; day < 3; day++) clock.open(DAY, look, HOUR);
  assert.equal(k.autoState().held.length, 20, "none was applied");
  assert.equal(k.decide({ kind: "note-drop" }).level, 1);
  assert.equal(k.decide({ kind: "rule-tighten", lossless: true }).level, 1);
  assert.equal(k.archiveLevel().level, 1);
  assert.deepEqual(k.decide({ kind: "rule-merge", lossless: true }), { level: 3, why: "20 changes are already waiting for you to see them" });
  // One of them, put through the levels again, isn't one of the others waiting ahead of it.
  assert.equal(k.gateProposal(ids[0], { kind: "rule-add", lossless: true, evidence, underCap: true, from: "engine" }), 2);
  // Shown, they're the day's changes: that many are about to be made, so the rest ask, as they do past the limit.
  assert.equal(k.markShown(ids, "page", clock.at), 20);
  const now = k.decide({ kind: "note-drop" });
  assert.equal(now.level, 3);
  assert.match(now.why, /waiting out their 24 hours come to 20/);
});

test("held changes piling up unseen are said in the feed once: at five, or when one has waited three days, and again only after none was", () => {
  const said: string[] = [], off = onEvent((e: any) => { if (e.type === "notice" && e.who === "Memory") said.push(e.text); });
  try {
    const words = ["Say which file a change is in", "Run the linter before a commit", "Keep every heading under eight words", "Never email a customer on Sunday", "Quote prices in euros"];
    const ids = words.slice(0, 4).map((w) => held(w));
    assert.equal(k.sayUnseen(), false, "four, all new");
    ids.push(held(words[4]));
    assert.equal(k.sayUnseen(), true);
    assert.match(said[0], /^5 changes to memory are waiting for you to see them, the oldest since \d\d\/\d\d\/\d{4}\./);
    for (let day = 1; day < 40; day++) assert.equal(k.sayUnseen(Date.now() + day * DAY), false, "once, not daily");
    assert.equal(JSON.parse(readFileSync("camp/memory-auto.json", "utf8")).unseenSaid !== undefined, true, "kept, so a restart doesn't say it again");
    k.markShown(ids, "page", handClock().at);
    assert.equal(k.sayUnseen(), false);
    const one = held("Name the branch after the ticket");
    assert.equal(k.sayUnseen(Date.now() + 2 * DAY), false, "one, for two days");
    assert.equal(k.sayUnseen(Date.now() + 4 * DAY), true, "one, for four");
    assert.match(said[1], /^1 change to memory is waiting for you to see it/);
    assert.equal(said.length, 2);
    assert.ok(one);
  } finally { off?.(); }
});

test("what a held change says is all of it: a long rule, and what it takes the place of", () => {
  const long = `Before a release, ${"check the notes and the numbers in every table, and ".repeat(6)}then tag it`;
  held(long);
  assert.ok(k.autoState().held[0].says.includes(long), k.autoState().held[0].says);
});
