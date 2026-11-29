// Thin pins for the skills routes: status and top-level keys as they are today. The camp has no
// skills of its own, so most of these are the refusals for one that isn't there.
import { test } from "node:test";
import assert from "node:assert/strict";
import { enterSandbox } from "../helpers/sandbox.ts";
import { pins, startRouteServer } from "../helpers/route-server.ts";

const camp = enterSandbox("routes-skills");
const s = await startRouteServer(camp);

test("a skill that isn't there, by every route that takes one", async () => {
  await pins(s, [
    ["POST", "/api/skills/always", { owner: "scout", name: "nope", agents: [] }, 400, ["error"]],
    ["POST", "/api/skills/pin", { owner: "scout", name: "nope" }, 404, ["error"]],
    ["POST", "/api/skills/remove", { owner: "scout", name: "nope" }, 404, ["error"]],
    ["POST", "/api/skills/restore", { owner: "scout", name: "nope" }, 400, ["error"]],
    ["POST", "/api/skills/save", { owner: "scout", name: "nope", path: "SKILL.md", text: "x" }, 400, ["error"]],
    ["GET", "/api/skills/files?owner=scout&name=nope", null, 400, ["error"]],
    ["GET", "/api/skills/files?owner=scout&name=nope&path=SKILL.md", null, 400, ["error"]],
  ]);
});

test("today /api/skills answers 404 with { ok: false } for an action it doesn't know, as for a skill that isn't there", async () => {
  await pins(s, [
    ["POST", "/api/skills", { action: "nope" }, 404, ["ok"]],
    ["POST", "/api/skills", { owner: "scout", name: "nope", action: "approve" }, 404, ["ok"]],
  ]);
  assert.deepEqual((await s.post("/api/skills", { action: "nope" })).json, { ok: false });
});

test("the curator's pass, and a .skill file looked at and installed", async () => {
  await pins(s, [
    ["POST", "/api/skills/curate", {}, 200, ["ok", "pass"]],
    ["POST", "/api/skills/inspect", {}, 400, ["error"]],
    ["POST", "/api/skills/inspect", { name: "x.skill", data: Buffer.from("not a zip").toString("base64") }, 400, ["error"]],
    ["POST", "/api/skills/install", { id: "nope" }, 400, ["error"]],
  ]);
});
