import assert from "node:assert/strict";
import { test } from "node:test";
import { afterCheck, chartPlan, LOCAL, readRemote, remoteText, waitingLine } from "./remote.ts";

test("remote.json: on only when it says so; missing, broken or odd files leave remote mode off", () => {
  assert.deepEqual(readRemote(`{ "remote": true, "machine": "OP-NUC" }`), { on: true, machine: "OP-NUC" });
  assert.deepEqual(readRemote(`{ "remote": true }`), { on: true });
  assert.deepEqual(readRemote(`{ "remote": "yes" }`), LOCAL);
  assert.deepEqual(readRemote(`{ "remote": false, "machine": "  OP-NUC " }`), { on: false, machine: "OP-NUC" });
  for (const text of ["", "{", "null", "[]", "42", `{ "machine": 7 }`]) assert.equal(readRemote(text).on, false, text);
  assert.equal(readRemote(`{ "remote": true, "machine": "${"x".repeat(200)}" }`).machine?.length, 40);
});

test("remote.json is written so it reads back the same, the machine's name kept when it's turned off", () => {
  for (const r of [{ on: true, machine: "OP-NUC" }, { on: false, machine: "OP-NUC" }, { on: true }, LOCAL]) {
    assert.deepEqual(readRemote(remoteText(r)), r);
  }
  assert.equal(remoteText({ on: false, machine: "OP-NUC" }), `{\n  "remote": false,\n  "machine": "OP-NUC"\n}\n`);
});

test("the chart: opened when its port answers; otherwise started here, or waited for in remote mode", () => {
  assert.equal(chartPlan(LOCAL, true), "open");
  assert.equal(chartPlan({ on: true }, true), "open");
  assert.equal(chartPlan(LOCAL, false), "start");
  assert.equal(chartPlan({ on: true, machine: "OP-NUC" }, false), "wait"); // never a chart of its own
});

test("the waiting window names the machine when it's known", () => {
  assert.equal(waitingLine({ on: true, machine: "OP-NUC" }), "Waiting for the star chart on OP-NUC…");
  assert.equal(waitingLine({ on: true }), "Waiting for the star chart…");
});

test("watching the port: only a change is news", () => {
  assert.equal(afterCheck(true, true), null);
  assert.equal(afterCheck(false, false), null);
  assert.equal(afterCheck(true, false), "lost");
  assert.equal(afterCheck(false, true), "back");
});
