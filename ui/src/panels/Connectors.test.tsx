// Settings → Connectors, the MCP servers: each can be started again from here.
import { cleanup, fireEvent, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import type { CampState } from "../types/camp.ts";
import { camp, posts, show, stubPosts } from "../settings/settings.fixtures.tsx";

beforeEach(stubPosts);
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

const withServers = () => ({
  ...camp(),
  connectors: [
    { name: "notes", kind: "local", agents: [], allowWrite: false, state: "error", error: "The server stopped.", tools: [] },
    { name: "github", kind: "remote", host: "mcp.example.com", agents: [], allowWrite: true, state: "connected", tools: [{ name: "list_issues", write: false }] },
  ],
}) as unknown as CampState;

test("each MCP server has a Reconnect button, which starts that server again", async () => {
  show("connectors", withServers());
  const buttons = screen.getAllByRole("button", { name: "Reconnect" });
  expect(buttons).toHaveLength(2);
  fireEvent.click(buttons[0]);
  await waitFor(() => expect(posts).toContainEqual({ path: "/api/mcp/reconnect", body: { name: "notes" } }));
});

test("a server says whether it's local or remote, and a remote one where it is", () => {
  show("connectors", withServers());
  const cards = screen.getAllByRole("listitem").filter((li) => li.className === "card");
  expect(cards[0].textContent).toContain("Local");
  expect(cards[0].textContent).not.toContain("At ");
  expect(cards[1].textContent).toContain("Remote");
  expect(cards[1].textContent).toContain("At mcp.example.com");
});

test("with no servers yet, it no longer says to restart the camp", () => {
  show("connectors");
  expect(screen.getByText(/No connectors yet/)).toBeTruthy();
  expect(screen.queryByText(/restart the/)).toBeNull();
  expect(screen.getByText(/press Reconnect on it/)).toBeTruthy();
});

const withOAuth = () => ({
  ...camp(),
  connectors: [
    { name: "tracker", kind: "remote", host: "mcp.example.com", auth: "oauth", signedIn: false, agents: [], allowWrite: false, state: "signin", error: "It needs you to sign in.", tools: [] },
    { name: "wiki", kind: "remote", host: "wiki.example.com", auth: "oauth", signedIn: true, scope: "read", agents: [], allowWrite: false, state: "connected", tools: [] },
    { name: "keyed", kind: "remote", host: "api.example.com", auth: "none", agents: [], allowWrite: false, state: "connected", tools: [] },
  ],
}) as unknown as CampState;

test("a server that signs you in says so plainly, with Sign in, and Sign out once you have", async () => {
  show("connectors", withOAuth());
  const cards = screen.getAllByRole("listitem").filter((li) => li.className === "card");
  expect(cards[0].textContent).toContain("Sign in needed");
  expect(cards[0].textContent).toContain("You haven't signed in to it yet.");
  expect(cards[1].textContent).toContain("signed in · allowed: read");
  expect(cards[2].textContent).not.toContain("OAuth");
  expect(screen.getAllByRole("button", { name: "Sign in" })).toHaveLength(1);
  const out = screen.getAllByRole("button", { name: "Sign out" });
  expect(out).toHaveLength(1);
  fireEvent.click(out[0]);
  await waitFor(() => expect(posts).toContainEqual({ path: "/api/mcp/signout", body: { name: "wiki" } }));
});

test("Sign in asks for the server's sign-in page and opens it in the tab it made", async () => {
  const tab = { opener: {}, location: { href: "" }, close: vi.fn() };
  vi.stubGlobal("open", vi.fn(() => tab));
  show("connectors", withOAuth());
  fireEvent.click(screen.getByRole("button", { name: "Sign in" }));
  await waitFor(() => expect(posts).toContainEqual({ path: "/api/mcp/signin", body: { name: "tracker", origin: window.location.origin } }));
});
