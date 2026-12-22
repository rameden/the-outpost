// The panels around the conversation: which are open (and remembered), the shortcuts that toggle
// them, and focus mode, which closes the open ones and brings back the same ones.
import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { usePanels } from "./usePanels.ts";
import { CREW_BROWSING, OPEN_BROWSER } from "../../services/bus.service.ts";
import { unsaved } from "../../stores/unsaved.store.ts";
import { defaultLayout, removeZone, saveLayout, zoneOf } from "../../utils/layout.ts";

beforeEach(() => { localStorage.clear(); });
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

const press = (init: KeyboardEventInit) => act(() => { window.dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, cancelable: true, ...init })); });
const ctrlBacktick = () => press({ ctrlKey: true, code: "Backquote" });
const ctrlShiftE = () => press({ ctrlKey: true, shiftKey: true, code: "KeyE" });
const kept = (key: string, value: string) => localStorage.setItem(key, value);

test("each panel starts as it was left in this browser", () => {
  kept("camp-term-open", "1"); kept("camp-notes-open", "1"); kept("camp-files-open-pane", "0"); kept("camp-history-open", "0");
  const { result } = renderHook(() => usePanels(true));
  expect(result.current.stateOf("terminal")).toBe("shown");
  expect(result.current.stateOf("notes")).toBe("shown");
  expect(result.current.stateOf("files")).toBe("collapsed");
  expect(result.current.stateOf("history")).toBe("collapsed");
  expect(result.current.stateOf("chat")).toBe("shown"); // the rest of the page isn't a panel
});

test("Ctrl+` shows and hides the terminal, and remembers it", () => {
  const { result } = renderHook(() => usePanels(false));
  expect(result.current.stateOf("terminal")).toBe("collapsed");
  ctrlBacktick();
  expect(result.current.stateOf("terminal")).toBe("shown");
  expect(localStorage.getItem("camp-term-open")).toBe("1");
  ctrlBacktick();
  expect(result.current.stateOf("terminal")).toBe("collapsed");
  expect(localStorage.getItem("camp-term-open")).toBe("0");
});

test("the files shortcut works only when a folder is attached", () => {
  const without = renderHook(() => usePanels(false));
  ctrlShiftE();
  expect(localStorage.getItem("camp-files-open-pane")).toBeNull();
  expect(without.result.current.stateOf("files")).toBe("hidden");
  without.unmount();
  const withFolder = renderHook(() => usePanels(true));
  expect(withFolder.result.current.stateOf("files")).toBe("collapsed");
  ctrlShiftE();
  expect(withFolder.result.current.stateOf("files")).toBe("shown");
  expect(localStorage.getItem("camp-files-open-pane")).toBe("1");
});

test("showFiles opens the files panel and leaves it open when asked again", () => {
  const { result } = renderHook(() => usePanels(true));
  act(() => result.current.showFiles());
  act(() => result.current.showFiles());
  expect(result.current.stateOf("files")).toBe("shown");
});

test("notes open and close, remembered", () => {
  const { result } = renderHook(() => usePanels(false));
  act(() => result.current.showNotes(true));
  expect(result.current.notesOpen).toBe(true);
  expect(localStorage.getItem("camp-notes-open")).toBe("1");
  act(() => result.current.toggleNotes());
  expect(result.current.notesOpen).toBe(false);
  expect(localStorage.getItem("camp-notes-open")).toBe("0");
});

test("history starts open on a wide page and closed on a narrow one, unless you chose", () => {
  vi.stubGlobal("matchMedia", () => ({ matches: false }));
  expect(renderHook(() => usePanels(false)).result.current.stateOf("history")).toBe("shown");
  cleanup();
  vi.stubGlobal("matchMedia", (q: string) => ({ matches: q.includes("860px") }));
  expect(renderHook(() => usePanels(false)).result.current.stateOf("history")).toBe("collapsed");
  cleanup();
  kept("camp-history-open", "1");
  expect(renderHook(() => usePanels(false)).result.current.stateOf("history")).toBe("shown");
});

test("history toggles and remembers", () => {
  vi.stubGlobal("matchMedia", () => ({ matches: false }));
  const { result } = renderHook(() => usePanels(false));
  act(() => result.current.toggleHistory());
  expect(result.current.stateOf("history")).toBe("collapsed");
  expect(localStorage.getItem("camp-history-open")).toBe("0");
});

test("focus mode closes the open panels, and doing it again brings back the same ones", () => {
  kept("camp-history-open", "1"); kept("camp-files-open-pane", "1"); kept("camp-term-open", "0"); kept("camp-notes-open", "0");
  const { result } = renderHook(() => usePanels(true));
  expect(result.current.focused).toBe(false);
  act(() => result.current.toggleFocus());
  expect(result.current.focused).toBe(true);
  expect(result.current.stateOf("history")).toBe("collapsed");
  expect(result.current.stateOf("files")).toBe("collapsed");
  expect(localStorage.getItem("camp-focus-closed")).toBe("history,files");
  act(() => result.current.toggleFocus());
  expect(result.current.focused).toBe(false);
  expect(result.current.stateOf("history")).toBe("shown");
  expect(result.current.stateOf("files")).toBe("shown");
  expect(result.current.stateOf("terminal")).toBe("collapsed"); // it wasn't open, so it isn't brought back
});

test("a folder-less files panel doesn't count as open for focus mode", () => {
  kept("camp-history-open", "0"); kept("camp-files-open-pane", "1"); kept("camp-term-open", "0"); kept("camp-notes-open", "0");
  const { result } = renderHook(() => usePanels(false));
  expect(result.current.focused).toBe(true);
});

test("the layout editor opens and closes", () => {
  const { result } = renderHook(() => usePanels(false));
  act(() => result.current.setLayoutEditor({ select: "z6" }));
  expect(result.current.layoutEditor).toEqual({ select: "z6" });
  act(() => result.current.closeLayoutEditor());
  expect(result.current.layoutEditor).toBeNull();
});

test("a crew member opening a page doesn't open the browser; \"Open the browser\" in the conversation does", () => {
  const { result } = renderHook(() => usePanels(false));
  expect(result.current.browserOpen).toBe(false);
  act(() => { window.dispatchEvent(new Event(CREW_BROWSING)); });
  expect(result.current.browserOpen).toBe(false);
  expect(localStorage.getItem("camp-browser-open")).toBeNull();
  act(() => { window.dispatchEvent(new Event(OPEN_BROWSER)); });
  expect(result.current.browserOpen).toBe(true);
  expect(localStorage.getItem("camp-browser-open")).toBe("1");
});

test("the browser is one switch, remembered: open, closed, or turned over", () => {
  kept("camp-browser-open", "1");
  const { result } = renderHook(() => usePanels(false));
  expect(result.current.browserOpen).toBe(true);
  act(() => result.current.toggleBrowser());
  expect(result.current.browserOpen).toBe(false);
  expect(localStorage.getItem("camp-browser-open")).toBe("0");
  act(() => result.current.showBrowser(true));
  expect(localStorage.getItem("camp-browser-open")).toBe("1");
});

test("while the browser has the stage the Workspace is its tab and Files and Notes aren't drawn; closing it brings each back as it was", () => {
  kept("camp-history-open", "1"); kept("camp-files-open-pane", "1"); kept("camp-notes-open", "0"); kept("camp-term-open", "1");
  const { result } = renderHook(() => usePanels(true));
  const drawn = () => (["history", "files", "notes", "terminal", "chat", "roster"] as const).map((p) => result.current.drawnAs(p));
  const before = drawn();
  expect(before).toEqual(["shown", "shown", "collapsed", "shown", "shown", "shown"]);
  const wide = result.current.frameLeast;
  act(() => result.current.toggleBrowser());
  expect(drawn()).toEqual(["collapsed", "hidden", "hidden", "shown", "shown", "shown"]);
  // Their own switches are as they were, in the page and in what's kept.
  expect((["history", "files", "notes"] as const).map((p) => result.current.stateOf(p))).toEqual(["shown", "shown", "collapsed"]);
  expect([localStorage.getItem("camp-history-open"), localStorage.getItem("camp-files-open-pane"), localStorage.getItem("camp-notes-open")]).toEqual(["1", "1", "0"]);
  // The layout beside the stage needs room for the conversation and the Workspace's tab, no more.
  expect(result.current.frameLeast).toBe(32 + 280);
  expect(wide).toBe(160 + 280 + 160 + 32);
  act(() => result.current.toggleBrowser());
  expect(drawn()).toEqual(before);
});

test("the Workspace's tab, pressed while the browser has the stage, closes the browser and opens the Workspace", () => {
  kept("camp-history-open", "0"); kept("camp-browser-open", "1");
  const { result } = renderHook(() => usePanels(false));
  expect(result.current.drawnAs("history")).toBe("collapsed");
  act(() => result.current.leaveBrowserForHistory());
  expect(result.current.browserOpen).toBe(false);
  expect(result.current.drawnAs("history")).toBe("shown");
  expect([localStorage.getItem("camp-browser-open"), localStorage.getItem("camp-history-open")]).toEqual(["0", "1"]);
});

test("focus mode leaves the browser alone: it isn't one of the panels", () => {
  kept("camp-browser-open", "1"); kept("camp-history-open", "1");
  const { result } = renderHook(() => usePanels(false));
  act(() => result.current.toggleFocus());
  expect(result.current.focused).toBe(true);
  expect(result.current.browserOpen).toBe(true);
  expect(localStorage.getItem("camp-focus-closed")).toBe("history");
});

test("whatever would put Files away asks first about an unsaved file in it, and goes only on a yes", () => {
  kept("camp-files-open-pane", "1");
  const { result } = renderHook(() => usePanels(true));
  let answer: ((go: boolean) => void) | null = null;
  const file = { inPanel: true, ask: (a: (go: boolean) => void) => { answer = a; } };
  const away: [string, () => void][] = [
    ["the shortcut", () => ctrlShiftE()],
    ["focus mode", () => act(() => result.current.toggleFocus())],
    ["the browser's switch", () => act(() => result.current.toggleBrowser())],
    ["Open the browser", () => act(() => result.current.showBrowser(true))],
    ["a layout without Files", () => act(() => result.current.setLayout(removeZone(defaultLayout(), zoneOf(defaultLayout(), "files")!.id)))],
  ];
  for (const [name, go] of away) {
    let off!: () => void;
    act(() => { off = unsaved(file); });
    answer = null;
    const before = JSON.stringify([result.current.layout, result.current.browserOpen, result.current.stateOf("files")]);
    go();
    expect(answer, name).toBeTruthy();
    act(() => answer!(false));
    expect(JSON.stringify([result.current.layout, result.current.browserOpen, result.current.stateOf("files")]), name).toBe(before);
    go();
    act(() => { off(); answer!(true); });
    expect(JSON.stringify([result.current.layout, result.current.browserOpen, result.current.stateOf("files")]), name).not.toBe(before);
    act(() => { result.current.showBrowser(false); result.current.showFiles(); });
  }
});

test("Files stays up under an unsaved file when its last folder goes, and a file open over the page doesn't hold it", () => {
  kept("camp-files-open-pane", "1");
  const { result, rerender } = renderHook(({ has }) => usePanels(has), { initialProps: { has: true } });
  let off!: () => void;
  act(() => { off = unsaved({ inPanel: true, ask: () => {} }); });
  rerender({ has: false });
  expect(result.current.drawnAs("files")).toBe("shown");
  act(() => off());
  expect(result.current.drawnAs("files")).toBe("hidden");
  rerender({ has: true });
  act(() => { off = unsaved({ inPanel: false, ask: () => {} }); });
  ctrlShiftE();
  expect(result.current.stateOf("files")).toBe("collapsed");
  act(() => off());
});
