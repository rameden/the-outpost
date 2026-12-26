// The nightly restart: once a day, at the time you set, the outpost ends itself and is started
// again, so it begins the day afresh. Off unless you turn it on (Settings → Automatic work).
//
// It never cuts anything off. Whatever is going at that time (HELD says what counts) is left to
// end, and the restart comes once it has all been quiet for QUIET_FOR. That's waited for up to
// RESTART_WITHIN and no longer, so it's never in the middle of the morning: after that the day is
// let go, and the Settings row says why. An approval or a question that waits on you is part of its
// run, so it holds the restart, and is still there in the morning.
//
// It happens only where something starts the outpost again (outposts/comesback.service.ts): under
// the star chart, on this checkout's code, while that chart is still there. One whose chart has
// gone (it crashed, or was killed) stays up and is left alone. It brings in no new code itself: what
// starts is what the star chart would start, the code as you last updated it.
//
// Nothing on file says a day's restart was done: a process that began after the time was restarted
// (or started) since, and that's all it goes by. So a restart can't repeat itself, and an outpost
// that was down at the time isn't restarted as it comes up. camp/night/restart.json is only what
// the Settings row says of the last one.
//
// The time is this machine's own. On the day the clocks go forward a time in the skipped hour comes
// round when they've jumped; on the day they go back, one in the repeated hour counts the first time.

import { mkdirSync } from "node:fs";
import { posix } from "node:path";
import { NIGHT_DIR } from "./nightshift.service.js";
import { readJsonOr, writeJsonAtomic } from "../../utils/atomic.js";
import { failed } from "../../stores/errlog.store.js";
import { drive, type Drive } from "../outposts/settings.service.js";
import { comesBack, type ComesBack } from "../outposts/comesback.service.js";

const RECORD = posix.join(NIGHT_DIR, "restart.json");
export const RESTART_WITHIN = 2 * 3_600_000; // how long after its time it may still come
export const QUIET_FOR = 5 * 60_000;         // with nothing going: what follows a run (its notes, a goal's next round) gets its turn

// What holds a restart back.
export type RestartHeld = "paused" | "runs" | "queued" | "commands" | "terminal" | "upkeep" | "update" | "asked";
const HELD: Record<RestartHeld, string> = {
  paused: "everything was paused",
  runs: "a run was going, or waiting for your answer",
  queued: "work was waiting its turn",
  commands: "a background process was still running",
  terminal: "a command was running in the Terminal pane",
  upkeep: "the night shift, or other upkeep, was under way",
  update: "an update of Outpost wasn't finished",
  asked: "you were still using it",
};
const isHeld = (x: unknown): x is RestartHeld => typeof x === "string" && Object.hasOwn(HELD, x);

// The latest time the clock said `at`, up to now.
export function lastTime(now: Date, at: string): number {
  const [h, m] = at.split(":").map(Number);
  const on = (back: number) => new Date(now.getFullYear(), now.getMonth(), now.getDate() - back, h, m).getTime();
  return on(0) <= now.getTime() ? on(0) : on(1);
}

// ---------- The watch ----------
type Look = {
  now?: Date; drive?: Drive; back?: ComesBack;
  started?: number;                                       // when this process began
  going: (now: Date) => RestartHeld | null;               // what's going, as this process knows it
  terminal: () => Promise<boolean>;                       // a command running in the Terminal pane: asked of the system, so only when it's down to that
  restart: () => void;
};
const STARTED = Date.now() - process.uptime() * 1000;
// at, since: the time that's set, and from when it counts: this process's start, or the moment it was
// set (one set for ten minutes ago means tomorrow's). quiet: since when nothing has been going.
// held: what held the last restart due, to say if the day goes by.
let watch: { at: string; since: number; quiet: number | null; held: { slot: number; why: RestartHeld } | null; looking: boolean } | null = null;
let seen = false; // the setting has been looked at since the process began

// Called every minute (ticks.service.ts). Resolves once it has restarted or found that it doesn't.
export async function restartTick(o: Look): Promise<void> {
  const now = o.now ?? new Date(), d = o.drive ?? drive(), at = d.restartAt ?? "04:00";
  const first = !seen;
  seen = true;
  const back = () => o.back ?? comesBack(); // asked each time: the star chart can go
  if (!d.restart || back() !== "yes") { watch = null; return; }
  if (watch?.at !== at) watch = { at, since: first ? o.started ?? STARTED : now.getTime(), quiet: null, held: null, looking: false };
  const w = watch;
  if (w.looking) return;
  const why = o.going(now);
  w.quiet = why ? null : w.quiet ?? now.getTime();

  const slot = lastTime(now, at);
  if (w.held && (w.held.slot !== slot || now.getTime() - slot >= RESTART_WITHIN)) {
    const { slot: day, why: held } = w.held;
    w.held = null;
    keep({ ...kept(), skipped: { at: new Date(day).toISOString(), why: held } });
  }
  if (slot <= w.since || now.getTime() - slot >= RESTART_WITHIN) return;
  if (why) { w.held = { slot, why }; return; }
  if (now.getTime() - w.quiet! < QUIET_FOR) return;
  w.looking = true;
  try {
    if (await o.terminal()) { w.held = { slot, why: "terminal" }; return; }
    // (Something may have come in meanwhile. From here to the restart nothing is waited on.)
    const late = o.going(now);
    if (late) { w.held = { slot, why: late }; w.quiet = null; return; }
    if (watch !== w || w.since >= slot) return;
    if (back() !== "yes") { watch = null; return; } // the star chart went meanwhile: nothing would start it again
    w.since = now.getTime(); // once, whatever becomes of it
    keep({ last: now.toISOString() });
    o.restart();
  } finally { w.looking = false; }
}
export function resetRestartForTests() { watch = null; seen = false; }

// ---------- What the Settings row says ----------
type Kept = { last?: string; skipped?: { at: string; why: RestartHeld } };
const time = (x: unknown): x is string => typeof x === "string" && Number.isFinite(Date.parse(x));
function kept(): Kept {
  const r = readJsonOr(RECORD, null) as { last?: unknown; skipped?: { at?: unknown; why?: unknown } } | null;
  return { ...(time(r?.last) ? { last: r.last } : {}), ...(time(r?.skipped?.at) && isHeld(r.skipped.why) ? { skipped: { at: r.skipped.at, why: r.skipped.why } } : {}) };
}
// (The record is only for the row: one that can't be written holds nothing up.)
function keep(r: Kept) {
  try { mkdirSync(NIGHT_DIR, { recursive: true }); writeJsonAtomic(RECORD, r); } catch (e) { failed("the nightly restart's record", e); }
}
// back: whether it can happen here. last: when it last did. skipped: a day since then that it didn't, and why.
export function restartPage(): { restart?: { back: ComesBack; last?: string; skipped?: { at: string; why: string } } } {
  const r = kept();
  return { restart: { back: comesBack(), ...(r.last ? { last: r.last } : {}), ...(r.skipped ? { skipped: { at: r.skipped.at, why: HELD[r.skipped.why] } } : {}) } };
}
