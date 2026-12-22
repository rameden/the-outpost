// A decoration whose file couldn't be fetched: the page goes without it, and it's asked for once more, later.
import { act, cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { createFeedStore } from "../feed/store.ts";
import { RETRY_MS, ViewError } from "../services/build.service.ts";
import { setSeason } from "../stores/themes.store.ts";

// Drawn, the decoration fails as one whose file didn't come does, until `fails` runs out.
const seen = vi.hoisted(() => ({ fails: 0, why: "away", asked: 0 }));
vi.mock("../components/Decor.tsx", async () => {
  const { useState } = await import("react");
  return { Decor: ({ season }: { season: string }) => {
    useState(() => { seen.asked++; });
    if (seen.fails > 0) throw new ViewError(seen.why as "away" | "updated", () => {});
    return <div data-testid="decor">{season}</div>;
  } };
});
const { Decorations } = await import("./Decorations.tsx");

beforeEach(() => { vi.useFakeTimers(); vi.spyOn(console, "error").mockImplementation(() => {}); localStorage.clear(); Object.assign(seen, { fails: 0, why: "away", asked: 0 }); });
afterEach(() => { cleanup(); vi.useRealTimers(); vi.restoreAllMocks(); localStorage.clear(); delete document.documentElement.dataset.season; });
const pass = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
async function on() { const r = render(<Decorations store={createFeedStore()} />); await act(async () => { setSeason("winter"); await vi.dynamicImportSettled(); }); return r; }

test("it's asked for once more a minute later, and drawn if it has come", async () => {
  seen.fails = 1;
  const { container } = await on();
  expect(container.innerHTML).toBe("");
  seen.fails = 0;
  await pass(RETRY_MS - 1);
  expect(container.innerHTML).toBe("");
  await pass(1);
  expect(screen.getByTestId("decor").textContent).toBe("winter");
});

test("still not there, it isn't asked for a third time, until a season is picked again", async () => {
  seen.fails = 1;
  await on();
  await pass(RETRY_MS);
  const asked = seen.asked;
  await pass(RETRY_MS * 10);
  expect(seen.asked).toBe(asked);
  await act(async () => { setSeason("autumn"); });
  seen.fails = 0;
  await pass(RETRY_MS);
  expect(screen.getByTestId("decor").textContent).toBe("autumn");
});

test("one whose file went with an update isn't asked for again: only a reload has the new one", async () => {
  Object.assign(seen, { fails: 1, why: "updated" });
  const { container } = await on();
  seen.fails = 0;
  await pass(RETRY_MS * 3);
  expect(container.innerHTML).toBe("");
});
