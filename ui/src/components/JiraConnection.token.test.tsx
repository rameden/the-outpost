// Jira on the page, and where its API token is kept: the page says what the camp told it (the
// keychain, the keyring, or a file when the machine has neither), and when the token can't be
// had (a locked keychain, a link from a folder that was moved) it says so in the camp's words
// and still lets you link again or unlink.
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import type { CampState, JiraStatus } from "../types/camp.ts";
import { ConfirmHost } from "./Confirm.tsx";
import { JIRA_PRESETS } from "./JiraFilter.tsx";
import { JiraConnection } from "./JiraConnection.tsx";

const calls: { url: string; body?: any }[] = [];
beforeEach(() => {
  calls.length = 0;
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
    calls.push({ url, body: init?.body ? JSON.parse(String(init.body)) : undefined });
    return new Response("{}", { status: 200 });
  }));
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

const KEYCHAIN = { tokenStore: "keychain", tokenPlace: "the macOS keychain" } as const;
const FILE = { tokenStore: "file", tokenPlace: "camp/.env.secrets.json, a file only you can read" } as const;
const state = (jira: Partial<JiraStatus>) => ({
  jira: { connected: false, siteUrl: null, email: null, displayName: null, source: null, filter: JIRA_PRESETS[0].jql, ...jira },
  settings: { jiraWrite: { on: false, startStatus: "", prStatus: "" } },
}) as unknown as CampState;
const LINKED = { connected: true, siteUrl: "https://team.atlassian.net", email: "me@team.com", displayName: "Ryley A", source: "saved" } as const;
const hint = () => screen.getByLabelText("API token").closest(".pc-field")!.textContent ?? "";

test("not linked: the form says where the token will be kept, and no longer names camp/jira.json", () => {
  const { rerender } = render(<JiraConnection S={state(KEYCHAIN)} refresh={() => {}} />);
  expect(hint()).toMatch(/It's checked with Jira, then kept in the macOS keychain\. It's never sent back to this page or handed to the \w+\./);
  expect(hint()).not.toContain("jira.json");
  expect(screen.queryByRole("button", { name: "Unlink" })).toBeNull();

  // A machine with no credential store: a file, and it says that's why.
  rerender(<JiraConnection S={state(FILE)} refresh={() => {}} />);
  expect(hint()).toMatch(/kept in camp\/\.env\.secrets\.json, a file only you can read \(this machine has no keychain the \w+ can use\)\./);

  // A camp that doesn't say (an older server): nothing is claimed about a file.
  rerender(<JiraConnection S={state({})} refresh={() => {}} />);
  expect(hint()).toMatch(/kept in this machine's credential store\./);
});

test("linked: the card says where the token is; set in the environment, it doesn't", () => {
  const { rerender } = render(<JiraConnection S={state({ ...LINKED, ...KEYCHAIN })} refresh={() => {}} />);
  expect(screen.getByText("The API token is kept in the macOS keychain.")).toBeTruthy();
  expect(screen.queryByRole("status")).toBeNull();
  rerender(<JiraConnection S={state({ ...LINKED, source: "environment" })} refresh={() => {}} />);
  expect(screen.queryByText(/The API token is kept in/)).toBeNull();
});

test("linked, with the token still in camp/jira.json: the card says why it couldn't be moved", () => {
  const problem = "Jira's API token is still in camp/jira.json: it couldn't be moved to the macOS keychain (the keychain is locked). Jira works as before, and the move is tried again every few minutes.";
  render(<JiraConnection S={state({ ...LINKED, ...KEYCHAIN, problem })} refresh={() => {}} />);
  expect(screen.getByRole("status").textContent).toContain(problem);
  expect(screen.queryByText(/The API token is kept in/)).toBeNull(); // (it isn't there yet)
  expect(screen.getByRole("button", { name: "Unlink" })).toBeTruthy();
});

test("linked, but the keychain is locked: it says whose link and what's wrong, and you can link again or unlink", async () => {
  const refresh = vi.fn();
  const problem = "Jira is linked, but its API token can't be read from the macOS keychain: the keychain is locked (as it is over ssh, or before you've logged in at the Mac). Once that's put right Jira works again by itself, within a few minutes; or link Jira again in Settings → Connectors.";
  render(<><JiraConnection S={state({ ...LINKED, ...KEYCHAIN, connected: false, problem })} refresh={refresh} /><ConfirmHost /></>);
  expect(screen.getByRole("status").textContent).toContain(problem);
  expect(screen.getByText("Ryley A · me@team.com · team.atlassian.net")).toBeTruthy();
  expect(screen.queryByText("Linked")).toBeNull();
  expect(screen.getByLabelText("API token")).toBeTruthy(); // the form, to link again
  fireEvent.click(screen.getByRole("button", { name: "Unlink" }));
  fireEvent.click(within(await screen.findByRole("alertdialog")).getByRole("button", { name: "Unlink" }));
  await waitFor(() => expect(refresh).toHaveBeenCalled());
  expect(calls.at(-1)).toEqual({ url: "/api/jira", body: { disconnect: true } });
});

test("unlinked, but the token wouldn't leave the keychain: it's said above the form", () => {
  const problem = "Jira is unlinked, but its API token couldn't be removed from the macOS keychain: the keychain is locked. It's tried again every few minutes; you can also remove it there yourself (the item \"outpost.mae.0123456789\").";
  render(<JiraConnection S={state({ ...KEYCHAIN, problem })} refresh={() => {}} />);
  expect(screen.getByRole("status").textContent).toContain(problem);
  expect(screen.queryByRole("button", { name: "Unlink" })).toBeNull(); // (nothing is linked)
});
