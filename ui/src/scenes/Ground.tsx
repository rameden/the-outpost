// A decoration's drift along the bottom of the window (scene.ts says what's in one; its pack, what
// it's made of: Winter's is snow). The drift's shape is utils/snowdrift.ts, how it changes
// utils/snowpack.ts. It's drawn flat, in square pixels, as two SVG paths: the drift, and its top edge
// in a colour of its own (styles/decorations.css), and for some (the pack's cap) a thin line of it
// along the top of the top bar too.
//
// The drift builds up while you watch, a pixel at a time, into mounds: slowly while the camp is idle,
// faster while the crew are at work. Once it's deep the pack's forts stand in it; and when the camp's
// been quiet a while its visitors put up their build (Winter's elves, a snow castle), then get up to
// one thing after another in it (the pack's activities: for Winter snowball fights, sledding... and in
// time a siege that brings the castle down, so they can build it again). Only the visitors clear it:
// they come out when it's nearly full and the camp's still quiet, and when the top bar's first button
// calls them (GroundControls.tsx); the second there makes it go of itself (Winter's melts). How deep
// it may get grows over the season, and it's kept between reloads.
//
// Only for looks: it takes no clicks, screen readers skip it, and it sits under every menu and
// dialog and under the visitors, who stand in it. Over the Composer's box it comes no higher than
// the box's bottom edge, so it never covers the Composer's buttons. A rail along the bottom (the
// terminal's, folded away) is a ledge it settles on, so the rail stays clear to read and click.
// For anyone who has asked for less motion it gathers in a lump every half minute, goes at once
// when it's cleared, and the visitors get up to nothing.

import { useEffect, useReducer, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { storeGet, storeSet } from "../services/api.service.ts";
import { GROUND_ASKED, ground, type GroundJob } from "../stores/ground.store.ts";
import { CAP_PX, DRIFT_PX, capRows, cellsPath, columnsPath, floors, keepClear, skyline, type Clear, type Ledge } from "../utils/snowdrift.ts";
import { clearColumns } from "../utils/snowcastle.ts";
import { ceilingRows, dig, flakesPerSecond, fresh, fullness, moundCaps, resample, settle, snowfall, wantsShovel, type Fort } from "../utils/snowpack.ts";
import { nextActivity } from "./activities.ts";
import { SceneLook } from "./bits.tsx";
import { PX, type Activity, type BuildAt, type Doing, type FortAt, type Pack, type Stage } from "./scene.ts";
import { DIG, type Ask, type Dig } from "../visitors/Visitors.tsx";
// What every scene's activities are drawn with (bits.tsx), loaded with the scene; each pack brings its own.
import "../styles/scenes.css";

// What the snow must stay out from under: the Composer's box (and the wizard's, which is one too).
const KEEP_CLEAR = ".composer-box";
// What it settles on top of: a folded-away zone's rail, when it lies along the window's bottom.
const LEDGES = ".zone-rail";

// Today's depth, taken again when the page is looked at after a while (it may be another day).
function useDepth(of: Pack["depth"]): number | null {
  const [depth, setDepth] = useState(() => of(new Date()));
  useEffect(() => {
    const again = () => { if (!document.hidden) setDepth(of(new Date())); };
    document.addEventListener("visibilitychange", again);
    const hourly = setInterval(again, 3_600_000);
    return () => { document.removeEventListener("visibilitychange", again); clearInterval(hourly); };
  }, [of]);
  return depth;
}

// Whether two lists of places are the same, place by place.
const samePlaces = <T extends object>(a: readonly T[], b: readonly T[]) =>
  a.length === b.length && a.every((x, i) => (Object.keys(x) as (keyof T)[]).every((k) => x[k] === b[i][k]));

// The window's width, where the boxes to keep clear of are, and the rails to settle on. They're
// measured again when the window changes size and when one of them does: the Composer grows and
// moves as panels open (its box changes size as it does), a rail comes when a zone folds away (and
// the zone beside it changes size). Only what's measured is watched, and what's gone is let go.
function useRoom(): { width: number; boxes: Clear[]; ledges: Ledge[] } {
  const [room, setRoom] = useState(() => ({ width: window.innerWidth, boxes: [] as Clear[], ledges: [] as Ledge[] }));
  useEffect(() => {
    let frame = 0;
    const watched = new Set<Element>();
    const measure = () => {
      frame = 0;
      const h = window.innerHeight, found = new Set<Element>();
      const watch = (el: Element) => { found.add(el); return el.getBoundingClientRect(); };
      const boxes = [...document.querySelectorAll(KEEP_CLEAR)].flatMap((el): Clear[] => {
        const r = watch(el);
        return r.width && r.height ? [{ left: r.left, right: r.right, above: h - r.bottom }] : [];
      });
      // Only a rail lying along the bottom edge (one beside a zone stands on the floor too, but is
      // taller than it is wide and is left out: the snow sits at its foot).
      const ledges = [...document.querySelectorAll(LEDGES)].flatMap((el): Ledge[] => {
        const r = watch(el);
        return r.width > r.height && r.height && r.bottom >= h - 1 ? [{ left: r.left, right: r.right, top: Math.ceil(h - r.top) }] : [];
      });
      for (const el of found) if (!watched.has(el)) { watched.add(el); sizes?.observe(el); }
      for (const el of watched) if (!found.has(el)) { watched.delete(el); sizes?.unobserve(el); }
      setRoom((was) => (was.width === window.innerWidth && samePlaces(was.boxes, boxes) && samePlaces(was.ledges, ledges) ? was : { width: window.innerWidth, boxes, ledges }));
    };
    const soon = () => { if (!frame) frame = requestAnimationFrame(measure); };
    const sizes = typeof ResizeObserver === "function" ? new ResizeObserver(soon) : null;
    window.addEventListener("resize", soon);
    measure();
    return () => { sizes?.disconnect(); window.removeEventListener("resize", soon); if (frame) cancelAnimationFrame(frame); };
  }, []);
  return room;
}

const TICK_MS = 400, STILL_TICK_MS = 30_000; // how often snow lands (less motion: in a lump, now and then)
const SAVE_MS = 5_000;
const DIG_MS = 100;                  // how often a shovel's path is cleared as the elf works along it
const SHOVEL_REACH = 15;             // px either side of a visitor clearing it that it clears
const SCOOP_REACH = 21;              // ...and of one building with the drift where it stands
const MELT_MS = 90, MELT_ODDS = 0.35; // each column loses a pixel this often, at these odds
const BLOW_ODDS = 0.6, BLOW_KEEP = 0.3; // blown: a column's top pixel goes at these odds, and lands on the next at these
const ASK_AGAIN_MS = 4_000;          // the visitors are all out: ask again after this long
const GIVE_UP_MS = 90_000;           // none came to clear it (or none finished): it's cleared anyway
const MOST_AWAY_MS = 600_000;        // snow that fell while the page was hidden or asleep, counted up to this long
const KEEP_DAYS = 3;                 // a drift kept longer ago than this is gone when the page comes back (last season's, say)

// The visitors' idle activities (the pack's): one starts once the camp's been quiet this long,
// and not until this long after the last ended (or the build was finished).
export const PLAY = { quietMs: 20_000, restMs: 20_000 } as const;
// Once the build's finished it stands a while (this long, at random between the two), with the crew
// cheering it for the first part and perhaps one thing on it (an activity marked onBuild) after
// that; then its ending (marked ending) takes it down. The other activities happen in the open
// drift after that, this many of them, before the visitors build it again.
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

// What was kept under `key`, for a window this many columns wide (the drift, and how far the build had
// got, up to `most` rows); or a fresh drift, and nothing built, the first time, and when what was kept
// is more than KEEP_DAYS old. (It was kept with no day once: that counts as today's.)
function kept(key: string, columns: number, ceiling: number, most: number, now = new Date()): { h: number[]; built: number } {
  try {
    const was = JSON.parse(storeGet(key) ?? "null") as { h?: unknown; build?: unknown; castle?: unknown; day?: unknown } | null;
    const h = was?.h, built = was?.build ?? was?.castle; // (Winter's kept it as `castle` once)
    if (daysSince(was?.day, now) <= KEEP_DAYS && Array.isArray(h) && h.length && h.every((n) => Number.isInteger(n) && n >= 0 && n < 100)) {
      return { h: resample(h, columns), built: Number.isInteger(built) ? Math.min(most, Math.max(0, built as number)) : 0 };
    }
  } catch { /* not kept, or not readable: start afresh */ }
  return { h: fresh(columns, ceiling), built: 0 };
}

// The drift's depth, a column at a time, as it builds up, is dug, and goes; how far the build's got;
// and whether the visitors are building it or up to something. pack: what it all is. busy: the crew
// at work now. visitors: the pack's visitors can come (the decoration's are on). still: less motion.
// spot: where the build goes (null: nowhere, in a window this narrow, or the pack has none). spared:
// the columns under what the visitors have built, which they go round when they clear on their own.
function useDrift({ pack: of, columns, ceiling, caps, busy, visitors, still, spot, spared, staged }: {
  pack: Pack; columns: number; ceiling: number; caps: readonly number[]; busy: number; visitors: boolean; still: boolean; spot: number | null; spared: (column: number) => boolean;
  staged: { current: Stage | null }; // the drift as the activities see it, as last drawn
}) {
  const B = of.build, ROWS = B?.shape.length ?? 0;
  const pack = useRef<number[] | null>(null), castle = useRef(0);
  if (!pack.current) { const was = kept(of.kept, columns, ceiling, ROWS); pack.current = was.h; castle.current = was.built; }
  if (pack.current.length !== columns) pack.current = resample(pack.current, columns);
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
  const shovelled = useRef(0), laid = useRef(0);
  // When the last activity ended (or the build was finished), which it was, and how many there have
  // been since the build was finished (its age: an ending waits a while).
  const ended = useRef(-Infinity), lastPlayed = useRef<string | null>(null), age = useRef(0);
  // When the build was finished (null while it isn't), how long it's to stand, and whether something's
  // happened on it yet; and how many activities there have been since its ending took it down.
  const finished = useRef<number | null>(castle.current >= ROWS && ROWS > 0 ? Date.now() : null);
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
    if (B && castle.current >= ROWS) age.current += 1;
    else if (was.a.ending) since.current = 0;
    else since.current += 1;
  };
  const play = (a: Activity) => { const now = { a, started: Date.now() }; live.current.playing = now; setPlaying(now); };
  // What an activity may do to the drift (scene.ts).
  const act = useRef<Doing>({
    dig: (x, reach, keep = 0) => { if (dig(pack.current!, DRIFT_PX, x, reach, keep)) changed(); },
    pile: (x, reach, rows) => {
      const h = pack.current!, caps = live.current.caps;
      const from = Math.max(0, Math.floor((x - reach) / DRIFT_PX)), to = Math.min(h.length - 1, Math.floor((x + reach) / DRIFT_PX));
      let any = false;
      for (let c = from; c <= to; c++) for (let r = 0; r < rows; r++) any = settle(h, c, caps) || any;
      if (any) changed();
    },
    build: (rows) => {
      const n = Math.min(ROWS, Math.max(0, Math.round(rows)));
      if (n === castle.current) return;
      castle.current = n;
      if (n < ROWS) finished.current = null;
      if (n === 0) age.current = 0;
      changed();
    },
    done: () => stopPlaying(),
  }).current;
  useEffect(() => { if (busy > 0) quiet.current = null; else quiet.current ??= Date.now(); }, [busy]);
  // The window's changed size, or the build's moved: what's going on was laid out for the old one (it
  // could be off the edge, or under the Composer), so it ends, and another starts in a while.
  const room = useRef({ columns, spot });
  useEffect(() => {
    if (room.current.columns === columns && room.current.spot === spot) return;
    room.current = { columns, spot };
    stopPlaying();
  }, [columns, spot]);

  // It lands; and, the camp quiet, the visitors put up their build, get up to something (an activity),
  // or (the drift nearly full) come to clear some of it.
  useEffect(() => {
    let last = Date.now(), owed = 0;
    const tick = () => {
      const L = live.current, h = pack.current!;
      const stop = () => {
        stopPlaying();
        if (L.building) { live.current.building = false; setBuilding(false); }
      };
      // Hidden, nothing's drawn: the visitors stop what they're at, and the snow that falls meanwhile
      // waits (the time since `last`), to land at once, up to MOST_AWAY_MS of it, when the page is seen.
      if (document.hidden) return stop();
      const t = Date.now(), dt = Math.min(MOST_AWAY_MS, t - last);
      last = t;
      if (L.doing) return stop();
      owed += (flakesPerSecond(h.length, L.busy) * dt) / 1000;
      const n = Math.floor(owed);
      owed -= n;
      if (n && snowfall(h, n, L.caps)) changed();
      const q = quiet.current;
      const drift = h.map((n, i) => Math.min(n, L.caps[i] ?? 0));
      // The build falls if the drift under it's been dug or melted away.
      const base = !B || L.spot == null ? 0 : B.base(drift, L.spot);
      if (B && L.spot != null && castle.current > 0 && base < B.holds) { castle.current = 0; fell(); changed(); }
      const out = L.visitors && !L.still && !document.hidden && q != null;
      if (L.building) {
        if (!B || L.busy > 0 || !out || L.spot == null || base < B.holds) return stop();
        if (t - laid.current >= B.rowMs) {
          laid.current += B.rowMs; // (not t: the ticks don't fall on the rows, and the rows keep time)
          castle.current += 1;
          changed();
          // Done: it stands a while (STAND).
          if (castle.current >= ROWS) { ended.current = t; age.current = 0; stood(t); stop(); }
        }
        return;
      }
      if (L.playing) {
        if (L.busy > 0 || !out || t - L.playing.started >= L.playing.a.ms) stopPlaying();
        return;
      }
      // The finished build stands a while, perhaps with something on it, then its ending comes.
      if (B && castle.current >= ROWS && finished.current != null && out && staged.current) {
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
      if (B && out && L.spot != null && since.current >= REBUILD_AFTER && B.wants(castle.current, base, L.busy, t - q)) {
        laid.current = t;
        live.current.building = true;
        setBuilding(true);
        return;
      }
      if (out && t - q >= PLAY.quietMs && t - ended.current >= PLAY.restMs && staged.current) {
        const next = nextActivity(staged.current, lastPlayed.current, Math.random, of.activities.filter((a) => !a.ending));
        if (next) return play(next);
      }
      if (L.visitors && !document.hidden && q != null && wantsShovel(fullness(h, L.caps), L.busy, t - q, t - shovelled.current)) {
        shovelled.current = t;
        window.dispatchEvent(new CustomEvent(of.cast.event, { detail: of.clearJob }));
      }
    };
    const every = setInterval(tick, still ? STILL_TICK_MS : TICK_MS);
    return () => clearInterval(every);
  }, [still]);

  // Kept now and then, and as the page goes.
  useEffect(() => {
    const save = () => { if (dirty.current) { dirty.current = false; storeSet(of.kept, JSON.stringify({ h: pack.current, build: castle.current, day: dayOf(new Date()) })); } };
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
    const any = () => castle.current > 0 || pack.current!.some((h) => h > 0);
    const empty = () => { if (any()) { pack.current!.fill(0); castle.current = 0; fell(); changed(); } };

    // Clearing: two stretches, each half the window from the middle out to its edge, one visitor each.
    let stretches: { x: number; to: number }[] = [], out = 0, asked = 0, began = 0;
    const done = () => { stretches = []; out = 0; finish(); };
    const call = () => {
      if (live.current.doing !== "clear") return true;
      if (Date.now() - began > GIVE_UP_MS) { empty(); done(); return true; }
      if (stretches.length && Date.now() - asked > ASK_AGAIN_MS) {
        asked = Date.now();
        window.dispatchEvent(new CustomEvent<Ask>(of.cast.event, { detail: { job: of.clearJob, ...stretches[0] } }));
      }
      return false;
    };

    const dug = (ev: Event) => {
      const d = (ev as CustomEvent<Dig>).detail;
      const clearing = live.current.doing === "clear";
      const mine = clearing && stretches.length > 0 && Math.abs(stretches[0].x - d.x) < 1 && Math.abs(stretches[0].to - d.to) < 1;
      // Out on their own, the visitors clear round what they've built; asked to clear it all, they don't.
      const spare = (c: number) => !clearing && live.current.spared(c);
      if (mine) { stretches.shift(); out++; asked = 0; }
      const over = () => { if (mine && --out === 0 && !stretches.length) { empty(); done(); } };
      // One building with the drift takes a scoop where it stands, halfway through.
      if (d.x === d.to) return later(() => { if (dig(pack.current!, DRIFT_PX, d.x, SCOOP_REACH, 0, spare)) changed(); over(); }, d.ms / 2);
      // One clearing it clears its path as it goes.
      const t0 = Date.now();
      every(() => {
        const f = Math.min(1, (Date.now() - t0) / Math.max(1, d.ms));
        if (dig(pack.current!, DRIFT_PX, d.x + (d.to - d.x) * f, SHOVEL_REACH, 0, spare)) changed();
        if (f >= 1) over();
        return f >= 1;
      }, DIG_MS);
    };

    const asks = (ev: Event) => {
      const job = (ev as CustomEvent<GroundJob>).detail;
      if (live.current.doing || !any()) return;
      if (job === "melt" ? live.current.still : !live.current.visitors) return empty();
      setDoing(job);
      live.current.doing = job;
      if (job === "melt") {
        every(() => {
          const h = pack.current!;
          if (of.goes === "blow") {
            // Blown along from the left: the top of each column onto the next, off the right edge.
            const caps = live.current.caps;
            for (let i = h.length - 1; i >= 0; i--) if (h[i] > 0 && Math.random() < BLOW_ODDS) { h[i] -= 1; if (i + 1 < h.length && h[i + 1] < (caps[i + 1] ?? 0) && Math.random() < BLOW_KEEP) h[i + 1] += 1; }
          } else h.forEach((n, i) => { if (n > 0 && Math.random() < MELT_ODDS) h[i] = n - 1; });
          if (castle.current > 0 && --castle.current === 0) fell(); // from the top down
          changed();
          const gone = !any();
          if (gone) finish();
          return gone;
        }, MELT_MS);
        return;
      }
      const w = window.innerWidth, mid = Math.round(w / 2);
      stretches = [{ x: mid, to: 10 }, { x: mid, to: w - 10 }];
      out = 0; asked = 0; began = Date.now();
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

  return { heights: pack.current, castle: castle.current, doing, building, playing, age: age.current, act };
}

// Colours scattered through the drift (a pack's flecks: confetti), a pixel each, the same pattern over
// and over: a tile FLECK_TILE drift pixels square with FLECKS in it, where a seeded roll puts them.
const FLECK_TILE = 12, FLECKS = 16;
function Flecks({ id, colours }: { id: string; colours: readonly string[] }) {
  let seed = 7;
  const roll = (n: number) => { seed = (seed * 9301 + 49297) % 233280; return Math.floor((seed / 233280) * n); };
  const size = FLECK_TILE * DRIFT_PX;
  return (
    <pattern id={id} patternUnits="userSpaceOnUse" width={size} height={size}>
      {Array.from({ length: FLECKS }, (_, i) => <rect key={i} x={roll(FLECK_TILE) * DRIFT_PX} y={roll(FLECK_TILE) * DRIFT_PX} width={DRIFT_PX} height={DRIFT_PX} fill={colours[i % colours.length]} />)}
    </pattern>
  );
}

// pack: what the drift is and who works in it. busy: the crew at work now. visitors: the
// decoration's visitors are on, so they can come to clear it and play in it. still: the page has
// been asked for less motion.
type GroundProps = { pack: Pack; busy?: number; visitors?: boolean; still?: boolean };
// A scene for one pack: another pack is another scene, drawn afresh (useDrift reads its pack once,
// when it's first drawn: what's kept, its build, its activities).
export const Ground = (props: GroundProps) => <PackGround key={props.pack.id} {...props} />;
function PackGround({ pack, busy = 0, visitors = false, still = false }: GroundProps) {
  const depth = useDepth(pack.depth);
  const { width, boxes, ledges } = useRoom();
  const [bar, setBar] = useState<Element | null>(null);
  useEffect(() => { setBar(document.querySelector("header.top")); }, []);
  const B = pack.build, F = pack.forts, ROWS = B?.shape.length ?? 0;

  const columns = Math.ceil(width / DRIFT_PX), rows = ceilingRows(depth);
  const under = floors(columns, DRIFT_PX, ledges), lift = Math.max(0, ...under), tall = rows * DRIFT_PX + lift;
  const caps = keepClear(moundCaps(columns, rows), DRIFT_PX, boxes, undefined, under);
  const clear = clearColumns(columns, DRIFT_PX, boxes);
  // The build goes where nothing's over it, off the forts' ground.
  const spots = F ? F.spots(caps) : [];
  const spot = B ? B.spot(clear, spots.flatMap((f) => (f && F ? [{ from: f.column, to: f.column + F.columns }] : []))) : null;
  const built = useRef<{ build: number; forts: Fort[] }>({ build: 0, forts: [] });
  const spared = (c: number) => (built.current.build > 0 && B != null && spot != null && c >= spot && c < spot + B.columns) || (F != null && built.current.forts.some((f) => c >= f.column && c < f.column + F.columns));
  const staged = useRef<Stage | null>(null);
  const { heights, castle: up, doing, building, playing, age, act } = useDrift({ pack, columns, ceiling: rows, caps, busy, visitors, still, spot, spared, staged });
  const drift = heights.map((h, i) => Math.min(h, caps[i] ?? 0));
  const standing = doing || !F ? [] : F.standing(drift, spots);
  built.current = { build: up, forts: standing };
  const any = up > 0 || drift.some((h) => h > 0);
  // Where the build stands: on the least of the drift under it.
  const at = B && spot != null && (up > 0 || building) ? { left: spot * DRIFT_PX, base: B.base(drift, spot) } : null;
  const foot = at && spot != null ? (under[spot] ?? 0) + (at.base - 1) * DRIFT_PX : 0;
  const shown = B ? B.shape.slice(ROWS - up) : [];
  // The one tossing up blocks stands on the side away from the window's middle (and the Composer).
  const outward: -1 | 1 = B && spot != null && spot + B.columns / 2 > columns / 2 ? 1 : -1;
  const stand = !B || spot == null ? 0 : Math.min(columns - 1, Math.max(0, outward < 0 ? spot - 5 : spot + B.columns + 4));
  // The drift as the visitors' activities see it (scene.ts).
  const surface = (x: number) => { const c = Math.min(columns - 1, Math.max(0, Math.floor(x / DRIFT_PX))); return (under[c] ?? 0) + (drift[c] ?? 0) * DRIFT_PX; };
  const buildAt: BuildAt | null = B && at && up > 0 ? {
    left: at.left, right: at.left + B.columns * PX, foot, top: foot + up * PX, built: up, rows: ROWS, done: up >= ROWS, age, side: outward,
    windows: B.windows.filter((o) => o.row + B.windowTall <= up).map((o) => ({ x: at.left + o.column * PX, y: foot + o.row * PX, w: o.wide * PX, h: B.windowTall * PX })),
    roof: (x) => { const c = Math.floor((x - at.left) / PX); return c >= 0 && c < B.columns ? foot + B.roofRow(up, c) * PX : surface(x); },
    flag: up >= ROWS ? { x: at.left + B.flagColumn * PX, y: foot + ROWS * PX } : null,
  } : null;
  const fortTall = (F?.shape.length ?? 0) * DRIFT_PX;
  const fortsAt: FortAt[] = F ? standing.map((f) => {
    const left = f.column * DRIFT_PX;
    return { left, right: left + F.columns * DRIFT_PX, faces: f.faces, top: (under[f.column] ?? 0) + (f.base - 1) * DRIFT_PX + fortTall };
  }) : [];
  const stage: Stage = { width, columns, drift, caps, clear, surface, build: buildAt, forts: fortsAt, rand: Math.random };
  staged.current = stage;

  // The top bar's two buttons see what there is; the visitors stand where the drift does.
  useEffect(() => { ground.set({ words: pack.words, any, doing }); }, [pack, any, doing]);
  useEffect(() => () => ground.reset(), []);
  useEffect(() => {
    document.documentElement.style.setProperty("--ground-floor", `${lift}px`);
    return () => { document.documentElement.style.removeProperty("--ground-floor"); };
  }, [lift]);

  const capTall = capRows(depth) * CAP_PX;
  const cap = pack.cap ? skyline(Math.ceil(width / CAP_PX), capRows(depth), 300) : [];
  const w = drift.length * DRIFT_PX, cw = cap.length * CAP_PX;
  const Crew = B?.Crew;
  return (
    <SceneLook.Provider value={pack.look}>
      <svg className="scene-ground" aria-hidden="true" focusable="false" width={w} height={tall} viewBox={`0 0 ${w} ${tall}`} data-scene={pack.id} data-rows={rows} data-doing={doing ?? undefined}>
        <path className="scene-body" d={columnsPath(drift, DRIFT_PX, tall, false, false, under)} />
        {pack.flecks && (
          <>
            <defs><Flecks id={`flecks-${pack.id}`} colours={pack.flecks} /></defs>
            <path className="scene-flecks" fill={`url(#flecks-${pack.id})`} d={columnsPath(drift, DRIFT_PX, tall, false, false, under)} />
          </>
        )}
        <path className="scene-rim" d={columnsPath(drift, DRIFT_PX, tall, true, false, under)} />
        {B && at && up > 0 && (
          <g className={B.className} data-built={up}>
            {Object.entries(B.cells).map(([ch, cls]) => <path key={ch} className={cls} d={cellsPath(shown, ch, at.left, tall - foot, DRIFT_PX)} />)}
          </g>
        )}
        {F && standing.map((f) => {
          const left = f.column * DRIFT_PX, bottom = tall - (under[f.column] ?? 0) - (f.base - 1) * DRIFT_PX;
          return (
            <g key={f.column} className="scene-fort" data-faces={f.faces}>
              {Object.entries(F.cells).map(([ch, cls]) => <path key={ch} className={cls} d={cellsPath(F.shape, ch, left, bottom, DRIFT_PX, f.faces < 0)} />)}
            </g>
          );
        })}
      </svg>
      {playing && (
        <div key={playing.started} className="scene-play" aria-hidden="true" data-scene={pack.id} data-activity={playing.a.name}>
          <playing.a.View stage={stage} doing={act} rand={Math.random} />
        </div>
      )}
      {Crew && at && spot != null && (
        <Crew left={at.left} bottom={foot} built={up} rows={ROWS} building={building} still={still} peek={!playing}
          side={outward} ground={(under[stand] ?? 0) + (drift[stand] ?? 0) * DRIFT_PX} surface={surface} />
      )}
      {bar && pack.cap && createPortal(
        <svg className="scene-cap" aria-hidden="true" focusable="false" width={cw} height={capTall} viewBox={`0 0 ${cw} ${capTall}`} data-scene={pack.id}>
          <path className="scene-body" d={columnsPath(cap, CAP_PX, 0, false, true)} />
          <path className="scene-rim" d={columnsPath(cap, CAP_PX, 0, true, true)} />
        </svg>,
        bar,
      )}
    </SceneLook.Provider>
  );
}
