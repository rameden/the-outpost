// Thin pins for the crew and their jobs: status and top-level keys as they are today. A job is
// saved, switched off and deleted, never run (running one starts a run, so it isn't pinned).
import { test } from "node:test";
import { enterSandbox } from "../helpers/sandbox.ts";
import { pins, startRouteServer } from "../helpers/route-server.ts";

const camp = enterSandbox("routes-crew");
const s = await startRouteServer(camp);

test("a crew member: their page, a session and an output that aren't there", async () => {
  await pins(s, [
    ["GET", "/api/agent?id=nope", null, 404, ["error"]],
    ["GET", "/api/agent?id=scout", null, 200, ["aliases", "badges", "defaultEffort", "defaultModel", "effort", "emoji", "handles", "id", "memory", "model", "name", "notFor", "outputs", "overridden", "personality", "role", "runs", "sessions", "skills", "stats", "tools", "xp"]],
    ["GET", "/api/agent/session?id=scout&file=nope", null, 404, ["error"]],
    ["GET", "/api/agent/session?id=nope&file=nope", null, 404, ["error"]],
    ["GET", "/api/agent/output?id=nope", null, 404, ["error"]],
    ["GET", "/api/agent/output?id=scout&path=nope", null, 404, ["error"]],
  ]);
});

test("a crew member's settings, and the crew added to or taken from", async () => {
  await pins(s, [
    ["POST", "/api/agents", { id: "nope" }, 404, ["error"]],
    ["POST", "/api/agents", { id: "scout", reset: true }, 200, ["ok"]],
    ["POST", "/api/agents", { id: "quartermaster", helpers: true }, 400, ["error"]],
    ["POST", "/api/agents", { id: "scout", helpers: false }, 200, ["ok"]],
    ["POST", "/api/agents", { id: "scout", maxTurns: 0 }, 400, ["error"]],
    ["POST", "/api/agents", { id: "scout", model: "auto:balanced" }, 200, ["ok"]],
    ["POST", "/api/agents", { id: "scout", model: "no-such-model" }, 400, ["error"]],
    ["POST", "/api/crew", { action: "nope" }, 400, ["error"]],
    ["POST", "/api/crew", { action: "remove", id: "scout" }, 404, ["error"]],
    ["POST", "/api/crew", { action: "add", member: {} }, 400, ["error"]],
    // Changing one that isn't there is a 400 here, where removing one is a 404.
    ["POST", "/api/crew", { action: "update", id: "nope", member: {} }, 400, ["error"]],
  ]);
});

test("where crew badges show, and a crew member's seen", async () => {
  await pins(s, [
    ["POST", "/api/crew-badges", { shown: "loud" }, 400, ["error"]],
    ["POST", "/api/crew-badges", { shown: "quiet" }, 200, ["ok", "shown"]],
    ["POST", "/api/crew-badges", { shown: "on" }, 200, ["ok", "shown"]],
    ["POST", "/api/crew-badges/seen", { id: "nope" }, 404, ["error"]],
    ["POST", "/api/crew-badges/seen", { id: "scout" }, 200, ["changed", "ok"]],
  ]);
});

test("a question or a plan that's no longer waiting", async () => {
  await pins(s, [
    ["POST", "/api/answer", { id: "nope" }, 404, ["error"]],
    ["POST", "/api/plans/aside", { ask: "nope" }, 404, ["error"]],
  ]);
});

test("a job saved by hand, switched off and deleted", async () => {
  await pins(s, [
    ["POST", "/api/jobs", { action: "save", job: {} }, 400, ["error"]],
    ["POST", "/api/jobs", { name: "nope", action: "enable" }, 404, ["error"]],
    // New Year's Day at nine: it won't come round while the test runs.
    ["POST", "/api/jobs", { action: "save", job: { name: "route-pin", schedule: "0 9 1 1 *", task: "Say hello." } }, 200, ["ok"]],
    ["POST", "/api/jobs", { name: "route-pin", action: "disable" }, 200, ["ok"]],
    ["POST", "/api/jobs", { name: "route-pin", action: "bogus" }, 400, ["error"]],
    ["POST", "/api/jobs", { name: "route-pin", action: "delete" }, 200, ["ok"]],
  ]);
});
