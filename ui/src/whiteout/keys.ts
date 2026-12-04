// The skiing keys, the same in both of Whiteout's games: ← → steer (a tap is a step, even one
// that comes and goes between two frames), ↓ tucks, ↑ snowploughs and space hops; off a ramp
// the same keys are tricks. While a game runs they're its only (nothing else on the page sees
// them); paused, they're the page's. Once the run-over card is up, Enter or Space goes again.
// P and Esc are Whiteout.tsx's.

import type { Input } from "./slope.ts";

const STEER: Record<string, number> = { ArrowLeft: -1, ArrowRight: 1 };
const LEAN: Record<string, number> = { ArrowUp: -1, ArrowDown: 1 }; // ↑ snowplough, ↓ tuck
const HOP = " ";
const AGAIN = new Set(["Enter", " "]); // on the run-over card: go again
const ours = (k: string) => k in STEER || k in LEAN || k === HOP;

export class SkiKeys {
  private held = new Set<string>();
  private tapped = 0; private hopKey = false; // pressed since the last frame
  stopped = false; // paused: the keys are the page's
  ended = false; // the run-over card's up: Enter and Space go again

  constructor(private again: () => void) {
    addEventListener("keydown", this.onDown, true);
    addEventListener("keyup", this.onUp, true);
    addEventListener("blur", this.letGo);
  }

  // This frame's input (and the taps since the last are used up).
  input(): Input {
    const held = this.held;
    const x = (held.has("ArrowRight") ? 1 : 0) - (held.has("ArrowLeft") ? 1 : 0) || this.tapped;
    const y = (held.has("ArrowDown") ? 1 : 0) - (held.has("ArrowUp") ? 1 : 0);
    const input: Input = { x, y, hop: this.hopKey };
    this.tapped = 0; this.hopKey = false;
    return input;
  }
  get tucked() { return this.held.has("ArrowDown"); }
  // Let go of everything (paused, a new run, the card's up).
  clear() { this.held.clear(); this.tapped = 0; this.hopKey = false; }
  dispose() {
    removeEventListener("keydown", this.onDown, true);
    removeEventListener("keyup", this.onUp, true);
    removeEventListener("blur", this.letGo);
  }

  private onDown = (ev: KeyboardEvent) => {
    if (this.stopped || ev.metaKey || ev.ctrlKey || ev.altKey) return;
    if (this.ended && AGAIN.has(ev.key)) { mine(ev); if (!ev.repeat) this.again(); return; }
    if (!ours(ev.key)) return;
    mine(ev);
    if (!ev.repeat) { if (ev.key in STEER) this.tapped = STEER[ev.key]; if (ev.key === HOP) this.hopKey = true; }
    this.held.add(ev.key);
  };
  private onUp = (ev: KeyboardEvent) => { if (!this.stopped && ours(ev.key)) { mine(ev); this.held.delete(ev.key); } };
  private letGo = () => this.held.clear();
}
const mine = (ev: KeyboardEvent) => { ev.preventDefault(); ev.stopImmediatePropagation(); };
