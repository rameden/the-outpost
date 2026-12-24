// Crew badges as the page is told of them: who has what, what's new to you, the one line a new badge
// gets in its conversation, and the setting that quietens all of it or takes it away.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { appendFileSync, readFileSync } from "node:fs";
import { enterSandbox } from "../../../tests/helpers/sandbox.ts";

enterSandbox("crewbadges-shown");
const { badgesShown, badgesText, crewBadges, earnedBetween, keepCrewBadges, memberBadges, sawBadges } = await import("./crewbadges.service.ts");
const { CREW_BADGES_PATH } = await import("../../stores/crewbadges.store.ts");
const { crewBadgesShown, setCrewBadgesShown } = await import("../outposts/settings.service.ts");
const { onEvent } = await import("../run/events.service.ts");
const { agentDetail } = await import("../outposts/campstate.service.ts");
const { shelf } = await import("../../shared/crewshelf.ts");
const { setPack } = await import("./crew.service.ts");
const { rl } = await import("../../tools/tools.tool.ts");
after(() => rl.close());

const LOG = "camp/quest-log.jsonl";
const T0 = Date.parse("2026-11-01T09:00:00.000Z");
let clock = 0;
const usage = { input: 1, output: 1, cacheRead: 0, cacheWrite: 0 };
const row = (more: Record<string, unknown> = {}) => ({ time: new Date(T0 + clock++ * 60_000).toISOString(), kind: "quest", character: "Scout", task: "t", result: "r", status: "done", model: "claude-opus-5-5", turns: 1, seconds: 30, usage, ...more });
const add = (...rows: object[]) => appendFileSync(LOG, rows.map((r) => JSON.stringify(r) + "\n").join(""));
const rows = (n: number, more: Record<string, unknown> = {}) => Array.from({ length: n }, () => row(more));
const kept = () => JSON.parse(readFileSync(CREW_BADGES_PATH, "utf8"));

// What's said while `fn` runs: the notices, and whether the page was told to look again.
function during(fn: () => void) {
  const notices: { who: string; text: string; expeditionId?: string }[] = [];
  let lookAgain = 0;
  const off = onEvent((e) => {
    if (e.type === "notice") notices.push({ who: e.who, text: e.text, ...("expeditionId" in e && e.expeditionId ? { expeditionId: e.expeditionId as string } : {}) });
    if (e.type === "changed" && e.what === "crew") lookAgain++;
  });
  try { fn(); } finally { off(); }
  return { notices, lookAgain };
}

test("badges show everywhere unless you say otherwise", () => {
  assert.equal(crewBadgesShown(), "on");
});

test("history is told with nothing new in it, and nothing is said of it", () => {
  add(...rows(4, { run: "e1:q1:scout:1" }));
  const said = during(() => {
    assert.deepEqual(badgesShown().members, { scout: { earned: [{ badge: "first", step: 1 }], newest: "first", streak: 4, best: 4 } });
  });
  assert.deepEqual(said.notices, []);
});

test("a badge that's newly earned is new to you, and gets one line in the conversation of the run that earned it", () => {
  add(row({ run: "e7:q2:scout:1" })); // the Scout's fifth in a row
  const said = during(() => {
    const scout = badgesShown().members.scout;
    assert.deepEqual(scout, { earned: [{ badge: "first", step: 1 }, { badge: "roll", step: 1 }], newest: "roll", streak: 5, best: 5, fresh: true });
  });
  assert.deepEqual(said.notices, [{ who: "Badges", text: "The Scout earned On a Roll I.", expeditionId: "e7" }]);
  assert.deepEqual(during(() => { badgesShown(); keepCrewBadges(); }).notices, [], "and it's said once");
  assert.equal(badgesShown().members.scout.fresh, true, "it stays new until you've looked");
});

test("two steps earned at once are said as the higher one, and a badge with one step has no numeral", () => {
  add(...rows(5, { character: "Scribe", run: "e8:q1:scribe:1" }), ...rows(5, { character: "Scribe", run: "e9:q1:scribe:1" }));
  const said = during(() => { keepCrewBadges(); });
  assert.deepEqual(said.notices.map((n) => n.text).sort(), ["The Scribe earned First Steps.", "The Scribe earned On a Roll II."]);
  assert.deepEqual(said.notices.map((n) => n.expeditionId).sort(), ["e8", "e9"]);
});

test("a crew member's page has every step with its date, and what's counted toward the next", async () => {
  const mine = memberBadges("scout")!;
  assert.equal(mine.shown, "on");
  assert.deepEqual(mine.earned.map((e) => [e.badge, e.step, e.seen ?? false]), [["first", 1, true], ["roll", 1, false]]);
  assert.equal(mine.counts.finished, 5);
  assert.equal(mine.streak, 5);
  const a = await agentDetail("scout");
  assert.deepEqual(a.badges, mine);
  assert.equal(memberBadges("outrider"), null, "Velocity's crew member has none");
  const laid = shelf(mine.earned, mine.counts);
  assert.deepEqual(laid.slice(0, 3).map((b) => [b.badge.id, b.step, b.fresh ?? false, b.count, b.next]), [["first", 1, false, 5, undefined], ["roll", 1, true, 5, 10], ["veteran", 0, false, 5, 25]]);
  assert.equal(laid.length, 10, "the shelf has every badge: the earned ones, then the rest");
  assert.ok(laid[1].at && !laid[2].at);
});

test("looking at a crew member's badges makes them no longer new, and the page is told", () => {
  const said = during(() => { assert.equal(sawBadges("scout"), true); });
  assert.equal(said.lookAgain, 1);
  assert.equal(badgesShown().members.scout.fresh, undefined);
  assert.equal(badgesShown().members.scribe.fresh, true, "someone else's stay new");
  assert.equal(during(() => { assert.equal(sawBadges("scout"), false); }).lookAgain, 0, "with nothing new, nothing changes");
  assert.equal(sawBadges("nobody"), false);
});

test("quiet: badges are told, but nothing is new and nothing is said, then or after switching back", () => {
  setCrewBadgesShown("quiet");
  assert.equal(badgesShown().members.scribe.fresh, undefined, "what was new isn't marked while it's quiet");
  add(...rows(5, { run: "e10:q1:scout:1" })); // the Scout's tenth in a row: On a Roll II
  const said = during(() => {
    const now = badgesShown();
    assert.equal(now.shown, "quiet");
    assert.deepEqual(now.members.scout.earned.find((e) => e.badge === "roll"), { badge: "roll", step: 2 });
    assert.equal(now.members.scout.fresh, undefined);
  });
  assert.deepEqual(said.notices, []);
  assert.equal(memberBadges("scout")!.earned.every((e) => e.seen), true);
  setCrewBadgesShown("on");
  assert.equal(badgesShown().members.scout.fresh, undefined, "what was earned under quiet brings no dot later");
  assert.equal(kept().members.scout.earned.every((e: { seen?: boolean }) => e.seen === true), true);
});

test("off: nothing is told, and the counting goes on underneath", () => {
  setCrewBadgesShown("off");
  assert.deepEqual(badgesShown(), { shown: "off", members: {} });
  assert.equal(memberBadges("scout"), null);
  add(...rows(15, { run: "e11:q1:scout:1" })); // 25 finished and 25 in a row: Veteran I and On a Roll III
  const said = during(() => { keepCrewBadges(); }); // (as the server does a moment after a line is logged)
  assert.deepEqual(said.notices, []);
  setCrewBadgesShown("on");
  const scout = badgesShown().members.scout;
  assert.deepEqual(scout.earned, [{ badge: "first", step: 1 }, { badge: "veteran", step: 1 }, { badge: "roll", step: 3 }]);
  assert.equal(scout.fresh, undefined);
  assert.equal(crewBadges().fresh.length, 0);
});

test("a new badge is said with what the theme pack that's on calls it, and whoever earned it", () => {
  setPack("starship");
  add(...rows(15, { character: "Scribe", run: "e12:q1:scribe:1" })); // the Scribe's 25th finished and 25th in a row
  const said = during(() => { keepCrewBadges(); });
  assert.deepEqual(said.notices.map((n) => n.text).sort(), ["The Comms Officer earned Service Stripes I.", "The Comms Officer earned Warp Streak III."]);
  setPack("guild");
});

test("/badges says who has what and their streak, in the pack's words; and that they're off when they are", () => {
  const text = badgesText();
  assert.match(text, /^Scout: First Steps, Veteran I, On a Roll III · 25 in a row$/m);
  assert.match(text, /^Scribe: First Steps, Veteran I, On a Roll III · 25 in a row$/m);
  assert.doesNotMatch(text, /Quartermaster|Outrider/, "someone with no badge and no streak isn't listed");
  setPack("starship");
  assert.match(badgesText(), /^Navigator: Maiden Voyage, Service Stripes I, Warp Streak III · 25 in a row$/m);
  setCrewBadgesShown("off");
  assert.equal(badgesText(), "Crew commendations are switched off (Settings → Appearance). They're still counted, so switching them on has the whole history.");
  setCrewBadgesShown("on");
  setPack("guild");
});

test("what was earned in a stretch of time is listed oldest first, and not at all with badges off", () => {
  const all = earnedBetween(0, Date.now() + 1);
  assert.equal(all.length >= 6, true);
  assert.deepEqual(all.map((e) => e.at), all.map((e) => e.at).sort((a, b) => a - b));
  assert.ok(all.some((e) => e.who === "Scout" && e.badge === "On a Roll III"));
  assert.deepEqual(earnedBetween(Date.now(), Date.now() + 1), []);
  setCrewBadgesShown("off");
  assert.deepEqual(earnedBetween(0, Date.now() + 1), []);
  setCrewBadgesShown("on");
});
