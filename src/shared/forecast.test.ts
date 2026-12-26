// A forecast as it's said and as it's read off the wire: the page shows no time rather than a wrong one.
import { test } from "node:test";
import assert from "node:assert/strict";
import { about, aboutTime, clock, isTicketBrief, money, readEstimate, readStepEstimate } from "./forecast.ts";

test("a time is said as its middle, with the range it usually falls in", () => {
  assert.equal(clock(45), "45 s");
  assert.equal(clock(89.6), "90 s");
  assert.equal(clock(90), "1.5 min");
  assert.equal(aboutTime({ mid: 252, low: 90, high: 540 }), "about 4.2 min (usually 1.5 min to 9.0 min)");
  assert.equal(aboutTime({ mid: 60, low: 60, high: 60 }), "about 60 s", "a range with no width isn't said");
  assert.equal(about({ mid: 0.5, low: 0.25, high: 2 }, money), "about $0.500 (usually $0.250 to $2.00)");
});

test("an estimate that doesn't read as one is nothing", () => {
  const seconds = { mid: 120, low: 60, high: 240 };
  assert.deepEqual(readEstimate({ seconds, quests: 12, from: "project", more: "ignored" }), { seconds, quests: 12, from: "project" });
  assert.deepEqual(readEstimate({ seconds }), { seconds, quests: 0, from: "all" }, "what it's from is all of theirs unless it says the project");
  for (const bad of [null, undefined, "about 2 min", [], {}, { seconds: null }, { seconds: { mid: 120, low: 60 } }, { seconds: { ...seconds, mid: "120" } }, { seconds: { ...seconds, high: NaN } }, { seconds: { ...seconds, low: -1 } }]) {
    assert.equal(readEstimate(bad), undefined, JSON.stringify(bad));
  }
  assert.deepEqual(readStepEstimate({ n: 2, seconds, quests: 8, from: "all" }), { n: 2, seconds, quests: 8, from: "all" });
  assert.equal(readStepEstimate({ seconds, quests: 8, from: "all" }), undefined, "a step's needs its number");
  assert.equal(readStepEstimate({ n: 1.5, seconds }), undefined);
});

test("a ticket's brief is told by how its Start step drafts it", () => {
  const brief = "Work on OP-3: Tidy the settings page\n\nThe ticket is attached: read it first.\n\nWhen you're done, go through the criteria one by one.";
  assert.equal(isTicketBrief(brief), true);
  assert.equal(isTicketBrief(`@artificer ${brief}`), true, "sent straight to a crew member");
  assert.equal(isTicketBrief("Work on OP-3: Tidy the settings page"), false, "the same opening, typed by hand");
  assert.equal(isTicketBrief(`Please ${brief}`), false);
  assert.equal(isTicketBrief(""), false);
});
