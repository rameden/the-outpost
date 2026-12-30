// The level table on its own: what each kind of change starts at, what moves it (the lossless check,
// a correction, strong evidence, earned trust, the breaker), the setting and the day's limit.
import { test } from "node:test";
import assert from "node:assert/strict";
import { AUTO_KINDS, AUTO_MAX, LEVELS, fromKey, keepTrust, kindKey, levelOf, trips, trust, type Decision, type Mark } from "./levels.service.ts";

const ctx = (o: Partial<Parameters<typeof levelOf>[1]> = {}) => ({ setting: "notes+rules" as const, decisions: [] as Decision[], tripped: new Set<string>(), recent: 0, ...o });
const at = (mark: Mark, o?: Partial<Parameters<typeof levelOf>[1]>) => levelOf(mark, ctx(o)).level;
const day = (n: number) => new Date(Date.now() - n * 86_400_000).toISOString();
const record = (n: number, ok: number, d: Partial<Decision>): Decision[] =>
  Array.from({ length: n }, (_, i) => ({ time: day(30), kind: "note-keep", ok: i < ok, by: "you", ...d } as Decision));

test("each kind starts at its level in the table, and a lossless kind needs the check passed", () => {
  const want: Record<string, number> = {
    "note-drop": 1, "note-hygiene": 1, "note-merge": 1, "note-covered": 1, "note-archive": 1, "tombstone-clear": 1, "note-keep": 3, "note-fold": 3,
    "rule-tighten": 1, "rule-reword": 3, "rule-narrow": 1, "rule-retire-quiet": 1, "rule-retire-project": 1, "rule-retire-gone": 2, "rule-retire-against": 3, "rule-add": 3, "rule-merge": 2, "rule-trade": 2,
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
  // A project's rule with steps always asks: its steps would be everyone's skill. Trust doesn't lower it.
  const trusted = Array.from({ length: 20 }, (): Decision => ({ time: new Date().toISOString(), kind: "rule-add", ok: true, by: "you" }));
  assert.deepEqual(levelOf({ kind: "rule-add", lossless: true, evidence: strong, underCap: true, projectSteps: true }, ctx({ decisions: trusted })),
    { level: 3, why: "its steps would go live as a skill for everyone, not just this project" });
  assert.equal(at({ kind: "rule-trade", lossless: true, evidence: strong, projectSteps: true }), 3);
  assert.equal(at({ kind: "rule-split", projectSteps: true }, { decisions: trusted.map((d) => ({ ...d, kind: "rule-split" })) }), 3);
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

  assert.deepEqual(keepTrust(record(20, 16, { from: "review" }), "review", "note-keep"), { rate: 0.8, n: 20, earned: true });

  const generalize = { kind: "rule-generalize" as const };
  assert.equal(at(generalize, { decisions: record(20, 17, { kind: "rule-generalize" }) }), 2, "one level, not straight to automatic");
  assert.equal(at({ kind: "rule-merge", lossless: true }, { decisions: record(20, 20, { kind: "rule-merge" }) }), 1);
});

test("a source's new notes and its updates to a note are earned apart: neither record counts for the other", () => {
  const keep = { kind: "note-keep" as const, from: "suggestion" };
  const fold = { kind: "note-fold" as const, from: "suggestion", lossless: true };
  // Mostly turned down as new notes, mostly approved as updates: together 20 of 40, and neither would be earned.
  const mixed = [...record(20, 4, { from: "suggestion" }), ...record(20, 16, { from: "suggestion", kind: "note-fold" })];
  assert.deepEqual(levelOf(fold, ctx({ decisions: mixed })), { level: 1, why: "its source earned it" });
  assert.equal(at(keep, { decisions: mixed }), 3, "its new notes still ask");
  // The other way round: approved new notes don't make its updates automatic.
  const keeps = record(20, 20, { from: "suggestion" });
  assert.equal(at(keep, { decisions: keeps }), 1);
  assert.deepEqual(levelOf(fold, ctx({ decisions: keeps })), { level: 3, why: "updates from here ask until you've approved 16 of the last 20" });
  assert.equal(at(fold, { decisions: record(20, 20, { from: "crew", kind: "note-fold" }) }), 3, "another source's updates");
  // Each is its own last 20: a run of turned-down notes since doesn't push the updates out of the count.
  assert.equal(at(fold, { decisions: [...record(20, 17, { from: "suggestion", kind: "note-fold" }), ...record(30, 0, { from: "suggestion" })] }), 1);
  assert.deepEqual(keepTrust(mixed, "suggestion", "note-fold"), { rate: 0.8, n: 20, earned: true });
  assert.deepEqual(keepTrust(mixed, "suggestion", "note-keep"), { rate: 0.2, n: 20, earned: false });
  // Earned updates still stop at what always asks, and at the source's breaker.
  assert.equal(at({ ...fold, lossless: false }, { decisions: mixed }), 3, "the lossless check didn't pass");
  assert.equal(at({ ...fold, supersede: true }, { decisions: mixed }), 3, "it replaces what a note said");
  assert.equal(at(fold, { decisions: mixed, tripped: new Set([fromKey("suggestion")]) }), 2, "the breaker takes it down a level");
});

test("a reword for a rule that keeps breaking always asks: trust in rewords or in the engine doesn't lower it", () => {
  const reword = { kind: "rule-reword" as const, lossless: true, broke: true, from: "engine" };
  assert.equal(at(reword), 3);
  assert.equal(at(reword, { decisions: record(20, 20, { kind: "rule-reword" }) }), 3, "20 of 20 approved");
  assert.equal(at(reword, { decisions: record(20, 20, { kind: "rule-reword", from: "engine" }) }), 3);
  assert.match(levelOf(reword, ctx()).why, /changes what a rule says/);
  // A tighten says the same in fewer words: it isn't held to this.
  assert.equal(at({ kind: "rule-tighten", lossless: true }), 1);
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

test("changes waiting for you to see them aren't changes made: they stop others joining them, never the upkeep that's done at once", () => {
  const merge = { kind: "rule-merge" as const, lossless: true };
  assert.equal(at({ kind: "rule-tighten", lossless: true }, { unseen: 500 }), 1);
  assert.equal(at({ kind: "note-drop" }, { unseen: AUTO_MAX }), 1);
  assert.equal(at(merge, { unseen: AUTO_MAX - 1 }), 2);
  assert.deepEqual(levelOf(merge, ctx({ unseen: AUTO_MAX })), { level: 3, why: "20 changes are already waiting for you to see them" });
  // The reason says so when some of the day's are still waiting out their 24 hours.
  assert.match(levelOf(merge, ctx({ recent: AUTO_MAX, soon: 4 })).why, /the ones waiting out their 24 hours come to 20, and 20 is the most in a day/);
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

test("bulk answers neither earn trust nor count against it, but still count for the breaker", () => {
  // Twenty "Approve all" clicks on rule merges: not earned, so a merge still waits at its own level.
  const bulk = record(20, 20, { kind: "rule-merge", bulk: true });
  assert.equal(trust(bulk, (d) => d.kind === "rule-merge").earned, false);
  assert.equal(trust(bulk, (d) => d.kind === "rule-merge").n, 0);
  assert.equal(at({ kind: "rule-merge", lossless: true }, { decisions: bulk }), 2);
  // Kept notes too: a source's "Keep all" earns it nothing.
  const kept = record(20, 20, { from: "review", bulk: true });
  assert.equal(at({ kind: "note-keep", from: "review" }, { decisions: kept }), 3);
  // Mixed in with ones you looked at, only those count.
  assert.equal(trust([...record(20, 20, { kind: "rule-merge" }), ...record(5, 5, { kind: "rule-merge", bulk: true })], (d) => d.kind === "rule-merge").n, 20);
  // Turned down one by one, five count against it; cleared at one click ("Dismiss all"), they don't.
  assert.equal(trust([...record(20, 20, { kind: "rule-merge" }), ...record(5, 0, { kind: "rule-merge" })], (d) => d.kind === "rule-merge").earned, false);
  assert.deepEqual(trust([...record(20, 20, { kind: "rule-merge" }), ...record(5, 0, { kind: "rule-merge", bulk: true })], (d) => d.kind === "rule-merge"), { rate: 1, n: 20, earned: true });
  // A source's updates, 17 of 20 approved on their own cards, with a queue of ten swept away since: still earned.
  assert.equal(at({ kind: "note-fold", from: "suggestion", lossless: true }, { decisions: [...record(20, 17, { from: "suggestion", kind: "note-fold" }), ...record(10, 0, { from: "suggestion", kind: "note-fold", bulk: true })] }), 1);
  // The breaker reads undos and vetoes, bulk or not.
  const vetoes = Array.from({ length: 2 }, () => ({ time: day(1), kind: "rule-merge", ok: false, by: "veto", bulk: true } as Decision));
  assert.equal(trips(vetoes, kindKey("rule-merge")), true);
});

test("a record most of which was dismissed at one click isn't earned, however many were kept one by one", () => {
  // Twenty kept on their own cards, and a hundred and sixty from the same source cleared away since.
  const swept = [...record(20, 20, { from: "crew" }), ...record(160, 0, { from: "crew", bulk: true })];
  assert.deepEqual(keepTrust(swept, "crew", "note-keep"), { rate: 1, n: 20, earned: false });
  assert.deepEqual(levelOf({ kind: "note-keep", from: "crew" }, ctx({ decisions: swept })), { level: 3, why: "more from here was dismissed at one click than you kept one by one" });
  // The source's other record, and another source, are as they were.
  assert.equal(keepTrust([...swept, ...record(20, 20, { from: "crew", kind: "note-fold" })], "crew", "note-fold").earned, true);
  assert.equal(keepTrust([...swept, ...record(20, 20, { from: "review" })], "review", "note-keep").earned, true);
  // As many dismissed as kept still earns it; one more doesn't.
  assert.equal(keepTrust([...record(20, 18, { from: "crew" }), ...record(18, 0, { from: "crew", bulk: true })], "crew", "note-keep").earned, true);
  assert.equal(keepTrust([...record(20, 18, { from: "crew" }), ...record(19, 0, { from: "crew", bulk: true })], "crew", "note-keep").earned, false);
  // What was swept away before the twenty the rate is over is behind it.
  assert.equal(keepTrust([...record(160, 0, { from: "crew", bulk: true }), ...record(20, 20, { from: "crew" })], "crew", "note-keep").earned, true);
  // "Keep all" is no help: only what was approved one by one stands against what was swept.
  assert.equal(keepTrust([...swept, ...record(200, 200, { from: "crew", bulk: true })], "crew", "note-keep").earned, false);
  // The same for a kind of change that moves down a level when it's earned.
  const merges = [...record(20, 20, { kind: "rule-merge" }), ...record(21, 0, { kind: "rule-merge", bulk: true })];
  assert.deepEqual(levelOf({ kind: "rule-merge", lossless: true }, ctx({ decisions: merges })), { level: 2, why: "more changes like it were dismissed at one click than you approved one by one" });
});

test("a rule drawn only from PR studies or debriefs always asks; mixed evidence goes as before", () => {
  const strong = { pieces: 6, days: 4, strong: true };
  const earned = record(20, 20, { kind: "rule-add" });
  assert.equal(at({ kind: "rule-add", lossless: true, evidence: { ...strong, external: true }, underCap: true }), 3, "external only, strong");
  assert.equal(at({ kind: "rule-add", lossless: true, evidence: { ...strong, external: true }, underCap: true }, { decisions: earned }), 3, "trust doesn't lower it");
  assert.match(levelOf({ kind: "rule-add", lossless: true, evidence: { ...strong, external: true }, underCap: true }, ctx()).why, /PR studies or ticket debriefs/);
  assert.equal(at({ kind: "rule-trade", lossless: true, evidence: { ...strong, external: true } }), 3, "a trade on external evidence asks too");
  // Mixed: some of it your own work here, so strong evidence still lets it wait out a veto.
  assert.equal(at({ kind: "rule-add", lossless: true, evidence: strong, underCap: true }), 2, "mixed, strong");
  assert.equal(at({ kind: "rule-trade", lossless: true, evidence: strong }), 2, "mixed trade");
});

test("the floor: widening, generalizing and retiring against your corrections never reach level 1, even with earned trust", () => {
  for (const kind of ["rule-widen", "rule-generalize", "rule-retire-against"] as const) {
    const earned = record(20, 20, { kind });
    assert.equal(at({ kind, lossless: true }, { decisions: earned }), 2, `${kind}: down one step at most`);
    assert.equal(at({ kind, lossless: true }, { decisions: [...earned, ...record(20, 20, { kind })] }), 2, `${kind}: more trust is still one step`);
  }
});
