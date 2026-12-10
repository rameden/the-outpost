// The card for a run a restart cut off that waits on you: pick it up, or leave it.
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import type { CampState } from "../types/camp.ts";
import { CutOff } from "./CutOff.tsx";

const calls: { path: string; body: any }[] = [];
beforeEach(() => {
  calls.length = 0;
  vi.stubGlobal("fetch", vi.fn((url: string, init?: RequestInit) => {
    calls.push({ path: url, body: JSON.parse(String(init?.body ?? "{}")) });
    return Promise.resolve(new Response(JSON.stringify({ ok: true })));
  }));
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

const S = (cutOff: object[]) => ({ running: [], queued: [], cutOff }) as unknown as CampState;

test("nothing cut off, nothing shown", () => {
  const { container } = render(<CutOff S={S([])} refresh={() => {}} />);
  expect(container.firstChild).toBeNull();
});

test("a run that waits on you says why, and is picked up as a resume or left", async () => {
  const refresh = vi.fn();
  render(<CutOff S={S([{ id: "run-1", task: "Count every box", again: false }, { id: "run-2", task: "Sweep the floor", again: true }])} refresh={refresh} />);
  expect(screen.getByText("Count every box")).toBeTruthy();
  expect(screen.getByText("The camp was restarted while this was running. It can carry on from what it had done.")).toBeTruthy();
  expect(screen.getByText(/^Cut off again within minutes of being picked up/)).toBeTruthy();
  await act(async () => { fireEvent.click(screen.getAllByText("Pick it up")[0]); });
  expect(calls.at(-1)).toEqual({ path: "/api/send", body: { resume: "run-1" } });
  await act(async () => { fireEvent.click(screen.getAllByText("Leave it")[1]); });
  expect(calls.at(-1)).toEqual({ path: "/api/cut-off/leave", body: { id: "run-2" } });
  expect(refresh).toHaveBeenCalledTimes(2);
});
