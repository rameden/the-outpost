// The bloom: how the greenhouse comes down so the bunnies can build it again, once it's stood a while.
// A bunny with a watering can comes over from the side facing the window's middle, a couple of
// friends, the duckling and the bee with it, gives the seedlings one last drink and puts the can
// away. Everything inside blooms at once; the stalks shoot up, push through the glass roof
// (doing.build takes it off) and the panes fall away down to the pots; then the flowers burst into
// petals all over, the last of it goes with them, and the bunnies cheer. The petals (doing.pile) fill
// the ground it stood on back up, at least as deep as it was and as the drift either side, and a
// little over. About fourteen
// seconds, run by a clock of half-second beats (layout() says where everyone is on a beat, rowsAt()
// how much still stands). Only for looks: it takes no clicks (styles/spring-greenhouse.css has its
// looks), and nothing in it flickers.
import { useEffect, useRef, useState } from "react";
import { d, dyed } from "../../visitors/moves.ts";
import { BUNNY } from "../../visitors/bunnies.ts";
import { EAVES_ROW, POTS, SHELF_ROW } from "../../utils/greenhouse.ts";
import { Bubble, Lob, Pixels, Visitor, placed } from "../bits.tsx";
import { useSceneBeat } from "../clock.ts";
import type { Activity, Stage, ViewProps } from "../scene.ts";
import type { Look, Paint } from "../../visitors/visit.ts";
import { BEE, DUCKLING } from "./Greenhouse.tsx";

const PX = 3;
const BEAT_MS = 500;
const WALK = 4;                     // beats they take to walk over
const WATER = 5;                    // the beat the watering starts
const OPEN = 8;                     // the beat everything inside blooms
const GROW_BEATS = 7;               // beats the stalks take to shoot up, from the bloom
const PUSH = 11;                    // the beat they push through the roof (it comes off over two)
const FALL = 14, FALL_BEATS = 4;    // the beat the panes start falling away, and how many it takes
const BURST = 20;                   // the beat the flowers burst into petals
const CHEER = BURST + 2;            // the beat they cheer
const END = CHEER + 6;              // the beat it's done on
const LANDED = BURST + 3;           // the beat the petals have come down by: the heap starts then
const HEAPS = 5;                    // beats it's heaped over, at most
const HEAP = 3;                     // how deep the petals it leaves, over the ground it stood on (drift pixels)
const SIDES = 3;                    // the drift columns either side of it that say how deep the ground round it is
const LEFT = SHELF_ROW + 3;         // what's left standing once the panes have fallen: the kerb, the shelf and its pots

// A flower on a stalk, as it opens: its petals in one colour (dyed), its middle orange.
const FLOWER = d(".PPP.", "PPOPP", "POOOP", "PPOPP", ".PPP.");
const COLOURS = ["P", "V", "R", "W", "Y", "P", "B", "R"] as const;
const CAN = d("..BB....", "B.B...B.", "BBBBBBB.", "BBBBBBBB", "BBBBBBB.", "bbbbbbb.");

// What's said, and on which beat: by whom (one of the five), and for how many beats.
type Who = "waterer" | "hop" | "skip" | "duck" | "bee";
const SAYS: readonly { t: number; who: Who; text: string; len: number }[] = [
  { t: 1, who: "waterer", text: "Watering time!", len: 3 },
  { t: 4, who: "skip", text: "Can we watch?", len: 2 },
  { t: WATER, who: "waterer", text: "There you go, little ones.", len: 3 },
  { t: OPEN, who: "bee", text: "Bzz! Flowers!", len: 2 },
  { t: OPEN + 2, who: "duck", text: "All at once? Quack!", len: 2 },
  { t: PUSH + 1, who: "hop", text: "Er. They're still going.", len: 3 },
  { t: FALL + 1, who: "waterer", text: "Maybe that was too much water.", len: 3 },
  { t: FALL + 4, who: "bee", text: "Bzz! Mind the glass!", len: 2 },
  { t: CHEER, who: "skip", text: "Petals everywhere!", len: 3 },
  { t: CHEER + 3, who: "waterer", text: "Same again next spring?", len: 3 },
];
const WHO: readonly Who[] = ["waterer", "hop", "skip", "duck", "bee"];
const dungarees = (colour: string): Paint => ({ ...BUNNY.paint, G: colour });
const LOOKS: Record<Who, { look: Look; paint?: Paint }> = {
  waterer: { look: BUNNY }, hop: { look: BUNNY, paint: dungarees("#3b78b8") }, skip: { look: BUNNY, paint: dungarees("#d98a1f") },
  duck: { look: DUCKLING }, bee: { look: BEE },
};

type Dir = -1 | 1;
// What it works from, fixed when it starts: the greenhouse as it stood, and the way they come.
export interface Plan {
  left: number; right: number; foot: number; top: number; rows: number;
  from: Dir;                       // the side they come from (-1 the greenhouse's left)
  near: number;                    // its end on that side
  start: number;                   // where they set out from
  pots: { x: number; y: number; tall: number }[]; // each pot's plant: its middle, its foot (the top of the pot), and how tall it grows
  ground: { column: number; want: number }[];       // each drift column under it, and how deep the petals it leaves there come to
}
export interface Bunny { who: Who; x: number; y: number; faces: Dir; frame: 0 | 1; hop?: number; can: boolean }
export interface Layout { bunnies: Bunny[]; rows: number; grown: number; flowers: boolean }

const clamp01 = (n: number) => Math.min(1, Math.max(0, n));
const lerp = (a: number, b: number, q: number) => a + (b - a) * q;

export function planOf(stage: Stage): Plan | null {
  const c = stage.build;
  if (!c || !c.done) return null;
  const from: Dir = c.side > 0 ? -1 : 1; // from the window's middle
  const near = from > 0 ? c.right : c.left;
  const start = Math.min(stage.width - 20, Math.max(20, near + from * 160));
  const y = c.foot + LEFT * PX, middle = (POTS.length - 1) / 2;
  const pots = POTS.map((col, i) => ({ x: c.left + (col + 1) * PX + 1, y, tall: c.top - y + 12 + Math.round(18 * (1 - Math.abs(i - middle) / middle)) }));
  return { left: c.left, right: c.right, foot: c.foot, top: c.top, rows: c.built, from, near, start, pots, ground: groundOf(stage, c.left, c.right) };
}

// The ground it took: each drift column under it, wanting the petals there back at least as deep as
// they were when it began, and as the drift either side of it (the shallower side: wherever a hole
// under it came from, it isn't left there), with HEAP more on top.
function groundOf(stage: Stage, left: number, right: number): Plan["ground"] {
  const from = Math.max(0, Math.floor(left / PX)), to = Math.min(stage.drift.length, Math.ceil(right / PX));
  const side = (a: number, b: number) => { const d = stage.drift.slice(Math.max(0, a), Math.max(0, b)); return d.length ? d.reduce((x, y) => x + y, 0) / d.length : Infinity; };
  const round = Math.min(side(from - SIDES, from), side(to, to + SIDES));
  const level = Number.isFinite(round) ? Math.floor(round) : 0;
  return Array.from({ length: Math.max(0, to - from) }, (_, i) => ({ column: from + i, want: Math.max(stage.drift[from + i] ?? 0, level) + HEAP }));
}

// How many rows of petals each column under it wants put back, for the drift as it is now (none where it's deep enough).
export function petalsBack(plan: Plan, drift: readonly number[]): { column: number; rows: number }[] {
  return plan.ground.map(({ column, want }) => ({ column, rows: Math.max(0, want - (drift[column] ?? 0)) }));
}

// How many rows of the greenhouse stand on beat t: all of it, then the roof's pushed off, then the
// panes fall away down to the pots, and at the burst the rest goes.
export function rowsAt(t: number, p: Plan): number {
  const eaves = Math.min(p.rows, EAVES_ROW + 1);
  if (t >= BURST) return 0;
  if (t >= FALL) return Math.round(lerp(eaves, LEFT, clamp01((t - FALL + 1) / FALL_BEATS)));
  if (t >= PUSH) return Math.round(lerp(p.rows, eaves, clamp01((t - PUSH + 1) / 2)));
  return p.rows;
}

// Where each of them is on beat t, how much of the greenhouse stands, and how far the stalks have grown (0 to 1).
export function layout(t: number, p: Plan, surface: (x: number) => number): Layout {
  const cheer = t >= CHEER ? t : undefined;
  const bunnies: Bunny[] = [];
  const grown = t < OPEN ? 0 : clamp01((t - OPEN) / GROW_BEATS);
  const flowers = t >= OPEN && t < BURST;
  WHO.forEach((who, k) => {
    if (who === "bee") {
      // It flies with them, then round the flowers as they shoot up, and over the bunnies as they cheer.
      const tallest = p.pots[Math.floor(p.pots.length / 2)];
      const x = t < OPEN ? lerp(p.start, p.near + p.from * 30, clamp01(t / WALK)) : t < BURST ? tallest.x + ((t % 4) - 1.5) * 16 : p.near + p.from * 56;
      const y = t < OPEN ? surface(x) + 40 : t < BURST ? tallest.y + tallest.tall * grown + 12 : surface(x) + 44;
      bunnies.push({ who, x, y, faces: (t < OPEN ? -p.from : (t % 4 < 2 ? 1 : -1)) as Dir, frame: (t % 2) as 0 | 1, hop: cheer, can: false });
      return;
    }
    // The bunnies and the duckling come over a little after each other, and stand in a row at its end,
    // the one with the can nearest.
    const q = clamp01((t - k * 0.6) / WALK);
    const x = lerp(p.start + p.from * k * 20, p.near + p.from * (16 + k * 26), q);
    bunnies.push({ who, x, y: surface(x), faces: (-p.from) as Dir, frame: (q < 1 ? t % 2 : 0) as 0 | 1, hop: cheer != null ? cheer + k : t === OPEN && who !== "waterer" ? t : undefined, can: who === "waterer" && t < OPEN });
  });
  return { bunnies, rows: rowsAt(t, p), grown, flowers };
}

function Blooming({ plan, stage, doing }: { plan: Plan; stage: Stage; doing: ViewProps["doing"] }) {
  const live = useRef({ stage, doing });
  live.current = { stage, doing };
  const t = Math.min(END, useSceneBeat(BEAT_MS));
  // What's been done so far: the beat it's got to, the rows left standing, and the petals to put back.
  const did = useRef({ beat: 0, left: plan.rows, back: [] as { column: number; rows: number }[], most: 0 });
  useEffect(() => {
    const d = did.current;
    while (d.beat < t) { // (the clock can skip a beat)
      const beat = ++d.beat, { stage: s, doing: act } = live.current;
      // The greenhouse comes down a few rows a beat, from the roof; at the burst, the rest of it.
      const rows = rowsAt(beat, plan);
      if (rows < d.left && s.build) { d.left = rows; act.build(rows); }
      // The petals it leaves, once those in the air are down: a row or so a beat, along all that's still
      // that low, the lowest first, so each lies where it's put rather than rolling off into what's
      // still to fill.
      if (beat === LANDED) { d.back = petalsBack(plan, s.drift); d.most = Math.max(0, ...d.back.map((b) => b.rows)); }
      if (beat >= LANDED && beat < LANDED + HEAPS) {
        const each = Math.ceil(d.most / HEAPS), from = d.most - (beat - LANDED) * each;
        for (let r = from - 1; r >= Math.max(0, from - each); r--) for (const b of d.back) if (b.rows > r) act.pile(b.column * PX + PX / 2, 1, 1);
      }
      if (beat >= END) act.done();
    }
  }, [t, plan]);

  const L = layout(t, plan, stage.surface);
  const speaker = (who: Who) => L.bunnies.find((b) => b.who === who);
  const heads = plan.pots.map((pot) => ({ x: pot.x, y: pot.y + Math.max(12, pot.tall * L.grown) }));
  // Panes falling away: off the roof as it's pushed off, and down the walls as they go.
  const falling = t >= PUSH && t < FALL + FALL_BEATS + 1;
  const shardFrom = (k: number) => {
    const x = lerp(plan.left + 12, plan.right - 12, (k + 0.5) / 6);
    const y = plan.foot + (t < FALL ? plan.top - plan.foot - 12 : rowsAt(t, plan) * PX + 12);
    return [x, y] as const;
  };
  return (
    <>
      {L.flowers && plan.pots.map((pot, i) => (
        <div key={i}>
          <i className="gh-stalk" style={{ ...placed(pot.x, pot.y), height: Math.round(heads[i].y - pot.y) }} />
          <div className="gh-flower" style={{ ...placed(pot.x, heads[i].y) }}><Pixels {...dyed(FLOWER, "P", COLOURS[i % COLOURS.length])} /></div>
        </div>
      ))}
      {falling && [0, 1, 2, 3, 4, 5].map((k) => {
        const [x, y] = shardFrom(k), out = k < 3 ? -1 : 1;
        const to = x + out * (14 + ((k * 7 + t * 5) % 22));
        return (
          <Lob key={`s${t}-${k}`} from={[x, y]} to={[to, stage.surface(to)]} ms={480} peak={t < FALL ? 16 : 4}>
            <i className="gh-shard" />
          </Lob>
        );
      })}
      {t >= BURST && t < LANDED && heads.flatMap((h, i) => [0, 1, 2, 3, 4].map((k) => {
        const to = h.x + (((i * 37 + k * 53) % 140) - 70);
        return (
          <Lob key={`p${i}-${k}`} from={[h.x, h.y]} to={[to, stage.surface(to)]} ms={1200} peak={18 + ((i + k) % 3) * 12}>
            <i className={`gh-petal p${(i + k) % 4}`} />
          </Lob>
        );
      }))}
      {L.bunnies.map((b) => (
        <Visitor key={b.who} className="gh-bloomer" x={b.x} y={b.y} faces={b.faces} frame={b.frame} hop={b.hop} look={LOOKS[b.who].look} paint={LOOKS[b.who].paint}>
          {b.can && <span className="gh-holds" style={t >= WATER && t < OPEN ? { transform: "rotate(20deg)" } : undefined}><Pixels {...CAN} /></span>}
        </Visitor>
      ))}
      {t >= WATER && t < OPEN && [0, 1].map((k) => {
        const w = speaker("waterer")!, x = w.x + -plan.from * (26 + k * 6);
        return (
          <Lob key={`w${t}-${k}`} from={[x, w.y + 18]} to={[x + -plan.from * 8, stage.surface(x)]} ms={450} peak={0}>
            <i className="gh-drop" />
          </Lob>
        );
      })}
      {SAYS.filter((s) => t >= s.t && t < s.t + s.len).map((s) => {
        const at = speaker(s.who);
        return at ? <Bubble key={s.t} x={at.x} y={at.y + 41} text={s.text} /> : null;
      })}
    </>
  );
}

function Bloom({ stage, doing }: ViewProps) {
  const [plan] = useState(() => planOf(stage));
  const live = useRef(doing);
  live.current = doing;
  useEffect(() => { if (!plan) live.current.done(); }, [plan]);
  return plan ? <Blooming plan={plan} stage={stage} doing={doing} /> : null;
}

export const BLOOM: Activity = {
  name: "bloom",
  ms: 16_000,
  ending: true, // (it comes once the greenhouse has stood a while: scenes/Ground.tsx)
  can: (stage) => !!stage.build?.done,
  View: Bloom,
};
export const BEATS = { END, OPEN, PUSH, FALL, FALL_BEATS, BURST, LANDED, HEAPS, CHEER, HEAP, LEFT };
