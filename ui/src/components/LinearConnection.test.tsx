// Linear on the page: linking with an API key, checking it, unlinking, and the filter kept below.
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import type { CampState, LinearStatus } from "../types/camp.ts";
import { ConfirmHost } from "./Confirm.tsx";
import { LinearConnection } from "./LinearConnection.tsx";

const calls: { url: string; body?: any }[] = [];
let answer: (url: string, body?: any) => { status?: number; json: unknown } = () => ({ json: {} });
beforeEach(() => {
  calls.length = 0;
  answer = (url) => ({ json: url === "/api/linear/teams" ? { teams: [{ key: "ENG", name: "Engineering" }] } : {} });
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
    const body = init?.body ? JSON.parse(String(init.body)) : undefined;
    calls.push({ url, body });
    const a = answer(url, body);
    return new Response(JSON.stringify(a.json), { status: a.status ?? 200 });
  }));
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

const FILTER = { team: "", state: "", assignee: "me", label: "" };
const state = (linear: Partial<LinearStatus>) => ({
  linear: { connected: false, source: null, who: null, filter: FILTER, tokenStore: "keychain", tokenPlace: "the macOS keychain", ...linear },
  settings: { linearWrite: { on: false, startStatus: "", reviewStatus: "", prStatus: "", doneStatus: "" } },
}) as unknown as CampState;
const LINKED = { connected: true, source: "saved", who: { id: "u1", name: "Ryley A", email: "me@team.com", organization: "Team Inc", connected: "2026-11-30T09:00:00.000Z" } } as const;

test("not linked: a password field for the key, where it's kept, and Link sends it once", async () => {
  const refresh = vi.fn();
  render(<LinearConnection S={state({})} refresh={refresh} />);
  const input = screen.getByLabelText("API key") as HTMLInputElement;
  expect(input.type).toBe("password");
  expect(input.closest(".pc-field")!.textContent).toMatch(/Personal API keys.*kept in the macOS keychain\. It's never sent back to this page/);
  const link = screen.getByRole("button", { name: "Link Linear" }) as HTMLButtonElement;
  expect(link.disabled).toBe(true);
  fireEvent.change(input, { target: { value: "lin_api_abc" } });
  fireEvent.click(link);
  await waitFor(() => expect(refresh).toHaveBeenCalled());
  expect(calls[0]).toEqual({ url: "/api/linear", body: { apiKey: "lin_api_abc" } });
  expect(input.value).toBe("");
});

test("a key Linear refuses: the plain error is shown and nothing is refreshed", async () => {
  answer = () => ({ status: 400, json: { error: "Linear doesn't know that key." } });
  const refresh = vi.fn();
  render(<LinearConnection S={state({})} refresh={refresh} />);
  fireEvent.change(screen.getByLabelText("API key"), { target: { value: "nope" } });
  fireEvent.click(screen.getByRole("button", { name: "Link Linear" }));
  expect((await screen.findByRole("alert")).textContent).toContain("Linear doesn't know that key.");
  expect(refresh).not.toHaveBeenCalled();
});

test("linked: who and where the key is; Check shows what Linear says; Unlink asks first", async () => {
  const refresh = vi.fn();
  const { rerender } = render(<><LinearConnection S={state(LINKED)} refresh={refresh} /><ConfirmHost /></>);
  expect(screen.getByText("Team Inc")).toBeTruthy();
  expect(screen.getByText("Ryley A · me@team.com")).toBeTruthy();
  expect(screen.getByText("The API key is kept in the macOS keychain.")).toBeTruthy();
  expect(screen.queryByLabelText("API key")).toBeNull();

  answer = (url) => ({ json: url === "/api/linear" ? { checked: "Linear knows this key as Ryley A (me@team.com)." } : { teams: [] } });
  fireEvent.click(screen.getByRole("button", { name: "Check" }));
  expect((await screen.findByText("Linear knows this key as Ryley A (me@team.com).")).getAttribute("role")).toBe("status");
  expect(calls.find((c) => c.url === "/api/linear")!.body).toEqual({ check: true });

  answer = () => ({ status: 400, json: { error: "Linear refused the key." } });
  fireEvent.click(screen.getByRole("button", { name: "Check" }));
  expect((await screen.findByRole("alert")).textContent).toContain("Linear refused the key.");

  answer = () => ({ json: {} });
  fireEvent.click(screen.getByRole("button", { name: "Unlink" }));
  fireEvent.click(within(await screen.findByRole("alertdialog")).getByRole("button", { name: "Unlink" }));
  await waitFor(() => expect(calls.at(-1)).toEqual({ url: "/api/linear", body: { disconnect: true } }));

  rerender(<><LinearConnection S={state({ ...LINKED, source: "environment" })} refresh={refresh} /><ConfirmHost /></>);
  expect(screen.queryByRole("button", { name: "Unlink" })).toBeNull();
  expect(screen.getByText(/LINEAR_API_KEY/)).toBeTruthy();
});

test("the filter: teams fill the select, Keep sends the four fields and says how many issues match", async () => {
  const refresh = vi.fn();
  answer = (url) => ({ json: url === "/api/linear/teams" ? { teams: [{ key: "ENG", name: "Engineering" }] }
    : { filter: FILTER, words: "", saved: FILTER, more: false, tickets: [{ key: "ENG-1" }, { key: "ENG-2" }] } });
  render(<LinearConnection S={state(LINKED)} refresh={refresh} />);
  await screen.findByRole("option", { name: "Engineering (ENG)" });
  const keep = screen.getByRole("button", { name: "Keep this filter" }) as HTMLButtonElement;
  expect(keep.disabled).toBe(true);
  fireEvent.change(screen.getByLabelText("Team"), { target: { value: "ENG" } });
  fireEvent.change(screen.getByLabelText("Assigned to"), { target: { value: "none" } });
  fireEvent.change(screen.getByLabelText("State"), { target: { value: "In Progress" } });
  fireEvent.change(screen.getByLabelText("Label"), { target: { value: "bug" } });
  fireEvent.click(keep);
  expect((await screen.findByRole("status")).textContent).toContain("Matches 2 issues: ENG-1, ENG-2");
  expect(calls.find((c) => c.url === "/api/linear/filter")!.body).toEqual({ team: "ENG", state: "In Progress", assignee: "none", label: "bug" });
  expect(refresh).toHaveBeenCalled();
});

test("a filter Linear won't run: its message is shown", async () => {
  answer = (url) => ({ status: url === "/api/linear/filter" ? 400 : 200, json: url === "/api/linear/filter" ? { error: "There's no team with the key XYZ." } : { teams: [] } });
  render(<LinearConnection S={state(LINKED)} refresh={() => {}} />);
  fireEvent.change(screen.getByLabelText("State"), { target: { value: "Nowhere" } });
  fireEvent.click(screen.getByRole("button", { name: "Keep this filter" }));
  expect((await screen.findByRole("alert")).textContent).toContain("no team with the key XYZ");
});

test("write-back: the switch posts to Linear's own endpoint", async () => {
  render(<LinearConnection S={state(LINKED)} refresh={() => {}} />);
  fireEvent.click(screen.getByLabelText(/write to Linear/));
  await waitFor(() => expect(calls.some((c) => c.url === "/api/linear/write")).toBe(true));
  expect(calls.find((c) => c.url === "/api/linear/write")!.body.on).toBe(true);
});
