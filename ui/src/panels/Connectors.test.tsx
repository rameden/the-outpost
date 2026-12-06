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
    { name: "notes", agents: [], allowWrite: false, state: "error", error: "The server stopped.", tools: [] },
    { name: "github", agents: [], allowWrite: true, state: "connected", tools: [{ name: "list_issues", write: false }] },
  ],
}) as unknown as CampState;

test("each MCP server has a Reconnect button, which starts that server again", async () => {
  show("connectors", withServers());
  const buttons = screen.getAllByRole("button", { name: "Reconnect" });
  expect(buttons).toHaveLength(2);
  fireEvent.click(buttons[0]);
  await waitFor(() => expect(posts).toContainEqual({ path: "/api/mcp/reconnect", body: { name: "notes" } }));
});

test("with no servers yet, it no longer says to restart the camp", () => {
  show("connectors");
  expect(screen.getByText(/No connectors yet/)).toBeTruthy();
  expect(screen.queryByText(/restart the/)).toBeNull();
  expect(screen.getByText(/press Reconnect on it/)).toBeTruthy();
});
