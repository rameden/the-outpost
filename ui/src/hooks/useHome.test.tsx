import { describe, it, expect, vi, afterEach, beforeEach } from "vitest";
import { act, renderHook } from "@testing-library/react";
import { useHome } from "./useHome.ts";

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

const page = { days: [], today: "2026-12-22" };
const answer = (status: number, body: unknown) => Promise.resolve(new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } }));
const settle = () => act(async () => { await vi.advanceTimersByTimeAsync(0); });

describe("useHome", () => {
  it("says a failed read and tries it again by itself until one comes back", async () => {
    let fail = true;
    const fetched = vi.fn(() => (fail ? answer(500, { error: "The camp isn't answering." }) : answer(200, page)));
    vi.stubGlobal("fetch", fetched);
    const { result } = renderHook(() => useHome());
    await settle();
    expect(result.current.home).toBeNull();
    expect(result.current.note).toBe("The camp isn't answering.");
    expect(fetched).toHaveBeenCalledTimes(1);

    await act(async () => { await vi.advanceTimersByTimeAsync(5000); });
    expect(fetched).toHaveBeenCalledTimes(2);
    fail = false;
    await act(async () => { await vi.advanceTimersByTimeAsync(10_000); });
    expect(fetched).toHaveBeenCalledTimes(3);
    expect(result.current.home).toEqual(page);
    expect(result.current.note).toBe("");

    // Read, so nothing more is asked.
    await act(async () => { await vi.advanceTimersByTimeAsync(120_000); });
    expect(fetched).toHaveBeenCalledTimes(3);
  });

  it("leaves what a button's work said where it is when a try of its own works", async () => {
    let fail = true;
    vi.stubGlobal("fetch", vi.fn(() => (fail ? answer(500, { error: "The camp isn't answering." }) : answer(200, page))));
    const { result } = renderHook(() => useHome());
    await settle();
    act(() => result.current.setNote("That switch couldn't be changed."));
    fail = false;
    await act(async () => { await vi.advanceTimersByTimeAsync(5000); });
    expect(result.current.home).toEqual(page);
    expect(result.current.note).toBe("That switch couldn't be changed.");
  });

  it("stops asking once the section is left", async () => {
    const fetched = vi.fn(() => answer(500, { error: "no" }));
    vi.stubGlobal("fetch", fetched);
    const { unmount } = renderHook(() => useHome());
    await settle();
    unmount();
    await act(async () => { await vi.advanceTimersByTimeAsync(120_000); });
    expect(fetched).toHaveBeenCalledTimes(1);
  });
});
