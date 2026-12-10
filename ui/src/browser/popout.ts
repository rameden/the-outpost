// The browser in a window of its own. "Move to its own window" on the stage opens /browser, a page
// that shows the browser alone (BrowserWindow.tsx), and from then on the outpost's page keeps its
// stage closed: one browser, in one place. Closing that window gives the stage back.
//
// The two pages tell each other over a BroadcastChannel (same origin, so the same outpost):
//
//   the window says   here       it's open (as it loads, when it's looked at again, and in answer to "who")
//                     gone       it's closing, or loading again
//                     shot       its camera took a picture, for the outpost's message box
//   the outpost says  who        is a window open? (as it loads, and every few seconds while one is)
//                     front      come forward
//                     attached   the picture went into the message box, or there was none to take it
//
// The outpost's page never takes the window's word for longer than a few seconds: it keeps asking
// "who", and a window that stops answering (it crashed, or was closed with no goodbye) is taken as
// gone, so the page can't stay stuck on "In its own window". It keeps a note that a window was out
// (camp-browser-out) only so a reload doesn't draw the stage for a moment before the answer comes.

import { useCallback, useEffect, useRef, useState } from "react";
import type { BrowserScreenshot } from "../../../src/shared/browser.ts";
import { storeGet, storeRemove, storeSet } from "../services/api.service.ts";

export const BROWSER_PATH = "/browser";
export const CHANNEL = "camp-browser-window";
export const OUT_KEY = "camp-browser-out";
export const ASK_MS = 3000;    // how often the outpost's page asks whether the window is still there
export const MISSED = 2;       // asked this many times with no answer: it's gone
export const ARRIVE_MS = 1000; // a note kept from before a reload is believed this long without an answer
export const LEAVE_MS = 1200;  // after "gone", how long the stage waits: a window loading again says "here" within it
export const ATTACH_MS = 2000; // how long the window waits to hear its picture was taken

export type Told =
  | { type: "here" } | { type: "gone" } | { type: "shot"; id: string; shot: BrowserScreenshot }
  | { type: "who" } | { type: "front" } | { type: "attached"; id: string; ok: boolean };

function channel(): BroadcastChannel | null {
  try { return new BroadcastChannel(CHANNEL); } catch { return null; } // none here: the browser just stays on its stage
}

// The window this page opened, while it has it: bringing it forward works best from its opener.
let opened: Window | null = null;
const openedStill = () => { try { return !!opened && !opened.closed; } catch { return false; } };

// Opens the browser's own window; false when the browser this page is in wouldn't open one.
// (In the desktop app it's a window of the app, beside this one: desktop/windows.ts, popup.)
export function openBrowserWindow(): boolean {
  opened = window.open(location.origin + BROWSER_PATH, "camp-browser", "popup,width=1100,height=800");
  return !!opened;
}

// The outpost's page: whether the browser is out in its own window, moving it out, and bringing
// that window forward.
export function useBrowserOut() {
  const [out, setOut] = useState(() => storeGet(OUT_KEY) === "1");
  const is = useRef(out);
  const chan = useRef<BroadcastChannel | null>(null);
  const unanswered = useRef(0);
  const leaving = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  const set = useCallback((on: boolean) => {
    clearTimeout(leaving.current);
    is.current = on;
    setOut(on);
    if (on) storeSet(OUT_KEY, "1"); else storeRemove(OUT_KEY);
  }, []);

  useEffect(() => {
    const c = chan.current = channel();
    if (!c) { set(false); return; }
    const ask = () => { unanswered.current += 1; c.postMessage({ type: "who" } satisfies Told); };
    c.onmessage = (ev: MessageEvent<Told>) => {
      if (ev.data?.type === "here") { unanswered.current = 0; set(true); }
      // Closing, or only loading again: ask, and give it a moment to say it's back.
      if (ev.data?.type === "gone" && is.current) {
        c.postMessage({ type: "who" } satisfies Told);
        clearTimeout(leaving.current);
        leaving.current = setTimeout(() => set(false), LEAVE_MS);
      }
    };
    ask();
    // A note from before a reload that nothing answers to: the window went while this page was away.
    const arrive = setTimeout(() => { if (is.current && unanswered.current > 0) set(false); }, ARRIVE_MS);
    const asking = setInterval(() => {
      if (!is.current) return;
      if (unanswered.current >= MISSED || (opened && !openedStill())) { opened = null; set(false); } else ask();
    }, ASK_MS);
    return () => { clearTimeout(arrive); clearInterval(asking); clearTimeout(leaving.current); c.close(); chan.current = null; };
  }, [set]);

  // Out at once, not when the window says so: the stage closes as the window opens, so the page
  // being browsed isn't shown (and sized) in two places while the window loads.
  const moveOut = useCallback(() => {
    if (!chan.current || !openBrowserWindow()) return false;
    unanswered.current = 0;
    set(true);
    return true;
  }, [set]);

  const forward = useCallback(() => {
    if (opened && !openedStill()) { opened = null; set(false); return; } // closed with no goodbye: the stage is back
    try { opened?.focus(); } catch { /* it has gone somewhere this page can't reach */ }
    chan.current?.postMessage({ type: "front" } satisfies Told);
  }, [set]);

  return { out, moveOut, forward };
}

// The outpost's page: takes the pictures the window's camera sends. attach puts one in the message
// box and says whether there was a message box to take it.
export function useBrowserShots(attach: (shot: BrowserScreenshot) => boolean) {
  const take = useRef(attach);
  take.current = attach;
  useEffect(() => {
    const c = channel();
    if (!c) return;
    c.onmessage = (ev: MessageEvent<Told>) => {
      if (ev.data?.type !== "shot") return;
      let ok = false;
      try { ok = take.current(ev.data.shot); } catch { /* said as not taken */ }
      c.postMessage({ type: "attached", id: ev.data.id, ok } satisfies Told);
    };
    return () => c.close();
  }, []);
}

// The window's page: says it's here, answers the outpost's page, and hands its camera's pictures
// over. attach settles once the outpost's page has the picture in its message box.
export function useBrowserWindow() {
  const chan = useRef<BroadcastChannel | null>(null);
  const waiting = useRef(new Map<string, (ok: boolean) => void>());

  useEffect(() => {
    const c = chan.current = channel();
    if (!c) return;
    const here = () => c.postMessage({ type: "here" } satisfies Told);
    const seen = () => { if (document.visibilityState === "visible") here(); };
    // Once it has said it's going it answers no more, so a "who" that crosses its goodbye isn't
    // taken as it staying. (Shown again from the browser's back-forward cache, it's here again.)
    let left = false;
    const gone = () => { left = true; c.postMessage({ type: "gone" } satisfies Told); };
    const back = () => { left = false; here(); };
    c.onmessage = (ev: MessageEvent<Told>) => {
      const told = ev.data;
      if (told?.type === "who" && !left) here();
      if (told?.type === "front") window.focus();
      if (told?.type === "attached") { waiting.current.get(told.id)?.(told.ok); waiting.current.delete(told.id); }
    };
    here();
    addEventListener("pagehide", gone);
    addEventListener("pageshow", back);
    addEventListener("focus", here);
    document.addEventListener("visibilitychange", seen);
    return () => { removeEventListener("pagehide", gone); removeEventListener("pageshow", back); removeEventListener("focus", here); document.removeEventListener("visibilitychange", seen); gone(); c.close(); chan.current = null; };
  }, []);

  const attach = useCallback((shot: BrowserScreenshot) => new Promise<void>((done, fail) => {
    const c = chan.current;
    if (!c) return fail(new Error("This window can't reach the outpost's page, so the picture has nowhere to go."));
    const id = `${Date.now()}-${Math.random().toString(36).slice(2)}`;
    const late = setTimeout(() => { waiting.current.delete(id); fail(new Error("The outpost's page isn't open in another window, so the picture has no message box to go to.")); }, ATTACH_MS);
    waiting.current.set(id, (ok) => {
      clearTimeout(late);
      if (ok) done(); else fail(new Error("The outpost's page has no message box open right now. Open a conversation there and take the picture again."));
    });
    c.postMessage({ type: "shot", id, shot } satisfies Told);
  }), []);

  return { attach };
}
