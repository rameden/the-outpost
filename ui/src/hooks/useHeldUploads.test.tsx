// Files attached to something not sent yet are said to be in use, for as long as they wait here.
import { act, cleanup, render } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { HOLD_EVERY_MS, useHeldUploads } from "./useHeldUploads.ts";

const held: string[][] = [];
beforeEach(() => {
  held.length = 0;
  vi.useFakeTimers();
  vi.stubGlobal("fetch", vi.fn(async (_: string, init: RequestInit) => { held.push(JSON.parse(String(init.body)).batches); return new Response("{}"); }));
});
afterEach(() => { cleanup(); vi.useRealTimers(); vi.unstubAllGlobals(); });
const Box = ({ paths }: { paths: (string | undefined)[] }) => { useHeldUploads(paths); return null; };
const hours = (n: number) => act(async () => { await vi.advanceTimersByTimeAsync(n * HOLD_EVERY_MS); });

test("each batch is held once an hour and when the page comes back, and no longer once it's sent", async () => {
  const paths = ["camp/uploads/2026-01-01-aaaaaa/a.png", "camp/uploads/2026-01-01-aaaaaa/b.png", "camp/uploads/2026-01-01-bbbbbb/c.png", "/Users/me/big.mov", undefined];
  const { rerender } = render(<Box paths={paths} />);
  await hours(2);
  expect(held).toEqual(Array(2).fill(["2026-01-01-aaaaaa", "2026-01-01-bbbbbb"]));
  await act(async () => { document.dispatchEvent(new Event("visibilitychange")); });
  expect(held.length).toBe(3);
  rerender(<Box paths={[]} />);
  await hours(3);
  expect(held.length).toBe(3);
});
