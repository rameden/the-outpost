// The in-app browser as the panel sees it: the outpost's state (its tabs, the front one, whether
// Chrome can run at all), the newest picture of the front tab, and the front tab's recent console.
//
// It asks the server once when the panel opens, then keeps a stream open for the front tab
// (useBrowser closes it when the panel is hidden, so the server stops sending pictures, and opens
// a new one when the front tab changes). The stream's own "state" events keep the tabs current.
// With no tab in front it still keeps one open, for no tab in particular, so a tab opened
// somewhere else (another window, later the crew) shows up here without reopening the panel.

import { useCallback, useEffect, useRef, useState } from "react";
import type { BrowserBookmark, BrowserConsoleLine, BrowserFrame, BrowserState } from "../../../src/shared/browser.ts";
import { browserStreamUrl, errorText } from "../services/api.service.ts";
import { browserState } from "../services/browser.service.ts";

const CONSOLE_KEPT = 200; // the console lines kept, newest last

export type Browser = {
  state: BrowserState | null; // null: still asking
  frame: BrowserFrame | null; // the newest picture of the front tab
  console: BrowserConsoleLine[];
  error: string; // the server couldn't be asked
  refresh: () => Promise<void>;
  setState: (s: BrowserState) => void; // an answer that carries the whole state (closing, switching tabs)
  setBookmarks: (b: BrowserBookmark[]) => void; // an answer that carries the bookmarks
};

// on: the panel is showing. While it's hidden nothing is asked and no stream is open.
export function useBrowser(on = true): Browser {
  const [state, setState] = useState<BrowserState | null>(null);
  const [frame, setFrame] = useState<BrowserFrame | null>(null);
  const [lines, setLines] = useState<BrowserConsoleLine[]>([]);
  const [error, setError] = useState("");
  const alive = useRef(true);
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);

  const refresh = useCallback(async () => {
    try { const s = await browserState(); if (alive.current) { setState(s); setError(""); } }
    catch (e) { if (alive.current) setError(errorText(e)); }
  }, []);
  useEffect(() => { if (on) void refresh(); }, [on, refresh]);

  const watching = on && !!state?.available;
  const front = watching ? state.front : undefined;
  // A picture or console line from another tab is the old one's, still on its way: it isn't shown.
  useEffect(() => {
    setFrame((f) => (f && f.tab === front ? f : null));
    setLines([]);
    if (!watching) return;
    const es = new EventSource(browserStreamUrl(front));
    const read = <T,>(m: MessageEvent | { data: string }): T | null => { try { return JSON.parse(m.data) as T; } catch { return null; } };
    es.addEventListener("state", (m) => { const s = read<BrowserState>(m); if (s) setState(s); });
    es.addEventListener("frame", (m) => { const f = read<BrowserFrame>(m); if (f && f.tab === front) setFrame(f); });
    es.addEventListener("console", (m) => {
      const l = read<BrowserConsoleLine>(m);
      if (l && l.tab === front) setLines((all) => [...all.slice(-(CONSOLE_KEPT - 1)), l]);
    });
    return () => es.close();
  }, [watching, front]);

  const setBookmarks = useCallback((bookmarks: BrowserBookmark[]) => setState((s) => (s ? { ...s, bookmarks } : s)), []);
  return { state, frame, console: lines, error, refresh, setState, setBookmarks };
}
