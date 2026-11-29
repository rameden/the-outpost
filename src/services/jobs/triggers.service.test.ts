// The triggers file: one that can't be read is no triggers, and is never silently written over.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync, writeFileSync } from "node:fs";
import { enterSandbox } from "../../../tests/helpers/sandbox.ts";

enterSandbox("triggers");
const { loadTriggers, saveTriggers, TRIGGERS_PATH } = await import("./triggers.service.ts");
const damaged = () => readdirSync("camp").filter((f) => f.startsWith("triggers.json.damaged-"));

test("a triggers file that can't be read is no triggers, with the file as it was kept beside it", () => {
  assert.deepEqual(loadTriggers(), [], "none yet");
  const trigger = { name: "issues", kind: "github-issue", repo: "acme/shop", label: "outpost", task: "Fix it", enabled: true, created: "2026-11-29T00:00:00.000Z", seen: ["41", "42"] };
  saveTriggers([trigger as any]);
  assert.equal(loadTriggers()[0].name, "issues");

  // Cut short, as a crash or a slip of the hand in an editor leaves it.
  const whole = readFileSync(TRIGGERS_PATH, "utf8");
  writeFileSync(TRIGGERS_PATH, whole.slice(0, whole.length - 30));
  assert.deepEqual(loadTriggers(), []);
  assert.deepEqual(loadTriggers(), []);
  assert.equal(damaged().length, 1, "kept once, not on every read");
  assert.equal(readFileSync(`camp/${damaged()[0]}`, "utf8"), whole.slice(0, whole.length - 30), "what was seen so far can still be got back");

  // Something that parses but isn't a list of triggers is none, too.
  writeFileSync(TRIGGERS_PATH, '{"name":"issues"}');
  assert.deepEqual(loadTriggers(), []);
});
