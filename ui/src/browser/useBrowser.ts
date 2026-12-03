// The in-app browser as the panel sees it: the outpost's state (its tabs, the front one, whether
// Chrome can run at all), the newest picture of the front tab, and the front tab's recent console
// and requests, for the devtools under the page (DevTools.tsx).
//
// It asks the server once when the panel opens, then keeps a stream open for the front tab
// (useBrowser closes it when the panel is hidden, so the server stops sending pictures, and opens
// a new one when the front tab changes). The stream's own "state" events keep the tabs current.
// With no tab in front it still keeps one open, for no tab in particular, so a tab opened
// somewhere else (another window, later the crew) shows up here without reopening the panel.
//
// Console lines and requests come in bursts (a page loading sends hundreds of events), so they're
// gathered and shown together, at most every BATCH_MS, rather than one render each.
//
// The server sends the tab's console so far each time a stream opens, and an EventSource opens
// again by itself after a blip (or the server starting again): so the first batch after an open
// takes the place of the lines held, rather than adding to them. Requests are kept by id, so a
// second copy of one only replaces it. While the stream is down, `dropped` says so.
//
// The pictures come several times a second, so they aren't the panel's state: they go into a small
// store (frames) that only the page itself (BrowserView.tsx, through useFrame) listens to, and
// nothing else is drawn again for each one.

import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import type { BrowserBookmark, BrowserClear, BrowserConsoleLine, BrowserFrame, BrowserRequest, BrowserState } from "../../../src/shared/browser.ts";
import { browserStreamUrl, errorText } from "../services/api.service.ts";
import { browserState } from "../services/browser.service.ts";
import { upsertRows, type ConsoleLine } from "./devtools.ts";

const CONSOLE_KEPT = 200; // the console lines kept, newest last
const NETWORK_KEPT = 300; // the requests kept, oldest first (as the server keeps them)
const BATCH_MS = 50;
const RETRY_MS = 3000; // a stream the browser gave up on is opened again after this

// The newest picture of the front tab, for whoever listens.
export type FrameStore = { get: () => BrowserFrame | null; set: (f: BrowserFrame | null) => void; subscribe: (on: () => void) => () => void };
export function frameStore(): FrameStore {
  let frame: BrowserFrame | null = null;
  const listeners = new Set<() => void>();
  return {
    get: () => frame,
    set: (f) => { if (f === frame) return; frame = f; for (const on of listeners) on(); },
    subscribe: (on) => { listeners.add(on); return () => listeners.delete(on); },
  };
}
// The newest picture, drawing again when it changes.
export const useFrame = (frames: FrameStore) => useSyncExternalStore(frames.subscribe, frames.get);

export type Browser = {
  state: BrowserState | null; // null: still asking
  frames: FrameStore; // the newest picture of the front tab
  dropped: boolean; // the stream was cut and is being opened again: the picture isn't live
  console: ConsoleLine[];
  network: BrowserRequest[]; // in the order they started
  error: string; // the server couldn't be asked
  refresh: () => Promise<void>;
  setState: (s: BrowserState) => void; // an answer that carries the whole state (closing, switching tabs)
  setBookmarks: (b: BrowserBookmark[]) => void; // an answer that carries the bookmarks
};

// on: the panel is showing. While it's hidden nothing is asked and no stream is open.
export function useBrowser(on = true): Browser {
  const [state, setState] = useState<BrowserState | null>(null);
  const frames = useMemo(frameStore, []);
  const [lines, setLines] = useState<ConsoleLine[]>([]);
  const [dropped, setDropped] = useState(false);
  const [retry, setRetry] = useState(0); // counts up to open a stream the browser gave up on
  const seq = useRef(0);
  const [network, setNetwork] = useState<BrowserRequest[]>([]);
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
    const f = frames.get();
    frames.set(f && f.tab === front ? f : null);
    setLines([]);
    setNetwork([]);
    setDropped(false);
    if (!watching) return;
    // What came since the last batch was shown. fresh: the stream has just opened, so the lines
    // it sends are the tab's console from the start, in place of those held.
    let newLines: ConsoleLine[] = [];
    let newRows: BrowserRequest[] = [];
    let fresh = false;
    let timer: ReturnType<typeof setTimeout> | null = null;
    let again: ReturnType<typeof setTimeout> | undefined;
    const flush = () => {
      timer = null;
      const l = newLines, r = newRows, replace = fresh;
      newLines = []; newRows = []; fresh = false;
      if (replace) setLines(l.slice(-CONSOLE_KEPT));
      else if (l.length) setLines((all) => [...all, ...l].slice(-CONSOLE_KEPT));
      if (r.length) setNetwork((all) => upsertRows(all, r, NETWORK_KEPT));
    };
    const later = () => { timer ??= setTimeout(flush, BATCH_MS); };
    const es = new EventSource(browserStreamUrl(front));
    es.onopen = () => { newLines = []; fresh = true; later(); setDropped(false); };
    // Cut off: the browser opens it again by itself, unless it has given up (then we do, later).
    es.onerror = () => {
      setDropped(true);
      if (es.readyState === 2 /* CLOSED */) again = setTimeout(() => setRetry((n) => n + 1), RETRY_MS);
    };
    const read = <T,>(m: MessageEvent | { data: string }): T | null => { try { return JSON.parse(m.data) as T; } catch { return null; } };
    es.addEventListener("state", (m) => { const s = read<BrowserState>(m); if (s) setState(s); });
    es.addEventListener("frame", (m) => { const f = read<BrowserFrame>(m); if (f && f.tab === front) frames.set(f); });
    es.addEventListener("console", (m) => {
      const l = read<BrowserConsoleLine>(m);
      if (l && l.tab === front) { newLines.push({ ...l, seq: ++seq.current }); later(); }
    });
    es.addEventListener("network", (m) => {
      const r = read<BrowserRequest>(m);
      if (r && r.tab === front) { newRows.push(r); later(); }
    });
    // Cleared (here or in another window): what's waiting goes too.
    es.addEventListener("clear", (m) => {
      const c = read<BrowserClear>(m);
      if (!c || c.tab !== front) return;
      if (c.what === "console") { newLines = []; setLines([]); }
      else { newRows = []; setNetwork([]); }
    });
    return () => { es.close(); if (timer) clearTimeout(timer); clearTimeout(again); };
  }, [watching, front, frames, retry]);

  const setBookmarks = useCallback((bookmarks: BrowserBookmark[]) => setState((s) => (s ? { ...s, bookmarks } : s)), []);
  return { state, frames, dropped, console: lines, network, error, refresh, setState, setBookmarks };
}
