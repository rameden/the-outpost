import { act, renderHook, waitFor } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { backFrom, useUpdates } from "./useUpdates.ts";

// An answer from the chart's page: its status, and the mark of the start that gave it.
const page = (status: number, boot?: string) => ({ ok: status < 400, status, headers: new Headers(boot ? { "x-chart-boot": boot } : {}) }) as Response;

describe("waiting for the chart to come back from a restart", () => {
  it("is back once the page answers from another start, not before", async () => {
    const answers: (Response | Error)[] = [page(200, "old"), new Error("down"), page(502), page(200, "new")];
    let looks = 0;
    const back = await backFrom("old", { every: 1, look: async () => { const a = answers[looks++]; if (a instanceof Error) throw a; return a; } });
    expect(back).toBe(true);
    expect(looks).toBe(4);
  });

  it("gives up when it doesn't come back in time", async () => {
    expect(await backFrom("old", { every: 1, within: 20, look: async () => page(502) })).toBe(false);
  });
});

describe("what a restart would stop", () => {
  it("is said to be unread when it couldn't be read, with the last list kept, not taken for nothing going", async () => {
    let fail = false;
    const ask = (async (path: string) => {
      if (path.startsWith("/api/update")) return { canRestart: true, behind: 0 };
      if (fail) throw new Error("The star chart isn't answering.");
      return { stops: [{ name: "Meltwater", runs: 2 }] };
    }) as Parameters<typeof useUpdates>[0];
    const { result } = renderHook(() => useUpdates(ask, () => {}));
    await waitFor(() => expect(result.current.stops).toEqual([{ name: "Meltwater", runs: 2 }]));
    expect(result.current.stopsUnread).toBe("");

    fail = true;
    await act(async () => { await result.current.check(true); });
    await waitFor(() => expect(result.current.stopsUnread).toBe("The star chart isn't answering."));
    expect(result.current.stops).toEqual([{ name: "Meltwater", runs: 2 }]);

    fail = false;
    await act(async () => { await result.current.check(true); });
    await waitFor(() => expect(result.current.stopsUnread).toBe(""));
  });
});
