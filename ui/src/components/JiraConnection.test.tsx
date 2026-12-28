// Jira on the page: linking the account (the token goes to the camp once and isn't kept in the
// form).
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import type { CampState } from "../types/camp.ts";
import { ConfirmHost } from "./Confirm.tsx";
import { JIRA_PRESETS } from "./JiraFilter.tsx";
import { JiraConnection } from "./JiraConnection.tsx";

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
const off = { jira: { connected: false, siteUrl: null, email: null, displayName: null, source: null, filter: MINE } } as unknown as CampState;
const WRITE_OFF = { on: false, startStatus: "", prStatus: "" };
const on = (source = "saved", filter = MINE, jiraWrite = WRITE_OFF) => ({ jira: { connected: true, siteUrl: "https://team.atlassian.net", email: "me@team.com", displayName: "Ryley A", source, filter }, settings: { jiraWrite } }) as unknown as CampState;
const fill = (label: string, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });

test("linking: the address, email and token are sent to be checked; a refusal is shown and the form stays", async () => {
  const refresh = vi.fn();
  render(<JiraConnection S={off} refresh={refresh} />);
  const link = screen.getByRole("button", { name: "Link Jira" }) as HTMLButtonElement;
  expect(link.disabled).toBe(true); // nothing filled in yet
  fill("Jira address", "team.atlassian.net"); fill("Atlassian account email", "me@team.com"); fill("API token", "tok-123");
  expect((screen.getByLabelText("API token") as HTMLInputElement).type).toBe("password");
  answer = () => ({ status: 400, json: { error: "Jira didn't accept that email and API token." } });
  fireEvent.click(link);
  expect((await screen.findByRole("alert")).textContent).toContain("Jira didn't accept that email and API token.");
  expect(refresh).not.toHaveBeenCalled();

  answer = () => ({ json: on().jira });
  fireEvent.click(screen.getByRole("button", { name: "Link Jira" }));
  await waitFor(() => expect(refresh).toHaveBeenCalled());
  expect(calls.at(-1)).toEqual({ url: "/api/jira", body: { siteUrl: "team.atlassian.net", email: "me@team.com", apiToken: "tok-123" } });
  expect((screen.getByLabelText("API token") as HTMLInputElement).value).toBe(""); // not kept in the page once it's sent
});

test("linked: the connection has no filter of its own, it points at the Tickets page", () => {
  const said = vi.fn();
  window.addEventListener("camp:ask", said);
  render(<JiraConnection S={on()} refresh={() => {}} />);
  expect(screen.queryByLabelText("Filter (JQL)")).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Open Tickets" }));
  expect((said.mock.calls[0][0] as CustomEvent).detail).toEqual({ do: "command", name: "tickets" });
  window.removeEventListener("camp:ask", said);
});

test("linked: it says where and as whom, and can be unlinked; set in the environment, it says to remove it there", async () => {
  const refresh = vi.fn();
  const { rerender } = render(<><JiraConnection S={on()} refresh={refresh} /><ConfirmHost /></>);
  expect(screen.getByText("team.atlassian.net")).toBeTruthy();
  expect(screen.getByText("Ryley A · me@team.com")).toBeTruthy();
  expect(screen.queryByLabelText("API token")).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Unlink" }));
  fireEvent.click(within(await screen.findByRole("alertdialog")).getByRole("button", { name: "Unlink" }));
  await waitFor(() => expect(refresh).toHaveBeenCalled());
  expect(calls.at(-1)).toEqual({ url: "/api/jira", body: { disconnect: true } });
  rerender(<><JiraConnection S={on("environment")} refresh={refresh} /><ConfirmHost /></>);
  expect(screen.queryByRole("button", { name: "Unlink" })).toBeNull();
  expect(screen.getByText(/JIRA_BASE_URL, JIRA_EMAIL and JIRA_API_TOKEN/)).toBeTruthy();
});

test("linked: standup board picker loads boards, saves the choice, and shows Agile errors in plain words", async () => {
  const refresh = vi.fn();
  answer = (url) => {
    if (url === "/api/jira/boards") {
      return { json: { boards: [{ id: 6982, name: "Mira Platform Board", type: "scrum", projectKey: "MP", projectName: "Mira Platform" }] } };
    }
    return { json: { boardId: 6982, people: [], hidden: [] } };
  };
  const { rerender } = render(<JiraConnection S={on()} refresh={refresh} />);
  const select = await screen.findByLabelText("Standup board") as HTMLSelectElement;
  await waitFor(() => expect(screen.getByRole("option", { name: "Mira Platform Board (MP)" })).toBeTruthy());
  expect(select.value).toBe("");

  fireEvent.change(select, { target: { value: "6982" } });
  await waitFor(() => expect(refresh).toHaveBeenCalledTimes(1));
  expect(calls.at(-1)).toEqual({ url: "/api/jira/standup/settings", body: { boardId: 6982 } });

  // Clearing the board sends boardId: null
  const withBoard = { ...on(), settings: { ...on().settings, standup: { boardId: 6982, people: [], hidden: [] } } } as unknown as CampState;
  rerender(<JiraConnection S={withBoard} refresh={refresh} />);
  fireEvent.change(select, { target: { value: "" } });
  await waitFor(() => expect(calls.at(-1)).toEqual({ url: "/api/jira/standup/settings", body: { boardId: null } }));

  // Reloading when Agile API returns 403 surfaces the plain error
  answer = () => ({ status: 400, json: { error: "That Jira account or API token isn't allowed to read boards and sprints (the Agile API)." } });
  fireEvent.click(screen.getByRole("button", { name: "Reload boards" }));
  expect((await screen.findByRole("alert")).textContent).toContain("Agile API");
});

test("letting the crew write to Jira: off until turned on, and the switch says what it allows", async () => {
  const refresh = vi.fn();
  answer = () => ({ json: { on: true } });
  const { rerender } = render(<JiraConnection S={on()} refresh={refresh} />);
  const sw = screen.getByLabelText("Let the crew write to Jira when you ask") as HTMLInputElement;
  expect(sw.checked).toBe(false);
  expect(screen.getByText(/create a ticket, replace a ticket's description\s+or add a comment/)).toBeTruthy();
  fireEvent.click(sw);
  await waitFor(() => expect(refresh).toHaveBeenCalled());
  expect(calls.at(-1)).toEqual({ url: "/api/jira/crew-write", body: { on: true } });
  const S = on();
  rerender(<JiraConnection S={{ ...S, settings: { ...S.settings, jiraCrewWrite: true } } as CampState} refresh={refresh} />);
  expect((screen.getByLabelText("Let the crew write to Jira when you ask") as HTMLInputElement).checked).toBe(true);
  fireEvent.click(screen.getByLabelText("Let the crew write to Jira when you ask"));
  await waitFor(() => expect(calls.at(-1)).toEqual({ url: "/api/jira/crew-write", body: { on: false } }));
});
