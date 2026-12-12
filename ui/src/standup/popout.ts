// Open work in a window of its own, so a shared standup window doesn't show it.
//
// "Pop out" opens /standup/open-work, a page with the stylesheet and the theme and nothing of its
// own to show (main.tsx). Once that page says it's ready, the standup draws its Open work panel
// into it through a portal: the panel stays part of the standup, with the same tickets, the same
// person on screen and the same assigning, only somewhere else on the glass.
//
// Closing the window, "Put back" or closing the standup brings the panel home. A window that is
// loaded again says it's ready again and is drawn into again. Nothing is remembered: the next
// standup starts with Open work in its place.
//
// (In the desktop app it's a window of the app, beside the outpost's: desktop/windows.ts, popup.)

import { useCallback, useEffect, useRef, useState } from "react";

export const OPEN_WORK_PATH = "/standup/open-work";
export const OPEN_WORK_READY = "standup-open-work-ready";
export const OPEN_WORK_WINDOW = "camp-standup-open-work";
export const WATCH_MS = 400; // how often the standup looks whether the window is still open

export const isOpenWorkWindow = (pathname: string) => pathname.replace(/\/+$/, "") === OPEN_WORK_PATH;

// The window's page: tells the standup that opened it that it can be drawn into. False when
// nothing opened it (the address typed in, or the standup's page gone), so it can say so.
export function announceOpenWorkWindow(): boolean {
  try {
    const opener = window.opener as Window | null;
    if (!opener || opener.closed) return false;
    opener.postMessage({ type: OPEN_WORK_READY }, location.origin);
    return true;
  } catch {
    return false;
  }
}

const stillOpen = (w: Window | null) => { try { return !!w && !w.closed; } catch { return false; } };

// The standup's side. `mount` is where to draw the panel while the window is ready for it; `out`
// is true from the click, so the ticket area widens as the window opens.
export function useOpenWorkWindow() {
  const [out, setOut] = useState(false);
  const [mount, setMount] = useState<HTMLElement | null>(null);
  const win = useRef<Window | null>(null);

  const dock = useCallback(() => {
    const w = win.current;
    win.current = null;
    setMount(null);
    setOut(false);
    try { w?.close(); } catch { /* already gone */ }
  }, []);

  // False when the browser wouldn't open a window (pop-ups blocked).
  const popOut = useCallback(() => {
    const w = window.open(location.origin + OPEN_WORK_PATH, OPEN_WORK_WINDOW, "popup,width=440,height=780");
    if (!w) return false;
    win.current = w;
    setMount(null);
    setOut(true);
    return true;
  }, []);

  const forward = useCallback(() => {
    try { win.current?.focus(); } catch { /* it has gone somewhere this page can't reach */ }
  }, []);

  useEffect(() => {
    if (!out) return;
    const onMessage = (ev: MessageEvent) => {
      const w = win.current;
      if (!w || ev.source !== w || ev.origin !== location.origin) return;
      if ((ev.data as { type?: unknown } | null)?.type !== OPEN_WORK_READY) return;
      let el: HTMLElement;
      try {
        const doc = w.document;
        doc.title = "Open work · Standup";
        const own = doc.getElementById("root");
        if (own) own.hidden = true; // the page's own line, for a window nothing draws into
        el = doc.createElement("div");
        el.className = "standup su-popout";
        doc.body.appendChild(el);
        // Going (closed, or loading again): stop drawing into a page that's leaving.
        w.addEventListener("pagehide", () => setMount((m) => (m === el ? null : m)));
      } catch {
        return dock();
      }
      setMount(el);
    };
    window.addEventListener("message", onMessage);
    const watch = setInterval(() => { if (!stillOpen(win.current)) dock(); }, WATCH_MS);
    // The standup's page leaving takes the window with it: it would be an empty page otherwise.
    window.addEventListener("pagehide", dock);
    return () => {
      window.removeEventListener("message", onMessage);
      window.removeEventListener("pagehide", dock);
      clearInterval(watch);
    };
  }, [out, dock]);

  // The standup closing closes the window.
  useEffect(() => () => {
    try { win.current?.close(); } catch { /* already gone */ }
    win.current = null;
  }, []);

  return { out, mount, popOut, dock, forward };
}
