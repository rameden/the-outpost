// The checks a conversation is watching, under the run: how they stand, read again when the camp
// says so, Stop watching, and the button when one failed.
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import type { CheckRow } from "../../../src/services/projects/checkrows.service.ts";
import { CHECKS_CHANGED } from "../services/bus.service.ts";
import { CheckRows } from "./Checks.tsx";
import { forgetChecksForTests } from "./checks.ts";

const calls: { url: string; body?: any }[] = [];
let checks: CheckRow[] = [];
const row = (more: Partial<CheckRow> = {}): CheckRow => ({ id: "w1", number: 42, url: "https://github.com/acme/widgets/pull/42", title: "Share links", state: "watching", after: "run1", line: "Checking #42: 1 of 3 done", ...more });
beforeEach(() => {
  calls.length = 0;
  checks = [row()];
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
    const body = init?.body ? JSON.parse(String(init.body)) : undefined;
    calls.push({ url, body });
    if (body?.stop) checks = checks.filter((c) => c.id !== body.stop);
    return new Response(JSON.stringify({ ok: true, checks }));
  }));
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); forgetChecksForTests(); });
const moved = async (next: CheckRow[]) => { checks = next; await act(async () => { window.dispatchEvent(new Event(CHECKS_CHANGED)); }); };

test("it shows under its own run, moves on, and offers the button when a check failed", async () => {
  render(<><CheckRows thread="c1" after="run0" /><CheckRows thread="c1" after="run1" /></>);
  expect(await screen.findAllByText("Checking #42: 1 of 3 done")).toHaveLength(1);
  expect(calls.filter((c) => c.url === "/api/checks?thread=c1")).toHaveLength(1);
  await moved([row({ state: "failed", line: "1 of 3 checks failed on #42: lint", step: { id: "s1", who: "wizard", label: "Look into it", brief: "…" } })]);
  expect(await screen.findByText("1 of 3 checks failed on #42: lint")).toBeTruthy();
  expect(screen.queryByRole("button", { name: "Stop watching" })).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Look into it" }));
  await waitFor(() => expect(calls.find((c) => c.url === "/api/send")?.body.next).toBe("s1"));
  await waitFor(() => expect(screen.queryByRole("button", { name: "Look into it" })).toBeNull());
});

test("Stop watching takes the row away", async () => {
  render(<CheckRows thread="c1" after="run1" />);
  fireEvent.click(await screen.findByRole("button", { name: "Stop watching" }));
  await waitFor(() => expect(screen.queryByText(/Checking #42/)).toBeNull());
  expect(calls.find((c) => c.body)?.body).toEqual({ thread: "c1", stop: "w1" });
});
