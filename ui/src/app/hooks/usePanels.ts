// The panels around the conversation (History, Files, Notes, the terminal): which are open, the
// layout they sit in, and focus mode, which closes them all and brings them back. And the browser,
// which isn't one of them: it opens on a stage beside the layout (browser/BrowserStage.tsx).

import { useCallback, useEffect, useRef, useState } from "react";
import { storeGet, storeSet } from "../../services/api.service.ts";
import type { ZoneState } from "../../components/Zones.tsx";
import { matches } from "../../config/shortcuts.ts";
import { OPEN_BROWSER, say } from "../../services/bus.service.ts";
import { useBrowserOut } from "../../browser/popout.ts";
import { leave, usePanelUnsaved } from "../../stores/unsaved.store.ts";
import { focusPlan, loadLayout, minDrawn, PANELS, placed, saveLayout, type Layout, type Panel, type Part } from "../../utils/layout.ts";

const RAIL = 32; // a closed panel's tab, in pixels (.pc-rail)

// hasFiles: whether a folder is attached where you are (useFileRoots).
export function usePanels(hasFiles: boolean) {
  // The terminal pane along the bottom: shown or hidden (remembered), toggled with Ctrl+`.
  const [terminal, setTerminal] = useState(() => storeGet("camp-term-open") === "1");
  const toggleTerminal = useCallback(() => setTerminal((on) => { storeSet("camp-term-open", on ? "0" : "1"); return !on; }), []);
  const showTerminal = useCallback(() => { setTerminal(true); storeSet("camp-term-open", "1"); }, []);
  useEffect(() => {
    const onKey = (ev: KeyboardEvent) => { if (matches("terminal", ev)) { ev.preventDefault(); toggleTerminal(); } };
    addEventListener("keydown", onKey, true);
    return () => removeEventListener("keydown", onKey, true);
  }, [toggleTerminal]);

  // The Files flyout on the right: the folders attached to where you are. Shown or hidden
  // (remembered), toggled with Ctrl+Shift+E; with no folder attached there's nothing to show, so
  // no way to open it. Whatever puts the panel away asks first about a file in it with changes unsaved.
  const [files, setFiles] = useState(() => storeGet("camp-files-open-pane") === "1");
  const toggleFiles = useCallback(() => leave(() => setFiles((on) => { storeSet("camp-files-open-pane", on ? "0" : "1"); return !on; }), { inPanel: true }), []);
  useEffect(() => {
    if (!hasFiles) return;
    const onKey = (ev: KeyboardEvent) => { if (matches("files", ev)) { ev.preventDefault(); toggleFiles(); } };
    addEventListener("keydown", onKey, true);
    return () => removeEventListener("keydown", onKey, true);
  }, [hasFiles, toggleFiles]);
  const showFiles = useCallback(() => setFiles(() => { storeSet("camp-files-open-pane", "1"); return true; }), []);

  // Your notes, in a panel of their own (components/Notes.tsx): shown or closed to a tab (remembered).
  const [notesOpen, setNotesOpen] = useState(() => storeGet("camp-notes-open") === "1");
  const showNotes = useCallback((on: boolean) => { setNotesOpen(on); storeSet("camp-notes-open", on ? "1" : "0"); }, []);
  const toggleNotes = useCallback(() => setNotesOpen((on) => { storeSet("camp-notes-open", on ? "0" : "1"); return !on; }), []);

  // The in-app browser, on its stage beside the layout (browser/BrowserStage.tsx): open or not
  // (remembered). This is the one switch: /browser, View → Browser, the header's button and "Open
  // the browser" in the conversation all turn it. Nothing opens it by itself.
  // While it's out in a window of its own (browser/popout.ts) the stage isn't drawn, whatever the
  // switch says, and each of those brings that window forward instead: there is one browser. The
  // switch is left as it was, so closing the window gives the stage back.
  const { out: browserOut, moveOut, forward } = useBrowserOut();
  const [browserKept, setBrowserKept] = useState(() => storeGet("camp-browser-open") === "1");
  const browserOpen = browserKept && !browserOut;
  const outNow = useRef(browserOut);
  outNow.current = browserOut;
  const showBrowser = useCallback((on: boolean) => {
    if (outNow.current) { if (on) forward(); return; }
    const turn = () => { setBrowserKept(on); storeSet("camp-browser-open", on ? "1" : "0"); };
    if (on) leave(turn, { inPanel: true }); else turn(); // opening it puts Files away
  }, [forward]);
  const toggleBrowser = useCallback(() => {
    if (outNow.current) return forward();
    leave(() => setBrowserKept((on) => { storeSet("camp-browser-open", on ? "0" : "1"); return !on; }), { inPanel: true });
  }, [forward]);
  // "Move to its own window", on the stage. A browser that won't open one says so and keeps the stage.
  const popOutBrowser = useCallback(() => {
    if (!moveOut()) say({ do: "tell", text: "This browser wouldn't open a new window. Allow pop-ups for this page and try again.", error: true });
  }, [moveOut]);

  // History closes to a tab too (remembered).
  // On a narrow page, where it would sit above the conversation, it starts closed unless you've opened it.
  const [historyOpen, setHistoryOpen] = useState(() => {
    const kept = storeGet("camp-history-open");
    return kept ? kept !== "0" : !(typeof matchMedia === "function" && matchMedia("(max-width: 860px)").matches);
  });
  const toggleHistory = useCallback(() => setHistoryOpen((on) => { storeSet("camp-history-open", on ? "0" : "1"); return !on; }), []);

  // The page's layout: zones you arrange in the layout editor (remembered in this browser).
  const [layout, setLayoutState] = useState<Layout>(loadLayout);
  const setLayout = useCallback((next: Layout) => leave(() => { setLayoutState(next); saveLayout(next); }, { inPanel: true }), []);
  const [layoutEditor, setLayoutEditor] = useState<{ select?: string } | null>(null);
  const closeLayoutEditor = useCallback(() => setLayoutEditor(null), []);
  // History, Files, Notes and the terminal each close to a slim tab; Files has nothing to show without a folder.
  const stateOf = (part: Part | null): ZoneState =>
    part === "terminal" ? (terminal ? "shown" : "collapsed") : part === "history" ? (historyOpen ? "shown" : "collapsed")
    : part === "notes" ? (notesOpen ? "shown" : "collapsed")
    : part === "files" ? (!hasFiles ? "hidden" : files ? "shown" : "collapsed") : "shown";
  const hasNotes = placed(layout, "notes");
  // What the page draws while the browser has the stage: History as its tab, and Files and Notes
  // not at all. Their own switches aren't touched, so closing the browser brings each back as it was.
  // Files stays up while a file in it has changes unsaved, even where there's nothing left to ask first: its
  // last folder detached somewhere else, or the browser's own window closed.
  const filesUnsaved = usePanelUnsaved();
  const drawnAs = (part: Part | null): ZoneState => {
    if (part === "files" && filesUnsaved) return "shown";
    const own = stateOf(part);
    if (!browserOpen) return own;
    return part === "files" || part === "notes" ? "hidden" : part === "history" && own === "shown" ? "collapsed" : own;
  };
  // The least width the layout can be drawn in beside the stage: what the stage leaves it.
  const frameLeast = minDrawn(layout, "row", (z) => { const as = drawnAs(z.part); return as === "hidden" ? 0 : as === "collapsed" ? RAIL : undefined; });
  // The Workspace's tab, pressed while the browser has the stage: the browser closes and the Workspace is open.
  const leaveBrowserForHistory = useCallback(() => { showBrowser(false); setHistoryOpen(true); storeSet("camp-history-open", "1"); }, [showBrowser]);
  // "Open the browser" under a crew member's browsing in the conversation (feed/BrowsingRow.tsx) shows it.
  // (A crew member opening a page doesn't: nothing opens the browser by itself.) Out in its own
  // window, that window comes forward.
  useEffect(() => {
    const show = () => showBrowser(true);
    window.addEventListener(OPEN_BROWSER, show);
    return () => window.removeEventListener(OPEN_BROWSER, show);
  }, [showBrowser]);

  // Focus mode: close whichever of those panels are open, leaving the conversation. Leaving
  // focus brings back the ones it closed (remembered, so it survives a reload).
  const openNow = PANELS.filter((p) => placed(layout, p) && stateOf(p) === "shown");
  const focused = openNow.length === 0;
  const toggleFocus = () => {
    const set = (part: Panel, on: boolean) => {
      if (part === "history") { setHistoryOpen(on); storeSet("camp-history-open", on ? "1" : "0"); }
      if (part === "files") { setFiles(on); storeSet("camp-files-open-pane", on ? "1" : "0"); }
      if (part === "notes") showNotes(on);
      if (part === "terminal") { setTerminal(on); storeSet("camp-term-open", on ? "1" : "0"); }
    };
    const plan = focusPlan(openNow, storeGet("camp-focus-closed"));
    const go = () => {
      if (plan.close.length) storeSet("camp-focus-closed", plan.close.join(","));
      for (const p of plan.close) set(p, false);
      for (const p of plan.reopen) set(p, true);
    };
    if (plan.close.includes("files")) leave(go, { inPanel: true }); else go();
  };

  return {
    toggleTerminal, showTerminal, toggleFiles, showFiles, notesOpen, showNotes, toggleNotes, toggleHistory, leaveBrowserForHistory, frameLeast, browserOpen, browserOut, showBrowser, toggleBrowser, popOutBrowser,
    layout, setLayout, layoutEditor, setLayoutEditor, closeLayoutEditor, stateOf, drawnAs, hasNotes, focused, toggleFocus,
  };
}
export type Panels = ReturnType<typeof usePanels>;
