// Thin pins for the settings routes: for each, a request with the key and a small body, and the
// status and top-level keys it answers today (a 400 too, where the handler checks what it's sent).
// They hold what the routes answer while src/server.ts's chain becomes a table; they say nothing
// about whether the answer is right. Every setting is the sandbox camp's own.
import { test } from "node:test";
import { enterSandbox } from "../helpers/sandbox.ts";
import { pins, startRouteServer } from "../helpers/route-server.ts";

const camp = enterSandbox("routes-settings");
const s = await startRouteServer(camp);

test("the crew's limits: budget, how many at once, the checks on a quest", async () => {
  await pins(s, [
    ["POST", "/api/budget", { usd: 2 }, 200, ["budgetUsd", "ok"]],
    ["POST", "/api/budget", { usd: -1 }, 400, ["error"]],
    ["POST", "/api/budget", { usd: null }, 200, ["budgetUsd", "ok"]],
    ["POST", "/api/parallel", { parallel: 2 }, 200, ["ok", "parallel"]],
    ["POST", "/api/parallel", { parallel: 0 }, 400, ["error"]],
    ["POST", "/api/quests-at-once", { n: 2 }, 200, ["ok", "questsAtOnce"]],
    ["POST", "/api/quests-at-once", { n: 0 }, 400, ["error"]],
    ["POST", "/api/quest-checks", { fixAttempts: 1, review: true }, 200, ["fixAttempts", "ok", "reviewChanges", "reviewOtherProvider", "reviewProviders"]],
    ["POST", "/api/quest-checks", { fixAttempts: -1 }, 400, ["error"]],
    ["POST", "/api/quest-checks", { reviewer: { id: "nobody", on: true } }, 400, ["error"]],
    ["POST", "/api/quest-checks", {}, 200, ["fixAttempts", "ok", "reviewChanges", "reviewOtherProvider", "reviewProviders"]],
  ]);
});

test("the switches: phone (off, or a topic it turns down), PR watch off, plain approvals, titles, learning, memory care", async () => {
  await pins(s, [
    ["POST", "/api/phone", { topic: "" }, 200, ["ok", "on"]],
    ["POST", "/api/phone", { topic: "short" }, 400, ["error"]],
    ["POST", "/api/phone", { topic: "a".repeat(20), server: "ftp://x" }, 400, ["error"]],
    ["POST", "/api/pr-watch", { on: false }, 200, ["ok", "prWatch"]],
    ["POST", "/api/plain-approvals", { on: false }, 200, ["ok", "on"]],
    ["POST", "/api/auto-titles", { on: false }, 200, ["autoTitles", "ok"]],
    ["POST", "/api/learning", { review: false }, 200, ["learning", "ok"]],
    ["POST", "/api/learning", {}, 200, ["learning", "ok"]],
    ["POST", "/api/memory/care", { tidy: false, suggest: false }, 200, ["memoryCare", "ok"]],
    ["POST", "/api/jira/write", { on: false }, 200, ["doneStatus", "moments", "on", "prStatus", "reviewStatus", "startStatus"]],
  ]);
});

test("the outpost's name and description", async () => {
  await pins(s, [
    ["POST", "/api/outpost/name", { name: "Test Post" }, 200, ["name", "ok"]],
    ["POST", "/api/outpost/name", { name: "" }, 400, ["error"]],
    ["POST", "/api/outpost/description", { description: "For the tests." }, 200, ["description", "ok"]],
  ]);
});

test("the runtime, the plan's limits, the models and the routing", async () => {
  await pins(s, [
    ["POST", "/api/runtime", { runtime: "x" }, 400, ["error"]],
    // CAMP_RUNTIME is set for this server, so it won't be changed from the page.
    ["POST", "/api/runtime", { runtime: "api" }, 409, ["error"]],
    // On the API there are no plan limits to refresh (under claude-code it would ask claude: not here).
    ["POST", "/api/limits/refresh", {}, 400, ["error"]],
    ["POST", "/api/limits/resume", {}, 200, ["ok"]],
    ["GET", "/api/models", null, 200, ["live", "models"]],
    ["GET", "/api/routing", null, 200, ["arms", "matchedTasks", "policy"]],
  ]);
});
