// The top bar's two buttons for a decoration's drift (Ground.tsx), shown only while there is one,
// named as its pack says (Winter's: Clear calls the elves out to shovel it all away, and Melt melts
// it). Neither does anything while the drift is empty or already being cleared or melting. Each has a
// lamp: red while it's ready, green while its job runs, dark while it can't be pressed (data-state:
// ready, running, idle).
//
// One that can't be pressed says so (aria-disabled) rather than being disabled, so the one you just
// pressed keeps the keyboard's focus; and what's being done is said aloud, once, as it starts.
import type { MouseEvent } from "react";
import { askGround, ground, type GroundJob } from "../stores/ground.store.ts";

export function GroundControls() {
  const { words: w, any, doing } = ground.use();
  if (!w) return null;
  const idle = any && !doing;
  const key = (job: GroundJob, name: string, going: string, title: string, goingTitle: string, none: string) => {
    const state = doing === job ? "running" : idle ? "ready" : "idle";
    const press = (e: MouseEvent) => { if (state === "ready") askGround(job); else e.preventDefault(); };
    return (
      <button type="button" className="snow-btn" data-state={state} aria-disabled={state !== "ready" || undefined} onClick={press}
        title={state === "running" ? goingTitle : any ? title : none}>
        <span className="snow-lamp" aria-hidden="true" />{state === "running" ? going : name}
      </button>
    );
  };
  return (
    <div className="snow-controls" role="group" aria-label={`The ${w.what}`}>
      {key("clear", w.clear, w.clearing, w.clearTitle, w.clearingTitle, `No ${w.what} to clear`)}
      {key("melt", w.melt, w.melting, w.meltTitle, w.meltingTitle, `No ${w.what} to melt`)}
      <span className="sr-only" role="status">{doing === "clear" ? w.clearingTitle : doing === "melt" ? w.meltingTitle : ""}</span>
    </div>
  );
}
