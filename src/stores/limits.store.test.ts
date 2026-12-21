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
