// Crew badges kept up with an outpost's own log: what its history earned is kept quietly the first
// time, what's earned after that is new, and nothing earned is ever taken back.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { appendFileSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { enterSandbox } from "../../../tests/helpers/sandbox.ts";

enterSandbox("crewbadges");
const { crewBadges, dryCount, keepCrewBadges, whoseLine } = await import("./crewbadges.service.ts");
const { CREW_BADGES_PATH, readLedger } = await import("../../stores/crewbadges.store.ts");
const { addMember, removeMember, setPack, updateMember } = await import("./crew.service.ts");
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
const has = (earned: { badge: string; step: number }[], badge: string, step: number) => earned.some((e) => e.badge === badge && e.step === step);

test("the first count keeps what the log's history earned as already seen, and announces none of it", () => {
  add(...rows(4), ...rows(2, { character: "Scribe" }));
  assert.equal(existsSync(CREW_BADGES_PATH), false);
  const now = crewBadges();
  assert.deepEqual(now.fresh, []);
  assert.equal(now.members.scout.counts.finished, 4);
  assert.deepEqual(now.members.scout.earned.map((e) => [e.badge, e.step, e.seen]), [["first", 1, true]]);
  assert.deepEqual(Object.keys(kept().members).sort(), ["scout", "scribe"]);
  assert.equal(kept().version, 1);
  assert.equal(JSON.stringify(kept()).includes('"task"'), false, "nothing of what was asked is kept");
});

test("what's earned after that is new, once", () => {
  add(row()); // the Scout's fifth in a row
  const now = crewBadges();
  assert.deepEqual(now.fresh, [{ id: "scout", badge: "roll", step: 1 }]);
  assert.equal(now.members.scout.earned.find((e) => e.badge === "roll")!.seen, undefined);
  assert.deepEqual(crewBadges().fresh, [], "a count with nothing added finds nothing new");
  const before = readFileSync(CREW_BADGES_PATH, "utf8");
  crewBadges();
  assert.equal(readFileSync(CREW_BADGES_PATH, "utf8"), before, "and writes nothing");
});

test("a badge stays earned when the log no longer comes to it", () => {
  const all = readFileSync(LOG, "utf8");
  writeFileSync(LOG, all.split("\n").slice(0, 2).join("\n") + "\n"); // (the camp never trims this log; say it lost lines some other way)
  const now = crewBadges();
  assert.equal(now.members.scout.counts.finished, 2);
  assert.ok(has(now.members.scout.earned, "roll", 1) && has(now.members.scout.earned, "first", 1));
  writeFileSync(LOG, all);
  assert.equal(crewBadges().members.scout.counts.finished, 5);
});

test("a theme pack's names, and a line's own handle, find the same crew member", () => {
  setPack("starship");
  add(row({ character: "Navigator" }), row({ character: "Anyone", run: "e1:q1:scout:1" }));
  assert.equal(crewBadges().members.scout.counts.finished, 7);
  setPack("guild");
  assert.equal(crewBadges().members.scout.counts.finished, 7, "and history written under one pack reads under another");
  assert.equal(whoseLine({ character: "Scout", run: "e1:q1:nobodyhere:1" }), undefined, "a handle nobody has now is nobody's, whatever the name");
  assert.equal(whoseLine({ character: "Outrider" }), undefined, "Velocity's crew member is never sent a quest");
});

test("someone you added keeps their badges through a rename, and when they leave and come back", () => {
  const bard = { name: "Bard", role: "Writes songs about the build." };
  assert.equal(addMember(bard).id, "bard");
  add(...rows(5, { character: "Bard", run: "e2:q1:bard:1" }));
  let now = crewBadges();
  assert.ok(has(now.members.bard.earned, "roll", 1));
  assert.equal(kept().members.bard.custom, true);
  updateMember("bard", { ...bard, name: "Minstrel" });
  now = crewBadges();
  assert.equal(now.members.bard.counts.finished, 5, "the handle stays, so the lines are still theirs");
  removeMember("bard");
  now = crewBadges();
  assert.equal(now.members.bard, undefined, "gone from the crew");
  assert.ok(has(kept().members.bard.earned, "roll", 1), "and still on file");
  addMember(bard);
  assert.ok(has(crewBadges().members.bard.earned, "roll", 1));
  removeMember("bard");
});

test("the camp's own crew takes a handle someone you added had, and none of their badges", () => {
  const ledger = kept();
  const earned = [{ badge: "veteran", step: 3, at: "2026-10-01T00:00:00.000Z", seen: true }];
  ledger.members.scribe = { custom: true, earned };
  writeFileSync(CREW_BADGES_PATH, JSON.stringify(ledger));
  const at = Date.parse("2026-12-01T00:00:00.000Z");
  let now = crewBadges(undefined, at);
  assert.equal(now.members.scribe, undefined, "the Scribe's two quests were before the handle was the camp's own");
  const file = kept();
  assert.deepEqual(file.past, [{ custom: true, earned, id: "scribe", until: new Date(at).toISOString() }]);
  assert.deepEqual(file.members.scribe, { since: new Date(at).toISOString(), earned: [] });
  clock = (at - T0) / 60_000 + 1;
  add(row({ character: "Scribe" }));
  now = crewBadges();
  assert.equal(now.members.scribe.counts.finished, 1);
  assert.deepEqual(now.fresh, [{ id: "scribe", badge: "first", step: 1 }]);
  assert.equal(kept().past.length, 1, "put aside once");
});

test("your ratings count for whoever answered", () => {
  const up = (n: number, more: object = {}) => JSON.stringify({ time: new Date(T0 + n * 1000).toISOString(), expedition: `r${n}`, thread: "t", agent: "wizard", rating: "up", task: "t", ...more }) + "\n";
  writeFileSync("camp/feedback.jsonl", [1, 2, 3, 4, 5].map((n) => up(n)).join("") + up(6, { auto: true }) + up(5, { rating: "down" }));
  let now = crewBadges();
  assert.equal(now.members.wizard.counts.ups, 4, "the latest rating for a run is the one that counts, and Auto-rate's don't");
  appendFileSync("camp/feedback.jsonl", up(7));
  now = crewBadges();
  assert.deepEqual(now.fresh, [{ id: "wizard", badge: "favourite", step: 1 }]);
});

test("the dry count reads the same records and writes nothing", () => {
  const before = readFileSync(CREW_BADGES_PATH, "utf8"), files = readdirSync("camp").sort();
  rmSync(CREW_BADGES_PATH);
  const report = dryCount();
  assert.equal(existsSync(CREW_BADGES_PATH), false);
  assert.equal(report.members.find((m) => m.id === "scout")!.counts.finished, 7);
  assert.ok(report.members.find((m) => m.id === "scribe")!.counts.finished >= 3, "with nothing kept, nothing is put aside");
  assert.ok(report.nobody.some((x) => x.name === "Bard"), "a line that names nobody now is listed by the name on it");
  writeFileSync(CREW_BADGES_PATH, before);
  assert.deepEqual(readdirSync("camp").sort(), files);
});

test("a damaged file is put aside and the count made afresh; one that can't be read is said once and stops nothing", () => {
  const before = readFileSync(CREW_BADGES_PATH, "utf8");
  const said: string[] = [];
  const error = console.error;
  console.error = (...a: unknown[]) => { said.push(a.join(" ")); };
  try {
    writeFileSync(CREW_BADGES_PATH, "{ not json");
    const afresh = keepCrewBadges();
    assert.deepEqual(afresh?.fresh, [], "counted as a first count: nothing is announced twice");
    assert.ok(has(readLedger()!.members.scout.earned, "first", 1));
    // A folder where the file should be: it can't be read, so it isn't written over either.
    rmSync(CREW_BADGES_PATH);
    mkdirSync(CREW_BADGES_PATH);
    said.length = 0;
    assert.equal(keepCrewBadges(), null);
    assert.equal(keepCrewBadges(), null);
    assert.equal(said.filter((line) => /Crew badges couldn't be counted/.test(line)).length, 1, said.join("\n"));
  } finally {
    console.error = error;
    rmSync(CREW_BADGES_PATH, { recursive: true, force: true });
  }
  writeFileSync(CREW_BADGES_PATH, before);
  assert.notEqual(keepCrewBadges(), null);
});
