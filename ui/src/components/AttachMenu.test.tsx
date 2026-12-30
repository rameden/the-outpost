// The + menu's fly-out panels: a row opens its panel beside the menu; the crew panel filters as
// you type and picks with Enter; resting on another row swaps or closes the panel.

import { useState } from "react";
import { afterEach, expect, test, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { AttachMenu, type MenuView } from "./AttachMenu.tsx";
import type { CampState, RepoInfo } from "../types/camp.ts";

afterEach(() => { cleanup(); vi.useRealTimers(); });

const S = {
  characters: [
    { id: "quartermaster", name: "Quartermaster", emoji: "🧭", role: "Plans" },
    { id: "scout", name: "Scout", emoji: "🏹", role: "Researches" },
    { id: "scribe", name: "Scribe", emoji: "🪶", role: "Writes" },
  ],
  links: [],
} as unknown as CampState;

const repo = { link: "web", branch: "main", access: "write", worktrees: [{ path: "/w/web/fix-nav", branch: "fix-nav" }] } as unknown as RepoInfo;

function show(repos: RepoInfo[] = [], state: CampState = S) {
  const onTalkTo = vi.fn();
  const onWork = vi.fn();
  const noop = () => {};
  function Harness() {
    const [view, setView] = useState<MenuView>("main");
    return <AttachMenu anchor={document.body} S={state} view={view} setView={setView} repos={repos} work={{}} workLocked={false} onWork={onWork} onClose={noop} onTalkTo={onTalkTo} onPick={noop} onPaste={noop}
      onUrl={noop} />;
  }
  render(<Harness />);
  return { onTalkTo, onWork };
}

test("the crew flies out from its row, and Enter picks the lit one", () => {
  const { onTalkTo } = show();
  expect(screen.queryByRole("listbox")).toBeNull();
  fireEvent.click(screen.getByRole("menuitem", { name: "Crew" }));
  const search = screen.getByRole("combobox", { name: "Find a crew member" });
  expect(screen.getAllByRole("option").map((o) => o.querySelector(".pc-combo__label")?.textContent)).toEqual(["Quartermaster", "Scout", "Scribe"]);
  // Each row leads with the member's picture, and says only their @name after it (the lead's row says nothing more).
  expect(screen.getAllByRole("option").map((o) => o.firstElementChild?.getAttribute("data-crew"))).toEqual(["quartermaster", "scout", "scribe"]);
  expect(screen.getAllByRole("option").map((o) => o.querySelector(".pc-meta")?.textContent)).toEqual([undefined, "@scout", "@scribe"]);
  fireEvent.keyDown(search, { key: "ArrowDown" });
  fireEvent.keyDown(search, { key: "Enter" });
  expect(onTalkTo).toHaveBeenCalledWith("scout");
});

test("typing narrows the crew, and the Quartermaster means no one in particular", () => {
  const { onTalkTo } = show();
  fireEvent.click(screen.getByRole("menuitem", { name: "Crew" }));
  const search = screen.getByRole("combobox", { name: "Find a crew member" });
  fireEvent.change(search, { target: { value: "scri" } });
  expect(screen.getAllByRole("option")).toHaveLength(1);
  fireEvent.change(search, { target: { value: "" } });
  fireEvent.mouseDown(screen.getAllByRole("option")[0]);
  expect(onTalkTo).toHaveBeenCalledWith(null);
});

test("under a theme pack, picking someone puts in the handle the row shows, not their id", () => {
  const starship = { ...S, characters: [
    { id: "quartermaster", name: "Commander", emoji: "🚀", role: "Plans" },
    { id: "wizard", name: "Test Pilot", emoji: "🛸", role: "Tests" },
  ] } as unknown as CampState;
  const { onTalkTo } = show([], starship);
  fireEvent.click(screen.getByRole("menuitem", { name: "Crew" }));
  expect(screen.getAllByRole("option")[1].textContent).toContain("@testpilot");
  fireEvent.mouseDown(screen.getAllByRole("option")[1]);
  expect(onTalkTo).toHaveBeenCalledWith("testpilot");
});

test("URL opens its own panel; folders are linked in Settings, and there are no prompt snippets here", () => {
  show();
  fireEvent.click(screen.getByRole("menuitem", { name: "URL" }));
  expect(screen.getByRole("dialog", { name: "Attach a link" })).toBeTruthy();
  expect(screen.queryByRole("menuitem", { name: "Link a folder" })).toBeNull();
  expect(screen.queryByRole("menuitem", { name: "Prompt snippets" })).toBeNull();
});

test("resting on a plain row puts the panel away, but only after a moment", () => {
  vi.useFakeTimers();
  show();
  fireEvent.click(screen.getByRole("menuitem", { name: "Crew" }));
  fireEvent.mouseOver(screen.getByRole("menuitem", { name: "Files…" }));
  expect(screen.queryByRole("listbox")).toBeTruthy(); // a pointer just passing over doesn't close it
  act(() => { vi.advanceTimersByTime(200); });
  expect(screen.queryByRole("listbox")).toBeNull();
});

test("the left arrow in a panel goes back to the menu", () => {
  show();
  fireEvent.click(screen.getByRole("menuitem", { name: "Crew" }));
  fireEvent.keyDown(screen.getByRole("combobox", { name: "Find a crew member" }), { key: "ArrowLeft" });
  expect(screen.queryByRole("listbox")).toBeNull();
});

test("the branch row shows where the next request works, and its panel changes it", () => {
  const { onWork } = show([repo]);
  const row = screen.getByRole("menuitem", { name: /Branch/ });
  expect(row.textContent).toContain("main");
  fireEvent.click(row);
  expect(screen.getAllByRole("radio").map((o) => o.textContent?.trim())).toEqual(["Branch", "Worktree"]);
  expect(screen.getByRole("radio", { name: "Branch" }).getAttribute("aria-checked")).toBe("true");
  expect(document.activeElement).toBe(screen.getByRole("radio", { name: "Branch" })); // the panel opens on the choice that's made
  fireEvent.click(screen.getByRole("button", { name: /^Pick or make a worktree of web/ }));
  fireEvent.click(screen.getByRole("menuitemradio", { name: "fix-nav" }));
  expect(onWork).toHaveBeenCalledWith("web", "/w/web/fix-nav");
});

test("no linked repositories, no branch row", () => {
  show();
  expect(screen.queryByRole("menuitem", { name: /Branch/ })).toBeNull();
});

test("a tracker's panel, while it isn't linked, leads to its own tile on Connectors", () => {
  const noop = () => {}, onConnectJira = vi.fn();
  const menu = (view: MenuView) => <AttachMenu anchor={document.body} S={S} view={view} setView={noop} repos={[]} work={{}} workLocked={false} onWork={noop} onClose={noop} onTalkTo={noop} onPick={noop} onPaste={noop}
    onUrl={noop} onJira={noop} onLinear={noop} onConnectJira={onConnectJira} />;
  const { rerender } = render(menu("jira"));
  fireEvent.click(screen.getByRole("button", { name: "Link Jira in Settings" }));
  expect(onConnectJira).toHaveBeenLastCalledWith("jira");
  rerender(menu("linear"));
  fireEvent.click(screen.getByRole("button", { name: "Link Linear in Settings" }));
  expect(onConnectJira).toHaveBeenLastCalledWith("linear");
});

test("a tracker has a row only while it's linked", () => {
  const noop = () => {};
  const menu = (state: CampState) => <AttachMenu anchor={document.body} S={state} view="main" setView={noop} repos={[]} work={{}} workLocked={false} onWork={noop} onClose={noop} onTalkTo={noop} onPick={noop} onPaste={noop}
    onUrl={noop} onJira={noop} onLinear={noop} />;
  const { rerender } = render(menu(S));
  expect(screen.queryByRole("menuitem", { name: "Jira ticket" })).toBeNull();
  expect(screen.queryByRole("menuitem", { name: "Linear issue" })).toBeNull();
  rerender(menu({ ...S, linear: { connected: true } } as unknown as CampState));
  expect(screen.queryByRole("menuitem", { name: "Jira ticket" })).toBeNull();
  expect(screen.getByRole("menuitem", { name: "Linear issue" })).toBeTruthy();
  rerender(menu({ ...S, jira: { connected: true }, linear: { connected: true } } as unknown as CampState));
  expect(screen.getByRole("menuitem", { name: "Jira ticket" })).toBeTruthy();
});
