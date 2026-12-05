// The level table on its own: what each kind of change starts at, what moves it (the lossless check,
// a correction, strong evidence, earned trust, the breaker), the setting and the day's limit.
import { test } from "node:test";
import assert from "node:assert/strict";
import { AUTO_KINDS, AUTO_MAX, LEVELS, fromKey, kindKey, levelOf, trips, trust, type Decision, type Mark } from "./levels.service.ts";

const ctx = (o: Partial<Parameters<typeof levelOf>[1]> = {}) => ({ setting: "notes+rules" as const, decisions: [] as Decision[], tripped: new Set<string>(), recent: 0, ...o });
const at = (mark: Mark, o?: Partial<Parameters<typeof levelOf>[1]>) => levelOf(mark, ctx(o)).level;
const day = (n: number) => new Date(Date.now() - n * 86_400_000).toISOString();
const record = (n: number, ok: number, d: Partial<Decision>): Decision[] =>
  Array.from({ length: n }, (_, i) => ({ time: day(30), kind: "note-keep", ok: i < ok, by: "you", ...d } as Decision));

test("each kind starts at its level in the table, and a lossless kind needs the check passed", () => {
  const want: Record<string, number> = {
    "note-drop": 1, "note-hygiene": 1, "note-merge": 1, "note-covered": 1, "note-archive": 1, "tombstone-clear": 1, "note-keep": 3, "note-fold": 3,
    "rule-tighten": 1, "rule-narrow": 1, "rule-retire-quiet": 1, "rule-retire-project": 1, "rule-retire-gone": 2, "rule-retire-against": 3, "rule-add": 3, "rule-merge": 2, "rule-trade": 2,
    "rule-generalize": 3, "rule-widen": 3, "rule-split": 3,
  };
  assert.deepEqual(Object.keys(want).sort(), [...AUTO_KINDS].sort());
  for (const kind of AUTO_KINDS) assert.equal(at({ kind, lossless: true }), want[kind], kind);
  for (const kind of AUTO_KINDS.filter((k) => LEVELS[k].lossless)) {
    assert.equal(at({ kind, lossless: false }), 3, `${kind}: the check failed`);
    assert.equal(at({ kind }), 3, `${kind}: never checked`);
  }
  assert.equal(at({ kind: "note-hygiene" }), 1, "hygiene needs no check");
  assert.equal(at({ kind: "rule-narrow", against: true }), 3, "anything against one of your corrections asks");
});

test("a rule added on strong evidence waits out a veto; weaker evidence, a full place or a lossy draft asks", () => {
  const strong = { pieces: 5, days: 3, strong: true };
  assert.equal(at({ kind: "rule-add", lossless: true, evidence: strong, underCap: true }), 2);
  assert.equal(at({ kind: "rule-add", lossless: true, evidence: { ...strong, pieces: 4 }, underCap: true }), 3, "four pieces");
  assert.equal(at({ kind: "rule-add", lossless: true, evidence: { ...strong, days: 2 }, underCap: true }), 3, "over two days");
  assert.equal(at({ kind: "rule-add", lossless: true, evidence: { ...strong, strong: false }, underCap: true }), 3, "no correction or feedback note");
  assert.equal(at({ kind: "rule-add", lossless: false, evidence: strong, underCap: true }), 3, "the draft lost something");
  assert.equal(at({ kind: "rule-add", lossless: true, evidence: strong, underCap: false }), 3, "the place is full");
});

test("earned trust: a source at 80% over its last 20 keeps its notes on its own; a kind moves down one level", () => {
  const keep = { kind: "note-keep" as const, from: "review" };
  assert.equal(at(keep, { decisions: record(20, 16, { from: "review" }) }), 1, "16 of 20");
  assert.equal(at(keep, { decisions: record(20, 15, { from: "review" }) }), 3, "15 of 20");
  assert.equal(at(keep, { decisions: record(19, 19, { from: "review" }) }), 3, "not 20 decisions yet");
  assert.equal(at(keep, { decisions: record(20, 20, { from: "crew" }) }), 3, "another source's record");
  // Only the last 20 count: an old run of turn-downs is forgotten.
  assert.equal(at(keep, { decisions: [...record(10, 0, { from: "review" }), ...record(20, 18, { from: "review" })] }), 1);
  assert.deepEqual(trust(record(20, 16, { from: "review" }), (d) => d.from === "review"), { rate: 0.8, n: 20, earned: true });

  const generalize = { kind: "rule-generalize" as const };
  assert.equal(at(generalize, { decisions: record(20, 17, { kind: "rule-generalize" }) }), 2, "one level, not straight to automatic");
  assert.equal(at({ kind: "rule-merge", lossless: true }, { decisions: record(20, 20, { kind: "rule-merge" }) }), 1);
});

test("the breaker: two undos or vetoes in a week take a kind or a source down a level, until you raise it", () => {
  const undo = (d: Partial<Decision>): Decision => ({ time: day(1), kind: "note-keep", ok: false, by: "undo", ...d });
  assert.equal(trips([undo({ from: "review" })], fromKey("review")), false, "one isn't enough");
  assert.equal(trips([undo({ from: "review" }), undo({ from: "review", by: "veto" })], fromKey("review")), true);
  assert.equal(trips([undo({ from: "review", time: day(9) }), undo({ from: "review" })], fromKey("review")), false, "a week, not ever");
  assert.equal(trips([undo({ kind: "rule-merge" }), undo({ kind: "rule-merge" })], kindKey("rule-merge")), true);
  assert.equal(trips([undo({}), undo({})].map((d) => ({ ...d, by: "you" as const })), kindKey("note-keep")), false, "turning down a suggestion isn't an undo");
  assert.equal(trips([undo({ from: "review" }), undo({ from: "review" })], fromKey("review"), Date.now(), Date.now() - 3_600_000), false, "forgiven when you raised it");

  // Tripped, a promoted source drops from 1 to 2, a level-2 kind to 3, and a level-3 kind stays at 3.
  const promoted = record(20, 20, { from: "review" });
  assert.equal(at({ kind: "note-keep", from: "review" }, { decisions: promoted, tripped: new Set([fromKey("review")]) }), 2);
  assert.equal(at({ kind: "rule-merge", lossless: true }, { tripped: new Set([kindKey("rule-merge")]) }), 3);
  assert.equal(at({ kind: "note-merge", lossless: true }, { tripped: new Set([kindKey("note-merge")]) }), 2);
});

test("the setting turns the levels off, or leaves them on for notes only; past the day's limit, everything asks", () => {
  assert.equal(at({ kind: "note-merge", lossless: true }, { setting: "off" }), 3);
  assert.equal(at({ kind: "note-merge", lossless: true }, { setting: "notes" }), 1);
  assert.equal(at({ kind: "rule-tighten", lossless: true }, { setting: "notes" }), 3);
  assert.equal(at({ kind: "rule-merge", lossless: true }, { setting: "notes" }), 3);
  assert.equal(at({ kind: "rule-tighten", lossless: true }, { recent: AUTO_MAX - 1 }), 1);
  const over = levelOf({ kind: "rule-tighten", lossless: true }, ctx({ recent: AUTO_MAX }));
  assert.equal(over.level, 3);
  assert.match(over.why, /20 automatic changes/);
});

test("a fold that replaces what a note said always asks: its source's trust doesn't lower it, and the breaker and the setting change nothing", () => {
  const fold = { kind: "note-fold" as const, from: "review", lossless: true };
  const earned = record(20, 20, { from: "review", kind: "note-fold" });
  assert.equal(at(fold, { decisions: earned }), 1, "an additive fold from a trusted source is kept on its own");
  assert.deepEqual(levelOf({ ...fold, supersede: true }, ctx({ decisions: earned })), { level: 3, why: "it replaces what a note said" });
  assert.equal(at({ ...fold, supersede: true }, { tripped: new Set([fromKey("review")]) }), 3);
  assert.equal(at({ ...fold, supersede: true }, { setting: "off" }), 3);
  assert.deepEqual(levelOf({ ...fold, lossless: false, supersede: true }, ctx()).why, "the lossless check didn't pass", "a lossy draft still says so first");
});

test("a preventive rule gone quiet always asks, even where you approve most quiet retirements; a contextual one goes on its own", () => {
  const approving = record(20, 20, { kind: "rule-retire-quiet" });
  assert.equal(at({ kind: "rule-retire-quiet", preventive: true, from: "engine" }), 3);
  assert.equal(at({ kind: "rule-retire-quiet", preventive: true, from: "engine" }, { decisions: approving }), 3, "trust doesn't lower it");
  assert.equal(at({ kind: "rule-retire-quiet", from: "engine" }), 1);
  assert.equal(at({ kind: "rule-trade", lossless: true, preventive: true, from: "engine" }, { decisions: record(20, 20, { kind: "rule-trade" }) }), 3, "a guardrail traded out asks too");
  assert.equal(at({ kind: "rule-trade", lossless: true, from: "engine" }), 2);
  assert.equal(at({ kind: "rule-retire-gone", preventive: true, from: "engine" }), 2, "the gone retirement doesn't mind it");
});
