// useRead: a read a view depends on says when it failed, and is tried again by itself and when asked.
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { TRY_AGAIN_FIRST_MS, TRY_AGAIN_MAX_MS, tryAgainIn, useRead } from "./useRead.ts";

let asks: { what: string; answer: (v: string) => void; fail: (e: Error) => void }[] = [];
const ask = (what: string) => new Promise<string>((answer, fail) => { asks.push({ what, answer, fail }); });
function View({ what }: { what: string }) {
  const r = useRead(() => ask(what), [what]);
  return <div><span data-testid="value">{r.value ?? "nothing"}</span><span data-testid="error">{r.error}</span><span data-testid="asking">{String(r.asking)}</span><button onClick={r.again}>Try again</button></div>;
}
const shown = () => ({ value: screen.getByTestId("value").textContent, error: screen.getByTestId("error").textContent, asking: screen.getByTestId("asking").textContent });
const tick = async (ms: number) => { await act(async () => { await vi.advanceTimersByTimeAsync(ms); }); };

beforeEach(() => { asks = []; vi.useFakeTimers(); });
afterEach(() => { cleanup(); vi.useRealTimers(); });

test("the wait before the next try doubles from five seconds to a minute", () => {
  expect([1, 2, 3, 4, 5, 6, 20].map(tryAgainIn)).toEqual([5000, 10_000, 20_000, 40_000, 60_000, 60_000, 60_000]);
});

test("a failed read says why and is tried again by itself, a little later each time, until one goes through", async () => {
  render(<View what="a" />);
  expect(shown()).toEqual({ value: "nothing", error: "", asking: "true" });
  await act(async () => { asks[0].fail(new Error("The outpost isn't answering.")); });
  expect(shown()).toEqual({ value: "nothing", error: "The outpost isn't answering.", asking: "false" });
  await tick(TRY_AGAIN_FIRST_MS - 1);
  expect(asks).toHaveLength(1);
  await tick(1);
  expect(asks).toHaveLength(2);
  await act(async () => { asks[1].fail(new Error("Still not.")); });
  await tick(TRY_AGAIN_FIRST_MS * 2);
  expect(asks).toHaveLength(3);
  await act(async () => { asks[2].answer("read"); });
  expect(shown()).toEqual({ value: "read", error: "", asking: "false" });
  await tick(TRY_AGAIN_MAX_MS * 3);
  expect(asks).toHaveLength(3); // read: nothing more is asked
});

test("Try again asks now, and an answer to the try it replaced is dropped", async () => {
  render(<View what="a" />);
  await act(async () => { asks[0].fail(new Error("No.")); });
  fireEvent.click(screen.getByRole("button", { name: "Try again" }));
  expect(asks).toHaveLength(2);
  fireEvent.click(screen.getByRole("button", { name: "Try again" }));
  expect(asks).toHaveLength(3);
  await act(async () => { asks[1].answer("older"); });
  expect(shown().value).toBe("nothing");
  await act(async () => { asks[2].answer("newer"); });
  expect(shown().value).toBe("newer");
  await tick(TRY_AGAIN_MAX_MS);
  expect(asks).toHaveLength(3); // the wait the button replaced doesn't fire as well
});

test("what was read stays while a later read fails; asking for something else starts clean, and a late answer for the old one is dropped", async () => {
  const view = render(<View what="a" />);
  await act(async () => { asks[0].answer("about a"); });
  fireEvent.click(screen.getByRole("button", { name: "Try again" }));
  await act(async () => { asks[1].fail(new Error("Dropped.")); });
  expect(shown()).toEqual({ value: "about a", error: "Dropped.", asking: "false" });
  view.rerender(<View what="b" />);
  expect(shown()).toEqual({ value: "nothing", error: "", asking: "true" });
  expect(asks.at(-1)!.what).toBe("b");
  const n = asks.length;
  await tick(TRY_AGAIN_MAX_MS);
  expect(asks).toHaveLength(n); // a's retry went with it
  view.unmount();
  await tick(TRY_AGAIN_MAX_MS);
  expect(asks).toHaveLength(n);
});
