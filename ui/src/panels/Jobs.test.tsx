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

test("a job whose runs are failing says so on its card, with how many and that it isn't a notification each time", () => {
  vi.stubGlobal("fetch", vi.fn(async () => new Response("{}", { status: 200 })));
  const since = new Date(Date.now() - 3 * 3_600_000).toISOString();
  const S = { jobs: [row({ name: "stuck", failing: { since, times: 4 } }), row({ name: "once", failing: { since, times: 1 } }), row({ name: "fine" })], triggers: [] } as unknown as CampState;
  render(<Jobs S={S} refresh={() => {}} onOpenConversation={() => {}} />);
  expect(screen.getByText("Its last 4 runs failed.")).toBeTruthy();
  expect(screen.getByText("Its last run failed.")).toBeTruthy();
  expect(screen.getAllByText(/What went wrong each time is in the inbox\. While it goes on failing you're notified once a day, not every run\./)).toHaveLength(2);
});

test("a job whose script had nothing for it says which kind of nothing: its skip code, or no output and no code", () => {
  vi.stubGlobal("fetch", vi.fn(async () => new Response("{}", { status: 200 })));
  const since = new Date(Date.now() - 3 * 3_600_000).toISOString();
  const S = { jobs: [
    row({ name: "said-so", script: "check.sh", scriptSkips: { why: "exit code 3, the job's skip code", since, times: 1 } }),
    row({ name: "silent", script: "check.sh", noAgent: true, scriptSkips: { why: "no output", since, times: 6 } }),
    row({ name: "fine", script: "check.sh" }),
  ], triggers: [] } as unknown as CampState;
  render(<Jobs S={S} refresh={() => {}} onOpenConversation={() => {}} />);
  expect(screen.getByText("Its script said there was nothing to do on its last run (exit code 3, the job's skip code), so no model was asked.")).toBeTruthy();
  expect(screen.getByText(/^Its script printed nothing on its last 6 runs \(since .+\) and gave no skip code, so there was nothing to report\. If it should have had something, run the script by hand\.$/)).toBeTruthy();
  expect(screen.queryAllByText(/^Its script /)).toHaveLength(2);
});

test("a job that has been failing on and off, whose last run went well, says so quietly and not as a job that's failing", () => {
  vi.stubGlobal("fetch", vi.fn(async () => new Response("{}", { status: 200 })));
  const first = new Date(Date.now() - 5 * 3_600_000).toISOString();
  const S = { jobs: [row({ name: "flaky", failing: { since: first, first, times: 0, bad: 3 } })], triggers: [] } as unknown as CampState;
  render(<Jobs S={S} refresh={() => {}} onOpenConversation={() => {}} />);
  expect(screen.queryByText(/^Its last .*failed\.$/)).toBeNull();
  expect(screen.getByText(/^Its last run went well\. 3 runs have failed since .+: what went wrong is in the inbox\.$/)).toBeTruthy();
});
