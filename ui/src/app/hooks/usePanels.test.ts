// The panels around the conversation: which are open (and remembered), the shortcuts that toggle
// them, and focus mode, which closes the open ones and brings back the same ones.
import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { usePanels } from "./usePanels.ts";
import { CREW_BROWSING } from "../../services/bus.service.ts";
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

test("the browser shows itself when a crew member opens a page, only where the layout has a place for it", () => {
  const crewBrowses = () => act(() => { window.dispatchEvent(new Event(CREW_BROWSING)); });
  const placed = renderHook(() => usePanels(false));
  expect(placed.result.current.stateOf("browser")).toBe("collapsed");
  crewBrowses();
  expect(placed.result.current.stateOf("browser")).toBe("shown");
  placed.unmount();

  localStorage.clear();
  saveLayout(removeZone(defaultLayout(), zoneOf(defaultLayout(), "browser")!.id));
  const none = renderHook(() => usePanels(false));
  crewBrowses();
  expect(none.result.current.stateOf("browser")).toBe("collapsed");
  expect(localStorage.getItem("camp-browser-open")).toBeNull();
});
