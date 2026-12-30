// The plan's limits, kept in camp/limits.json: one that couldn't be saved still holds, or work would
// carry on into a limit the plan has already refused.
import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { chmodSync, readFileSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { enterSandbox } from "../../tests/helpers/sandbox.ts";

enterSandbox("limits");
const L = await import("./limits.store.ts");
const HOUR = 3_600_000;
const refuse = (type: string, until: number) => L.noteRateLimit({ status: "rejected", resetsAt: until / 1000, rateLimitType: type });
const kept = () => JSON.parse(readFileSync(L.LIMITS_PATH, "utf8"));

beforeEach(() => { rmSync(L.LIMITS_PATH, { force: true }); L.resetLimitsForTests(); });

test("a refused limit that can't be saved holds, with no file or an older one, and is saved with the next save that works", () => {
  for (const older of [false, true]) {
    rmSync(L.LIMITS_PATH, { force: true });
    L.resetLimitsForTests();
    const until = Date.now() + HOUR, week = Date.now() + 24 * HOUR;
    if (older) L.noteUsage([{ type: "five_hour", utilization: 0.4, resetsAt: until }]);
    chmodSync("camp", 0o500);
    if (older) chmodSync(L.LIMITS_PATH, 0o400);
    try {
      refuse("five_hour", until);
      assert.equal(L.planUsedUpUntil(), until, "straight after");
      assert.equal(L.planUsedUpUntil(), until, "and at the next look");
    } finally { chmodSync("camp", 0o700); if (older) chmodSync(L.LIMITS_PATH, 0o600); }
    refuse("seven_day", week);
    assert.deepEqual(Object.keys(kept().limits).sort(), ["five_hour", "seven_day"]);
    assert.equal(kept().limits.five_hour.status, "rejected");
  }
});

test("what another process saved meanwhile isn't undone by what's still unsaved here", () => {
  const until = Date.now() + HOUR;
  chmodSync("camp", 0o500);
  try { refuse("five_hour", until); } finally { chmodSync("camp", 0o700); }
  // Another outpost process hears later that the window has moved on, and of a limit of its own.
  const seen = Date.now() + 1000;
  writeFileSync(L.LIMITS_PATH, JSON.stringify({ limits: { five_hour: { type: "five_hour", status: "allowed", utilization: 0.1, seen }, seven_day: { type: "seven_day", status: "allowed", utilization: 0.2, seen } } }));
  assert.equal(L.planUsedUpUntil(), null, "the later word is the one that counts");
  assert.deepEqual(L.planLimits().map((l) => l.type).sort(), ["five_hour", "seven_day"]);
});

test("a limits file that can't be opened leaves what's known here in force, and isn't written over", () => {
  const until = Date.now() + HOUR;
  refuse("five_hour", until);
  const was = readFileSync(L.LIMITS_PATH, "utf8");
  utimesSync(L.LIMITS_PATH, new Date(), new Date(Date.now() + 5000)); // changed since it was read here, so it's read again
  chmodSync(L.LIMITS_PATH, 0o000);
  try {
    refuse("seven_day", until + HOUR);
    assert.equal(L.planUsedUpUntil(), until + HOUR);
  } finally { chmodSync(L.LIMITS_PATH, 0o600); }
  assert.equal(readFileSync(L.LIMITS_PATH, "utf8"), was);
  assert.equal(L.planUsedUpUntil(), until + HOUR, "both hold once it can be read");
});

// ---------- whose work a limit holds ----------

// Clock held; the crew on Claude Code, the runtime a plan's limit holds up.
const NOW = Date.parse("2026-12-22T12:00:00Z"), DAY = 24 * HOUR;
const OPUS = "claude-opus-5-5", SONNET = "claude-sonnet-5-5";
function onThePlan(t: { mock: any; after: (fn: () => void) => void }) {
  t.mock.timers.enable({ apis: ["Date"], now: NOW });
  const { CAMP_RUNTIME } = process.env;
  process.env.CAMP_RUNTIME = "claude-code";
  t.after(() => { if (CAMP_RUNTIME === undefined) delete process.env.CAMP_RUNTIME; else process.env.CAMP_RUNTIME = CAMP_RUNTIME; });
}

test("a weekly limit on one model holds that model's work and nothing else", (t) => {
  onThePlan(t);
  const until = NOW + 5 * DAY;
  for (const [type, its, others] of [
    ["seven_day_opus", ["claude-opus-5-5", "claude-opus-5-6[1m]", "opus", "opusplan", "default", ""], [SONNET, "claude-haiku-5-5", "auto", undefined]],
    ["seven_day_sonnet", [SONNET, "Sonnet", "opusplan", "default", ""], [OPUS, "claude-fable-5-2", "auto", undefined]],
    ["model:Fable", ["claude-fable-5-2", "fable", "default"], [OPUS, SONNET, "opusplan"]],
    ["seven_day_overage_included", ["claude-fable-5-2", "fable", "default"], [OPUS, "claude-opus-5-6", SONNET, "auto", undefined]],
    ["model:Opus 5.5", [OPUS, "opus", "opusplan"], ["claude-opus-5-6", SONNET, "sonnet"]],
  ] as const) {
    rmSync(L.LIMITS_PATH, { force: true });
    L.resetLimitsForTests();
    L.noteRateLimit({ status: "allowed", resetsAt: (NOW + HOUR) / 1000, rateLimitType: "five_hour" });
    refuse(type, until);
    assert.equal(L.pausedUntil(), null, `${type}: the plan has room, so nothing as a whole waits`);
    assert.equal(L.planUsedUpUntil(), null, type);
    for (const m of its) assert.equal(L.pausedUntil(NOW, m), until, `${type} holds ${m}`);
    for (const m of others) assert.equal(L.pausedUntil(NOW, m), null, `${type} leaves ${m}`);
    assert.equal(L.pausedUntil(NOW, `copilot:${its[0]}`), null, "a model reached some other way isn't on the plan");
    assert.equal(L.pausedUntil(until + 1, its[0]), null, "and its own is over at its reset");
  }
});

test("a limit on the whole plan, or of a kind nobody here knows, holds everything", (t) => {
  onThePlan(t);
  for (const type of ["five_hour", "seven_day", "something_new"]) {
    rmSync(L.LIMITS_PATH, { force: true });
    L.resetLimitsForTests();
    refuse(type, NOW + HOUR);
    for (const m of [undefined, OPUS, SONNET]) assert.equal(L.pausedUntil(NOW, m), NOW + HOUR, `${type}, ${m}`);
  }
});

test("Fable's limit, met in a run, is the one the plan's figures name: said as that, and lifted by them", (t) => {
  onThePlan(t);
  const until = NOW + 5 * DAY, FABLE = "claude-fable-5-2";
  L.noteUsage([{ type: "model:Fable", utilization: 0.97, resetsAt: until }]);
  refuse("seven_day_overage_included", until);
  assert.deepEqual(L.planLimits().map((l) => [l.type, l.status]), [["model:Fable", "rejected"]], "one window, not two");
  assert.match(L.pauseMessage(until, FABLE), /^Your Claude plan's weekly Fable limit is used up\./);
  L.noteUsage([{ type: "model:Fable", utilization: 1, resetsAt: until }]);
  assert.equal(L.pausedUntil(NOW, FABLE), until, "still full");
  L.noteUsage([{ type: "model:Fable", utilization: 0.97, resetsAt: until }], NOW - HOUR);
  assert.equal(L.pausedUntil(NOW, FABLE), until, "figures from before the refusal don't lift it");
  L.noteUsage([{ type: "model:Fable", utilization: 0.02, resetsAt: until + 7 * DAY }]);
  assert.equal(L.pausedUntil(NOW, FABLE), null);
});

test("with both, a model waits for the later of the two, and is told of the ones that hold it", (t) => {
  onThePlan(t);
  refuse("five_hour", NOW + HOUR);
  refuse("seven_day_opus", NOW + 5 * DAY);
  assert.equal(L.pausedUntil(NOW, OPUS), NOW + 5 * DAY);
  assert.equal(L.pausedUntil(NOW, SONNET), NOW + HOUR);
  assert.equal(L.pausedUntil(), NOW + HOUR);
  assert.match(L.pauseMessage(NOW + 5 * DAY, OPUS), /weekly Opus limit/);
  assert.doesNotMatch(L.pauseMessage(NOW + HOUR, SONNET), /Opus/);
  assert.doesNotMatch(L.pauseMessage(NOW + HOUR), /Opus/);
  assert.match(L.pauseMessage(NOW + HOUR), /5-hour limit/);
});
