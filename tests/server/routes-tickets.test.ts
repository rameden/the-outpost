// Thin pins for notes, tickets, the inbox, ideas and debriefs: status and top-level keys as they
// are today. Writing a note up as a ticket, drafting tickets, ideas and a debrief start a run or
// ask the model, so only the refusals before that are pinned.
import { test } from "node:test";
import assert from "node:assert/strict";
import { enterSandbox } from "../helpers/sandbox.ts";
import { pins, startRouteServer } from "../helpers/route-server.ts";

const camp = enterSandbox("routes-tickets");
const s = await startRouteServer(camp);

test("notes: the list, and the actions it turns down", async () => {
  await pins(s, [
    ["GET", "/api/notes", null, 200, ["nightShift", "notes"]],
    // Saving is for a note that's there: one with no id isn't.
    ["POST", "/api/notes", { action: "save", title: "A note", text: "Words." }, 400, ["error"]],
    ["POST", "/api/notes", { action: "nope" }, 400, ["error"]],
    ["POST", "/api/notes", { action: "keep", id: "nope" }, 404, ["error"]],
    ["POST", "/api/notes", { action: "remove", id: "nope" }, 200, ["ok"]],
    ["POST", "/api/notes/ticket", { id: "nope" }, 404, ["error"]],
  ]);
});

test("tickets: made, changed, attached, removed, made many", async () => {
  const made = await s.post("/api/tickets", { action: "create", title: "A ticket", criteria: "It works", description: "Words." });
  assert.deepEqual([made.status, Object.keys(made.json).sort()], [200, ["ok", "ticket", "tickets"]]);
  const key = made.json.ticket.key as string;
  await pins(s, [
    ["GET", "/api/tickets", null, 200, ["tickets"]],
    ["POST", "/api/tickets", { action: "nope" }, 400, ["error"]],
    ["POST", "/api/tickets", { action: "createMany", tickets: [] }, 400, ["error"]],
    ["POST", "/api/tickets", { action: "update", key: "NOPE-1" }, 404, ["error"]],
    ["POST", "/api/tickets", { action: "update", key, title: "Renamed" }, 200, ["ok", "ticket", "tickets"]],
    // Attached to a conversation: the ticket is written out as an upload.
    ["POST", "/api/tickets/attach", { key }, 200, ["batch", "image", "key", "name", "path", "size", "summary"]],
    ["POST", "/api/tickets/attach", { key: "NOPE-1" }, 404, ["error"]],
    ["POST", "/api/tickets", { action: "remove", key }, 200, ["ok", "tickets"]],
    ["POST", "/api/tickets", { action: "createMany", tickets: [{ title: "One", criteria: "c", description: "d" }] }, 200, ["made", "ok", "tickets"]],
    ["POST", "/api/tickets/draft", { text: "" }, 400, ["error"]],
    ["GET", "/api/tickets/plans", null, 200, ["plans"]],
  ]);
});

test("the inbox read, ideas without a project, a debrief with no work on record", async () => {
  await pins(s, [
    ["POST", "/api/inbox/seen", { heading: "nope" }, 404, ["error"]],
    ["POST", "/api/inbox/seen", {}, 404, ["error"]],
    ["POST", "/api/inbox/seen", { all: true }, 200, ["ok", "unread"]],
    ["POST", "/api/ideas", { project: "" }, 400, ["error"]],
    ["GET", "/api/debrief?key=APP-1", null, 200, ["debrief", "worked"]],
    ["POST", "/api/debrief", { key: "" }, 400, ["error"]],
    ["POST", "/api/debrief", { key: "APP-1" }, 400, ["error"]],
  ]);
});
