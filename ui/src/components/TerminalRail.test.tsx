// How often the terminal's rail asks for the last line: every 2 seconds while the terminal is
// open, every 15 while it's hidden.
import { cleanup, render } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

const asked: string[] = [];
vi.mock("../services/api.service.ts", () => ({
  api: async (path: string) => { asked.push(path); return { terminals: [] }; },
  storeGet: () => null,
}));
const { TerminalRail } = await import("./TerminalRail.tsx");
const { PEEK_OPEN, PEEK_CLOSED } = await import("../hooks/useLastLine.ts");

beforeEach(() => { asked.length = 0; vi.useFakeTimers(); });
afterEach(() => { cleanup(); vi.useRealTimers(); });

test("while the terminal is hidden, it checks every 15 seconds", async () => {
  expect(PEEK_CLOSED).toBe(15000);
  render(<TerminalRail onShow={() => {}} />);
  expect(asked).toHaveLength(1); // once straight away
  await vi.advanceTimersByTimeAsync(14000);
  expect(asked).toHaveLength(1);
  await vi.advanceTimersByTimeAsync(1000);
  expect(asked).toHaveLength(2);
  await vi.advanceTimersByTimeAsync(15000);
  expect(asked).toHaveLength(3);
});

test("while the terminal is open, it checks every 2 seconds", async () => {
  expect(PEEK_OPEN).toBe(2000);
  render(<TerminalRail onShow={() => {}} open />);
  expect(asked).toHaveLength(1);
  await vi.advanceTimersByTimeAsync(2000);
  expect(asked).toHaveLength(2);
  await vi.advanceTimersByTimeAsync(6000);
  expect(asked).toHaveLength(5);
});

test("going from open to hidden slows it down", async () => {
  const { rerender } = render(<TerminalRail onShow={() => {}} open />);
  await vi.advanceTimersByTimeAsync(2000);
  expect(asked).toHaveLength(2);
  rerender(<TerminalRail onShow={() => {}} />);
  const was = asked.length; // it checks once on the change
  await vi.advanceTimersByTimeAsync(14000);
  expect(asked).toHaveLength(was);
  await vi.advanceTimersByTimeAsync(1000);
  expect(asked).toHaveLength(was + 1);
});
