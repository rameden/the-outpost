// Winter's snow that settles (utils/snowdrift.ts has its shape, utils/snowpack.ts how it changes): a
// drift along the bottom of the window and a thin cap along the top of the top bar. It's drawn flat,
// in square pixels, as two SVG paths each: the snow, and its top edge in a colour of its own
// (styles/decorations.css).
//
// The drift builds up while you watch, a pixel at a time, into mounds: slowly while the camp is idle,
// faster while the crew are at work. Once it's deep, two snow forts stand in it; and when the camp's
// been quiet a while the elves build a snow castle (SnowCastle.tsx; utils/snowcastle.ts its shape),
// then get up to one thing after another in it (snow/activities.ts: snowball fights, sledding... and
// in time a siege that brings the castle down, so they can build it again). Only the
// elves clear it: they come out with shovels when it's nearly full and the camp's still quiet, and
// when the top bar's Clear calls them (SnowControls.tsx); Melt there melts it away. How deep it may
// get grows over the season, and it's kept between reloads. The cap on the top bar goes by the date.
//
// Only for looks: it takes no clicks, screen readers skip it, and it sits under every menu and
// dialog and under the visitors, who stand in it. Over the Composer's box it comes no higher than
// the box's bottom edge, so it never covers the Composer's buttons. A rail along the bottom (the
// terminal's, folded away) is a ledge it settles on, so the rail stays clear to read and click.
// For anyone who has asked for less motion it gathers in a lump every half minute, melts or clears
// at once, and the elves get up to nothing.

import { useEffect, useReducer, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { storeGet, storeSet } from "../services/api.service.ts";
import { SNOW_ASKED, snow, type SnowJob } from "../stores/snow.store.ts";
import { CAP_PX, DRIFT_PX, capRows, cellsPath, columnsPath, floors, keepClear, skyline, snowDepth, type Clear, type Ledge } from "../utils/snowdrift.ts";
import { BUILD, CASTLE, CASTLE_COLUMNS, CASTLE_HOLDS, CASTLE_ROWS, FLAG_COLUMN, WINDOWS, WINDOW_TALL, castleBase, castleSpot, clearColumns, roofRow, wantsBuild } from "../utils/snowcastle.ts";
import { FORT_COLUMNS, ceilingRows, dig, flakesPerSecond, fortSpots, forts, fresh, fullness, moundCaps, resample, settle, snowfall, wantsShovel, type Fort } from "../utils/snowpack.ts";
import { ACTIVITIES, nextActivity } from "../snow/activities.ts";
import { PX, type Activity, type CastleAt, type Doing, type FortAt, type Stage } from "../snow/activity.ts";
import { DIG, type Ask, type Dig } from "../visitors/Visitors.tsx";
import { SnowCastle } from "./SnowCastle.tsx";

// What the snow must stay out from under: the Composer's box (and the wizard's, which is one too).
const KEEP_CLEAR = ".composer-box";
// What it settles on top of: a folded-away zone's rail, when it lies along the window's bottom.
const LEDGES = ".zone-rail";

// Today's depth, taken again when the page is looked at after a while (it may be another day).
function useDepth(): number | null {
  const [depth, setDepth] = useState(() => snowDepth(new Date()));
  useEffect(() => {
    const again = () => { if (!document.hidden) setDepth(snowDepth(new Date())); };
    document.addEventListener("visibilitychange", again);
    const hourly = setInterval(again, 3_600_000);
    return () => { document.removeEventListener("visibilitychange", again); clearInterval(hourly); };
  }, []);
  return depth;
}

// The window's width, where the boxes to keep clear of are, and the rails to settle on.
function useRoom(): { width: number; boxes: Clear[]; ledges: Ledge[] } {
  const [room, setRoom] = useState(() => ({ width: window.innerWidth, boxes: [] as Clear[], ledges: [] as Ledge[] }));
  useEffect(() => {
    let frame = 0;
    const seen = new Set<Element>();
    const measure = () => {
      frame = 0;
      const h = window.innerHeight;
      const watch = (el: Element) => { if (!seen.has(el)) { seen.add(el); sizes?.observe(el); } return el.getBoundingClientRect(); };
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
      setRoom((was) => (was.width === window.innerWidth && JSON.stringify([was.boxes, was.ledges]) === JSON.stringify([boxes, ledges]) ? was : { width: window.innerWidth, boxes, ledges }));
    };
    const soon = () => { if (!frame) frame = requestAnimationFrame(measure); };
    // The Composer comes and goes, grows and moves as panels open: watch the page as well as the box.
    const sizes = typeof ResizeObserver === "function" ? new ResizeObserver(soon) : null;
    sizes?.observe(document.body);
    window.addEventListener("resize", soon);
    measure();
    return () => { sizes?.disconnect(); window.removeEventListener("resize", soon); if (frame) cancelAnimationFrame(frame); };
  }, []);
  return room;
}

const KEPT = "camp-snowpack";       // where the drift is kept between reloads
const ELF = "camp:elf";              // the elves' window event (visitors/elves.ts)
const TICK_MS = 400, STILL_TICK_MS = 30_000; // how often snow lands (less motion: in a lump, now and then)
const SAVE_MS = 5_000;
const DIG_MS = 100;                  // how often a shovel's path is cleared as the elf works along it
const SHOVEL_REACH = 15;             // px either side of a shovelling elf it clears
const SCOOP_REACH = 21;              // ...and of one building with the snow where it stands
const MELT_MS = 90, MELT_ODDS = 0.35; // each column loses a pixel this often, at these odds
const ASK_AGAIN_MS = 4_000;          // the elves are all out: ask again after this long
const GIVE_UP_MS = 90_000;           // none came to clear it (or none finished): it's cleared anyway
const MOST_AWAY_MS = 600_000;        // snow that fell while the page slept, counted up to this long

// A snow fort, facing right (turned round for the one on the right): its wall, battlements on top
// with the light on them, and the joints between the blocks. Its bottom row sits a pixel down in the snow.
const FORT = ["l.ll.ll.ll", "XXXXXXXXXX", "XXlXXXXlXX", "XXXXXXXXXX", "XXXXlXXXXl", "XXXXXXXXXX"];
const FORT_TALL = FORT.length * DRIFT_PX;
// The elves' idle activities (snow/activities.ts): one starts once the camp's been quiet this long,
// and not until this long after the last ended (or the castle was finished).
export const PLAY = { quietMs: 20_000, restMs: 20_000 } as const;
// Ask for one by name now, whatever the time (for trying them out): the window event, its detail the name.
export const PLAY_NOW = "camp:snow-play";

// What was kept, for a window this many columns wide (the drift, and how far the castle had got);
// or a fresh drift, and no castle, the first time.
function kept(columns: number, ceiling: number): { h: number[]; castle: number } {
  try {
    const was = JSON.parse(storeGet(KEPT) ?? "null") as { h?: unknown; castle?: unknown } | null;
    const h = was?.h, castle = was?.castle;
    if (Array.isArray(h) && h.length && h.every((n) => Number.isInteger(n) && n >= 0 && n < 100)) {
      return { h: resample(h, columns), castle: Number.isInteger(castle) ? Math.min(CASTLE_ROWS, Math.max(0, castle as number)) : 0 };
    }
  } catch { /* not kept, or not readable: start afresh */ }
  return { h: fresh(columns, ceiling), castle: 0 };
}

// The drift's depth, a column at a time, as it builds up, is dug, and melts; how far the castle's
// got; and whether the elves are building it or having a snowball fight. busy: the crew at work now.
// elves: the elves can come (Winter's visitors are on). still: less motion. spot: where the castle
// goes (null: nowhere, in a window this narrow). spared: the columns under what the elves have
// built, which their own shovels go round.
function usePack({ columns, ceiling, caps, busy, elves, still, spot, spared, staged }: {
  columns: number; ceiling: number; caps: readonly number[]; busy: number; elves: boolean; still: boolean; spot: number | null; spared: (column: number) => boolean;
  staged: { current: Stage | null }; // the drift as the activities see it, as last drawn
}) {
  const pack = useRef<number[] | null>(null), castle = useRef(0);
  if (!pack.current) { const was = kept(columns, ceiling); pack.current = was.h; castle.current = was.castle; }
  if (pack.current.length !== columns) pack.current = resample(pack.current, columns);
  const [, redraw] = useReducer((n: number) => n + 1, 0);
  const [doing, setDoing] = useState<SnowJob | null>(null);
  const [playing, setPlaying] = useState<{ a: Activity; started: number } | null>(null);
  const [building, setBuilding] = useState(false);
  const live = useRef({ caps, busy, elves, still, doing, playing, building, spot, spared });
  live.current = { caps, busy, elves, still, doing, playing, building, spot, spared };
  const dirty = useRef(false);
  const changed = () => { dirty.current = true; redraw(); };
  // When the camp last went quiet (null while the crew are at work), and the idle elves last came.
  const quiet = useRef<number | null>(busy > 0 ? null : Date.now());
  const shovelled = useRef(0), laid = useRef(0);
  // When the last activity ended (or the castle was finished), which it was, and how many there have
  // been since the castle was finished (its age: a siege waits a while).
  const ended = useRef(-Infinity), lastPlayed = useRef<string | null>(null), age = useRef(0);
  const stopPlaying = () => {
    const was = live.current.playing;
    if (!was) return;
    live.current.playing = null;
    setPlaying(null);
    ended.current = Date.now();
    lastPlayed.current = was.a.name;
    if (castle.current >= CASTLE_ROWS) age.current += 1;
  };
  const play = (a: Activity) => { const now = { a, started: Date.now() }; live.current.playing = now; setPlaying(now); };
  // What an activity may do to the drift (snow/activity.ts).
  const act = useRef<Doing>({
    dig: (x, reach, keep = 0) => { if (dig(pack.current!, DRIFT_PX, x, reach, keep)) changed(); },
    pile: (x, reach, rows) => {
      const h = pack.current!, caps = live.current.caps;
      const from = Math.max(0, Math.floor((x - reach) / DRIFT_PX)), to = Math.min(h.length - 1, Math.floor((x + reach) / DRIFT_PX));
      let any = false;
      for (let c = from; c <= to; c++) for (let r = 0; r < rows; r++) any = settle(h, c, caps) || any;
      if (any) changed();
    },
    castle: (rows) => {
      const n = Math.min(CASTLE_ROWS, Math.max(0, Math.round(rows)));
      if (n === castle.current) return;
      castle.current = n;
      if (n === 0) age.current = 0;
      changed();
    },
    done: () => stopPlaying(),
  }).current;
  useEffect(() => { if (busy > 0) quiet.current = null; else quiet.current ??= Date.now(); }, [busy]);

  // Snow lands; and, the camp quiet, the elves build their castle, get up to something (an activity),
  // or (the drift nearly full) come to shovel some of it.
  useEffect(() => {
    let last = Date.now(), owed = 0;
    const tick = () => {
      const t = Date.now(), dt = Math.min(MOST_AWAY_MS, t - last);
      last = t;
      const L = live.current, h = pack.current!;
      const stop = () => {
        stopPlaying();
        if (L.building) { live.current.building = false; setBuilding(false); }
      };
      if (L.doing) return stop();
      owed += (flakesPerSecond(h.length, L.busy) * dt) / 1000;
      const n = Math.floor(owed);
      owed -= n;
      if (n && snowfall(h, n, L.caps)) changed();
      const q = quiet.current;
      const drift = h.map((n, i) => Math.min(n, L.caps[i] ?? 0));
      // The castle falls if the snow under it's been dug or melted away.
      const base = L.spot == null ? 0 : castleBase(drift, L.spot);
      if (L.spot != null && castle.current > 0 && base < CASTLE_HOLDS) { castle.current = 0; age.current = 0; changed(); }
      const elvesOut = L.elves && !L.still && !document.hidden && q != null;
      if (L.building) {
        if (L.busy > 0 || !elvesOut || L.spot == null || base < CASTLE_HOLDS) return stop();
        if (t - laid.current >= BUILD.rowMs) {
          laid.current += BUILD.rowMs; // (not t: the ticks don't fall on the rows, and the rows keep time)
          castle.current += 1;
          changed();
          // Done: a rest before the next thing.
          if (castle.current >= CASTLE_ROWS) { ended.current = t; age.current = 0; stop(); }
        }
        return;
      }
      if (L.playing) {
        if (L.busy > 0 || !elvesOut || t - L.playing.started >= L.playing.a.ms) stopPlaying();
        return;
      }
      if (elvesOut && L.spot != null && wantsBuild(castle.current, base, L.busy, t - q)) {
        laid.current = t;
        live.current.building = true;
        setBuilding(true);
        return;
      }
      if (elvesOut && t - q >= PLAY.quietMs && t - ended.current >= PLAY.restMs && staged.current) {
        const next = nextActivity(staged.current, lastPlayed.current, Math.random);
        if (next) return play(next);
      }
      if (L.elves && !document.hidden && q != null && wantsShovel(fullness(h, L.caps), L.busy, t - q, t - shovelled.current)) {
        shovelled.current = t;
        window.dispatchEvent(new CustomEvent(ELF, { detail: "shovel" }));
      }
    };
    const every = setInterval(tick, still ? STILL_TICK_MS : TICK_MS);
    return () => clearInterval(every);
  }, [still]);

  // Kept now and then, and as the page goes.
  useEffect(() => {
    const save = () => { if (dirty.current) { dirty.current = false; storeSet(KEPT, JSON.stringify({ h: pack.current, castle: castle.current })); } };
    const every = setInterval(save, SAVE_MS);
    window.addEventListener("pagehide", save);
    return () => { clearInterval(every); window.removeEventListener("pagehide", save); save(); };
  }, []);

  // The elves at work in it, and Clear and Melt from the top bar.
  useEffect(() => {
    const timers = new Set<ReturnType<typeof setTimeout>>();
    const later = (fn: () => void, ms: number) => { const t = setTimeout(() => { timers.delete(t); fn(); }, ms); timers.add(t); };
    const every = (fn: () => boolean, ms: number) => { const t = setInterval(() => { if (fn()) { clearInterval(t); timers.delete(t); } }, ms); timers.add(t); };
    const finish = () => { setDoing(null); live.current.doing = null; };
    const any = () => castle.current > 0 || pack.current!.some((h) => h > 0);
    const empty = () => { if (any()) { pack.current!.fill(0); castle.current = 0; changed(); } };

    // Clearing: two stretches, each half the window from the middle out to its edge, one elf each.
    let stretches: { x: number; to: number }[] = [], out = 0, asked = 0, began = 0;
    const done = () => { stretches = []; out = 0; finish(); };
    const call = () => {
      if (live.current.doing !== "clear") return true;
      if (Date.now() - began > GIVE_UP_MS) { empty(); done(); return true; }
      if (stretches.length && Date.now() - asked > ASK_AGAIN_MS) {
        asked = Date.now();
        window.dispatchEvent(new CustomEvent<Ask>(ELF, { detail: { job: "shovel", ...stretches[0] } }));
      }
      return false;
    };

    const dug = (ev: Event) => {
      const d = (ev as CustomEvent<Dig>).detail;
      const clearing = live.current.doing === "clear";
      const mine = clearing && stretches.length > 0 && Math.abs(stretches[0].x - d.x) < 1 && Math.abs(stretches[0].to - d.to) < 1;
      // Out on their own, the elves shovel round what they've built; asked to clear it all, they don't.
      const spare = (c: number) => !clearing && live.current.spared(c);
      if (mine) { stretches.shift(); out++; asked = 0; }
      const over = () => { if (mine && --out === 0 && !stretches.length) { empty(); done(); } };
      // One building with the snow takes a scoop where it stands, halfway through.
      if (d.x === d.to) return later(() => { if (dig(pack.current!, DRIFT_PX, d.x, SCOOP_REACH, 0, spare)) changed(); over(); }, d.ms / 2);
      // One shovelling clears its path as it goes.
      const t0 = Date.now();
      every(() => {
        const f = Math.min(1, (Date.now() - t0) / Math.max(1, d.ms));
        if (dig(pack.current!, DRIFT_PX, d.x + (d.to - d.x) * f, SHOVEL_REACH, 0, spare)) changed();
        if (f >= 1) over();
        return f >= 1;
      }, DIG_MS);
    };

    const asks = (ev: Event) => {
      const job = (ev as CustomEvent<SnowJob>).detail;
      if (live.current.doing || !any()) return;
      if (job === "melt" ? live.current.still : !live.current.elves) return empty();
      setDoing(job);
      live.current.doing = job;
      if (job === "melt") {
        every(() => {
          const h = pack.current!;
          h.forEach((n, i) => { if (n > 0 && Math.random() < MELT_ODDS) h[i] = n - 1; });
          if (castle.current > 0) castle.current -= 1; // from the top down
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
    window.addEventListener(SNOW_ASKED, asks);
    return () => { timers.forEach((t) => { clearTimeout(t); clearInterval(t); }); window.removeEventListener(DIG, dug); window.removeEventListener(SNOW_ASKED, asks); };
  }, []);

  // Asked for one by name: it starts now, if it can.
  useEffect(() => {
    const now = (ev: Event) => {
      const a = ACTIVITIES.find((one) => one.name === (ev as CustomEvent<string>).detail);
      if (!a || live.current.playing || live.current.doing || live.current.building || !staged.current || !a.can(staged.current)) return;
      play(a);
    };
    window.addEventListener(PLAY_NOW, now);
    return () => window.removeEventListener(PLAY_NOW, now);
  }, []);

  return { heights: pack.current, castle: castle.current, doing, building, playing, age: age.current, act };
}

// busy: the crew at work now. elves: Winter's visitors are on, so the elves can come to shovel.
// still: the page has been asked for less motion.
export function Snowdrift({ busy = 0, elves = false, still = false }: { busy?: number; elves?: boolean; still?: boolean }) {
  const depth = useDepth();
  const { width, boxes, ledges } = useRoom();
  const [bar, setBar] = useState<Element | null>(null);
  useEffect(() => { setBar(document.querySelector("header.top")); }, []);

  const columns = Math.ceil(width / DRIFT_PX), rows = ceilingRows(depth);
  const under = floors(columns, DRIFT_PX, ledges), lift = Math.max(0, ...under), tall = rows * DRIFT_PX + lift;
  const caps = keepClear(moundCaps(columns, rows), DRIFT_PX, boxes, undefined, under);
  // The castle goes where nothing's over it, off the forts' ground.
  const spots = fortSpots(caps);
  const spot = castleSpot(clearColumns(columns, DRIFT_PX, boxes), spots.flatMap((f) => (f ? [{ from: f.column, to: f.column + FORT_COLUMNS }] : [])));
  const built = useRef<{ castle: number; forts: Fort[] }>({ castle: 0, forts: [] });
  const spared = (c: number) => (built.current.castle > 0 && spot != null && c >= spot && c < spot + CASTLE_COLUMNS) || built.current.forts.some((f) => c >= f.column && c < f.column + FORT_COLUMNS);
  const staged = useRef<Stage | null>(null);
  const { heights, castle, doing, building, playing, age, act } = usePack({ columns, ceiling: rows, caps, busy, elves, still, spot, spared, staged });
  const drift = heights.map((h, i) => Math.min(h, caps[i] ?? 0));
  const up = doing ? [] : forts(drift, spots);
  built.current = { castle, forts: up };
  const any = castle > 0 || drift.some((h) => h > 0);
  // Where the castle stands: on the least of the snow under it.
  const at = spot != null && (castle > 0 || building) ? { left: spot * DRIFT_PX, base: castleBase(drift, spot) } : null;
  const foot = at && spot != null ? (under[spot] ?? 0) + (at.base - 1) * DRIFT_PX : 0;
  const shown = CASTLE.slice(CASTLE_ROWS - castle);
  // The elf tossing up blocks stands on the side away from the window's middle (and the Composer).
  const outward: -1 | 1 = spot != null && spot + CASTLE_COLUMNS / 2 > columns / 2 ? 1 : -1;
  const stand = spot == null ? 0 : Math.min(columns - 1, Math.max(0, outward < 0 ? spot - 5 : spot + CASTLE_COLUMNS + 4));
  // The drift as the elves' activities see it (snow/activity.ts).
  const surface = (x: number) => { const c = Math.min(columns - 1, Math.max(0, Math.floor(x / DRIFT_PX))); return (under[c] ?? 0) + (drift[c] ?? 0) * DRIFT_PX; };
  const castleAt: CastleAt | null = at && castle > 0 ? {
    left: at.left, right: at.left + CASTLE_COLUMNS * PX, foot, top: foot + castle * PX, built: castle, rows: CASTLE_ROWS, done: castle >= CASTLE_ROWS, age, side: outward,
    windows: WINDOWS.filter((o) => o.row + WINDOW_TALL <= castle).map((o) => ({ x: at.left + o.column * PX, y: foot + o.row * PX, w: o.wide * PX, h: WINDOW_TALL * PX })),
    roof: (x) => { const c = Math.floor((x - at.left) / PX); return c >= 0 && c < CASTLE_COLUMNS ? foot + roofRow(castle, c) * PX : surface(x); },
    flag: castle >= CASTLE_ROWS ? { x: at.left + FLAG_COLUMN * PX, y: foot + CASTLE_ROWS * PX } : null,
  } : null;
  const fortsAt: FortAt[] = up.map((f) => {
    const left = f.column * DRIFT_PX;
    return { left, right: left + FORT_COLUMNS * DRIFT_PX, faces: f.faces, top: (under[f.column] ?? 0) + (f.base - 1) * DRIFT_PX + FORT_TALL };
  });
  const stage: Stage = { width, columns, drift, caps, clear: clearColumns(columns, DRIFT_PX, boxes), surface, castle: castleAt, forts: fortsAt, rand: Math.random };
  staged.current = stage;

  // The top bar's Clear and Melt see what there is; the visitors stand where the snow does.
  useEffect(() => { snow.set({ on: true, any, doing }); }, [any, doing]);
  useEffect(() => () => snow.reset(), []);
  useEffect(() => {
    document.documentElement.style.setProperty("--snow-floor", `${lift}px`);
    return () => { document.documentElement.style.removeProperty("--snow-floor"); };
  }, [lift]);

  const capTall = capRows(depth) * CAP_PX;
  const cap = skyline(Math.ceil(width / CAP_PX), capRows(depth), 300);
  const w = drift.length * DRIFT_PX, cw = cap.length * CAP_PX;
  return (
    <>
      <svg className="snow-drift" aria-hidden="true" focusable="false" width={w} height={tall} viewBox={`0 0 ${w} ${tall}`} data-rows={rows} data-doing={doing ?? undefined}>
        <path className="snow-body" d={columnsPath(drift, DRIFT_PX, tall, false, false, under)} />
        <path className="snow-rim" d={columnsPath(drift, DRIFT_PX, tall, true, false, under)} />
        {at && castle > 0 && (
          <g className="snow-castle" data-built={castle}>
            <path className="snow-fort" d={cellsPath(shown, "X", at.left, tall - foot, DRIFT_PX)} />
            <path className="snow-fort-line" d={cellsPath(shown, "l", at.left, tall - foot, DRIFT_PX)} />
            <path className="snow-shade" d={cellsPath(shown, "d", at.left, tall - foot, DRIFT_PX)} />
            <path className="snow-ice" d={cellsPath(shown, "i", at.left, tall - foot, DRIFT_PX)} />
            <path className="snow-hole" d={cellsPath(shown, "o", at.left, tall - foot, DRIFT_PX)} />
          </g>
        )}
        {up.map((f) => {
          const left = f.column * DRIFT_PX, bottom = tall - (under[f.column] ?? 0) - (f.base - 1) * DRIFT_PX;
          return (
            <g key={f.column} className="snow-fort-at" data-faces={f.faces}>
              <path className="snow-fort" d={cellsPath(FORT, "X", left, bottom, DRIFT_PX, f.faces < 0)} />
              <path className="snow-fort-line" d={cellsPath(FORT, "l", left, bottom, DRIFT_PX, f.faces < 0)} />
            </g>
          );
        })}
      </svg>
      {playing && (
        <div key={playing.started} className="snow-play" aria-hidden="true" data-activity={playing.a.name}>
          <playing.a.View stage={stage} doing={act} rand={Math.random} />
        </div>
      )}
      {at && spot != null && (
        <SnowCastle left={at.left} bottom={foot} built={castle} rows={CASTLE_ROWS} building={building} still={still} peek={!playing}
          side={outward} ground={(under[stand] ?? 0) + (drift[stand] ?? 0) * DRIFT_PX} surface={surface} />
      )}
      {bar && createPortal(
        <svg className="snow-cap" aria-hidden="true" focusable="false" width={cw} height={capTall} viewBox={`0 0 ${cw} ${capTall}`}>
          <path className="snow-body" d={columnsPath(cap, CAP_PX, 0, false, true)} />
          <path className="snow-rim" d={columnsPath(cap, CAP_PX, 0, true, true)} />
        </svg>,
        bar,
      )}
    </>
  );
}
