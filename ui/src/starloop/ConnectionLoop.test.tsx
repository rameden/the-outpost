// The loop over an outpost's page while it connects: fetched at once, shown only once the wait has gone on a while.
import { act, cleanup, render } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { ConnectionLoop, PATIENCE_MS, loadLoop } from "./ConnectionLoop.tsx";

beforeEach(() => vi.useFakeTimers());
afterEach(() => { cleanup(); vi.useRealTimers(); });

const loop = () => document.querySelector(".starloop");

test("a page that's connecting shows the loop only after a while, and not once it's live", async () => {
  const { rerender } = render(<ConnectionLoop conn="connecting" />);
  await act(() => loadLoop());
  act(() => { vi.advanceTimersByTime(PATIENCE_MS - 1); });
  expect(loop()).toBeNull();
  act(() => { vi.advanceTimersByTime(1); });
  expect(loop()?.textContent).toBe("Connecting…");
  rerender(<ConnectionLoop conn="live" />);
  expect(loop()).toBeNull();
});

test("a blink of the connection never shows it", async () => {
  const { rerender } = render(<ConnectionLoop conn="live" />);
  await act(() => loadLoop());
  rerender(<ConnectionLoop conn="reconnecting" />);
  act(() => { vi.advanceTimersByTime(PATIENCE_MS / 2); });
  rerender(<ConnectionLoop conn="live" />);
  act(() => { vi.advanceTimersByTime(PATIENCE_MS); });
  expect(loop()).toBeNull();
});

test("once the page has been up, reconnecting shows a little mark that covers nothing, not the whole loop", async () => {
  const { rerender } = render(<ConnectionLoop conn="connecting" />);
  await act(() => loadLoop());
  act(() => { vi.advanceTimersByTime(PATIENCE_MS); });
  expect(loop()?.classList.contains("small")).toBe(false); // the first time: the whole loop
  rerender(<ConnectionLoop conn="live" />);
  rerender(<ConnectionLoop conn="reconnecting" />);
  act(() => { vi.advanceTimersByTime(PATIENCE_MS); });
  expect(loop()?.textContent).toBe("Reconnecting…");
  expect(loop()?.classList.contains("small")).toBe(true);
});
