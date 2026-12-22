// The scheduled jobs' list: a job whose runs all happen in one conversation links to it.
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
import type { CampState } from "../types/camp.ts";
import { Jobs } from "./Jobs.tsx";
import type { JobRow } from "./JobForm.tsx";

afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

const row = (over: Partial<JobRow>): JobRow => ({ name: "digest", schedule: "weekdays 08:00", task: "Summarize what's new.", enabled: true, ...over }) as JobRow;

test("a job that keeps one conversation opens it; one that starts fresh each run, or hasn't run yet, has nothing to open", () => {
  vi.stubGlobal("fetch", vi.fn(async () => new Response("{}", { status: 200 })));
  const open = vi.fn();
  const S = { jobs: [row({ name: "research-log", conversation: "same", thread: "run-1" }), row({ name: "digest" }), row({ name: "not-yet", conversation: "same" })], triggers: [] } as unknown as CampState;
  render(<Jobs S={S} refresh={() => {}} onOpenConversation={open} />);
  const buttons = screen.getAllByRole("button", { name: "Open its conversation" });
  expect(buttons).toHaveLength(1);
  fireEvent.click(buttons[0]!);
  expect(open).toHaveBeenCalledWith("run-1");
  expect(screen.getAllByText(/same conversation each run/)).toHaveLength(2);
});

test("a job whose schedule can't be read, or whose timezone isn't known, says so on its card", () => {
  vi.stubGlobal("fetch", vi.fn(async () => new Response("{}", { status: 200 })));
  const S = { jobs: [row({ name: "digest", problem: "It has no schedule that can be read." }), row({ name: "fine" })], triggers: [] } as unknown as CampState;
  render(<Jobs S={S} refresh={() => {}} onOpenConversation={() => {}} />);
  expect(screen.getAllByText("Something's wrong with this job's schedule.")).toHaveLength(1);
  expect(screen.getByText("It has no schedule that can be read.")).toBeTruthy();
});
