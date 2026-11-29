// The header's "to rate" nudge: hidden with nothing to rate, a count otherwise, and it opens the newest.
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
import { createFeedStore } from "../feed/store.ts";
import type { CampState } from "../types.ts";
import { Header } from "./Header.tsx";

afterEach(() => { cleanup(); vi.unstubAllGlobals(); });
const camp = (over: object = {}) => ({
  characters: [], quests: [], queued: [], parallel: 3, limits: [], pausedUntil: null, pauseMessage: null,
  spend: { today: 0, week: 0, total: 0 }, budgetUsd: null, runtime: "api", login: null, ...over,
}) as unknown as CampState;
const show = (S: CampState, onRate = vi.fn()) => {
  vi.stubGlobal("fetch", vi.fn(async () => new Response("{}", { status: 200 })));
  render(<Header S={S} store={createFeedStore()} conn="live" refresh={() => {}} onRate={onRate} />);
  return onRate;
};

test("nothing shows at zero, or when the server doesn't send the field", () => {
  show(camp({ unrated: { count: 0 } }));
  expect(screen.queryByText(/to rate/)).toBeNull();
  cleanup();
  show(camp());
  expect(screen.queryByText(/to rate/)).toBeNull();
});

test("says how many, and a click opens the latest", () => {
  const latest = { expedition: "e7", thread: "t1" };
  const onRate = show(camp({ unrated: { count: 3, latest } }));
  fireEvent.click(screen.getByRole("button", { name: "3 to rate" }));
  expect(onRate).toHaveBeenCalledWith(latest);
});

test("one reads the same way", () => {
  show(camp({ unrated: { count: 1 } }));
  expect(screen.getByRole("button", { name: "1 to rate" })).toBeTruthy();
});
