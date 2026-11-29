// Why a queued request is held, in words. Usually the work it was chained to ended badly
// (stopped, failed…). "restarted" (src/stores/queuefile.store.ts): it was waiting behind a run when the camp
// was restarted, and that run was cut off; it goes once you resume that run, or send it anyway.

import { w } from "./words.ts";

export const RESTARTED = "restarted";

// The line under a held request. started: what it hasn't done yet ("gone", "started").
export const heldNote = (held: string, started = "started") => held === RESTARTED
  ? `Waiting: the ${w("camp")} was restarted while the request before this was running. It goes once you resume that run.`
  : `The work it was waiting on ended as ${held}, so it hasn't ${started}.`;

// The same, short, for a list of what needs you.
export const heldShort = (held: string) => held === RESTARTED
  ? `Waiting: the ${w("camp")} was restarted while the request before this was running`
  : `Held: the work it was waiting on ended as ${held}`;
