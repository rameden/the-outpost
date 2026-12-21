// Where Velocity's button sits: a spot in the top strip of whatever is on top. The top bar has one,
// just before the camp's status (Header.tsx), and so does each view that covers it (Orbit, the trail
// map, Standup, the constellation full screen, Settings and a crew member's page), just before that
// view's own controls. The newest spot is the one on top: a view opened over another mounts after
// it, and closing it hands the button back to the one under it.
//
// The top spot draws the button itself, so it's one of that view's own controls: a key pressed on it
// reaches the view as a key on any of its buttons does (Esc leaves Orbit). What it shows and what a
// press does are Velocity's (Velocity.tsx hands them over with showButton), and the bar hangs from
// the button wherever it is (velocityButton).
//
// A spot draws nothing but the button, and nothing at all where the button isn't (Velocity off, or
// a view over it), so it takes no room and adds no gap to the strip it's in. A compact one (a
// full-screen view's strip, full of its own controls) has the button without its word: the mark and
// the key, as on a narrow window.

import { useCallback, useLayoutEffect, useState, useSyncExternalStore } from "react";
import { VelocityButton } from "../parts/parts.tsx";
import { VelocityMark } from "../components/OutpostLogo.tsx";
import { hook } from "./controls.ts";

// A spot is known by a token of its own, kept for as long as it's on the page.
type Spot = object;
let spots: Spot[] = [];
const watchers = new Set<() => void>();
const moved = () => watchers.forEach((w) => w());
const watch = (w: () => void) => { watchers.add(w); return () => { watchers.delete(w); }; };

// The spot the button goes in: the newest one still on the page.
export const topSpot = (): Spot | null => spots.at(-1) ?? null;
export function useTopSpot(): Spot | null {
  return useSyncExternalStore(watch, topSpot, () => null);
}

// What the button shows, while Velocity is on here (null: no button).
export type ButtonModel = {
  keys: string;      // the talk key, as a Mac marks it where it can (⌃⌥Space)
  title: string;     // "Talk to the Outrider (or hold ⌃⌥Space)"
  pressed: boolean;  // a turn is on: the solid 2px accent edge
  open: boolean;     // the bar hangs open from it
  press: () => void;
};
let model: ButtonModel | null = null;
export function showButton(next: ButtonModel | null): void {
  if (next === model) return;
  model = next;
  moved();
}
const modelNow = () => model;

// The button as it's drawn now, for the bar to hang from and the keyboard to come back to.
let drawn: HTMLButtonElement | null = null;
export const velocityButton = (): HTMLButtonElement | null => drawn;

export function VelocitySpot({ compact }: { compact?: boolean }) {
  const [me] = useState<Spot>(() => ({}));
  useLayoutEffect(() => {
    spots = [...spots, me];
    moved();
    return () => { spots = spots.filter((s) => s !== me); moved(); };
  }, [me]);
  const top = useTopSpot();
  const m = useSyncExternalStore(watch, modelNow, () => null);
  const keep = useCallback((el: HTMLButtonElement | null) => {
    if (el) drawn = el;
    else if (drawn && !drawn.isConnected) drawn = null;
  }, []);
  if (!m || top !== me) return null;
  return (
    <VelocityButton ref={keep} {...hook("velocity")} className="velocity-button" data-compact={compact || undefined} mark={<VelocityMark />}
      keys={m.keys} pressed={m.pressed} open={m.open} aria-controls={m.open ? "velocity-bar" : undefined} title={m.title} onClick={m.press} />
  );
}
