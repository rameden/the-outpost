import { test } from "node:test";
import assert from "node:assert/strict";
import { CHART_KEY_FILE, chartKeyIn, chartLinkIn, quitWarning, stopsIn } from "./quitting.ts";

test("chartKeyIn: the chart's key as its file holds it, and nothing that isn't one", () => {
  const key = "0123456789abcdef".repeat(3);
  assert.equal(chartKeyIn(`${key}\n`), key);
  assert.equal(chartKeyIn(key), key);
  assert.equal(chartKeyIn(key.slice(1)), null);
  assert.equal(chartKeyIn(`${key}0`), null);
  assert.equal(chartKeyIn(key.toUpperCase()), null);
  assert.equal(chartKeyIn(`${key}\nx-other: header`), null); // (it goes into a request's header)
  assert.equal(chartKeyIn(""), null);
  assert.deepEqual([...CHART_KEY_FILE], ["camp", ".chart-key"]);
});

test("chartLinkIn: the sign-in link the chart answered with, only when it's for the chart on this machine", () => {
  const code = "0123456789abcdef0123456789abcdef";
  assert.equal(chartLinkIn({ link: `http://localhost:4700/#k=${code}`, minutes: 10 }, 4700), `http://localhost:4700/#k=${code}`);
  assert.equal(chartLinkIn({ link: `http://localhost:4701/#k=${code}` }, 4700), null);
  assert.equal(chartLinkIn({ link: `http://nuc.local:4700/#k=${code}` }, 4700), null);
  assert.equal(chartLinkIn({ link: `http://localhost:4700/#k=${code}&x=1` }, 4700), null);
  assert.equal(chartLinkIn({ link: `http://localhost:4700/elsewhere#k=${code}` }, 4700), null);
  assert.equal(chartLinkIn({ link: "http://localhost:4700/" }, 4700), null);
  assert.equal(chartLinkIn({ error: "Sign in" }, 4700), null);
  assert.equal(chartLinkIn(null, 4700), null);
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
