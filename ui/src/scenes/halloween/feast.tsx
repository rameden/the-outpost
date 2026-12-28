// The feast: how the candy cottage comes down so the spooks can build it again, once it's stood a
// while. Five of them come over from the side facing the window's middle, climb onto it and eat it a
// room at a time: the chimney and the attic, then the parlour, then the hall with its door, a row a
// bite (doing.build), crumbs flying, a breather between rooms. When the last row's gone there's only
// the sweets heap left where it stood (doing.pile), and they sit back on it patting their tummies.
// About half a minute, run by a clock of half-second beats (timeline() says when each part comes,
// layout() where everyone is on a beat). Only for looks: it takes no clicks, and nothing in it flickers
// (styles/halloween-cottage.css has its looks).
import { useEffect, useRef, useState } from "react";
import { cx } from "../../utils/format.ts";
import { COTTAGE_COLUMNS, EAVE_ROW, roofRow } from "../../utils/cottage.ts";
import { BONES, COUNT, GHOST, JACK, WITCH } from "../../visitors/spooks.ts";
import type { Look } from "../../visitors/visit.ts";
import { Bubble, Lob, Visitor } from "../bits.tsx";
import { useSceneBeat } from "../clock.ts";
import type { Activity, Stage, ViewProps } from "../scene.ts";

const PX = 3;
const BEAT_MS = 500;
const WALK = 7;           // beats they take to walk over
const EAT = WALK + 2;     // the beat they start eating (they've climbed on)
const BREATHER = 3;       // beats between one room and the next
const CRUMB_MS = 600;     // how long a crumb's in the air (longer than a beat: crumbs(), below)
const PATS = 8;           // beats they sit patting their tummies before it's done
const HEAP = 3;           // how deep a heap of sweets it leaves (drift pixels)
const HOVER = 9;          // how far the ghost hangs above where its feet would be

// Who comes, and where along the cottage each settles to eat (a share of its width from its left).
const EATERS: readonly { look: Look; at: number }[] = [
  { look: JACK, at: 0.14 }, { look: GHOST, at: 0.32 }, { look: WITCH, at: 0.5 }, { look: BONES, at: 0.68 }, { look: COUNT, at: 0.86 },
];
const [PUMPKIN, GHOSTLY, WITCHY, BONY, COUNTLY] = [0, 1, 2, 3, 4];
// Its rooms, top down: the row each one's eaten down to, and what's said when it's done.
const ROOMS: readonly { down: number; who: number; text: string }[] = [
  { down: EAVE_ROW, who: WITCHY, text: "Attic's done. Now the parlour!" },
  { down: 8, who: PUMPKIN, text: "Just the hall left." },
  { down: 0, who: WITCHY, text: "Every last crumb." },
];

type Dir = -1 | 1;
// What it works from, fixed when it starts: the cottage as it stood, and the way they come.
export interface Plan {
  left: number; right: number; foot: number; rows: number;
  from: Dir;                       // the side they come from (-1 the cottage's left)
  start: number;                   // where they set out from
}
export interface Eater { id: number; x: number; y: number; faces: Dir; frame: 0 | 1; hop?: number; full: boolean }
export interface Layout { eaters: Eater[]; rows: number; munching: boolean }
export interface Timeline {
  rows: number[];                  // how many rows stand on each beat
  rooms: number[];                 // the beat each room's finished on
  gone: number;                    // the beat the last row goes (and the heap's left)
  end: number;                     // the beat it's done on
}

const clamp01 = (n: number) => Math.min(1, Math.max(0, n));
const lerp = (a: number, b: number, q: number) => a + (b - a) * q;

export function planOf(stage: Stage): Plan | null {
  const c = stage.build;
  if (!c || !c.done) return null;
  const from: Dir = c.side > 0 ? -1 : 1; // from the window's middle
  const near = from > 0 ? c.right : c.left;
  return { left: c.left, right: c.right, foot: c.foot, rows: c.built, from, start: Math.min(stage.width - 20, Math.max(20, near + from * 150)) };
}

// When each part of it comes, for a cottage `rows` high: a row a beat from EAT, a breather after each room.
export function timeline(rows: number): Timeline {
  const at: number[] = [], rooms: number[] = [];
  let n = rows, rest = 0, t = 0;
  for (; t < EAT; t++) at.push(n);
  while (n > 0) {
    if (rest > 0) rest -= 1;
    else {
      n -= 1;
      const room = ROOMS.find((r) => r.down === n);
      if (room) { rooms.push(t); rest = BREATHER; }
    }
    at.push(n);
    t += 1;
  }
  const gone = t - 1;
  return { rows: at, rooms, gone, end: gone + PATS };
}

// Where each of them is on beat t, and how much of the cottage still stands. surface: how high the
// sweets are at a page x.
export function layout(t: number, p: Plan, T: Timeline, surface: (x: number) => number): Layout {
  const rows = T.rows[Math.min(t, T.rows.length - 1)] ?? 0;
  const full = t > T.gone;
  const munching = t >= EAT && !full && !T.rooms.some((r) => t > r && t <= r + BREATHER);
  const eaters = EATERS.map(({ look, at }, i): Eater => {
    const spot = lerp(p.left, p.right, at), lift = look === GHOST ? HOVER : 0;
    if (t < WALK) {
      const q = clamp01((t - i * 0.6) / (WALK - 2));
      const x = lerp(p.start + p.from * i * 24, spot, q);
      return { id: i, x, y: surface(x) + lift, faces: (-p.from) as Dir, frame: (q < 1 ? t % 2 : 0) as 0 | 1, full: false };
    }
    // On it (once they've climbed up), on what's left of it, and then on the heap.
    const column = Math.min(COTTAGE_COLUMNS - 1, Math.max(0, Math.floor((spot - p.left) / PX)));
    const on = t >= WALK + 1 && rows > 0 ? p.foot + roofRow(rows, column) * PX : surface(spot);
    const y = Math.max(on, surface(spot)) + lift;
    const faces = (i % 2 ? -1 : 1) as Dir;
    // A bite every other beat each, the two ends of the row alternately; patting, a hop every other beat.
    const hop = t === WALK || t === WALK + 1 ? WALK : full ? (t + i) % 2 === 0 ? t : undefined : munching && (t + i) % 2 === 0 ? t : undefined;
    return { id: i, x: spot, y, faces, frame: (munching ? (t + i) % 2 : 0) as 0 | 1, hop, full };
  });
  return { eaters, rows, munching };
}

// What's said, and on which beat: by whom (an eater's number), and for how many beats.
export function sayings(T: Timeline): { t: number; who: number; text: string; len: number }[] {
  const [attic, parlour] = T.rooms;
  return [
    { t: 1, who: WITCHY, text: "Supper time!", len: 3 },
    { t: 4, who: PUMPKIN, text: "Dibs on the chimney!", len: 3 },
    { t: EAT + 2, who: COUNTLY, text: "I prefer something with more bite.", len: 4 },
    { t: EAT + 9, who: BONY, text: "It goes right through me.", len: 4 },
    ...ROOMS.slice(0, 2).map((r, k) => ({ t: T.rooms[k], who: r.who, text: r.text, len: BREATHER + 1 })),
    { t: attic + BREATHER + 4, who: GHOSTLY, text: "The parlour's a bit stale.", len: 3 },
    { t: parlour + BREATHER + 3, who: COUNTLY, text: "Save me the door.", len: 3 },
    { t: T.gone, who: ROOMS[2].who, text: ROOMS[2].text, len: 2 },
    { t: T.gone + 2, who: GHOSTLY, text: "So full.", len: 2 },
    { t: T.gone + 4, who: BONY, text: "Where does it all go?", len: 2 },
    { t: T.gone + 6, who: PUMPKIN, text: "Same time next week?", len: 2 },
  ].filter((s) => s.t != null && Number.isFinite(s.t));
}

// The crumbs a beat's bites send flying, from where each of them was on that beat.
const crumbs = (t: number, L: Layout) => (L.munching ? L.eaters.filter((e) => (t + e.id) % 2 === 0).map((e) => ({ e, key: `c${t}-${e.id}` })) : []);

function Feasting({ plan, stage, doing }: { plan: Plan; stage: Stage; doing: ViewProps["doing"] }) {
  const live = useRef({ stage, doing });
  live.current = { stage, doing };
  const [T] = useState(() => timeline(plan.rows));
  const t = useSceneBeat(BEAT_MS);
  // What's been done so far: the last beat seen to, and how many rows are left. (A beat can be missed
  // when the page is busy: what was to be done on it is done with the next.)
  const did = useRef({ beat: 0, left: plan.rows });
  useEffect(() => {
    const { stage: s, doing: act } = live.current, d = did.current;
    while (d.beat < t) {
      d.beat += 1;
      // A row a bite; with the last, only the heap's left.
      const rows = T.rows[Math.min(d.beat, T.rows.length - 1)];
      if (rows < d.left && s.build) { d.left = rows; act.build(rows); }
      if (d.beat === T.gone) act.pile((plan.left + plan.right) / 2, (plan.right - plan.left) / 2.4, HEAP);
      if (d.beat === T.end) act.done();
    }
  }, [t, plan, T]);

  const L = layout(t, plan, T, stage.surface);
  return (
    <>
      {/* (This beat's, and the last beat's, still on their way down.) */}
      {[...(t > 0 ? crumbs(t - 1, layout(t - 1, plan, T, stage.surface)) : []), ...crumbs(t, L)].map(({ e, key }) => (
        <Lob key={key} from={[e.x + e.faces * 8, e.y + 18]} to={[e.x + e.faces * 22, stage.surface(e.x + e.faces * 22)]} ms={CRUMB_MS} peak={8}>
          <i className={cx("feast-crumb", e.id % 2 ? "wafer" : "frosting")} />
        </Lob>
      ))}
      {L.eaters.map((e) => (
        <Visitor key={e.id} x={e.x} y={e.y} faces={e.faces} frame={e.frame} hop={e.hop} look={EATERS[e.id].look} className={cx("feast-guest", e.full && "feast-full")} />
      ))}
      {sayings(T).filter((s) => t >= s.t && t < s.t + s.len).map((s) => {
        const at = L.eaters[s.who];
        return <Bubble key={s.t} x={at.x} y={at.y + 41} text={s.text} />;
      })}
    </>
  );
}

function Feast({ stage, doing }: ViewProps) {
  const [plan] = useState(() => planOf(stage));
  const live = useRef(doing);
  live.current = doing;
  useEffect(() => { if (!plan) live.current.done(); }, [plan]);
  return plan ? <Feasting plan={plan} stage={stage} doing={doing} /> : null;
}

export const FEAST: Activity = {
  name: "feast",
  ms: 35_000,
  ending: true, // (it comes once the cottage's stood a while: scenes/Ground.tsx)
  can: (stage) => !!stage.build?.done,
  View: Feast,
};
export const BEATS = { WALK, EAT, BREATHER, PATS, HEAP };
