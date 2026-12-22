// Thin pins for the memory routes: status and top-level keys as they are today. Tidying and
// merging ask the model, so only the refusals that come before it are pinned.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { enterSandbox } from "../helpers/sandbox.ts";
import { pins, startRouteServer } from "../helpers/route-server.ts";

const camp = enterSandbox("routes-memory");
const s = await startRouteServer(camp);

test("the map of memory, why a line is there, the note about you", async () => {
  await pins(s, [
    ["GET", "/api/memory/graph", null, 200, ["edges", "nodes"]],
    ["GET", "/api/memory/why?where=nope&line=x", null, 400, ["error"]],
    ["GET", "/api/memory/why?where=agent:scout&line=x", null, 200, ["history"]],
    ["POST", "/api/memory/about", { text: "I test things." }, 200, ["ok"]],
    ["POST", "/api/memory/about", { text: 5 }, 400, ["error"]],
  ]);
});

test("a line forgotten, and a tidy or merge turned down before the model is asked", async () => {
  await pins(s, [
    ["POST", "/api/memory/forget", { where: "agent:scout", line: "x" }, 200, ["ok"]],
    ["POST", "/api/memory/forget", { where: "nope", line: "x" }, 400, ["error"]],
    // Pins are gone (a note is made a rule instead: rules.routes.ts).
    ["POST", "/api/memory/pin", { where: "agent:scout", line: "x" }, 404, ["error"]],
    ["POST", "/api/memory/tidy", { where: "agent:scout" }, 400, ["error"]],
    ["POST", "/api/memory/tidy", { where: "nope" }, 400, ["error"]],
    ["POST", "/api/memory/merge", { where: "agent:scout", a: "x", b: "y" }, 400, ["error"]],
    ["POST", "/api/memory/proposal", { id: "nope" }, 400, ["error"]],
    ["POST", "/api/memory/shown", { ids: ["nope"] }, 200, ["begun", "ok"]],
    // A path under /api/memory/ it doesn't know goes on to the last 404.
    ["POST", "/api/memory/nothing", {}, 404, ["error"]],
  ]);
});

test("rules: read, a change proposed, made from a note, and several answered at once", async () => {
  await pins(s, [
    ["GET", "/api/rules", null, 200, ["archived", "caps", "max", "rules"]],
    ["POST", "/api/rules/propose", { change: "add", place: "camp", text: "Lead with the answer", why: "It's what gets read" }, 200, ["ok", "proposal"]],
    ["POST", "/api/rules/propose", { change: "explode", place: "camp", text: "x" }, 400, ["error"]],
    ["POST", "/api/rules/propose", { change: "add", place: "nowhere", text: "x" }, 400, ["error"]],
    ["POST", "/api/rules/propose", { change: "retire", rules: ["r_nope"] }, 400, ["error"]],
    ["POST", "/api/rules/from-note", { where: "agent:scout", line: "not there" }, 400, ["error"]],
    ["POST", "/api/rules/settle", { ids: [], action: "approve" }, 400, ["error"]],
    ["POST", "/api/rules/settle", { ids: ["nope"], action: "approve" }, 200, ["results"]],
    // Find duplicates in one place: nothing there to find, so no model is asked; a place that isn't one is a 400.
    ["POST", "/api/rules/find", { where: "agent:scout" }, 200, ["applied", "asking", "calls", "found", "groups", "held", "ids", "paused", "proposed", "skipped", "where"]],
    ["POST", "/api/rules/find", { where: "nope" }, 400, ["error"]],
    ["POST", "/api/rules/find", {}, 400, ["error"]],
    // Never retire on its own: a rule that isn't there is a 400.
    ["POST", "/api/rules/never-retire", { id: "r_nope", on: true }, 400, ["error"]],
  ]);
});

test("a crew member's memory written by hand", async () => {
  await pins(s, [
    ["POST", "/api/agent/memory", { id: "nope" }, 404, ["error"]],
    ["POST", "/api/agent/memory", { id: "scout", text: 5 }, 400, ["error"]],
    ["POST", "/api/agent/memory", { id: "scout", text: "- a note" }, 200, ["ok"]],
  ]);
});

test("today a note about you that isn't text is turned down as too long", async () => {
  const r = await s.post("/api/memory/about", { text: 5 });
  assert.equal(r.json.error, "That's too long for a note about you.");
});

test("a rule's health, by its id or for a whole place", async () => {
  await pins(s, [
    ["GET", "/api/memory/rule-health?place=camp", null, 200, ["place", "rules"]],
    ["GET", "/api/memory/rule-health?place=agent:scout", null, 200, ["place", "rules"]],
    ["GET", "/api/memory/rule-health?id=r_nope", null, 404, ["error"]],
    ["GET", "/api/memory/rule-health?place=nowhere", null, 400, ["error"]],
    ["GET", "/api/memory/rule-health", null, 400, ["error"]],
  ]);
});

test("the note archive: one place's archived notes, and one restored", async () => {
  mkdirSync("camp/agents/scout", { recursive: true });
  writeFileSync("camp/agents/scout/memory.archive.md", "# Archived notes\n\n- 2026-06-01 Old trail map is in the hut\n  archived 2026-11-02: not used in 45 days\n\n- 2026-07-01 The ford floods in spring\n  archived 2026-11-20: not used in 45 days\n");
  await pins(s, [
    ["GET", "/api/memory/archived?where=agent:scout", null, 200, ["lines", "where"]],
    ["GET", "/api/memory/archived?where=nope", null, 400, ["error"]],
    ["POST", "/api/memory/restore", { where: "agent:scout", text: "Not in the archive" }, 400, ["error"]],
    ["POST", "/api/memory/restore", { where: "nope", text: "x" }, 400, ["error"]],
  ]);
  const page = await s.get("/api/memory/archived?where=agent:scout");
  assert.deepEqual(page.json.lines, [
    { text: "The ford floods in spring", date: "2026-07-01", archived: "2026-11-20", why: "not used in 45 days" },
    { text: "Old trail map is in the hut", date: "2026-06-01", archived: "2026-11-02", why: "not used in 45 days" },
  ]);
  const r = await s.post("/api/memory/restore", { where: "agent:scout", text: "Old trail map is in the hut" });
  assert.deepEqual([r.status, r.json], [200, { ok: true, restored: "Old trail map is in the hut" }]);
  assert.deepEqual((await s.get("/api/memory/archived?where=agent:scout")).json.lines.map((l: any) => l.text), ["The ford floods in spring"]);
  const refused = await s.post("/api/memory/restore", { where: "agent:scout", text: "Old trail map is in the hut" });
  assert.match(refused.json.error, /isn't in this place's archive/);
});

test("inline note edit, recall misses, and local-only index/vector rebuilds", async () => {
  await s.post("/api/agent/memory", { id: "scout", text: "- 2026-05-01 Check primary sources" });
  const edited = await s.post("/api/memory/edit", { where: "agent:scout", line: "Check primary sources", text: "Verify primary sources first" });
  assert.deepEqual([edited.status, edited.json], [200, { ok: true, text: "Verify primary sources first" }]);
  await pins(s, [
    ["POST", "/api/memory/edit", { where: "agent:scout", line: "Check primary sources", text: "nope" }, 400, ["error"]],
    ["POST", "/api/memory/edit", { where: "nope", line: "x", text: "y" }, 400, ["error"]],
  ]);

  // Recall misses: empty first, then newest first once logged; refused remotely (localOnly).
  const emptyMisses = await s.get("/api/memory/misses");
  assert.deepEqual([emptyMisses.status, emptyMisses.json], [200, { total: 0, misses: [] }]);
  writeFileSync("camp/recall-misses.jsonl", [
    JSON.stringify({ time: "2026-12-01T10:00:00Z", who: "scout", query: "older query", terms: ["older", "query"], where: ["memory"], project: "general" }),
    JSON.stringify({ time: "2026-12-02T11:00:00Z", who: "artificer", query: "newer query", terms: ["newer", "query"], where: ["sessions", "memory"], project: "general" }),
  ].join("\n") + "\n");
  const gotMisses = await s.get("/api/memory/misses?limit=1");
  assert.equal(gotMisses.status, 200);
  assert.equal(gotMisses.json.total, 2);
  assert.equal(gotMisses.json.misses.length, 1);
  assert.equal(gotMisses.json.misses[0].query, "newer query");

  // Rebuild index works locally; rebuild vectors refuses cleanly when semantic recall is switched off.
  const idx = await s.post("/api/memory/rebuild-index", {});
  assert.equal(idx.status, 200);
  assert.equal(idx.json.ok, true);
  assert.equal(typeof idx.json.docs, "number");

  await s.post("/api/memory/meaning", { on: false });
  const vecOff = await s.post("/api/memory/rebuild-vectors", {});
  assert.equal(vecOff.status, 400);
  assert.match(vecOff.json.error, /switched off/);

  // Remote requests (x-forwarded-for) are refused with 403 on all three local-only routes.
  const relay = { "x-forwarded-for": "203.0.113.9" };
  for (const [method, path] of [["GET", "/api/memory/misses"], ["POST", "/api/memory/rebuild-index"], ["POST", "/api/memory/rebuild-vectors"]] as const) {
    const r = await s.send(method, path, { headers: relay, ...(method === "POST" ? { body: "{}" } : {}) });
    assert.equal(r.status, 403, `${method} ${path} should be localOnly`);
  }
});
