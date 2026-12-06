// The top bar's two buttons for a decoration's drift (Ground.tsx), shown only while there is one,
// named as its pack says (Winter's: Clear calls the elves out to shovel it all away, and Melt melts
// it). Neither does anything while the drift is empty or already being cleared or going. Each has a
// lamp: red while it's ready, green while its job runs, dark while it can't be pressed (data-state:
// ready, running, idle).
//
// One that can't be pressed says so (aria-disabled) rather than being disabled, so the one you just
// pressed keeps the keyboard's focus; and what's being done is said aloud, once, as it starts.
import type { MouseEvent } from "react";
import { askGround, ground, type GroundJob } from "../stores/ground.store.ts";

export function GroundControls() {
  const { words: w, any, loose, doing } = ground.use();
  if (!w) return null;
  const key = (job: GroundJob, name: string, going: string, title: string, goingTitle: string, none: string) => {
    // The first clears what the visitors can (all of it, but for Autumn's piles: only the leaves lying); the second, everything.
    const has = job === "clear" ? loose ?? any : any;
    const state = doing === job ? "running" : has && !doing ? "ready" : "idle";
    const press = (e: MouseEvent) => { if (state === "ready") askGround(job); else e.preventDefault(); };
    return (
      <button type="button" className="ground-btn" data-state={state} aria-disabled={state !== "ready" || undefined} onClick={press}
        title={state === "running" ? goingTitle : has ? title : none}>
        <span className="ground-lamp" aria-hidden="true" />{state === "running" ? going : name}
      </button>
    );
  };
  return (
    <div className="ground-controls" role="group" aria-label={`The ${w.what}`}>
      {key("clear", w.clear, w.clearing, w.clearTitle, w.clearingTitle, w.clearNone ?? `No ${w.what} to clear`)}
      {/* (Its title with nothing there says "to melt" for every pack, as it always has.) */}
      {key("away", w.away, w.goingAway, w.awayTitle, w.goingAwayTitle, `No ${w.what} to melt`)}
      <span className="sr-only" role="status">{doing === "clear" ? w.clearingTitle : doing === "away" ? w.goingAwayTitle : ""}</span>
    </div>
  );
}
