// The reports routes, where one does more than hand a file back: what a ticket's Start step is told.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { appendFileSync } from "node:fs";
import type http from "node:http";
import { enterSandbox } from "../../tests/helpers/sandbox.ts";

enterSandbox("reports-routes");
const { reportsRoutes } = await import("./reports.routes.ts");
const { MIN_QUESTS } = await import("../services/run/forecast.service.ts");
const { rl } = await import("../tools/tools.tool.ts");
after(() => rl.close());

// The route's handler, called as the router calls it; what it answered.
async function get(address: string): Promise<{ status: number; json: any }> {
  const url = new URL(address, "http://camp");
  const route = reportsRoutes.find((r) => r.method === "GET" && r.path === url.pathname);
  assert.ok(route?.handler, `no GET ${url.pathname}`);
  const got = { status: 0, json: undefined as any };
  const res = { writeHead: (status: number) => { got.status = status; return res; }, end: (text: string) => { got.json = JSON.parse(text); } } as unknown as http.ServerResponse;
  await route.handler({ res, url } as never);
  return got;
}

const T0 = Date.parse("2026-11-01T09:00:00.000Z");
let hour = 0;
const usage = { input: 1, output: 1, cacheRead: 0, cacheWrite: 0 };
const quest = (more: Record<string, unknown> = {}) => JSON.stringify({
  time: new Date(T0 + hour++ * 3_600_000).toISOString(), kind: "quest", character: "Artificer", task: "t", result: "r",
  status: "done", model: "claude-opus-5-5", turns: 1, seconds: 120, usage, costUsd: 0.5, ...more,
}) + "\n";
const add = (n: number, more: Record<string, unknown> = {}) => appendFileSync("camp/quest-log.jsonl", Array.from({ length: n }, () => quest(more)).join(""));

test("GET /api/forecast: the Engineer's usual quest from the log, and nothing for anyone else or for too little history", async () => {
  assert.deepEqual(await get("/api/forecast?who=artificer"), { status: 200, json: { who: "artificer", estimate: null } }, "no log yet");
  add(MIN_QUESTS - 1);
  assert.equal((await get("/api/forecast?who=artificer")).json.estimate, null, "one short of enough");
  add(1);
  const two = { mid: 120, low: 120, high: 120 };
  assert.deepEqual(await get("/api/forecast?who=artificer"), { status: 200, json: { who: "artificer", estimate: { seconds: two, quests: MIN_QUESTS, from: "all" } } }, "a time, and no cost");
  assert.deepEqual((await get("/api/forecast?who=artificer&project=alpha")).json.estimate, { seconds: two, quests: MIN_QUESTS, from: "all" }, "a project with too few goes by all of theirs");
  add(MIN_QUESTS, { project: "alpha", seconds: 300 });
  assert.deepEqual((await get("/api/forecast?who=artificer&project=alpha")).json.estimate, { seconds: { mid: 300, low: 300, high: 300 }, quests: MIN_QUESTS, from: "project" }, "that project's own first");

  assert.deepEqual((await get("/api/forecast?who=artificer&project=general")).json.estimate, { seconds: two, quests: MIN_QUESTS, from: "all" }, "work filed under no project is said to be all of theirs");

  add(MIN_QUESTS, { character: "Scout" });
  assert.deepEqual(await get("/api/forecast?who=scout"), { status: 200, json: { who: "scout", estimate: null } }, "the Scout has history, and no time is shown for them");
  assert.equal((await get("/api/forecast?who=quartermaster")).json.estimate, null);
  assert.deepEqual(await get("/api/forecast"), { status: 200, json: { who: "", estimate: null } }, "nobody asked for");
});
