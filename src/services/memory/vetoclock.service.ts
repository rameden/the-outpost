// The day a held change waits for your no (level 2, levels.service.ts), counted so that it's a real one.
//
//   camp/memory-clock.json   { id, run, open, wall, up, spell }
//
// The wall clock alone can't count it: set forward, it would end the day at once. So the time that has
// gone by is added up here, a tick at a time (every minute, while a change is waiting out its day), and
// each tick adds only what two clocks agree on: the wall's, and how long the machine has been up, which
// setting the wall clock doesn't move (macOS works it out from when it started, and moves that along with
// the clock). Where they differ, the shorter counts. So:
//
//   - the clock set forward adds nothing; set back, it costs the one tick that saw it;
//   - time the outpost was closed counts while the machine stayed up. After a restart of the machine only
//     the time since it came up does: what it was off for can't be told from a clock set forward;
//   - `open` is the part the outpost was there for. A day that ends while it's closed isn't acted on at
//     the first tick after it opens: the change waits an hour more with the outpost open (LATE_MS).
//
// It starts when a change is first shown to you (keeping.service.ts, markShown), not when it's proposed.
// `id` names this file: a stamp from another one (another outpost's, or this one's before the file was
// lost) says nothing here, and its change reads as not shown yet.

import { randomBytes } from "node:crypto";
import { uptime } from "node:os";
import { readJsonFile, writeJsonAtomic } from "../../utils/atomic.js";
import { campFile } from "../../config/paths.js";
import { VETO_HOURS } from "./levels.service.js";

const PATH = campFile("memory-clock.json");
const DAY_MS = VETO_HOURS * 3_600_000;
export const LATE_MS = 3_600_000;  // with the outpost open, for a change whose day ended while it was closed
const GAP_MS = 5 * 60_000;         // longer than this between two ticks, and the outpost was closed (or the machine asleep)
const SLACK_MS = 1000;             // how long the machine has been up is told in whole seconds on macOS

// Now, by both clocks, in milliseconds.
export type Instant = { wall: number; up: number };
export const rightNow = (): Instant => ({ wall: Date.now(), up: uptime() * 1000 });

// run: the time counted so far; open: the part with the outpost open; wall and up: the last tick;
// spell: where run and open stood when the outpost last opened.
export type Clock = { id: string; run: number; open: number; wall: number; up: number; spell: { run: number; open: number } };
export type Shown = { clock: string; run: number; at: string; by: "page" | "phone" };
// What a held change keeps of its day. late: where `open` stood when its day was found to have ended while closed.
export type Waiting = { shown?: Shown; late?: number };

const count = (n: unknown): n is number => typeof n === "number" && Number.isFinite(n) && n >= 0;
function read(): Clock | null {
  const c = readJsonFile(PATH, null) as any;
  const good = c && typeof c.id === "string" && c.id && [c.run, c.open, c.wall, c.up, c.spell?.run, c.spell?.open].every(count) && c.open <= c.run && c.spell.run <= c.run && c.spell.open <= c.open;
  return good ? { id: c.id, run: c.run, open: c.open, wall: c.wall, up: c.up, spell: { run: c.spell.run, open: c.spell.open } } : null;
}
// As it stood at the last tick, for showing when a change applies. Null when there isn't one or it can't be read.
export function clockNow(): Clock | null {
  try { return read(); } catch { return null; }
}

// Add the time since the last tick, and keep it. Called under the proposals' lock. A clock that can't
// be opened throws, and nothing is applied; one that isn't there or is damaged starts again from nothing.
export function tick(at: Instant = rightNow()): Clock {
  const was = read();
  let c: Clock;
  if (!was) c = { id: randomBytes(6).toString("hex"), run: 0, open: 0, wall: at.wall, up: at.up, spell: { run: 0, open: 0 } };
  else {
    const up = at.up >= was.up ? at.up - was.up : at.up; // less than before: the machine has restarted since
    const add = Math.max(0, Math.min(up + SLACK_MS, at.wall - was.wall));
    const run = was.run + add;
    c = add > GAP_MS ? { ...was, run, wall: at.wall, up: at.up, spell: { run, open: was.open } }
      : { ...was, run, open: was.open + add, wall: at.wall, up: at.up };
  }
  writeJsonAtomic(PATH, c);
  return c;
}

export const shownBy = (c: Clock, by: Shown["by"]): Shown => ({ clock: c.id, run: c.run, at: new Date(c.wall).toISOString(), by });
// Shown, by this clock. A stamp ahead of it is from before the file was put back to an older one.
export const wasShown = (w: Waiting, c: Clock | null): w is Waiting & { shown: Shown } => !!c && !!w.shown && w.shown.clock === c.id && w.shown.run <= c.run;

// How long it has left, in milliseconds counted as above: 0 when it may be applied, null when it hasn't been
// shown. An hour with the outpost open comes after any time it was closed since, whichever ends later.
// late: to keep on the change once its day is up, so that hour adds up over short openings.
export function leftOf(w: Waiting, c: Clock | null): { ms: number; late?: number } | null {
  if (!c || !wasShown(w, c)) return null;
  const day = Math.max(0, w.shown.run + DAY_MS - c.run);
  const from = w.late !== undefined && w.late <= c.open ? w.late : c.spell.run > w.shown.run ? c.spell.open : undefined;
  if (from === undefined) return { ms: day };
  return { ms: Math.max(day, from + LATE_MS - c.open), ...(day === 0 ? { late: from } : {}) };
}
