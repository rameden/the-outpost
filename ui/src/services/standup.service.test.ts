// Client calls for the Standup view: verifies assignStandupTicket posts { key, to }
// with an x-idempotency-key header via api()'s third argument.

import { afterEach, describe, expect, test, vi } from "vitest";
import { assignStandupTicket } from "./standup.service.ts";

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
