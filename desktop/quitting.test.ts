import { test } from "node:test";
import assert from "node:assert/strict";
import { hubTokenIn, quitWarning, stopsIn } from "./quitting.ts";

test("hubTokenIn: the token the chart's page carries, and none from any other page", () => {
  assert.equal(hubTokenIn(`<head><meta charset="utf-8">\n<meta name="hub-token" content="a1B2-c3_d4"></head>`), "a1B2-c3_d4");
  assert.equal(hubTokenIn(`<meta name="hub-token" content="__HUB_TOKEN__">`), "__HUB_TOKEN__"); // unfilled: the chart turns it away, and the app quits without asking
  assert.equal(hubTokenIn(`<meta name="hub-token" content="">`), null);
  assert.equal(hubTokenIn(`<meta name="outpost" content="Mae">`), null);
  assert.equal(hubTokenIn(""), null);
});

test("stopsIn: what the chart answered, without what isn't an outpost and its runs", () => {
  assert.deepEqual(stopsIn({ stops: [{ name: "Mae", runs: 2 }, { name: "Work", runs: 0 }] }), [{ name: "Mae", runs: 2 }, { name: "Work", runs: 0 }]);
  assert.deepEqual(stopsIn({ stops: [{ name: "Mae", runs: "2" }, null, { name: 4, runs: 1 }, { name: "Work", runs: -1 }, { name: "Lab", runs: 1.5 }] }), []);
  assert.deepEqual(stopsIn({ error: "no" }), []);
  assert.deepEqual(stopsIn(null), []);
});

test("quitWarning: nothing to ask when no run is going, and the outposts named when one is", () => {
  assert.equal(quitWarning([]), null);
  assert.equal(quitWarning([{ name: "Mae", runs: 0 }, { name: "Work", runs: 0 }]), null);
  const one = quitWarning([{ name: "Mae", runs: 1 }, { name: "Work", runs: 0 }]);
  assert.equal(one?.message, "A run is going in Mae");
  assert.match(one?.detail ?? "", /cuts it off\. It stays on record.*Resume picks it up/);
  const some = quitWarning([{ name: "Mae", runs: 2 }, { name: "Work", runs: 1 }]);
  assert.equal(some?.message, "3 runs are going in Mae and Work");
  assert.match(some?.detail ?? "", /cuts them off\. They stay on record.*Resume picks each up/);
  assert.equal(quitWarning([{ name: "Mae", runs: 1 }, { name: "Work", runs: 1 }, { name: "Lab", runs: 1 }])?.message, "3 runs are going in Mae, Work and Lab");
  assert.match(quitWarning([{ name: "Mae", runs: 1 }], "Restarting")?.detail ?? "", /^Restarting stops the outposts/);
});
