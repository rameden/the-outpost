// "To rate" sits in the status menu, not the bar: hidden with nothing to rate, a count otherwise,
// and it opens the To rate page.
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
import { createFeedStore } from "../feed/store.ts";
import type { CampState } from "../types/camp.ts";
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
const openMenu = () => fireEvent.click(screen.getByRole("button", { name: /Idle/ }));

test("nothing shows at zero, or when the server doesn't send the field", () => {
  show(camp({ unrated: { count: 0 } }));
  openMenu();
  expect(screen.queryByText(/to rate/)).toBeNull();
  cleanup();
  show(camp());
  openMenu();
  expect(screen.queryByText(/to rate/)).toBeNull();
});

test("it's not in the bar, only in the status menu, and a click opens the page", () => {
  const onRate = show(camp({ unrated: { count: 3, latest: { expedition: "e7", thread: "t1" } } }));
  expect(screen.queryByText(/to rate/)).toBeNull();
  openMenu();
  fireEvent.click(screen.getByRole("menuitem", { name: /3 to rate/ }));
  expect(onRate).toHaveBeenCalled();
  expect(screen.queryByRole("menu")).toBeNull();
});
