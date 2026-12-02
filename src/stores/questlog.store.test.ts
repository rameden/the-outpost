import { test } from "node:test";
import assert from "node:assert/strict";
import { enterSandbox } from "../../tests/helpers/sandbox.ts";

enterSandbox("questlog");
const { expeditionsFinished } = await import("./questlog.store.ts");
const { rl } = await import("../tools/tools.tool.ts");
rl.close();

const line = (time: string, seconds: number, kind = "expedition", status = "done") =>
  ({ time, seconds, kind, status, character: "Q", task: "", result: "", model: "m", turns: 1, usage: {} }) as any;

test("expeditionsFinished gives when each finished expedition ended, oldest first, from a time on", () => {
  const since = Date.parse("2026-10-24T00:00:00Z");
  const got = expeditionsFinished([
    line("2026-10-25T10:00:00Z", 600),                 // ends 10:10
    line("2026-10-23T23:50:00Z", 1200),                // started before, ended after: counts
    line("2026-10-20T10:00:00Z", 60),                  // too early
    line("2026-10-26T09:00:00Z", 30, "quest"),         // a quest, not an expedition
    line("2026-10-26T09:00:00Z", 30, "expedition", "error"),
  ], since);
  assert.deepEqual(got, ["2026-10-24T00:10:00.000Z", "2026-10-25T10:10:00.000Z"]);
});
