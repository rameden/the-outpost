// Tells the server that a held memory change has been put in front of you, which is when the 24 hours it
// waits for your no begin (keeping.service.ts, markShown). Only what's on the screen counts: the line has
// to be in the window's visible part, in a page that isn't behind another tab, for a second. It says
// nothing about whether you read it.
//   const line = useShownHeld(h.id, !h.until);   <span ref={line}>…</span>

import { useEffect, useRef } from "react";
import { api } from "../services/api.service.ts";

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

// waiting: it hasn't been shown yet, as far as the server knows.
export function useShownHeld<E extends HTMLElement>(id: string, waiting: boolean) {
  const ref = useRef<E>(null);
  useEffect(() => {
    const el = ref.current;
    if (!waiting || !el || typeof IntersectionObserver === "undefined") return; // a browser that can't tell never starts the day
    let inView = false, stay: ReturnType<typeof setTimeout> | undefined;
    const look = () => {
      clearTimeout(stay);
      if (inView && document.visibilityState === "visible") stay = setTimeout(() => { stop(); say(id); }, STAY_MS);
    };
    const io = new IntersectionObserver((seen) => { inView = seen[seen.length - 1].intersectionRatio >= 0.9; look(); }, { threshold: [0, 0.9] });
    const stop = () => { clearTimeout(stay); io.disconnect(); document.removeEventListener("visibilitychange", look); };
    io.observe(el);
    document.addEventListener("visibilitychange", look);
    return stop;
  }, [id, waiting]);
  return ref;
}
