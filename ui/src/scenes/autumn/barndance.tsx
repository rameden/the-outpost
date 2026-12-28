// The barn dance: how the harvest barn comes down so the critters can build it again, once it's stood a
// while. The big doors slide open on a lamplit inside, the scarecrow strikes up a fiddle by the door,
// and four critters dance out of the doorway and back in again, two and two, while the notes float up.
// Then the wind gets up, leaves streaming past, and a gust lifts the roof clean off and carries it
// away, weathervane and all (doing.build down to the walls); the walls fold down after it a few rows a
// beat, into a heap of leaves (doing.pile), and the critters hop up on the heap and cheer. About
// eighteen seconds, run by a clock of half-second beats (layout() says where everyone is on a beat).
// Only for looks: it takes no clicks (styles/autumn-barn.css has its looks).
import { useEffect, useRef, useState, type ComponentProps, type CSSProperties } from "react";
import { NOTE } from "../../visitors/moves.ts";
import { CRITTERS } from "../../visitors/critters.ts";
import type { Look, Paint } from "../../visitors/visit.ts";
import { cx } from "../../utils/format.ts";
import { DOOR_LEAF, ROOF, WALL_ROWS } from "../../utils/barn.ts";
import { Bubble, Lob, Pixels, Visitor, placed } from "../bits.tsx";
import { useSceneBeat } from "../clock.ts";
import type { Activity, Stage, ViewProps } from "../scene.ts";
import { BarnPiece } from "./Barn.tsx";

const BEAT_MS = 500;
const DANCE = 2;                   // the beat the dancing starts on (the doors open first)
const LOOP = 12;                   // beats from a dancer coming out to coming out again
const OUT_FOR = 8;                 // of which it's out dancing for these
const WIND = 17;                   // the beat the wind gets up
const GUST = 20;                   // the beat the roof goes
const FOLD = GUST + 2, FOLD_BEATS = 4; // the beat the walls start to fold down, and how many it takes
const HEAPED = FOLD + FOLD_BEATS;  // the beat they're a heap of leaves
const CHEER = HEAPED + 3;          // the beat they cheer
const END = CHEER + 6;             // the beat it's done on
const HEAP = 6;                    // how deep a heap of leaves it leaves (drift pixels)
const NOTE_MS = 1200, BLOWN_MS = 1400; // how long a note floats up for, and how long a leaf blows past for
const FLIGHT = Math.ceil(Math.max(NOTE_MS, BLOWN_MS) / BEAT_MS); // the beats either is in the air for

const [SQUIRREL, HEDGEHOG, SCARECROW] = CRITTERS.looks;
const GREY: Paint = { ...SQUIRREL.paint, N: "#8c8a86", n: "#b3b0aa", C: "#ece8df" };
const PALE: Paint = { ...HEDGEHOG.paint, s: "#c4a77c", S: "#8a6a48" };
// The dancers (the fiddler's the scarecrow): two squirrels and two hedgehogs.
const DANCERS: readonly { look: Look; paint?: Paint }[] = [{ look: SQUIRREL }, { look: HEDGEHOG }, { look: SQUIRREL, paint: GREY }, { look: HEDGEHOG, paint: PALE }];
// Where each stands its ground once the wind's up, in places from the middle: on the side it dances
// out to, so nobody crosses anybody (1, 3, 2, 0 from the left).
const SPOT = [1.5, -1.5, 0.5, -0.5];
const FIDDLE = { rows: ["....n", "...n.", ".NN..", "NNNN.", ".NN.."], paint: { N: "#a0522d", n: "#3a2110" } };
const LEAF = { rows: [".O.", "OOO", ".n."], paint: { O: "#e07a26", n: "#6b3816" } };
const LEAF_RED = { rows: LEAF.rows, paint: { ...LEAF.paint, O: "#c8402f" } };

// What's said, and on which beat: by whom (-1 the fiddler, a dancer's number), and for how many beats.
const SAYS: readonly { t: number; who: number; text: string; len: number }[] = [
  { t: 0, who: -1, text: "Barn dance! Take your partners!", len: 3 },
  { t: 5, who: 0, text: "Round and round!", len: 2 },
  { t: 8, who: 1, text: "Mind my prickles!", len: 2 },
  { t: 11, who: -1, text: "And swing!", len: 2 },
  { t: 14, who: 2, text: "Is it windy, or is it me?", len: 3 },
  { t: WIND + 1, who: -1, text: "Hold onto your hats!", len: 2 },
  { t: GUST + 1, who: 3, text: "Our roof!", len: 2 },
  { t: FOLD + 2, who: 1, text: "Our walls!", len: 2 },
  { t: HEAPED + 1, who: 0, text: "Our... leaf pile?", len: 2 },
  { t: CHEER, who: -1, text: "Best barn dance ever!", len: 3 },
  { t: CHEER + 3, who: 2, text: "Same time next harvest?", len: 3 },
];

type Dir = -1 | 1;
// What it works from, fixed when it starts: the barn as it stood, and which way the wind blows.
export interface Plan {
  left: number; right: number; foot: number; top: number; rows: number;
  door: { x: number; w: number; h: number }; // the doorway: its left, its width, and how tall
  wind: Dir;                       // the way it blows (-1 to the left): out, past the barn's outward end
}
export interface Critter { id: number; x: number; y: number; faces: Dir; frame: 0 | 1; hop?: number }
export interface Layout { critters: Critter[]; rows: number; open: boolean; roof: boolean }

const clamp01 = (n: number) => Math.min(1, Math.max(0, n));

export function planOf(stage: Stage): Plan | null {
  const b = stage.build;
  if (!b || !b.done) return null;
  const door = b.windows[0];
  return {
    left: b.left, right: b.right, foot: b.foot, top: b.top, rows: b.built,
    door: door ? { x: door.x, w: door.w, h: 12 * 3 } : { x: (b.left + b.right) / 2 - 24, w: 48, h: 36 },
    wind: b.side,
  };
}

// Where everyone is on beat t (the fiddler -1, the dancers 0 up), how much of the barn still stands,
// whether its doors are open, and whether its roof is on.
export function layout(t: number, p: Plan, surface: (x: number) => number): Layout {
  const middle = p.door.x + p.door.w / 2;
  const folding = clamp01((t - FOLD) / FOLD_BEATS);
  const rows = t < GUST ? p.rows : Math.round(WALL_ROWS * (1 - folding));
  const critters: Critter[] = [];
  // The fiddler stands past the dancers on the side the wind comes from, facing them.
  const fx = middle - p.wind * (p.door.w / 2 + 66);
  // Where each stands from the gust on: spread across in front of where the barn was.
  const cheer = t >= CHEER ? t : undefined;
  const standing = (id: number, x: number, faces: Dir): Critter => ({ id, x, y: surface(x), faces, frame: 0, hop: cheer ?? (t >= GUST && t < HEAPED ? t : undefined) });
  critters.push(t < HEAPED ? { id: -1, x: fx, y: surface(fx), faces: p.wind, frame: 0, hop: t >= WIND && t < GUST ? t : undefined } : standing(-1, fx, p.wind));
  for (let i = 0; i < DANCERS.length; i++) {
    if (t >= WIND) {
      // The wind's up: out they come, and stand their ground, facing the middle. (The second two are
      // inside when it does, so they're in the doorway for a beat first.)
      const x = i >= 2 && t === WIND ? middle : middle + SPOT[i] * 34;
      critters.push(standing(i, x, (i % 2 ? 1 : -1) as Dir));
      continue;
    }
    // In and out of the doorway, two and two (0 and 1 together, then 2 and 3), out to one side and back.
    const since = t - DANCE - (i >= 2 ? LOOP / 2 : 0);
    if (since < 0 || since % LOOP >= OUT_FOR) continue;
    const phase = since % LOOP;
    const way: Dir = i % 2 ? -1 : 1, swing = Math.sin((Math.PI * phase) / OUT_FOR) * 54;
    const x = middle + way * (swing + (phase > 0 ? 6 : 0));
    critters.push({ id: i, x, y: surface(x), faces: (Math.floor(phase / 2) % 2 ? -way : way) as Dir, frame: (t % 2) as 0 | 1, hop: t });
  }
  return { critters, rows, open: t < GUST, roof: t < GUST };
}

// Something thrown that keeps to the arc it left on, whatever the ground does under it meanwhile.
function Flight({ from, to, ...rest }: ComponentProps<typeof Lob>) {
  const [arc] = useState({ from, to });
  return <Lob {...arc} {...rest} />;
}

function Dance({ plan, stage, doing }: { plan: Plan; stage: Stage; doing: ViewProps["doing"] }) {
  const live = useRef({ stage, doing });
  live.current = { stage, doing };
  const t = Math.min(END, useSceneBeat(BEAT_MS));
  // What each beat does to the barn and the leaves, once each, in order (a busy page can miss a beat,
  // and the next one does its work too).
  const did = useRef({ beat: 0, rows: plan.rows });
  useEffect(() => {
    const { doing: act } = live.current, d = did.current;
    while (d.beat < t) {
      d.beat += 1;
      // The roof goes in one; the walls come down a few rows a beat; at the last, they're a heap of leaves.
      const { rows } = layout(d.beat, plan, live.current.stage.surface);
      if (rows < d.rows && live.current.stage.build) { d.rows = rows; act.build(rows); }
      // (A row at a time: piled all at once, each column fills before the next and the heap comes out lopsided.)
      if (d.beat === HEAPED) for (let k = 0; k < HEAP; k++) act.pile((plan.left + plan.right) / 2, (plan.right - plan.left) / 2.2, 1);
      if (d.beat === END) act.done();
    }
  }, [t, plan]);

  const L = layout(t, plan, stage.surface);
  const middle = (plan.left + plan.right) / 2, leaf = plan.door.w / 2;
  const at = (id: number) => L.critters.find((c) => c.id === id);
  const fiddler = at(-1)!;
  const playing = t < WIND;
  const aloft = Array.from({ length: FLIGHT }, (_, k) => t - k).filter((b) => b >= 0); // the beats whose notes and leaves are still in the air
  return (
    <>
      {L.open && (
        <div className={cx("barn-doorway", t > 0 && "open")} style={{ ...placed(plan.door.x, plan.foot), width: plan.door.w, height: plan.door.h, "--slide": `${leaf}px` } as CSSProperties}>
          <i className="barn-lamp" />
          <BarnPiece rows={DOOR_LEAF} className="barn-leaf left" />
          <BarnPiece rows={DOOR_LEAF} className="barn-leaf right" />
        </div>
      )}
      {/* The notes and the wind's leaves: each stays from the beat it left on till it lands. (In one flat
          list each: in a list per beat, React would tell the lists apart by their place.) */}
      {aloft.flatMap((b) => b >= WIND ? [] : [0, 1].map((k) => (b + k) % 2 === 0 && (
        <Flight key={`n${b}-${k}`} from={[fiddler.x + 8, fiddler.y + 30]} to={[fiddler.x + (k ? 22 : -6), fiddler.y + 62]} ms={NOTE_MS} peak={6}>
          <span className="barn-note"><Pixels {...NOTE} /></span>
        </Flight>
      )))}
      {aloft.flatMap((b) => b < WIND || b >= HEAPED + 2 ? [] : [0, 1, 2].map((k) => {
        const y = plan.foot + 12 + ((b * 7 + k * 23) % Math.max(24, plan.top - plan.foot));
        const from = middle - plan.wind * (stage.width / 3), to = middle + plan.wind * (stage.width / 3);
        return (
          <Flight key={`w${b}-${k}`} from={[from, y]} to={[to, y + 10 - k * 8]} ms={BLOWN_MS} peak={8}>
            <span className="barn-blown"><Pixels {...(k % 2 ? LEAF_RED : LEAF)} /></span>
          </Flight>
        );
      }))}
      {t >= GUST && t < GUST + 5 && (
        <div className="barn-roof-off" style={{ ...placed(plan.left, plan.foot + WALL_ROWS * 3), "--way": plan.wind } as CSSProperties}>
          <BarnPiece rows={ROOF} />
        </div>
      )}
      {t >= FOLD && t <= HEAPED && [0.15, 0.5, 0.85].map((q, k) => (
        <b key={`p${t}${k}`} className="barn-puff" style={placed(plan.left + (plan.right - plan.left) * q, plan.foot + L.rows * 3)} />
      ))}
      {L.critters.map((c) => {
        const who = c.id < 0 ? { look: SCARECROW } : DANCERS[c.id];
        return (
          <Visitor key={c.id} className="barn-dancer" x={c.x} y={c.y} faces={c.faces} frame={c.frame} hop={c.hop} look={who.look} paint={who.paint}>
            {c.id < 0 && playing && <span className="barn-fiddle"><Pixels {...FIDDLE} /></span>}
          </Visitor>
        );
      })}
      {SAYS.filter((s) => t >= s.t && t < s.t + s.len).map((s) => {
        const c = at(s.who);
        return c ? <Bubble key={s.t} x={c.x} y={c.y + 41} text={s.text} /> : null;
      })}
    </>
  );
}

function BarnDance({ stage, doing }: ViewProps) {
  const [plan] = useState(() => planOf(stage));
  const live = useRef(doing);
  live.current = doing;
  useEffect(() => { if (!plan) live.current.done(); }, [plan]);
  return plan ? <Dance plan={plan} stage={stage} doing={doing} /> : null;
}

export const BARN_DANCE: Activity = {
  name: "barndance",
  ms: 22_000,
  ending: true, // (it comes once the barn's stood a while: scenes/useDrift.ts)
  can: (stage) => !!stage.build?.done,
  View: BarnDance,
};
export const BEATS = { DANCE, WIND, GUST, FOLD, FOLD_BEATS, HEAPED, CHEER, END, HEAP, FLIGHT };
