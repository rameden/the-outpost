import { test } from "node:test";
import assert from "node:assert/strict";
import { actionFrom, appUnits, checkoutRefusal, cutWarning, doingLine, pullRefusal, systemctlArgs } from "./actions.ts";
import { demoState } from "./demo.ts";

const s = demoState();

test("actionFrom: only the actions it knows, and verbs only on this machine's jobs", () => {
  assert.equal(actionFrom("pull", s.units), "pull");
  assert.equal(actionFrom("unit:restart:app.outpostmae.watch.service", s.units), "unit:restart:app.outpostmae.watch.service");
  assert.equal(actionFrom("unit:restart:ssh.service", s.units), null);
  assert.equal(actionFrom("unit:kill:app.outpostmae.chart.service", s.units), null);
  assert.equal(actionFrom("rm -rf", s.units), null);
  assert.equal(actionFrom(42, s.units), null);
});

test("appUnits: Outpost is every job the panel shows", () => {
  assert.deepEqual(appUnits(s.units).map((u) => u.role), ["chart", "watch"]);
  assert.deepEqual(systemctlArgs("stop", ["a.service"]), ["--user", "stop", "a.service"]);
});

test("doingLine", () => {
  assert.equal(doingLine("pull-restart"), "Pulling…");
  assert.equal(doingLine("unit:stop:app.outpostmae.watch.service"), "Stopping watch…");
  assert.equal(doingLine("open-chart"), "");
});

test("checkoutRefusal and pullRefusal", () => {
  const code = s.code!;
  assert.equal(checkoutRefusal(code), "Already on main.");
  assert.equal(checkoutRefusal({ ...code, branch: "fix-it" }), null);
  assert.equal(checkoutRefusal(null), "The checkout can't be read.");
  assert.equal(pullRefusal(code), null);
  assert.equal(pullRefusal({ ...code, branch: "fix-it" }), "On fix-it: check out main first.");
  assert.equal(pullRefusal({ ...code, blocked: "Sort that out" }), "Sort that out");
});

test("cutWarning: asked only while runs are going", () => {
  assert.equal(cutWarning("stop", s.outposts.map((o) => ({ ...o, runs: [] }))), null);
  const w = cutWarning("restart", s.outposts)!;
  assert.equal(w.message, "A run is going in Meltwater");
  assert.match(w.detail, /^Restarting Outpost cuts it off\./);
  const two = s.outposts.map((o) => ({ ...o, runs: ["a"] }));
  assert.equal(cutWarning("stop", two)!.message, "3 runs are going in Meltwater, Mainframe and Drift");
});
