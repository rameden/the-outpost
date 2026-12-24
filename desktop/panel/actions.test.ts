import { test } from "node:test";
import assert from "node:assert/strict";
import { actionFrom, appUnits, askingFor, checkoutRefusal, cutWarning, doingLine, goingAsk, pullRefusal, refreshedLine, systemctlArgs } from "./actions.ts";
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
  assert.equal(doingLine("refresh"), "Checking main…");
});

test("refreshedLine: what Refresh found on main just now, and it never asks first, even on the kiosk", () => {
  const code = s.code!;
  assert.equal(actionFrom("refresh", s.units), "refresh");
  assert.deepEqual(refreshedLine({ ...code, behind: 0 }), { ok: true, text: `Up to date with ${code.upstream}.` });
  assert.deepEqual(refreshedLine({ ...code, behind: 1 }), { ok: true, text: `1 new commit on ${code.upstream}.` });
  assert.deepEqual(refreshedLine({ ...code, behind: 3 }), { ok: true, text: `3 new commits on ${code.upstream}.` });
  assert.deepEqual(refreshedLine({ ...code, error: "Could not resolve host: github.com" }), { ok: false, text: `Couldn't fetch ${code.upstream}: Could not resolve host: github.com` });
  assert.deepEqual(refreshedLine(null), { ok: false, text: "The checkout can't be read." });
  assert.equal(askingFor("refresh", s, true), null);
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

test("askingFor: from the indicator, only when runs would be cut off", () => {
  const idle = { ...s, outposts: s.outposts.map((o) => ({ ...o, runs: [] })) };
  assert.equal(askingFor("stop", idle, false), null);
  assert.equal(askingFor("checkout", idle, false), null);
  assert.equal(askingFor("unit:stop:app.outpostmae.chart.service", s, false), null);
  const q = askingFor("restart", s, false)!;
  assert.equal(q.action, "restart");
  assert.equal(q.go, "Restart Outpost");
  assert.match(q.message, /A run is going in Meltwater/);
});

test("askingFor: on the kiosk's screen, everything that stops something or changes the code", () => {
  const idle = { ...s, outposts: s.outposts.map((o) => ({ ...o, runs: [] })) };
  assert.equal(askingFor("stop", idle, true)?.message, "Stop Outpost?");
  assert.equal(askingFor("restart", idle, true)?.go, "Restart Outpost");
  assert.match(askingFor("pull-restart", idle, true)!.detail, /Pulls 2 commits into main/);
  assert.match(askingFor("checkout", { ...idle, code: { ...s.code!, branch: "off-world" } }, true)!.detail, /from off-world to main/);
  assert.equal(askingFor("unit:stop:app.outpostmae.watch.service", idle, true)?.go, "Stop watch");
  assert.match(askingFor("unit:restart:app.outpostmae.chart.service", s, true)!.message, /A run is going/); // the chart's job holds the outposts
  for (const a of ["start", "pull", "unit:start:app.outpostmae.watch.service", "open-chart", "confirm", "cancel"] as const) assert.equal(askingFor(a, s, true), null, a);
  assert.equal(actionFrom("confirm", s.units), "confirm");
  assert.equal(actionFrom("cancel", s.units), "cancel");
});

test("an update that didn't finish is said on a refresh, and can be pulled again whatever else is wrong", () => {
  const code = { ...s.code!, behind: 0, unfinished: "The last update didn't finish: npm install failed. Update again to finish it, before Outpost restarts." };
  assert.deepEqual(refreshedLine(code), { ok: false, text: code.unfinished });
  assert.equal(pullRefusal({ ...code, blocked: "main has commits of its own" }), null);
  assert.equal(pullRefusal({ ...code, unfinished: undefined, blocked: "main has commits of its own" }), "main has commits of its own");
  assert.match(askingFor("pull-restart", { ...s, code, outposts: [] }, true)?.detail ?? "", /^Finishes the last update/);
});

test("a pull waits for an update that's still under way", () => {
  assert.equal(pullRefusal({ ...s.code!, unfinished: "An update is under way.", underway: true }), "An update is under way.");
  assert.equal(checkoutRefusal({ ...s.code!, branch: "feature", unfinished: "An update is under way.", underway: true }), "An update is under way.");
});

test("a question about work that's going names all of it, and only that one carries the go-ahead", () => {
  const all = [{ name: "Mae", running: 1, queued: 0 }, { name: "Work", running: 0, queued: 2 }, { name: "Lab", running: 0, queued: 0, unsure: true as const }];
  const says = "A run is going in Mae. 2 requests are waiting in Work. What's going in Lab can't be told";
  for (const [a, go, why] of [["pull", "Pull anyway", /^An update changes/], ["pull-restart", "Pull and restart", /cuts off any run/], ["checkout", "Check out anyway", /^Checking out main changes/]] as const) {
    const q = goingAsk(a, all);
    assert.deepEqual([q.action, q.message, q.go, q.anyway], [a, says, go, true]);
    assert.match(q.detail, why);
  }
  const code = { ...s.code!, branch: "off-world" };
  for (const kiosk of [false, true]) {
    assert.equal(askingFor("pull", s, kiosk, all), null, "a pull asks nothing until it's refused");
    assert.deepEqual(askingFor("pull-restart", s, kiosk, all), goingAsk("pull-restart", all));
    assert.deepEqual(askingFor("checkout", { ...s, code }, kiosk, all), goingAsk("checkout", all));
  }
  // With nothing found going, only the kiosk asks, and its yes is no go-ahead.
  for (const a of ["pull-restart", "checkout"] as const) {
    assert.equal(askingFor(a, { ...s, code }, false), null);
    assert.equal(askingFor(a, { ...s, code }, true)!.anyway, undefined);
  }
});
