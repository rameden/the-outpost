import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { chartId } from "../src/services/outposts/hub.service.ts";
import { LOCAL, readRemote } from "./remote.ts";
import { chartIdIn, chartIdOf, HERE, keeperText, ownPartition, partitionFolder, readKeeper, settle, sideOf, whoseChart } from "./sessions.ts";

const NUC = { on: true, machine: "OP-NUC", tunnel: "op-nuc-pages" };

test("a side is this machine, or another one by its name, else by the tunnel's alias", () => {
  assert.equal(sideOf(false, LOCAL), HERE);
  assert.equal(sideOf(false, NUC), HERE); // turned on with this machine's chart open: still this machine's until the next start
  assert.equal(sideOf(true, NUC), "afar:op-nuc");
  assert.equal(sideOf(true, { ...NUC, on: false }), "afar:op-nuc"); // turned off with its chart open: still that machine's
  assert.equal(sideOf(true, { on: true, machine: "op-nuc", tunnel: "op-nuc-away" }), "afar:op-nuc"); // another way to the same machine
  assert.equal(sideOf(true, { on: true, tunnel: "op-nuc-pages" }), "afar:op-nuc-pages");
  assert.equal(sideOf(true, { on: true }), "afar");
});

test("the side that was open first keeps the default session; every other has one of its own, kept on disk", () => {
  const nuc = sideOf(true, NUC);
  const sides = [HERE, nuc, sideOf(true, { on: true, machine: "studio" }), "afar"];
  assert.equal(ownPartition(HERE), "persist:here");
  assert.match(ownPartition(nuc), /^persist:afar-[0-9a-f]{12}$/);
  assert.equal(ownPartition("afar"), "persist:afar");
  assert.deepEqual(partitionFolder(ownPartition(HERE)), ["Partitions", "here"]);
  // No two sides share one, whichever kept the default, and a side has the same one every time.
  for (const keeper of sides) {
    const given = () => sides.map((s) => settle(s, { text: keeperText(keeper) }, false));
    assert.equal(new Set(given().map((g) => g.partition)).size, sides.length, keeper);
    assert.equal(settle(keeper, { text: keeperText(keeper) }, false).partition, undefined);
    assert.ok(given().every((g) => !g.keep && !g.unsaid));
    assert.deepEqual(given(), given());
  }
});

test("the first time, the side that's open is to keep the default session", () => {
  assert.deepEqual(settle(HERE, "missing", false), { partition: undefined, keep: true, unsaid: false });
  // The file gone from where there was one: a side with a session of its own wasn't the one that kept the default.
  assert.deepEqual(settle(HERE, "missing", true), { partition: "persist:here", keep: false, unsaid: false });
});

test("a sessions.json that can't be read, or doesn't say, gives nobody the default session and is left alone", () => {
  for (const file of ["unreadable", { text: "" }, { text: "{" }, { text: `{ "default": "mars" }` }] as const) {
    for (const hasOwn of [true, false]) {
      assert.deepEqual(settle(HERE, file, hasOwn), { partition: "persist:here", keep: false, unsaid: true }, JSON.stringify(file));
    }
  }
});

test("a machine named here or afar is still another machine, and so are two whose long names start alike", () => {
  for (const machine of ["here", "afar"]) {
    const own = ownPartition(sideOf(true, { on: true, machine }));
    assert.match(own, /^persist:afar-/, machine);
    assert.notEqual(own, ownPartition("afar"), machine);
  }
  const [one, two] = ["1", "2"].map((n) => ownPartition(sideOf(true, readRemote(JSON.stringify({ remote: true, machine: "x".repeat(60) + n })))));
  assert.notEqual(one, two);
});

test("whose chart answered: told by the id its page carries, the one its own server gives it", () => {
  const key = "a".repeat(48), mine = chartIdOf(key);
  assert.equal(mine, chartId(key));
  // The page as the chart serves it, from the file it's made from.
  const page = readFileSync(new URL("../ui/hub.html", import.meta.url), "utf8");
  assert.equal(chartIdIn(page), null); // not filled in: it says nothing
  const served = page.replaceAll("__CHART_ID__", mine);
  assert.equal(chartIdIn(served), mine);
  assert.equal(whoseChart(served, mine), "ours");
  assert.equal(whoseChart(served, chartIdOf("b".repeat(48))), "theirs");
  assert.equal(whoseChart(served, null), "theirs");       // this checkout has never had a chart
  assert.equal(whoseChart(served, undefined), "unknown"); // its key is there and can't be read
  for (const other of ["", "The page isn't built.", page]) assert.equal(whoseChart(other, mine), "unknown");
});

test("sessions.json reads back as written; missing, broken or odd, it says nothing", () => {
  for (const side of [HERE, "afar", "afar:op-nuc", "afar:日本 \"x\""]) assert.equal(readKeeper(keeperText(side)), side);
  for (const text of ["", "{", "null", "[]", "42", "{}", `{ "default": 7 }`, `{ "default": "mars" }`]) assert.equal(readKeeper(text), null, text);
});
