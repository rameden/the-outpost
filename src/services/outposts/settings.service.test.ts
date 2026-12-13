// Feedback sharing's default: a new outpost keeps each project to its own feedback, while an
// outpost whose settings file was saved before keeps what that file means (left out = shared).
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { enterSandbox } from "../../../tests/helpers/sandbox.ts";

enterSandbox("settings");
const { SETTINGS_PATH, memoryCare, setBudgetUsd, setMemoryCare } = await import("./settings.service.ts");

const onDisk = () => JSON.parse(readFileSync(SETTINGS_PATH, "utf8"));
// A settings file as an older outpost left it: written whole, as a save would.
const put = (text: string) => { writeFileSync(`${SETTINGS_PATH}.tmp`, text); renameSync(`${SETTINGS_PATH}.tmp`, SETTINGS_PATH); };

test("a new outpost keeps feedback to each project, and its first unrelated save writes that down", () => {
  assert.equal(existsSync(SETTINGS_PATH), false, "a new outpost has no settings file yet");
  assert.equal(memoryCare().generalFeedback, false);
  assert.equal(existsSync(SETTINGS_PATH), false, "reading the default writes nothing");
  setBudgetUsd(5);
  assert.deepEqual(onDisk().memoryCare, { generalFeedback: false });
  assert.equal(memoryCare().generalFeedback, false, "still off once there's a file");
});

test("a new outpost can turn sharing on, and it stays on", () => {
  rmSync(SETTINGS_PATH, { force: true });
  setMemoryCare({ generalFeedback: true });
  assert.equal(memoryCare().generalFeedback, true);
  setBudgetUsd(7);
  assert.equal(memoryCare().generalFeedback, true);
  assert.equal(onDisk().memoryCare, undefined, "on is saved the way older outposts saved it: by leaving it out");
});

test("an older outpost's file that leaves the switch out still shares, and is never rewritten for it", () => {
  const before = JSON.stringify({ agents: { scout: { model: "claude-haiku-5-5" } }, budgetUsd: 3, memoryCare: { tidy: false } }, null, 2);
  put(before);
  assert.equal(memoryCare().generalFeedback, true);
  assert.deepEqual(memoryCare(), { tidy: false, suggest: false, auto: "notes+rules", generalFeedback: true });
  assert.equal(readFileSync(SETTINGS_PATH, "utf8"), before, "reading it changes nothing on disk");
  setBudgetUsd(4); // an unrelated save keeps everything else as it was
  assert.deepEqual(onDisk(), { agents: { scout: { model: "claude-haiku-5-5" } }, budgetUsd: 4, memoryCare: { tidy: false } });
  assert.equal(memoryCare().generalFeedback, true);
});

test("an older outpost's file with no memory settings at all still shares", () => {
  const before = JSON.stringify({ agents: {} });
  put(before);
  assert.equal(memoryCare().generalFeedback, true);
  assert.equal(readFileSync(SETTINGS_PATH, "utf8"), before);
});

test("an outpost that switched sharing off keeps it off", () => {
  const before = JSON.stringify({ agents: {}, memoryCare: { generalFeedback: false, suggest: true } });
  put(before);
  assert.equal(memoryCare().generalFeedback, false);
  assert.equal(memoryCare().suggest, true);
  assert.equal(readFileSync(SETTINGS_PATH, "utf8"), before);
});
