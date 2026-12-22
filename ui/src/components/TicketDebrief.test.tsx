// A ticket's debrief: a read that failed is said and tried again, and never shown as "not debriefed yet",
// since Debrief now on a ticket that already has one pays for the reading a second time.
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { TicketDebrief } from "./TicketDebrief.tsx";

const debrief = { key: "MP-1", written: "2026-12-20T10:00:00.000Z", runs: 2, asks: 1, quests: 3, cost: 1.25, well: ["The tests were written first."], better: [], proposed: [] };
let fail = true;
let asked: string[] = [];
beforeEach(() => {
  vi.useFakeTimers();
  fail = true; asked = [];
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
    asked.push(`${init?.method ?? "GET"} ${url}`);
    return fail ? new Response(JSON.stringify({ error: "The camp isn't answering." }), { status: 500 }) : new Response(JSON.stringify({ debrief, worked: true }), { status: 200 });
  }));
});
afterEach(() => { cleanup(); vi.useRealTimers(); vi.unstubAllGlobals(); });
const settle = () => act(async () => { await vi.advanceTimersByTimeAsync(0); });

test("a debrief that couldn't be read is said, with no Debrief now, and read again by itself", async () => {
  render(<TicketDebrief ticketKey="MP-1" />);
  await settle();
  expect(screen.getByRole("alert").textContent).toMatch(/^Whether this has a debrief couldn't be read: The camp isn't answering\./);
  expect(screen.queryByText(/Not debriefed yet/)).toBeNull();
  expect((screen.getByRole("button", { name: "Debrief now" }) as HTMLButtonElement).disabled).toBe(true);
  expect(asked).toEqual(["GET /api/debrief?key=MP-1"]);

  // Tried again by itself, a little later each time.
  await act(async () => { await vi.advanceTimersByTimeAsync(5000); });
  expect(asked.length).toBe(2);
  fail = false;
  await act(async () => { await vi.advanceTimersByTimeAsync(10_000); });
  expect(asked.length).toBe(3);
  expect(screen.queryByRole("alert")).toBeNull();
  expect(screen.getByText("The tests were written first.")).toBeTruthy();
  expect((screen.getByRole("button", { name: "Debrief again" }) as HTMLButtonElement).disabled).toBe(false);
  // Read, so nothing more is asked.
  await act(async () => { await vi.advanceTimersByTimeAsync(120_000); });
  expect(asked.length).toBe(3);
});

test("Try again reads it at once", async () => {
  render(<TicketDebrief ticketKey="MP-1" />);
  await settle();
  fail = false;
  fireEvent.click(screen.getByRole("button", { name: "Try again" }));
  await settle();
  expect(screen.getByText("The tests were written first.")).toBeTruthy();
  expect(asked).toEqual(["GET /api/debrief?key=MP-1", "GET /api/debrief?key=MP-1"]);
});
