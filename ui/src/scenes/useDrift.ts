// A scene's drift as it changes (Ground.tsx draws it; drift.ts is how it changes, the pack what it's
// made of): its depth a column at a time, the tick that lands what fell (and, the camp quiet, has the
// visitors build, play and clear), what's kept between reloads with the day it was kept, and the top
// bar's two jobs (Clear: the visitors clear it; and the second, which makes it go of itself: Winter's
// melts, New Year's blows away). The tick reads what changes from render to render through refs
// (`live`, `heights`, `quiet`...), so it's set up once and never sees a stale value.

import { useEffect, useReducer, useRef, useState } from "react";
import { storeGet, storeSet } from "../services/api.service.ts";
import { GROUND_ASKED, type GroundJob } from "../stores/ground.store.ts";
import { DRIFT_PX } from "../utils/snowdrift.ts";
import { DIG, type Ask, type Dig } from "../visitors/Visitors.tsx";
import { WALK } from "../visitors/visit.ts";
import { buildWait, drawEvery, nextActivity } from "./activities.ts";
import { dig, fall, fallPerSecond, fresh, fullness, rake, rakeAll, resample, settle, together, wantsClearing } from "./drift.ts";
import type { Activity, Doing, Pack, Stage } from "./scene.ts";

const TICK_MS = 400, STILL_TICK_MS = 30_000; // how often what falls lands (less motion: in a lump, now and then)
const SAVE_MS = 5_000;
const DIG_MS = 100;                  // how often a clearing visitor's path is cleared as it works along it
const CLEAR_REACH = 15;              // px either side of a visitor clearing it that it clears
const SCOOP_REACH = 21;              // ...and of one building with the drift where it stands
const FADE_MS = 90, FADE_ODDS = 0.35; // going of itself where it lies (Winter melts): each column loses a pixel this often, at these odds
const BLOW_ODDS = 0.6, BLOW_KEEP = 0.3; // blown: a column's top pixel goes at these odds, and lands on the next at these
const ASK_AGAIN_MS = 4_000;          // a stretch nobody has started on is asked for again after this long
const GIVE_UP_MS = 60_000;           // none came to clear it (or none finished) in the time the work takes, and this much more: it's cleared anyway
const MOST_AWAY_MS = 600_000;        // what fell while the page was hidden or asleep, counted up to this long
const KEEP_DAYS = 3;                 // a drift kept longer ago than this is gone when the page comes back (last season's, say)

// The visitors' idle activities (the pack's): one starts once the camp's been quiet this long,
// and not until this long after the last ended (or the build was finished).
export const PLAY = { quietMs: 20_000, restMs: 20_000 } as const;
// Once the build's finished it stands a while (this long, at random between the two), with the crew
// cheering it for the first part and perhaps one thing on it (an activity marked onBuild) after
// that; then its ending (marked ending) takes it down. The other activities happen in the open
// drift after that, this many of them at least, before the visitors build it again (and not till
// the pack's Build.everyMs after they last started it; one whose everyMs is a pair, 5 to 10 minutes say,
// comes round on that clock alone: Winter's igloo camp does). An activity on a clock (Activity.every)
// comes round once in its time, before the others once it's due.
export const STAND = { cheerMs: 6_000, minMs: 20_000, maxMs: 30_000 } as const;
export const REBUILD_AFTER = 2;
// Ask for one by name now, whatever the time (for trying them out): the window event, its detail the name.
export const PLAY_NOW = "camp:scene-play";

// The day it is, as kept with the drift: its date where you are (2026-12-03).
export const dayOf = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
// How many days ago a kept day was (0: today). Not a day at all: as if today.
function daysSince(day: unknown, now: Date): number {
  const m = typeof day === "string" ? /^(\d{4})-(\d{2})-(\d{2})$/.exec(day) : null;
  if (!m) return 0;
  const then = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])), today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  return Math.round((today.getTime() - then.getTime()) / 86_400_000);
}

// What was kept under `key`, for a window this many columns wide (the drift, its piles for a pack that
// gathers, and how far the build had got, up to `most` rows); or a fresh drift, and nothing built, the
// first time, and when what was kept is more than KEEP_DAYS old. (It was kept with no day once: that
// counts as today's.) gathers: the pack's layer (Pack.gathers), which starts a pixel deep with no piles,
// and is kept with them (a drift kept without its piles, from before, starts afresh). begun: when the
// build was last started from the ground up (-Infinity: never, or not kept).
function kept(key: string, columns: number, ceiling: number, most: number, gathers: Pack["gathers"], now = new Date()): { h: number[]; p: number[]; built: number; begun: number } {
  const depths = (h: unknown): h is number[] => Array.isArray(h) && h.length > 0 && h.every((n) => Number.isInteger(n) && n >= 0 && n < 100);
  try {
    const was = JSON.parse(storeGet(key) ?? "null") as { h?: unknown; p?: unknown; build?: unknown; castle?: unknown; begun?: unknown; day?: unknown } | null;
    const h = was?.h, p = was?.p, built = was?.build ?? was?.castle, begun = was?.begun; // (Winter's kept it as `castle` once, when it built a castle)
    if (daysSince(was?.day, now) <= KEEP_DAYS && depths(h) && (!gathers || depths(p))) {
      return {
        h: resample(h, columns), p: gathers && depths(p) ? resample(p, columns) : [],
        built: Number.isInteger(built) ? Math.min(most, Math.max(0, built as number)) : 0,
        begun: typeof begun === "number" && Number.isFinite(begun) ? Math.min(begun, now.getTime()) : -Infinity,
      };
    }
  } catch { /* not kept, or not readable: start afresh */ }
  if (gathers) return { h: Array<number>(columns).fill(1), p: Array<number>(columns).fill(0), built: 0, begun: -Infinity };
  return { h: fresh(columns, ceiling), p: [], built: 0, begun: -Infinity };
}

// The drift's depth, a column at a time, as it builds up, is dug, and goes; how far the build's got;
// and whether the visitors are building it or up to something. pack: what it all is. busy: the crew
// at work now. visitors: the pack's visitors can come (the decoration's are on). still: less motion.
// spot: where the build goes (null: nowhere, in a window this narrow, or the pack has none). spared:
// the columns under what the visitors have built, which they go round when they clear on their own.
export function useDrift({ pack: of, columns, ceiling, caps, busy, visitors, still, spot, spared, staged }: {
  pack: Pack; columns: number; ceiling: number; caps: readonly number[]; busy: number; visitors: boolean; still: boolean; spot: number | null; spared: (column: number) => boolean;
  staged: { current: Stage | null }; // the drift as the activities see it, as last drawn
}) {
  const B = of.build, ROWS = B?.shape.length ?? 0, G = of.gathers;
  // The drift (for a pack that gathers, the layer lying loose) and its piles (only for one that gathers).
  // When the build was last started from the ground up (Build.everyMs: it waits a while to start again).
  const heights = useRef<number[] | null>(null), piles = useRef<number[]>([]), built = useRef(0), begun = useRef(-Infinity);
  if (!heights.current) { const was = kept(of.kept, columns, ceiling, ROWS, G); heights.current = was.h; piles.current = was.p; built.current = was.built; begun.current = was.begun; }
  if (heights.current.length !== columns) heights.current = resample(heights.current, columns);
  if (G && piles.current.length !== columns) piles.current = resample(piles.current, columns);
  // How deep what falls may lie in each column: its cap, or for a pack that gathers, its thin layer.
  const lying = (caps: readonly number[]) => (G ? caps.map((c) => Math.min(c, G.rows)) : caps);
  const [, redraw] = useReducer((n: number) => n + 1, 0);
  const [doing, setDoing] = useState<GroundJob | null>(null);
  const [playing, setPlaying] = useState<{ a: Activity; started: number } | null>(null);
  const [building, setBuilding] = useState(false);
  const live = useRef({ caps, busy, visitors, still, doing, playing, building, spot, spared });
  live.current = { caps, busy, visitors, still, doing, playing, building, spot, spared };
  const dirty = useRef(false);
  const changed = () => { dirty.current = true; redraw(); };
  // When the camp last went quiet (null while the crew are at work), and the idle visitors last came to clear.
  const quiet = useRef<number | null>(busy > 0 ? null : Date.now());
  const calledOut = useRef(0), laid = useRef(0);
  // When the last activity ended (or the build was finished), which it was, and how many there have
  // been since the build was finished (its age: an ending waits a while).
  const ended = useRef(-Infinity), lastPlayed = useRef<string | null>(null), age = useRef(0);
  // When each of those on a clock (Activity.every) is next due, by name: first a while after the page opens.
  const dueAt = useRef<Map<string, number> | null>(null);
  dueAt.current ??= new Map(of.activities.flatMap((a) => (a.every ? [[a.name, Date.now() + drawEvery(a.every, Math.random)] as const] : [])));
  // When the build was finished (null while it isn't), how long it's to stand, and whether something's
  // happened on it yet; and how many activities there have been since its ending took it down.
  const finished = useRef<number | null>(built.current >= ROWS && ROWS > 0 ? Date.now() : null);
  const standFor = useRef<number>((STAND.minMs + STAND.maxMs) / 2), onIt = useRef(false), since = useRef(REBUILD_AFTER);
  const stood = (t: number) => { finished.current = t; standFor.current = STAND.minMs + Math.random() * (STAND.maxMs - STAND.minMs); onIt.current = false; };
  const fell = () => { finished.current = null; age.current = 0; since.current = REBUILD_AFTER; }; // (down by itself: built again as soon as it can be)
  const stopPlaying = () => {
    const was = live.current.playing;
    if (!was) return;
    live.current.playing = null;
    setPlaying(null);
    ended.current = Date.now();
    lastPlayed.current = was.a.name;
    if (was.a.every) dueAt.current!.set(was.a.name, ended.current + drawEvery(was.a.every, Math.random));
    if (B && built.current >= ROWS) age.current += 1;
    else if (was.a.ending) since.current = 0;
    else since.current += 1;
  };
  const play = (a: Activity) => { const now = { a, started: Date.now() }; live.current.playing = now; setPlaying(now); };
  // What an activity may do to the drift (scene.ts).
  const act = useRef<Doing>({
    dig: (x, reach, keep = 0) => { if (dig(heights.current!, DRIFT_PX, x, reach, keep)) changed(); },
    pile: (x, reach, rows) => {
      const h = heights.current!, caps = live.current.caps;
      const from = Math.max(0, Math.floor((x - reach) / DRIFT_PX)), to = Math.min(h.length - 1, Math.floor((x + reach) / DRIFT_PX));
      let any = false;
      for (let c = from; c <= to; c++) for (let r = 0; r < rows; r++) any = settle(h, c, caps) || any;
      if (any) changed();
    },
    build: (rows) => {
      const n = Math.min(ROWS, Math.max(0, Math.round(rows)));
      if (n === built.current) return;
      built.current = n;
      if (n < ROWS) finished.current = null;
      if (n === 0) age.current = 0;
      changed();
    },
    done: () => stopPlaying(),
  }).current;
  useEffect(() => { if (busy > 0) quiet.current = null; else quiet.current ??= Date.now(); }, [busy]);
  // The room's changed (useRoom.ts: the window's columns), or the build's moved: what's going on was
  // laid out for the old one (it could be off the edge, or under the Composer), so it ends, and
  // another starts in a while.
  const laidOut = useRef({ columns, spot });
  useEffect(() => {
    if (laidOut.current.columns === columns && laidOut.current.spot === spot) return;
    laidOut.current = { columns, spot };
    stopPlaying();
  }, [columns, spot]);

  // It lands; and, the camp quiet, the visitors put up their build, get up to something (an activity),
  // or (the drift nearly full) come to clear some of it.
  useEffect(() => {
    let last = Date.now(), owed = 0;
    const tick = () => {
      const L = live.current, h = heights.current!;
      const stop = () => {
        stopPlaying();
        if (L.building) { live.current.building = false; setBuilding(false); }
      };
      // Hidden, nothing's drawn: the visitors stop what they're at, and what falls meanwhile
      // waits (the time since `last`), to land at once, up to MOST_AWAY_MS of it, when the page is seen.
      if (document.hidden) return stop();
      const t = Date.now(), dt = Math.min(MOST_AWAY_MS, t - last);
      last = t;
      if (L.doing) return stop();
      owed += (fallPerSecond(h.length, L.busy) * dt) / 1000;
      const n = Math.floor(owed);
      owed -= n;
      if (n && fall(h, n, lying(L.caps))) changed();
      const q = quiet.current;
      const drift = h.map((n, i) => Math.min(n, L.caps[i] ?? 0));
      // The build falls if the drift under it's been dug or gone away.
      const base = !B || L.spot == null ? 0 : B.base(drift, L.spot);
      if (B && L.spot != null && built.current > 0 && base < B.holds) { built.current = 0; fell(); changed(); }
      const out = L.visitors && !L.still && !document.hidden && q != null;
      if (L.building) {
        if (!B || L.busy > 0 || !out || L.spot == null || base < B.holds) return stop();
        if (t - laid.current >= B.rowMs) {
          laid.current += B.rowMs; // (not t: the ticks don't fall on the rows, and the rows keep time)
          built.current += 1;
          changed();
          // Done: it stands a while (STAND).
          if (built.current >= ROWS) { ended.current = t; age.current = 0; stood(t); stop(); }
        }
        return;
      }
      if (L.playing) {
        if (L.busy > 0 || !out || t - L.playing.started >= L.playing.a.ms) stopPlaying();
        return;
      }
      // The finished build stands a while, perhaps with something on it, then its ending comes.
      if (B && built.current >= ROWS && finished.current != null && out && staged.current) {
        const S = staged.current, up = t - finished.current;
        if (up >= standFor.current) {
          const end = of.activities.find((a) => a.ending && a.can(S));
          if (end) return play(end);
        } else {
          if (!onIt.current && up >= STAND.cheerMs) {
            onIt.current = true;
            const on = of.activities.find((a) => a.onBuild && a.can(S));
            if (on) return play(on);
          }
          return;
        }
      }
      // (One half-built carries on; one from the ground up waits till everyMs after the last was started.)
      // (A build on a clock, everyMs a pair, waits only for that, not for REBUILD_AFTER activities first.)
      if (B && out && L.spot != null && (Array.isArray(B.everyMs) || since.current >= REBUILD_AFTER) && (built.current > 0 || t - begun.current >= buildWait(B.everyMs, begun.current)) && B.wants(built.current, base, L.busy, t - q)) {
        if (built.current === 0) { begun.current = t; dirty.current = true; }
        laid.current = t;
        live.current.building = true;
        setBuilding(true);
        return;
      }
      if (out && t - q >= PLAY.quietMs && t - ended.current >= PLAY.restMs && staged.current) {
        const next = nextActivity(staged.current, lastPlayed.current, Math.random, of.activities.filter((a) => !a.ending), dueAt.current!, t);
        if (next) return play(next);
      }
      if (L.visitors && !document.hidden && q != null && wantsClearing(fullness(h, lying(L.caps)), L.busy, t - q, t - calledOut.current)) {
        calledOut.current = t;
        window.dispatchEvent(new CustomEvent(of.cast.event, { detail: of.clearJob }));
      }
    };
    const every = setInterval(tick, still ? STILL_TICK_MS : TICK_MS);
    return () => clearInterval(every);
  }, [still]);

  // Kept now and then, and as the page goes.
  useEffect(() => {
    const save = () => { if (dirty.current) { dirty.current = false; storeSet(of.kept, JSON.stringify({ h: heights.current, ...(G ? { p: piles.current } : {}), build: built.current, ...(Number.isFinite(begun.current) ? { begun: begun.current } : {}), day: dayOf(new Date()) })); } };
    const every = setInterval(save, SAVE_MS);
    window.addEventListener("pagehide", save);
    return () => { clearInterval(every); window.removeEventListener("pagehide", save); save(); };
  }, []);

  // The visitors at work in it, and the top bar's two buttons.
  useEffect(() => {
    const timers = new Set<ReturnType<typeof setTimeout>>();
    const later = (fn: () => void, ms: number) => { const t = setTimeout(() => { timers.delete(t); fn(); }, ms); timers.add(t); };
    const every = (fn: () => boolean, ms: number) => { const t = setInterval(() => { if (fn()) { clearInterval(t); timers.delete(t); } }, ms); timers.add(t); };
    const finish = () => { setDoing(null); live.current.doing = null; };
    const loose = () => heights.current!.some((h) => h > 0);
    const any = () => built.current > 0 || loose() || piles.current.some((h) => h > 0);
    const empty = () => { if (any()) { heights.current!.fill(0); piles.current.fill(0); built.current = 0; fell(); changed(); } };
    // Cleared by the visitors without them (none came, or none can): a pack that gathers has its
    // layer raked into piles at once; any other is emptied.
    const cleared = () => { if (!G) return empty(); if (loose()) { rakeAll(heights.current!, piles.current, DRIFT_PX, CLEAR_REACH, G.load, live.current.caps); changed(); } };

    // Clearing: two stretches, each half the window from the middle out to its edge, one visitor each.
    let stretches: { x: number; to: number }[] = [], out = 0, asked = 0, giveUp = 0; // (still to be started on; being worked; when last asked for, and when to give up)
    const done = () => { stretches = []; out = 0; finish(); };
    const call = () => {
      if (live.current.doing !== "clear") return true;
      if (Date.now() > giveUp) { cleared(); done(); return true; }
      if (stretches.length && Date.now() - asked > ASK_AGAIN_MS) {
        asked = Date.now();
        for (const s of stretches) window.dispatchEvent(new CustomEvent<Ask>(of.cast.event, { detail: { job: of.clearJob, ...s } }));
      }
      return false;
    };

    const dug = (ev: Event) => {
      const d = (ev as CustomEvent<Dig>).detail;
      const clearing = live.current.doing === "clear";
      const which = clearing ? stretches.findIndex((s) => Math.abs(s.x - d.x) < 1 && Math.abs(s.to - d.to) < 1) : -1, mine = which >= 0;
      // Out on their own, the visitors clear round what they've built; asked to clear it all, they don't.
      const spare = (c: number) => !clearing && live.current.spared(c);
      if (mine) { stretches.splice(which, 1); out++; }
      // Both stretches done: it's all cleared (for a pack that gathers, what they missed of the layer is gone).
      const over = () => { if (mine && --out === 0 && !stretches.length) { if (G) { heights.current!.fill(0); changed(); } else empty(); done(); } };
      // A pack that gathers: they rake it into heaps instead, as they go (a scoop: into one where they stand).
      if (G) {
        const caps = () => live.current.caps;
        if (d.x === d.to) return later(() => { rake(heights.current!, piles.current, DRIFT_PX, d.x, SCOOP_REACH, 0, G.load, caps(), true); changed(); over(); }, d.ms / 2);
        const t0 = Date.now();
        let carried = 0;
        every(() => {
          const f = Math.min(1, (Date.now() - t0) / Math.max(1, d.ms));
          carried = rake(heights.current!, piles.current, DRIFT_PX, d.x + (d.to - d.x) * f, CLEAR_REACH, carried, G.load, caps(), f >= 1);
          changed();
          if (f >= 1) over();
          return f >= 1;
        }, DIG_MS);
        return;
      }
      // One building with the drift takes a scoop where it stands, halfway through.
      if (d.x === d.to) return later(() => { if (dig(heights.current!, DRIFT_PX, d.x, SCOOP_REACH, 0, spare)) changed(); over(); }, d.ms / 2);
      // One clearing it clears its path as it goes.
      const t0 = Date.now();
      every(() => {
        const f = Math.min(1, (Date.now() - t0) / Math.max(1, d.ms));
        if (dig(heights.current!, DRIFT_PX, d.x + (d.to - d.x) * f, CLEAR_REACH, 0, spare)) changed();
        if (f >= 1) over();
        return f >= 1;
      }, DIG_MS);
    };

    const asks = (ev: Event) => {
      const job = (ev as CustomEvent<GroundJob>).detail;
      if (live.current.doing || !(job === "clear" ? loose() : any())) return;
      if (job === "away" ? live.current.still : !live.current.visitors) return job === "away" ? empty() : cleared();
      setDoing(job);
      live.current.doing = job;
      if (job === "away") {
        // Piles and all: a pack that gathers has them go with the rest.
        if (G) { const h = heights.current!; piles.current.forEach((p, i) => { h[i] += p; }); piles.current.fill(0); }
        every(() => {
          const h = heights.current!;
          if (of.goes === "blow") {
            // Blown along from the left: the top of each column onto the next, off the right edge.
            const caps = live.current.caps;
            for (let i = h.length - 1; i >= 0; i--) if (h[i] > 0 && Math.random() < BLOW_ODDS) { h[i] -= 1; if (i + 1 < h.length && h[i + 1] < (caps[i + 1] ?? 0) && Math.random() < BLOW_KEEP) h[i + 1] += 1; }
          } else h.forEach((n, i) => { if (n > 0 && Math.random() < FADE_ODDS) h[i] = n - 1; });
          if (built.current > 0 && --built.current === 0) fell(); // from the top down
          changed();
          const gone = !any();
          if (gone) finish();
          return gone;
        }, FADE_MS);
        return;
      }
      const w = window.innerWidth, mid = Math.round(w / 2);
      stretches = [{ x: mid, to: 10 }, { x: mid, to: w - 10 }];
      // Each walks half the window in and works half of it back out, so a wide one takes them longer.
      const speed = of.cast.jobs.find((j) => j.name === of.clearJob)?.travel?.speed ?? WALK;
      out = 0; asked = 0; giveUp = Date.now() + GIVE_UP_MS + (mid / WALK + mid / speed) * 1_000;
      call();
      every(call, 1_000);
    };

    window.addEventListener(DIG, dug);
    window.addEventListener(GROUND_ASKED, asks);
    return () => { timers.forEach((t) => { clearTimeout(t); clearInterval(t); }); window.removeEventListener(DIG, dug); window.removeEventListener(GROUND_ASKED, asks); };
  }, []);

  // Asked for one by name: it starts now, if it can.
  useEffect(() => {
    const now = (ev: Event) => {
      const a = of.activities.find((one) => one.name === (ev as CustomEvent<string>).detail);
      if (!a || live.current.playing || live.current.doing || live.current.building || !staged.current || !a.can(staged.current)) return;
      play(a);
    };
    window.addEventListener(PLAY_NOW, now);
    return () => window.removeEventListener(PLAY_NOW, now);
  }, []);

  // The drift as it's drawn (the layer and piles together, for a pack that gathers), and whether there's any lying loose for the visitors to clear.
  return { heights: G ? together(heights.current, piles.current) : heights.current, loose: heights.current.some((h) => h > 0), built: built.current, doing, building, playing, age: age.current, act };
}
