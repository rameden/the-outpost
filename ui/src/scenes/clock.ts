// The one clock every scene's moving parts keep time by (scene.ts): the activities, and the crew at
// the build. Each part asks for its time in steps of so many ms (the drift is drawn in pixels, so
// things move in steps, not smoothly), and is told only when its step changes, on an animation frame.
// Between steps it sleeps: nothing runs every frame. It stands still while the page is hidden, so a
// tab in the background does no scene work at all, and picks up where it was when the page is
// looked at again.
//
// Where its time comes from can be swapped (setClockSource), for a test that wants to drive it by
// hand; a test with fake timers needs nothing, as they stand in for the frames and the time too.

import { useEffect, useRef, useState } from "react";

export interface ClockSource {
  now(): number;                                        // ms, from anywhere, never going back
  wait(run: () => void, ms: number): unknown;           // run once after ms (and stop it)
  unwait(id: unknown): void;
  frame(run: () => void): unknown;                      // run at the next animation frame (and stop it)
  unframe(id: unknown): void;
  hidden(): boolean;                                    // the page can't be seen now
}

// The page's own: its frames, and the time it's been open. (Each looked up when called, so fake timers
// put in after this is loaded stand in for them.)
const PAGE: ClockSource = {
  now: () => performance.now(),
  wait: (run, ms) => setTimeout(run, ms),
  unwait: (id) => clearTimeout(id as ReturnType<typeof setTimeout>),
  frame: (run) => (typeof requestAnimationFrame === "function" ? requestAnimationFrame(() => run()) : { later: setTimeout(run, 0) }),
  unframe: (id) => { if (typeof id === "number") cancelAnimationFrame(id); else clearTimeout((id as { later: ReturnType<typeof setTimeout> }).later); },
  hidden: () => typeof document !== "undefined" && document.hidden,
};

// A step is shown this much early, at most: the frame nearest its time, so it never comes a frame late.
const LEAD_MS = 16;

// One part keeping time: its step (ms), the time it had when it last started, and when that was (on
// this clock).
interface Hand { every: number; had: number; from: number; step: number; tell(ms: number): void }

let source: ClockSource = PAGE;
const hands = new Set<Hand>();
let away = 0;                         // ms the page has been hidden, all told, which the clock leaves out
let hiddenAt: number | null = null;   // when it was hidden, while it is
let timer: unknown = null, frame: unknown = null;
let watching = false;

// The clock's time: the page's, less the while it was hidden.
const clock = () => (hiddenAt ?? source.now()) - away;
const ran = (h: Hand) => h.had + clock() - h.from;
const stepOf = (h: Hand) => Math.floor((ran(h) + LEAD_MS) / h.every);

function stop() {
  if (timer != null) { source.unwait(timer); timer = null; }
  if (frame != null) { source.unframe(frame); frame = null; }
}

// Tell each part whose step has come, then sleep until the next one is due.
function tick() {
  frame = null;
  for (const h of [...hands]) {
    const s = stepOf(h);
    if (s > h.step) { h.step = s; h.tell(s * h.every); }
  }
  plan();
}

function plan() {
  stop();
  if (hiddenAt != null || !hands.size) return;
  let soonest = Infinity;
  for (const h of hands) soonest = Math.min(soonest, (h.step + 1) * h.every - LEAD_MS - ran(h));
  timer = source.wait(() => { timer = null; frame = source.frame(tick); }, Math.max(0, soonest));
}

function seen() {
  if (source.hidden()) {
    if (hiddenAt == null) { hiddenAt = source.now(); stop(); }
  } else if (hiddenAt != null) {
    away += source.now() - hiddenAt;
    hiddenAt = null;
    plan();
  }
}

function watch() {
  if (watching || typeof document === "undefined") return;
  watching = true;
  document.addEventListener("visibilitychange", seen);
}

function add(h: Hand) { watch(); seen(); h.from = clock(); hands.add(h); plan(); }
function remove(h: Hand) { hands.delete(h); plan(); }

/** Swap where the clock's time comes from (a test's), or put the page's back (no argument). */
export function setClockSource(next?: Partial<ClockSource>) {
  stop();
  hands.clear();
  source = next ? { ...PAGE, ...next } : PAGE;
  away = 0;
  hiddenAt = null;
}

/**
 * The ms this part has been running, brought up to date every `every` ms (a scene moves in steps,
 * as the drift is drawn in pixels): 0 when first drawn, then every, 2 × every… While `on` is false
 * it stands still, and goes on from there when it's true again. It stands still too while the
 * page is hidden.
 */
export function useSceneClock(every = 80, on = true): number {
  const [t, setT] = useState(0);
  const had = useRef(0);
  useEffect(() => {
    if (!on) return;
    const h: Hand = { every, had: had.current, from: 0, step: Math.floor(had.current / every), tell: (ms) => { had.current = ms; setT(ms); } };
    add(h);
    return () => remove(h);
  }, [every, on]);
  return t;
}

/** How many beats of `ms` have gone by while `on` (a crew's beat): useSceneClock in whole beats. */
export const useSceneBeat = (ms: number, on = true) => Math.round(useSceneClock(ms, on) / ms);
