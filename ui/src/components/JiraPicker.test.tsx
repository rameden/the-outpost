// Jira on the page: picking a ticket to attach.
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { JiraPicker } from "./JiraPicker.tsx";

const calls: { url: string; body?: any }[] = [];
let answer: (url: string, body?: any) => { status?: number; json: unknown } = () => ({ json: {} });
beforeEach(() => {
  calls.length = 0;
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
    const body = init?.body ? JSON.parse(String(init.body)) : undefined;
    calls.push({ url, body });
    const a = answer(url, body);
    return new Response(JSON.stringify(a.json), { status: a.status ?? 200 });
  }));
});
afterEach(() => { cleanup(); vi.useRealTimers(); vi.unstubAllGlobals(); });

const ISSUES = [{ key: "MP-544", summary: "Open button on file citations", status: "In Progress", type: "Story", updated: null, url: "https://team.atlassian.net/browse/MP-544" }];

test("picking a ticket: the ones your filter pulls in first, then a search as you type", async () => {
  vi.useFakeTimers();
  answer = (url) => ({ json: { issues: url.includes("q=nav") ? [{ ...ISSUES[0], key: "MP-601", summary: "Fix the nav" }] : ISSUES } });
  const onPick = vi.fn();
  render(<JiraPicker connected onPick={onPick} onConnect={() => {}} />);
  await act(async () => { await vi.advanceTimersByTimeAsync(10); });
  expect(calls[0].url).toBe("/api/jira/issues?q=");
  expect(screen.getByText("From your filter")).toBeTruthy();
  expect(screen.getByRole("menuitem").textContent).toBe("MP-544 Open button on file citationsStory · In Progress");
  fireEvent.change(screen.getByLabelText("Find a Jira ticket"), { target: { value: "nav" } });
  await act(async () => { await vi.advanceTimersByTimeAsync(300); });
  expect(calls.at(-1)!.url).toBe("/api/jira/issues?q=nav");
  fireEvent.click(screen.getByRole("menuitem"));
  expect(onPick).toHaveBeenCalledWith(expect.objectContaining({ key: "MP-601" }));
});

test("what Jira says when a search fails is shown; not linked, the picker points at Settings", async () => {
  vi.useFakeTimers();
  answer = () => ({ status: 400, json: { error: "Jira refused the request. Error in the JQL Query." } });
  const { unmount } = render(<JiraPicker connected onPick={() => {}} onConnect={() => {}} />);
  await act(async () => { await vi.advanceTimersByTimeAsync(10); });
  expect(screen.getByRole("alert").textContent).toContain("Error in the JQL Query");
  unmount();
  const onConnect = vi.fn(), before = calls.length;
  render(<JiraPicker connected={false} onPick={() => {}} onConnect={onConnect} />);
  await act(async () => { await vi.advanceTimersByTimeAsync(300); });
  expect(calls.length).toBe(before); // nothing is asked of Jira
  fireEvent.click(screen.getByRole("button", { name: "Link Jira in Settings" }));
  expect(onConnect).toHaveBeenCalled();
});

test("a Linear issue is searched for at Linear's endpoint, in its own words", async () => {
  vi.useFakeTimers();
  answer = () => ({ json: { issues: [{ ...ISSUES[0], key: "ENG-12", summary: "Linear one" }] } });
  const onPick = vi.fn();
  const { unmount } = render(<JiraPicker tracker="linear" connected onPick={onPick} onConnect={() => {}} />);
  await act(async () => { await vi.advanceTimersByTimeAsync(10); });
  expect(calls[0].url).toBe("/api/linear/issues?q=");
  expect(screen.getByLabelText("Find a Linear issue")).toBeTruthy();
  fireEvent.click(screen.getByRole("menuitem"));
  expect(onPick).toHaveBeenCalledWith(expect.objectContaining({ key: "ENG-12" }));
  unmount();
  render(<JiraPicker tracker="linear" connected={false} onPick={() => {}} onConnect={() => {}} />);
  expect(screen.getByRole("button", { name: "Link Linear in Settings" })).toBeTruthy();
});
