// The command palette: type to narrow, arrows and Enter to go, files found by name in the
// folders attached where you are.
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { matches, Palette, score, type PaletteItem } from "./Palette.tsx";

const gets: string[] = [];
beforeEach(() => {
  gets.length = 0;
  vi.useFakeTimers();
  vi.stubGlobal("fetch", vi.fn(async (url: string) => {
    gets.push(url);
    return new Response(JSON.stringify({ files: url.includes("q=butt") ? ["src/components/Button.tsx", "docs/buttons.md"] : [] }));
  }));
});
afterEach(() => { cleanup(); vi.useRealTimers(); vi.unstubAllGlobals(); });

function show(start = "", roots = [{ link: "demo" }]) {
  const ran: string[] = [], onClose = vi.fn(), onOpenFile = vi.fn();
  const item = (id: string, group: PaletteItem["group"], label: string, hint?: string): PaletteItem => ({ id, group, label, hint, icon: "file", run: () => ran.push(id) });
  const items = [item("do:new", "Do", "Start a new conversation", "/new"), item("do:focus", "Do", "Close the history, files and terminal", "/focus"),
    item("c:1", "Conversations", "Fix the flaky test", "mi-web-app"), item("c:2", "Conversations", "Rebuild the UI", "General"), item("p:1", "Projects", "mi-web-app", "links/mi-web-app")];
  render(<Palette items={items} roots={roots} start={start} onOpenFile={onOpenFile} onClose={onClose} />);
  const box = screen.getByRole("combobox") as HTMLInputElement;
  const options = () => screen.queryAllByRole("option").map((o) => o.querySelector(".pc-palette__label")!.textContent);
  return { ran, onClose, onOpenFile, box, options };
}

test("everything is offered to begin with, and typing narrows it by every word", () => {
  const { box, options } = show();
  expect(options()).toEqual(["Start a new conversation", "Close the history, files and terminal", "Fix the flaky test", "Rebuild the UI", "mi-web-app"]);
  fireEvent.change(box, { target: { value: "flaky mi-web" } }); // the title and its project
  expect(options()).toEqual(["Fix the flaky test"]);
  fireEvent.change(box, { target: { value: "/focus" } });       // a command, by what you'd type
  expect(options()).toEqual(["Close the history, files and terminal"]);
  expect(matches({ label: "Rebuild the UI", hint: "General" }, "ui GEN")).toBe(true);
  expect(matches({ label: "Rebuild the UI" }, "ui zzz")).toBe(false);
});

test("arrows move, Enter goes there and closes, Escape just closes", () => {
  const { box, ran, onClose } = show();
  fireEvent.keyDown(box, { key: "ArrowDown" });
  fireEvent.keyDown(box, { key: "ArrowDown" });
  expect(screen.getAllByRole("option")[2].getAttribute("aria-selected")).toBe("true");
  fireEvent.keyDown(box, { key: "ArrowUp" });
  fireEvent.keyDown(box, { key: "Enter" });
  expect(ran).toEqual(["do:focus"]);
  expect(onClose).toHaveBeenCalledTimes(1);
  fireEvent.keyDown(box, { key: "Escape" });
  expect(onClose).toHaveBeenCalledTimes(2);
});

test("files are looked for by name once there's enough to go on, and open in the viewer", async () => {
  const { box, options, onOpenFile } = show();
  fireEvent.change(box, { target: { value: "b" } });
  await act(async () => { await vi.advanceTimersByTimeAsync(200); });
  expect(gets).toEqual([]); // one letter: not yet
  fireEvent.change(box, { target: { value: "butt" } });
  await act(async () => { await vi.advanceTimersByTimeAsync(200); });
  expect(gets).toEqual(["/api/tree/find?link=demo&path=&q=butt"]);
  expect(options()).toEqual(["Button.tsx", "buttons.md"]);
  expect(screen.getAllByRole("option")[0].textContent).toContain("links/demo/src/components");
  fireEvent.keyDown(box, { key: "Enter" });
  expect(onOpenFile).toHaveBeenCalledWith({ link: "demo" }, "src/components/Button.tsx");
});

test("with no folder attached, files aren't looked for; opened with words, it starts from them", async () => {
  const { box, options } = show("rebuild", []);
  expect(box.value).toBe("rebuild");
  expect(options()).toEqual(["Rebuild the UI"]);
  await act(async () => { await vi.advanceTimersByTimeAsync(200); });
  expect(gets).toEqual([]);
});

// Settings, Activity, Tickets, Notes and Memory are found by typing; the box opens short.
function showMore(extra: Partial<Parameters<typeof Palette>[0]> = {}) {
  const ran: string[] = [], onOpenTicket = vi.fn();
  const item = (id: string, group: PaletteItem["group"], label: string, hint?: string): PaletteItem => ({ id, group, label, hint, icon: "file", run: () => ran.push(id) });
  const items = [item("do:new", "Do", "Start a new conversation", "/new"),
    item("s:limits", "Settings", "Settings: Limits & budget", "Safety"), item("s:memory", "Settings", "Settings: Memory", "Knowledge"),
    item("a:usage", "Activity", "Activity: Usage"), item("a:inbox", "Activity", "Activity: Inbox"),
    item("t:MAE-1", "Tickets", "MAE-1: Write the tour", "Mae"), item("n:1", "Notes", "Release checklist", "Note"),
    item("m:1", "Memory", "Prefers short answers", "You"),
    ...Array.from({ length: 9 }, (_, i) => item(`t:MAE-${i + 10}`, "Tickets", `MAE-${i + 10}: Chore ${i}`, "Mae"))];
  render(<Palette items={items} roots={[]} trackers={{ jira: true, linear: true }} onOpenTicket={onOpenTicket} onOpenFile={() => {}} onClose={() => {}} {...extra} />);
  const box = screen.getByRole("combobox") as HTMLInputElement;
  const options = () => screen.queryAllByRole("option").map((o) => o.querySelector(".pc-palette__label")!.textContent);
  return { ran, onOpenTicket, box, options };
}

test("the quiet groups wait for a word, then each is capped; Enter jumps straight to a Settings section", () => {
  const { box, options, ran } = showMore();
  expect(options()).toEqual(["Start a new conversation"]); // nothing from the quiet groups yet
  fireEvent.change(box, { target: { value: "limits" } });
  expect(options()).toEqual(["Settings: Limits & budget"]);
  fireEvent.keyDown(box, { key: "Enter" });
  expect(ran).toEqual(["s:limits"]);
  fireEvent.change(box, { target: { value: "activity" } });
  expect(options()).toEqual(["Activity: Usage", "Activity: Inbox"]);
  fireEvent.change(box, { target: { value: "note" } });
  expect(options()).toEqual(["Release checklist"]);
  fireEvent.change(box, { target: { value: "short" } });
  expect(options()).toEqual(["Prefers short answers"]);
  fireEvent.change(box, { target: { value: "mae" } }); // ten Mae tickets match: five show
  expect(options().length).toBe(5);
});

test("Jira tickets and Linear issues are found by key or title once two letters are typed, and open on the Tickets page", async () => {
  vi.stubGlobal("fetch", vi.fn(async (url: string) => {
    gets.push(url);
    const found = !url.includes("q=nav") ? [] : url.startsWith("/api/linear") ? [{ key: "ENG-7", summary: "Nav in Linear" }] : [{ key: "MP-601", summary: "Fix the nav" }];
    return new Response(JSON.stringify({ issues: found }));
  }));
  const { box, options, onOpenTicket } = showMore();
  fireEvent.change(box, { target: { value: "nav" } });
  await act(async () => { await vi.advanceTimersByTimeAsync(300); });
  expect(gets).toEqual(["/api/jira/issues?q=nav", "/api/linear/issues?q=nav"]);
  expect(options()).toEqual(["MP-601: Fix the nav", "ENG-7: Nav in Linear"]);
  fireEvent.keyDown(box, { key: "Enter" });
  expect(onOpenTicket).toHaveBeenCalledWith({ key: "MP-601", tracker: "jira" });
  fireEvent.keyDown(box, { key: "ArrowDown" });
  fireEvent.keyDown(box, { key: "Enter" });
  expect(onOpenTicket).toHaveBeenLastCalledWith({ key: "ENG-7", tracker: "linear" });
});

// Loose matching, best first; / for the commands only; the pages and the crew to go to.
function showAll() {
  const ran: string[] = [];
  const item = (id: string, group: PaletteItem["group"], label: string, hint?: string): PaletteItem => ({ id, group, label, hint, icon: "file", run: () => ran.push(id) });
  const items = [item("do:new", "Do", "Start a new conversation", "/new"), item("do:focus", "Do", "Close the history, files and terminal", "/focus"),
    ...Array.from({ length: 9 }, (_, i) => item(`do:x${i}`, "Do", `Command ${i}`, `/x${i}`)),
    item("page:Today", "Pages", "Today"), item("page:Memory: map", "Pages", "Memory: map"), item("page:Release notes", "Pages", "Release notes"),
    item("crew:scout", "Crew", "Scout", "Finds things out"), item("crew:scribe", "Crew", "Scribe", "Writes it up"),
    item("c:1", "Conversations", "Notes on the release", "General")];
  render(<Palette items={items} roots={[]} onOpenFile={() => {}} onClose={() => {}} />);
  const box = screen.getByRole("combobox") as HTMLInputElement;
  const options = () => screen.queryAllByRole("option").map((o) => o.querySelector(".pc-palette__label")!.textContent);
  return { ran, box, options };
}

test("loose matching: each word's letters in order from a word's start, and the closest match first", () => {
  expect(matches({ label: "Start a new conversation" }, "nw conv")).toBe(true);
  expect(matches({ label: "Start a new conversation" }, "nconv")).toBe(true);    // n·ew conv·ersation
  expect(matches({ label: "Start a new conversation" }, "tartnew")).toBe(false); // starts mid-word
  expect(matches({ label: "Start a new conversation" }, "conv zz")).toBe(false); // every word has to be found
  expect(score({ label: "Scout" }, "sc")).toBeGreaterThan(score({ label: "Describe", hint: "a scene" }, "sc"));
  expect(score({ label: "Release notes" }, "release")).toBeGreaterThan(score({ label: "Notes on the release" }, "release"));
  const { box, options, ran } = showAll();
  fireEvent.change(box, { target: { value: "release" } });
  expect(options()).toEqual(["Release notes", "Notes on the release"]); // the group with the closer match comes first
  fireEvent.change(box, { target: { value: "scr" } });
  expect(options()[0]).toBe("Scribe"); // s·c·r in "Start a new conversation" too, further down
  fireEvent.keyDown(box, { key: "Enter" });
  expect(ran).toEqual(["crew:scribe"]);
});

test("the pages and the crew are offered from the start; / lists every command, and only commands", () => {
  const { box, options } = showAll();
  const first = options();
  expect(first).toContain("Today");
  expect(first).toContain("Scout");
  expect(first.filter((o) => o?.startsWith("Command")).length).toBe(5); // seven commands a group, unasked
  fireEvent.change(box, { target: { value: "/" } }); // what /help opens on
  expect(options().length).toBe(11);
  expect(options()).not.toContain("Today");
  fireEvent.change(box, { target: { value: "/nw" } });
  expect(options()).toEqual(["Start a new conversation"]);
});

test("the list is a proper listbox: the box names the active option, and PageDown/End move far", () => {
  const { box } = showAll();
  const id = (i: number) => screen.getAllByRole("option")[i].id;
  expect(box.getAttribute("aria-activedescendant")).toBe(id(0));
  fireEvent.keyDown(box, { key: "PageDown" });
  expect(box.getAttribute("aria-activedescendant")).toBe(id(8));
  fireEvent.keyDown(box, { key: "End", ctrlKey: true });
  const all = screen.getAllByRole("option");
  expect(all.at(-1)!.getAttribute("aria-selected")).toBe("true");
  expect(all.every((o) => o.tabIndex === -1)).toBe(true); // Tab doesn't wander the list; arrows do
  fireEvent.keyDown(box, { key: "Home", ctrlKey: true });
  expect(all[0].getAttribute("aria-selected")).toBe("true");
});
