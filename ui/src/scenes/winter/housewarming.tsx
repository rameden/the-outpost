// The housewarming: how the igloo camp comes down so the elves can build it again, once it's stood a
// while. The host pops out of the tunnel's door and waves the guests in; five come over from the side
// facing the window's middle with cocoa and presents, and squeeze in through the door one after
// another. Then the party: music from the stovepipe, the window flashing, voices from inside, and
// more and more of them, until it's warm enough in there that the roof drips, sags, and caves in
// (doing.build), leaving a heap of snow (doing.pile). Out of the heap they pop one by one, mugs and
// all, and cheer. About twenty-six seconds, run by a clock of half-second beats (layout() says where
// everyone is on a beat). Only for looks: it takes no clicks (styles/snow-cocoa.css has its looks).
import { useEffect, useRef, useState } from "react";
import { NOTE, d } from "../../visitors/moves.ts";
import { cx } from "../../utils/format.ts";
import { Bubble, Lob, Pixels, Visitor, placed } from "../bits.tsx";
import { useSceneBeat } from "../clock.ts";
import type { Activity, Stage, ViewProps } from "../scene.ts";
import { useCues } from "./mounds.tsx";

const BEAT_MS = 500;
const GUESTS = 5;
const WALK = 8;                    // beats a guest takes to walk over
const IN = 9, IN_GAP = 1.5;        // the beat the first guest goes in, and the beats between each
const PARTY = 18;                  // the beat the party's going (everyone's in)
const DRIP = 24;                   // the beat the roof starts to drip
const CAVE = 32, CAVE_BEATS = 5;   // the beat it starts to give way, and how many it takes to come down
const OUT = CAVE + CAVE_BEATS + 1; // the beat the first of them pops out of the heap
const CHEER = OUT + GUESTS + 3;    // the beat they cheer
const END = CHEER + 5;             // the beat it's done on
const NOTE_MS = 1400, DRIP_MS = 700; // how long a note and a drip are in the air (longer than a beat)
const HEAP = 5;                    // how deep a heap of snow it leaves (drift pixels)

const MUG = d("kkkk.", "RRRRR", "RRRR.", "rrrr.");
// What's left of it: a heap of snow blocks, round-topped, RUBBLE_W of a drawing's pixels across.
const RUBBLE_W = 61, RUBBLE_H = 10;
const rubbleTall = (i: number) => { const m = (RUBBLE_W - 1) / 2, q = (i - m) / (m + 1); return Math.max(0, Math.round(RUBBLE_H * Math.sqrt(Math.max(0, 1 - q * q)) - (i % 7 === 3 ? 1 : 0))); };
const RUBBLE = d(...Array.from({ length: RUBBLE_H }, (_, k) => {
  const r = RUBBLE_H - 1 - k; // (counted up from its foot)
  return Array.from({ length: RUBBLE_W }, (_, i) => r >= rubbleTall(i) ? "." : r === rubbleTall(i) - 1 ? "w" : r % 3 === 2 || (i + Math.floor(r / 3) * 3) % 6 === 0 ? "L" : "W").join("");
}));
const GIFT = d(".Y.Y.", "RRYRR", "RRYRR", "RRYRR");

// What's said, and on which beat: by whom (-1 the host, a guest's number, or "in": from inside), and for how many beats.
const SAYS: readonly { t: number; who: number | "in"; text: string; len: number }[] = [
  { t: 1, who: -1, text: "Housewarming! Come in!", len: 3 },
  { t: 4, who: 0, text: "I brought cocoa!", len: 2 },
  { t: 6, who: -1, text: "Boots off, please.", len: 2 },
  { t: 8, who: 3, text: "Is there room for all of us?", len: 3 },
  { t: 12, who: -1, text: "Plenty! Squeeze in.", len: 3 },
  { t: 18, who: "in", text: "Who's got the accordion?", len: 3 },
  { t: 21, who: "in", text: "Mind my elbow!", len: 3 },
  { t: 24, who: "in", text: "Is it getting warm in here?", len: 3 },
  { t: 27, who: "in", text: "It's dripping on me!", len: 3 },
  { t: 30, who: "in", text: "Hold the roof up!", len: 2 },
  { t: CAVE, who: "in", text: "Uh oh.", len: 2 },
  { t: OUT + 1, who: -1, text: "Everyone all right?", len: 3 },
  { t: OUT + 4, who: 2, text: "Best party ever!", len: 3 },
  { t: CHEER, who: 4, text: "Same time next year?", len: 3 },
];

type Dir = -1 | 1;
// What it works from, fixed when it starts: the camp as it stood, and the way the guests come.
export interface Plan {
  left: number; right: number; foot: number; top: number; rows: number;
  door: number;                    // the tunnel door's middle
  window: { x: number; y: number; w: number; h: number } | null; // the lit window
  pipe: { x: number; y: number };  // where music comes out
  from: Dir;                       // the side the guests come from (-1 the camp's left)
  start: number;                   // where they set out from
}
export interface Elf { id: number; x: number; y: number; faces: Dir; frame: 0 | 1; hop?: number; holds: "mug" | "gift" | null }
export interface Layout { elves: Elf[]; rows: number; heap: boolean }

const clamp01 = (n: number) => Math.min(1, Math.max(0, n));
const lerp = (a: number, b: number, q: number) => a + (b - a) * q;

export function planOf(stage: Stage): Plan | null {
  const c = stage.build;
  if (!c || !c.done) return null;
  const door = c.windows[0], window = c.windows.at(-1) ?? null;
  const from: Dir = c.side > 0 ? -1 : 1; // from the window's middle
  const near = from > 0 ? c.right : c.left;
  const start = Math.min(stage.width - 20, Math.max(20, near + from * 150));
  return {
    left: c.left, right: c.right, foot: c.foot, top: c.top, rows: c.built,
    door: door ? door.x + door.w / 2 : c.left + 30, window: window && window !== door ? window : null,
    pipe: { x: c.flag ? c.flag.x + 20 : (c.left + c.right) / 2, y: c.top }, from, start,
  };
}

// How high the heap's top is at x, over the snow under it (px; 0 off it).
export function heapAt(x: number, p: Plan): number {
  const i = Math.floor((x - (p.left + p.right) / 2) / 3 + RUBBLE_W / 2);
  return i >= 0 && i < RUBBLE_W ? rubbleTall(i) * 3 : 0;
}

// How many rows of the camp still stand on beat t.
const rowsAt = (t: number, p: Plan) => Math.round(p.rows * (1 - clamp01((t - CAVE) / CAVE_BEATS)));

// Where each of them is on beat t: the host (-1) and the guests (0 up), and how much of the camp still stands.
export function layout(t: number, p: Plan, surface: (x: number) => number): Layout {
  const goneIn = (i: number) => IN + i * IN_GAP;             // a guest's
  const hostIn = goneIn(GUESTS - 1) + 1;
  const outAt = (i: number) => OUT + i + 1;                   // when each pops out of the heap (the host first)
  const rows = rowsAt(t, p);
  const cheer = t >= CHEER ? t : undefined;
  const elves: Elf[] = [];
  // Out of the heap: spread across it, standing on it.
  const middle = (p.left + p.right) / 2, across = RUBBLE_W * 3 - 30;
  const heapX = (i: number) => middle - across / 2 + across * (i + 1) / (GUESTS + 1);
  const popped = (i: number, holds: Elf["holds"]): Elf | null => {
    if (t < outAt(i)) return null;
    const x = heapX(i);
    return { id: i, x, y: surface(x) + heapAt(x, p), faces: (i % 2 ? -1 : 1) as Dir, frame: 0, hop: cheer ?? outAt(i), holds };
  };
  // The host waves from the door till the last guest's in, and goes in after them.
  const host = t < hostIn ? { id: -1, x: p.door, y: surface(p.door), faces: p.from, frame: 0 as const, hop: t < 4 ? 1 : undefined, holds: null } : popped(-1, null);
  if (host) elves.push(host);
  for (let i = 0; i < GUESTS; i++) {
    const holds = i % 2 ? "gift" : "mug";
    if (t < goneIn(i)) {
      const q = clamp01((t - i * 1.2) / WALK);
      const x = lerp(p.start + p.from * i * 22, p.door + p.from * 14, q);
      elves.push({ id: i, x, y: surface(x), faces: (-p.from) as Dir, frame: (q < 1 ? t % 2 : 0) as 0 | 1, holds });
    } else {
      const e = popped(i + 1, holds);
      if (e) elves.push({ ...e, id: i });
    }
  }
  return { elves, rows, heap: t >= CAVE + CAVE_BEATS };
}

// The beats, of those from `from` until the roof's down, whose note or drip is still in the air on
// beat t: each stays up for its whole flight, whatever beat it is by then.
export const inAir = (t: number, from: number, ms: number) =>
  Array.from({ length: Math.ceil(ms / BEAT_MS) }, (_, ago) => t - ago).filter((b) => b >= from && b < CAVE + CAVE_BEATS);

function Party({ plan, stage, doing }: { plan: Plan; stage: Stage; doing: ViewProps["doing"] }) {
  const t = useSceneBeat(BEAT_MS);
  useCues(t, [
    // The roof comes down a few rows a beat; at the last, it's a heap.
    ...Array.from({ length: CAVE_BEATS }, (_, i) => CAVE + 1 + i).map((beat) => [beat, () => {
      if (stage.build && rowsAt(beat, plan) < rowsAt(beat - 1, plan)) doing.build(rowsAt(beat, plan));
    }] as const),
    [CAVE + CAVE_BEATS, () => doing.pile((plan.left + plan.right) / 2, (plan.right - plan.left) / 2.4, HEAP)],
    [END, () => doing.done()],
  ]);

  const L = layout(t, plan, stage.surface);
  const middle = (plan.left + plan.right) / 2;
  const speaker = (who: number | "in") => who === "in" ? { x: middle, y: plan.top + 6 } : L.elves.find((e) => e.id === who);
  const partying = t >= PARTY && t < CAVE + CAVE_BEATS;
  const shaking = t >= CAVE - 2 && t < CAVE + CAVE_BEATS;
  return (
    <>
      {partying && plan.window && <i className="hw-disco" style={{ ...placed(plan.window.x, plan.window.y), width: plan.window.w, height: plan.window.h }} />}
      {inAir(t, PARTY, NOTE_MS).flatMap((b) => [0, 1].map((k) => (b + k) % 3 === 0 && (
        <Lob key={`n${b}-${k}`} from={[plan.pipe.x, plan.pipe.y]} to={[plan.pipe.x + (k ? 16 : -10), plan.pipe.y + 30]} ms={NOTE_MS} peak={6}>
          <span className="hw-note"><Pixels {...NOTE} /></span>
        </Lob>
      )))}
      {inAir(t, DRIP, DRIP_MS).filter((b) => b % 2 === 0).flatMap((b) => [0.2, 0.75].map((at, k) => {
        const x = lerp(plan.left, plan.right, at + 0.05 * (b % 3));
        return (
          <Lob key={`d${b}-${k}`} from={[x, plan.foot + (plan.top - plan.foot) * 0.6]} to={[x + (at < 0.5 ? -6 : 6), stage.surface(x)]} ms={DRIP_MS} peak={0}>
            <i className="hw-drip" />
          </Lob>
        );
      }))}
      {L.heap && <div className="hw-heap" style={{ ...placed(middle, stage.surface(middle)) }}><Pixels {...RUBBLE} /></div>}
      {shaking && <i className="hw-rumble" style={{ ...placed(plan.left, plan.foot), width: plan.right - plan.left }} />}
      {t >= CAVE && t <= CAVE + CAVE_BEATS && [0.25, 0.5, 0.75].map((at, k) => (
        <b key={`p${t}${k}`} className="party-puff" style={{ ...placed(lerp(plan.left, plan.right, at), plan.foot + L.rows * 3) }} />
      ))}
      {L.elves.map((e) => (
        <Visitor key={e.id} x={e.x} y={e.y} faces={e.faces} frame={e.frame} hop={e.hop} className={cx("party-guy", t < IN && "party-in")}>
          {e.holds === "mug" && <span className="hw-holds"><Pixels {...MUG} /></span>}
          {e.holds === "gift" && <span className="hw-holds"><Pixels {...GIFT} /></span>}
        </Visitor>
      ))}
      {SAYS.filter((s) => t >= s.t && t < s.t + s.len).map((s) => {
        const at = speaker(s.who);
        return at ? <Bubble key={s.t} x={at.x} y={at.y + 41} text={s.text} /> : null;
      })}
    </>
  );
}

function Housewarming({ stage, doing }: ViewProps) {
  const [plan] = useState(() => planOf(stage));
  const live = useRef(doing);
  live.current = doing;
  useEffect(() => { if (!plan) live.current.done(); }, [plan]);
  return plan ? <Party plan={plan} stage={stage} doing={doing} /> : null;
}

export const HOUSEWARMING: Activity = {
  name: "housewarming",
  ms: 30_000,
  ending: true, // (it comes once the igloo camp's stood a while: scenes/Ground.tsx)
  can: (stage) => !!stage.build?.done,
  View: Housewarming,
};
export const BEATS = { END, CAVE, CAVE_BEATS, OUT, CHEER, HEAP };
