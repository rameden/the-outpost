import assert from "node:assert/strict";
import { test } from "node:test";
import { LOCAL } from "./remote.ts";
import { HERE, keeperText, partitionOf, readKeeper, sideOf } from "./sessions.ts";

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
  const other = sideOf(true, { on: true, machine: "studio" });
  // In remote mode the first time: that machine loses nothing, and this one gets a new session.
  assert.equal(partitionOf(nuc, nuc), undefined);
  assert.equal(partitionOf(HERE, nuc), "persist:here");
  // On this machine's own chart the first time: the other way round.
  assert.equal(partitionOf(HERE, HERE), undefined);
  assert.match(partitionOf(nuc, HERE)!, /^persist:afar-[0-9a-f]{12}$/);
  assert.equal(partitionOf("afar", HERE), "persist:afar");
  // No two sides share one, and a side has the same one every time.
  for (const keeper of [HERE, nuc, other, "afar"]) {
    assert.equal(new Set([HERE, nuc, other, "afar"].map((s) => partitionOf(s, keeper))).size, 4, keeper);
  }
  assert.equal(partitionOf(sideOf(true, NUC), HERE), partitionOf(nuc, HERE));
});

test("a machine named here or afar is still another machine", () => {
  for (const machine of ["here", "afar"]) {
    const side = sideOf(true, { on: true, machine });
    assert.match(partitionOf(side, HERE)!, /^persist:afar-/, machine);
    assert.notEqual(partitionOf(side, HERE), partitionOf("afar", HERE), machine);
  }
});

test("sessions.json reads back as written; missing, broken or odd, it says nothing", () => {
  for (const side of [HERE, "afar", "afar:op-nuc", "afar:日本 \"x\""]) assert.equal(readKeeper(keeperText(side)), side);
  for (const text of ["", "{", "null", "[]", "42", "{}", `{ "default": 7 }`, `{ "default": "mars" }`]) assert.equal(readKeeper(text), null, text);
});
