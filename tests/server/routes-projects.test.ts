// Thin pins for projects, conversations and runs: status and top-level keys as they are today.
// A chronicle, a survey and a retro start a run or ask the model, so only the refusals before
// that are pinned; the project here has no folder and nothing in its week, so each is refused.
import { test } from "node:test";
import assert from "node:assert/strict";
import { enterSandbox } from "../helpers/sandbox.ts";
import { pins, shape, startRouteServer } from "../helpers/route-server.ts";

const camp = enterSandbox("routes-projects");
const s = await startRouteServer(camp);

test("a project: made, its notes, its page, its payoff and chronicle, a survey and retro turned down", async () => {
  const made = await s.post("/api/history", { action: "project.add", name: "Route pins" });
  assert.deepEqual(shape(made), { status: 200, keys: ["history", "ok", "project"] });
  const raw = made.json.project as string; // the new project's id
  const id = encodeURIComponent(raw);
  await pins(s, [
    ["POST", "/api/history", { action: "nope" }, 400, ["error"]],
    ["POST", "/api/history", { action: "project.rename", id: "nope", name: "x" }, 404, ["error"]],
    ["POST", "/api/history", { action: "project.notes", id: raw, notes: "n" }, 200, ["history", "ok"]],
    ["GET", `/api/project?id=${id}`, null, 200, ["brief", "changed", "jobs", "notes", "usage", "workspaces"]],
    ["GET", `/api/project/payoff?id=${id}`, null, 200, ["checkingShare", "conversations", "days", "fixups", "guessed", "opinions", "prs", "ratings", "reviews", "total", "usage"]],
    ["GET", `/api/project/chronicle?id=${id}`, null, 200, ["open", "weeks"]],
    ["POST", "/api/project/chronicle", { id: raw }, 400, ["error"]],
    ["POST", "/api/project/survey", { id: raw }, 400, ["error"]],
    ["GET", "/api/project?id=nope", null, 404, ["error"]],
    ["GET", "/api/project/payoff?id=nope", null, 404, ["error"]],
    ["GET", "/api/project/chronicle?id=nope", null, 404, ["error"]],
    ["POST", "/api/project/chronicle", { id: "nope" }, 404, ["error"]],
    // A survey of a project that isn't there is turned down for having no folder, not as missing.
    ["POST", "/api/project/survey", { id: "nope" }, 400, ["error"]],
    ["POST", "/api/retro", { id: "nope" }, 400, ["error"]],
  ]);
});

test("conversations: search, events, stats, outposts, a move, a checkpoint, a fork", async () => {
  await pins(s, [
    ["GET", "/api/history/search?q=x", null, 200, ["results"]],
    // A conversation that isn't there answers as an empty one.
    ["GET", "/api/conversation?id=nope", null, 200, ["events"]],
    ["GET", "/api/conversation/stats?id=nope", null, 200, ["context", "crew", "models", "runs", "tools", "total"]],
    ["GET", "/api/conversation/outposts?id=nope", null, 200, ["outposts", "refusal"]],
    ["POST", "/api/conversation/move-outpost", { id: "nope", to: "nope" }, 409, ["error"]],
    ["GET", "/api/checkpoint?id=nope", null, 200, ["diff", "files", "undone"]],
    ["POST", "/api/fork", { id: "nope" }, 409, ["error"]],
    ["POST", "/api/fork", { id: "nope", rewind: true }, 409, ["error"]],
  ]);
});

test("the runs still to rate", async () => {
  const r = await s.get("/api/unrated");
  assert.deepEqual(shape(r), { status: 200, keys: ["runs"] });
  assert.deepEqual(r.json.runs, [], "a new camp has none");
});
