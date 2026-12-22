// Tells the server that a held memory change has been put in front of you, which is when the 24 hours it
// waits for your no begin (keeping.service.ts, markShown). It counts when, for a second, the whole of what
// `ref` is on is in the window's visible part, in a page that isn't behind another tab, with nothing over
// it: no full-screen view, dialog or game (the app's own record of what's open, useModal.ts), nothing else
// drawn there (a menu, a picker), and none of its words scrolled or cut off inside it. It says nothing
// about whether you read it.
//   const line = useShownHeld(h.id, !h.until);   <span ref={line}>…</span>

import { useEffect, useRef } from "react";
import { api } from "../services/api.service.ts";
import { inFront, onFront } from "./useModal.ts";

const STAY_MS = 1000, TOGETHER_MS = 200, AGAIN_MS = 30_000;

// The ones on screen at once go in one request; one that fails is sent again.
const toSay = new Set<string>();
let timer: ReturnType<typeof setTimeout> | undefined;
function say(id: string) {
  toSay.add(id);
  timer ??= setTimeout(() => void send(), TOGETHER_MS);
}
async function send() {
  const ids = [...toSay];
  toSay.clear();
  timer = undefined;
  try { await api("/api/memory/shown", { ids }); }
  catch {
    for (const id of ids) toSay.add(id);
    clearTimeout(timer);
    timer = setTimeout(() => void send(), AGAIN_MS);
  }
}

// Whether what's drawn where `el` is, is `el`: at its middle and just inside each corner. What's behind its
// text (something it's in) counts as it. A browser that can't say is a no.
function uncovered(el: HTMLElement): boolean {
  if (typeof document.elementFromPoint !== "function") return false;
  const r = el.getBoundingClientRect(), x = Math.min(4, r.width / 2), y = Math.min(4, r.height / 2);
  const at = [[r.left + r.width / 2, r.top + r.height / 2], [r.left + x, r.top + y], [r.right - x, r.top + y], [r.left + x, r.bottom - y], [r.right - x, r.bottom - y]];
  // A corner may be off the window's edge (nine tenths of it is in view): there's nothing there to ask about.
  const hits = at.filter(([px, py]) => px >= 0 && py >= 0 && px < innerWidth && py < innerHeight).map(([px, py]) => document.elementFromPoint(px, py));
  return hits.length > 0 && hits.every((hit) => !!hit && (el.contains(hit) || hit.contains(el)));
}
// Whether any of its words are out of sight inside it: a box that scrolls, or one that cuts off what doesn't fit.
const cutOff = (el: HTMLElement): boolean => [el, ...el.querySelectorAll<HTMLElement>("*")].some((n) =>
  n.clientWidth > 1 && n.clientHeight > 1 && (n.scrollHeight > n.clientHeight + 2 || n.scrollWidth > n.clientWidth + 2) && getComputedStyle(n).overflow !== "visible");

// waiting: it hasn't been shown yet, as far as the server knows.
export function useShownHeld<E extends HTMLElement>(id: string, waiting: boolean) {
  const ref = useRef<E>(null);
  useEffect(() => {
    const el = ref.current;
    if (!waiting || !el || typeof IntersectionObserver === "undefined") return; // a browser that can't tell never starts the day
    let inView = false, stay: ReturnType<typeof setTimeout> | undefined;
    const clear = () => uncovered(el) && !cutOff(el);
    const look = () => {
      clearTimeout(stay);
      if (!inView || document.visibilityState !== "visible" || !inFront(el)) return; // told when any of these changes
      const before = clear();
      stay = setTimeout(() => { if (before && clear()) { stop(); say(id); } else look(); }, STAY_MS);
    };
    const io = new IntersectionObserver((seen) => { inView = seen[seen.length - 1].intersectionRatio >= 0.9; look(); }, { threshold: [0, 0.9] });
    const stop = () => { clearTimeout(stay); io.disconnect(); off(); document.removeEventListener("visibilitychange", look); };
    const off = onFront(look);
    io.observe(el);
    document.addEventListener("visibilitychange", look);
    return stop;
  }, [id, waiting]);
  return ref;
}
