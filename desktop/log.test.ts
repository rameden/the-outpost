import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { appLine, logFile, oldLogFile, openLog, stamp } from "./log.ts";

const AT = new Date(2026, 11, 1, 9, 5, 7); // December 1st 2026, 09:05:07
const scratch = () => mkdtempSync(join(tmpdir(), "outpost-log-"));

test("stamp: month first, and the clock in 24 hours", () => {
  assert.equal(stamp(AT), "12/01/2026 09:05:07");
  assert.equal(stamp(new Date(2027, 0, 31, 23, 59, 0)), "01/31/2027 23:59:00");
  assert.equal(appLine("Outpost started", AT), "[app] 12/01/2026 09:05:07  Outpost started\n");
});

test("the log: what the chart prints goes in as it is, and the app's lines start on a line of their own", () => {
  const dir = scratch();
  try {
    const log = openLog(dir, () => AT);
    assert.equal(log.file, logFile(dir));
    log.say("Outpost started");
    log.write("Star chart at http://localhost:4700/\n");
    log.write(Buffer.from("building the page"));
    log.say("The star chart stopped");
    log.write(Buffer.from("bye\n"));
    log.say("Quit");
    log.close();
    assert.equal(readFileSync(log.file, "utf8"), [
      "[app] 12/01/2026 09:05:07  Outpost started",
      "Star chart at http://localhost:4700/",
      "building the page",
      "[app] 12/01/2026 09:05:07  The star chart stopped",
      "bye",
      "[app] 12/01/2026 09:05:07  Quit",
      "",
    ].join("\n"));
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test("the log: one run adds to the last, in a folder that may not be there yet", () => {
  const dir = join(scratch(), "not", "made", "yet");
  try {
    const first = openLog(dir, () => AT); first.say("one"); first.close();
    const second = openLog(dir, () => AT); second.say("two"); second.close();
    assert.match(readFileSync(logFile(dir), "utf8"), /one\n.*two\n$/);
    assert.equal(existsSync(oldLogFile(dir)), false);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test("the log: a full one is set aside as the app starts, replacing the one set aside before", () => {
  const dir = scratch();
  try {
    writeFileSync(oldLogFile(dir), "older still\n");
    writeFileSync(logFile(dir), "x".repeat(200));
    const log = openLog(dir, () => AT, 100);
    log.say("fresh"); log.close();
    assert.equal(readFileSync(oldLogFile(dir), "utf8"), "x".repeat(200));
    assert.equal(readFileSync(logFile(dir), "utf8"), appLine("fresh", AT));

    const small = openLog(dir, () => AT, 100); // under the room: left where it is
    small.say("more"); small.close();
    assert.equal(readFileSync(oldLogFile(dir), "utf8"), "x".repeat(200));
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test("the log: one that can't be opened writes nothing and stops nothing", () => {
  const dir = scratch();
  try {
    writeFileSync(join(dir, "a-file"), "");
    const log = openLog(join(dir, "a-file", "under-a-file"), () => AT);
    log.say("nowhere to go"); log.write("nor this\n"); log.close();
    assert.equal(log.file, logFile(join(dir, "a-file", "under-a-file")));
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
