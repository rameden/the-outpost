// Client calls for the Standup view: verifies assignStandupTicket posts { key, to }
// with an x-idempotency-key header via api()'s third argument.

import { afterEach, describe, expect, test, vi } from "vitest";
import { ApiError } from "./api.service.ts";
import { assignStandupTicket, undoConflictOf, undoStandupAssign } from "./standup.service.ts";

const originalFetch = globalThis.fetch;

afterEach(() => {
  globalThis.fetch = originalFetch;
});

describe("assignStandupTicket", () => {
  test("POSTs /api/jira/standup/assign with { key, to } and an x-idempotency-key header", async () => {
    const calls: { url: string; method: string; headers: Record<string, string>; body: unknown }[] = [];
    globalThis.fetch = vi.fn(async (input, init) => {
      const headers = (init?.headers ?? {}) as Record<string, string>;
      calls.push({
        url: String(input),
        method: String(init?.method ?? "GET"),
        headers,
        body: init?.body ? JSON.parse(String(init.body)) : undefined,
      });
      return new Response(JSON.stringify({
        ticket: {
          key: "MP-863",
          url: "https://example.atlassian.net/browse/MP-863",
          summary: "Skill builder: preview pane",
          type: "Story",
          column: 0,
          status: "To Do",
          since: "2026-12-09T09:30:00.000Z",
          assignee: "acc-ra",
          points: 3,
          epic: { key: "MP-12", name: "Skills Library" },
          flagged: false,
          flagNote: null,
        },
        previousAssignee: null,
      }), { status: 200, headers: { "content-type": "application/json" } });
    }) as typeof fetch;

    const result = await assignStandupTicket("MP-863", "acc-ra");
    expect(result.previousAssignee).toBeNull();
    expect(result.ticket.assignee).toBe("acc-ra");
    expect(calls).toHaveLength(1);
    expect(calls[0].url).toBe("/api/jira/standup/assign");
    expect(calls[0].method).toBe("POST");
    expect(calls[0].body).toEqual({ key: "MP-863", to: "acc-ra" });
    expect(calls[0].headers["x-idempotency-key"]).toMatch(/^[\w-]{8,80}$/);

    // Undo / unassign sends { key, to: null } with a fresh idempotency key.
    await assignStandupTicket("MP-863", null);
    expect(calls).toHaveLength(2);
    expect(calls[1].body).toEqual({ key: "MP-863", to: null });
    expect(calls[1].headers["x-idempotency-key"]).toMatch(/^[\w-]{8,80}$/);
    expect(calls[1].headers["x-idempotency-key"]).not.toBe(calls[0].headers["x-idempotency-key"]);
  });
});

describe("undoStandupAssign and undoConflictOf", () => {
  const answer = (status: number, body: unknown) => vi.fn(async () =>
    new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } })) as unknown as typeof fetch;

  test("sends { key, to, expected } (expected null too) with an idempotency key", async () => {
    const bodies: unknown[] = [];
    globalThis.fetch = vi.fn(async (_input, init) => {
      bodies.push(JSON.parse(String(init?.body)));
      expect((init?.headers as Record<string, string>)["x-idempotency-key"]).toMatch(/^[\w-]{8,80}$/);
      return new Response(JSON.stringify({ ticket: { key: "MP-863", assignee: null }, previousAssignee: "acc-ra" }), { status: 200 });
    }) as typeof fetch;
    await undoStandupAssign("MP-863", null, "acc-ra");
    await undoStandupAssign("MP-864", "acc-ra", null);
    expect(bodies).toEqual([
      { key: "MP-863", to: null, expected: "acc-ra" },
      { key: "MP-864", to: "acc-ra", expected: null },
    ]);
  });

  test("a 409 refusal is read into who has the ticket now; anything else isn't a conflict", async () => {
    globalThis.fetch = answer(409, {
      error: "MP-863 changed in Jira since that assignment: Dana Alvarez has it now, so Undo left it as it is.",
      current: { id: "acc-da", name: "Dana Alvarez", initials: "DA" },
      ticket: { key: "MP-863", assignee: "acc-da" },
    });
    const err = await undoStandupAssign("MP-863", null, "acc-ra").catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ApiError);
    expect(undoConflictOf(err)).toEqual({
      error: "MP-863 changed in Jira since that assignment: Dana Alvarez has it now, so Undo left it as it is.",
      current: { id: "acc-da", name: "Dana Alvarez", initials: "DA" },
    });

    globalThis.fetch = answer(409, { error: "changed", current: null, ticket: { key: "MP-863", assignee: null } });
    expect(undoConflictOf(await undoStandupAssign("MP-863", null, "acc-ra").catch((e: unknown) => e))).toEqual({ error: "changed", current: null });

    // Not a conflict: another status, a malformed current, a plain Error.
    globalThis.fetch = answer(400, { error: "Jira refused the request." });
    expect(undoConflictOf(await undoStandupAssign("MP-863", null, "acc-ra").catch((e: unknown) => e))).toBeNull();
    expect(undoConflictOf(new ApiError("x", 409, { error: "x", current: { id: 7 } }))).toBeNull();
    expect(undoConflictOf(new ApiError("x", 409, { error: "x" }))).toBeNull();
    expect(undoConflictOf(new Error("x"))).toBeNull();
  });
});
