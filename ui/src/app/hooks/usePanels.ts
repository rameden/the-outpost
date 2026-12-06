// The panels around the conversation (History, Files, Notes, the terminal, the browser): which are open, the
// layout they sit in, and focus mode, which closes them all and brings them back.

import { useCallback, useEffect, useState } from "react";
import { storeGet, storeSet } from "../../services/api.service.ts";
import type { ZoneState } from "../../components/Zones.tsx";
import { matches } from "../../config/shortcuts.ts";
import { CREW_BROWSING } from "../../services/bus.service.ts";
import { focusPlan, loadLayout, PANELS, placed, saveLayout, type Layout, type Panel, type Part } from "../../utils/layout.ts";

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
  // no way to open it.
  const [files, setFiles] = useState(() => storeGet("camp-files-open-pane") === "1");
  const toggleFiles = useCallback(() => setFiles((on) => { storeSet("camp-files-open-pane", on ? "0" : "1"); return !on; }), []);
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

  // The in-app browser (browser/BrowserPanel.tsx): shown or closed to a tab (remembered). It has no
  // zone until /browser gives it one (withBrowser).
  const [browserOpen, setBrowserOpen] = useState(() => storeGet("camp-browser-open") === "1");
  const showBrowser = useCallback((on: boolean) => { setBrowserOpen(on); storeSet("camp-browser-open", on ? "1" : "0"); }, []);
  const toggleBrowser = useCallback(() => setBrowserOpen((on) => { storeSet("camp-browser-open", on ? "0" : "1"); return !on; }), []);

  // History closes to a tab too (remembered).
  // On a narrow page, where it would sit above the conversation, it starts closed unless you've opened it.
  const [historyOpen, setHistoryOpen] = useState(() => {
    const kept = storeGet("camp-history-open");
    return kept ? kept !== "0" : !(typeof matchMedia === "function" && matchMedia("(max-width: 860px)").matches);
  });
  const toggleHistory = useCallback(() => setHistoryOpen((on) => { storeSet("camp-history-open", on ? "0" : "1"); return !on; }), []);

  // The page's layout: zones you arrange in the layout editor (remembered in this browser).
  const [layout, setLayoutState] = useState<Layout>(loadLayout);
  const setLayout = useCallback((next: Layout) => { setLayoutState(next); saveLayout(next); }, []);
  const [layoutEditor, setLayoutEditor] = useState<{ select?: string } | null>(null);
  const closeLayoutEditor = useCallback(() => setLayoutEditor(null), []);
  // History, Files, Notes, the terminal and the browser each close to a slim tab; Files has nothing to show without a folder.
  const stateOf = (part: Part | null): ZoneState =>
    part === "terminal" ? (terminal ? "shown" : "collapsed") : part === "history" ? (historyOpen ? "shown" : "collapsed")
    : part === "notes" ? (notesOpen ? "shown" : "collapsed") : part === "browser" ? (browserOpen ? "shown" : "collapsed")
    : part === "files" ? (!hasFiles ? "hidden" : files ? "shown" : "collapsed") : "shown";
  const hasNotes = placed(layout, "notes");
  const hasBrowser = placed(layout, "browser");
  // A crew member opening a page shows the browser, where the layout has a place for it, so you can watch.
  // (Only then: hide it while they work and it stays hidden until they open another page.)
  useEffect(() => {
    if (!hasBrowser) return;
    const show = () => showBrowser(true);
    window.addEventListener(CREW_BROWSING, show);
    return () => window.removeEventListener(CREW_BROWSING, show);
  }, [hasBrowser, showBrowser]);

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
      if (part === "browser") showBrowser(on);
    };
    const plan = focusPlan(openNow, storeGet("camp-focus-closed"));
    if (plan.close.length) storeSet("camp-focus-closed", plan.close.join(","));
    for (const p of plan.close) set(p, false);
    for (const p of plan.reopen) set(p, true);
  };

  return {
    toggleTerminal, showTerminal, toggleFiles, showFiles, notesOpen, showNotes, toggleNotes, toggleHistory, showBrowser, toggleBrowser, hasBrowser,
    layout, setLayout, layoutEditor, setLayoutEditor, closeLayoutEditor, stateOf, hasNotes, focused, toggleFocus,
  };
}
export type Panels = ReturnType<typeof usePanels>;
