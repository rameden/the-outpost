// Which Jira tickets are pulled in: try a filter, then keep it.
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { JIRA_PRESETS, JiraFilter } from "./JiraFilter.tsx";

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

const MINE = JIRA_PRESETS[0].jql;

test("which tickets are pulled in is set on the Tickets page: try a filter, then keep it", async () => {
  const refresh = vi.fn();
  const pull = (jql: string, saved: string, keys: string[]) => ({ json: { jql, saved, more: false, tickets: keys.map((key) => ({ key })) } });
  answer = (url, body) => {
    const jql = body?.jql ?? new URL(url, "http://camp").searchParams.get("jql") ?? MINE;
    if (jql.includes("BROKEN")) return { status: 400, json: { error: "Jira refused the request. Error in the JQL Query." } };
    return pull(jql, url === "/api/jira/filter" ? jql : MINE, jql.includes("MP") ? ["MP-544", "MP-601"] : []);
  };
  const { rerender } = render(<JiraFilter kept={MINE} refresh={refresh} />);
  const box = screen.getByLabelText("Filter (JQL)") as HTMLInputElement;
  expect(box.value).toBe(MINE);
  expect((screen.getByLabelText("A usual filter") as HTMLSelectElement).value).toBe(MINE);
  expect((screen.getByRole("button", { name: "Keep this filter" }) as HTMLButtonElement).disabled).toBe(true); // it's the one in use
  expect(screen.getByText(/This is the filter in use/)).toBeTruthy();
  expect(calls.length).toBe(0); // opening Settings asks Jira nothing

  fireEvent.change(box, { target: { value: "project = MP" } });
  expect(screen.getByText(/changed it and not kept it yet/)).toBeTruthy();
  expect((screen.getByLabelText("A usual filter") as HTMLSelectElement).value).toBe(""); // a filter of your own
  fireEvent.click(screen.getByRole("button", { name: "Try it" }));
  expect((await screen.findByRole("status")).textContent).toBe("Matches 2 tickets: MP-544, MP-601");
  expect(calls.at(-1)!.url).toBe(`/api/jira/tickets?jql=${encodeURIComponent("project = MP")}`);
  expect(refresh).not.toHaveBeenCalled(); // tried, not kept

  fireEvent.click(screen.getByRole("button", { name: "Keep this filter" }));
  await waitFor(() => expect(refresh).toHaveBeenCalled());
  expect(calls.at(-1)).toEqual({ url: "/api/jira/filter", body: { jql: "project = MP" } });
  expect(screen.getByRole("status").textContent).toContain("Kept.");
  rerender(<JiraFilter kept="project = MP" refresh={refresh} />);
  expect(screen.getByText(/This is the filter in use/)).toBeTruthy();

  // One Jira rejects says why, and isn't kept; a usual filter is one pick away.
  fireEvent.change(box, { target: { value: "project = BROKEN" } });
  fireEvent.click(screen.getByRole("button", { name: "Try it" }));
  expect((await screen.findByRole("alert")).textContent).toContain("Error in the JQL Query");
  fireEvent.change(screen.getByLabelText("A usual filter"), { target: { value: JIRA_PRESETS[1].jql } });
  expect(box.value).toBe(JIRA_PRESETS[1].jql);
  expect(screen.queryByRole("alert")).toBeNull();
});
