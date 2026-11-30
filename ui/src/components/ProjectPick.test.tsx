// The project a new conversation starts in, beside the message box, and the suggestion to make
// the project most of your conversations are in the default.
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
import type { Project } from "../types/camp.ts";
import { ProjectPick } from "./ProjectPick.tsx";
import { DefaultProjectHint } from "./DefaultProjectHint.tsx";

afterEach(() => { cleanup(); localStorage.clear(); });
const projects = [{ id: "general", name: "General" }, { id: "p1", name: "Mae" }, { id: "p2", name: "Site" }] as Project[];

test("with nothing picked it says No project, and General isn't offered", () => {
  render(<ProjectPick projects={projects} onPick={vi.fn()} onDefault={vi.fn()} />);
  fireEvent.click(screen.getByRole("button", { name: "Project for this conversation: none" }));
  expect(screen.getAllByRole("menuitemradio").map((b) => b.textContent)).toEqual(["No projectdefault", "Mae", "Site"]);
});

test("picking a project starts the conversation there; the default can be set and taken off", () => {
  const onPick = vi.fn(), onDefault = vi.fn();
  const { rerender } = render(<ProjectPick projects={projects} onPick={onPick} onDefault={onDefault} />);
  fireEvent.click(screen.getByRole("button", { name: /Project for this conversation/ }));
  fireEvent.click(screen.getByRole("menuitemradio", { name: "Mae" }));
  expect(onPick).toHaveBeenCalledWith("p1");

  rerender(<ProjectPick projects={projects} current="p1" onPick={onPick} onDefault={onDefault} />);
  fireEvent.click(screen.getByRole("button", { name: "Project for this conversation: Mae" }));
  fireEvent.click(screen.getByRole("menuitem", { name: "Start new chats in Mae by default" }));
  expect(onDefault).toHaveBeenCalledWith("p1");

  rerender(<ProjectPick projects={projects} current="p1" defaultId="p1" onPick={onPick} onDefault={onDefault} />);
  fireEvent.click(screen.getByRole("button", { name: "Project for this conversation: Mae" }));
  fireEvent.click(screen.getByRole("menuitem", { name: "Stop starting new chats in Mae" }));
  expect(onDefault).toHaveBeenLastCalledWith(undefined);
});

test("the suggestion sets the default, and Not now puts it away for that project", () => {
  const onSet = vi.fn();
  const { unmount } = render(<DefaultProjectHint project={{ id: "p1", name: "Mae" }} onSet={onSet} />);
  fireEvent.click(screen.getByRole("button", { name: "Make it the default" }));
  expect(onSet).toHaveBeenCalledWith("p1");
  fireEvent.click(screen.getByRole("button", { name: "Not now" }));
  expect(screen.queryByRole("group", { name: "Suggestion" })).toBeNull();
  unmount();
  render(<DefaultProjectHint project={{ id: "p1", name: "Mae" }} onSet={onSet} />);
  expect(screen.queryByRole("group", { name: "Suggestion" })).toBeNull(); // still away
});
