// Thin pins for the repos and the terminal: status and top-level keys as they are today. Every
// repo action here names a folder that isn't linked, so it's turned down before git or gh runs;
// no terminal is opened, so the terminal's actions are for one that's gone.
import { test } from "node:test";
import assert from "node:assert/strict";
import { enterSandbox } from "../helpers/sandbox.ts";
import { pins, startRouteServer } from "../helpers/route-server.ts";

const camp = enterSandbox("routes-repos");
const s = await startRouteServer(camp);

test("the repos, and each repo action for a folder that isn't linked", async () => {
  const notLinked = { link: "nope", path: "nope", name: "x" };
  await pins(s, [
    ["GET", "/api/repos", null, 200, ["repos", "unread"]],
    ["POST", "/api/repo/branch", notLinked, 400, ["error"]],
    ["POST", "/api/repo/commit", notLinked, 400, ["error"]],
    ["POST", "/api/repo/feedback", notLinked, 400, ["error"]],
    ["POST", "/api/repo/push", notLinked, 400, ["error"]],
    ["POST", "/api/repo/remove", notLinked, 400, ["error"]],
  ]);
});

test("the terminal's quick actions, and a terminal that has closed", async () => {
  await pins(s, [
    ["POST", "/api/term/actions", { actions: "x" }, 400, ["error"]],
    ["POST", "/api/term/actions", { actions: [] }, 200, ["ok", "termActions"]],
    ["POST", "/api/term/lock", { id: "nope" }, 404, ["error"]],
    ["GET", "/api/term/x", null, 404, ["error"]],
  ]);
});

test("today resizing or closing a terminal that isn't there answers 404 with { ok: true }", async () => {
  for (const [path, body] of [["/api/term/resize", { id: "nope", cols: 80, rows: 24 }], ["/api/term/close", { id: "nope" }]] as const) {
    const r = await s.post(path, body);
    assert.deepEqual([r.status, r.json], [404, { ok: true }], path);
  }
});
