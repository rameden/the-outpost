// The notes of the doors open on this machine: left by whoever opens one, read by the crew's gate.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openDoor, openDoors } from "./doors.service.ts";

test("a door is open while its note is there and the process that left it runs", () => {
  const home = mkdtempSync(join(tmpdir(), "doors-"));
  assert.deepEqual(openDoors(home), [], "no notes, no folder");
  const chart = openDoor({ port: 4801, what: "chart" }, home);
  const page = openDoor({ port: 5217, what: "page", name: "Work" }, home);
  assert.deepEqual(openDoors(home).sort((a, b) => a.port - b.port), [{ port: 4801, what: "chart" }, { port: 5217, what: "page", name: "Work" }]);
  chart();
  chart();
  const ours = openDoor({ port: 4801, what: "chart", root: "/a/checkout" }, home);
  assert.equal(openDoors(home).find((d) => d.port === 4801)?.root, "/a/checkout", "and which checkout's it is, for one that says");
  ours();
  assert.deepEqual(openDoors(home), [{ port: 5217, what: "page", name: "Work" }]);

  // A process that has ended left its note behind: it counts for nothing.
  const gone = spawnSync(process.execPath, ["-e", ""]).pid!;
  openDoor({ port: 4802, what: "chart" }, home, gone);
  assert.ok(existsSync(join(home, ".doors", "4802.json")));
  assert.deepEqual(openDoors(home).map((d) => d.port), [5217]);
  // Nor does anything that isn't a note.
  writeFileSync(join(home, ".doors", "4803.json"), "{");
  writeFileSync(join(home, ".doors", "4804.json"), JSON.stringify({ pid: process.pid, what: "something else" }));
  writeFileSync(join(home, ".doors", "notes.txt"), "hello");
  assert.deepEqual(openDoors(home).map((d) => d.port), [5217]);

  // Another process's note for the same port isn't taken away by this one's closing.
  const theirs = openDoor({ port: 5217, what: "page", name: "Other" }, home, process.ppid);
  page();
  assert.deepEqual(readdirSync(join(home, ".doors")).includes("5217.json"), true);
  theirs();

  // A port that isn't one, or a folder that can't be written, is nothing and throws nothing.
  openDoor({ port: 0, what: "chart" }, home)();
  openDoor({ port: 4805, what: "chart" }, join(home, ".doors", "notes.txt"))();
});
