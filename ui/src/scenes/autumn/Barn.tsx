// What moves at the critters' harvest barn in Autumn's leaves (the barn itself is drawn with the leaves,
// in ../Ground.tsx; utils/barn.ts is its shape). While it goes up a crew of five work at it, from out
// past its end, clear of its red wall: a hedgehog saws boards at a stack of them, and they pass them on
// hand to hand, up a ladder leaning on the end wall and onto the top, where another hedgehog walks the
// row tapping each into place (each board's gone once it's caught), while the scarecrow, as foreman,
// calls out directions from a plan. When it's done the crew cheer for a few seconds and go; then a
// weathervane turns on its ridge, a crate of apples stands by its door, a squirrel now and then brings
// one more, and a critter looks out of the hayloft. Only for looks: it takes no clicks and screen
// readers skip it. With less motion there are no critters, and the weathervane and the crate stand still.

import { useEffect, useRef, useState, type CSSProperties } from "react";
import { Bubble, Lob, Pixels, Visitor, placed } from "../bits.tsx";
import { useSceneBeat } from "../clock.ts";
import type { CrewProps } from "../scene.ts";
import { cellsPath } from "../../utils/snowdrift.ts";
import { BARN_COLUMNS, FLAG_COLUMN, WINDOWS, roofRow, workRun } from "../../utils/barn.ts";
import { CRITTERS } from "../../visitors/critters.ts";
import type { Look, Paint } from "../../visitors/visit.ts";

const PX = 3;
const [SQUIRREL, HEDGEHOG, SCARECROW] = CRITTERS.looks;
// A grey squirrel, for a second one.
const GREY: Paint = { ...SQUIRREL.paint, N: "#8c8a86", n: "#b3b0aa", C: "#ece8df" };

// The barn's letters (utils/barn.ts) to the classes they're drawn in (styles/autumn-barn.css).
export const BARN_CELLS: Readonly<Record<string, string>> = {
  R: "barn-board", p: "barn-line", f: "barn-stone", t: "barn-trim", r: "barn-roof", l: "barn-roof-lit", D: "barn-door", o: "barn-dark", s: "barn-straw",
};
// Some of the barn by itself (its roof, a door), drawn as the barn is, its bottom-left at its place.
export function BarnPiece({ rows, className }: { rows: readonly string[]; className?: string }) {
  const w = (rows[0]?.length ?? 0) * PX, h = rows.length * PX;
  return (
    <svg className={className} width={w} height={h} viewBox={`0 0 ${w} ${h}`} aria-hidden="true" focusable="false">
      {Object.entries(BARN_CELLS).map(([ch, cls]) => <path key={ch} className={cls} d={cellsPath(rows, ch, 0, h, PX)} />)}
    </svg>
  );
}

// The weathervane on its ridge: a pole, the arrow, and a rooster on it, pointing one way then the other.
const VANE = ["......KK.", ".K...KKK.", ".KKKKKKK.", "..KKKKK..", "....K....", "K.K.K..K.", "KKKKKKKKK", "K.K.K..K.", "....K....", "....K....", "....K...."];
const VANES = [VANE, VANE.map((row) => [...row].reverse().join(""))];
const IRON: Paint = { K: "#2a2622" };
// A crate of apples, and one apple.
const CRATE = [".R.RR.R.", "RRRRRRRR", "NNNNNNNN", "NnNnNnNN", "NNNNNNNN"];
const APPLE = [".n.", "RRR", "RRR"];
const FRUIT: Paint = { R: "#c8322a", N: "#a8743e", n: "#6b4a2b" };
// A board, as they saw it, stack it and pass it up.
const BOARD = ["RRRRRRR", "rrrrrrr"];
const WOOD: Paint = { R: "#c0392e", r: "#7e1f1a" };

const TICK_MS = 500;   // the crew's beat: a board moves on from each of them every other beat
const CHEER_MS = 5_000; // how long they cheer when it's done
const HAND = 20;       // how far up a critter a board is held (px above its feet)
const LADDER_MAX = 36 * PX;
const LINE_MS = 6;     // how many beats one thing is said for
const PEEK_MS = [2_000, 5_000] as const; // from one critter at the hayloft coming or going to the next
const STEP = 15;       // how far the one on top walks each beat (px)
// How far out past the barn's end each of them works, with the stack of boards and the plan (px).
const OUT = { ladder: 9, passer: 38, stack: 62, sawyer: 84, foreman: 124, plan: 148 };
const EDGE = 16;       // how near the window's edge anyone stands (px)
const FETCH_MS = 9_000; // a squirrel bringing an apple to the crate: there and back

// The five: the foreman, the sawyer and the passer on the ground, one up the ladder, and one on top.
type Who = "foreman" | "sawyer" | "passer" | "ladder" | "roofer";
const WHO: Who[] = ["foreman", "sawyer", "passer", "ladder", "roofer"];
const LOOKS: Record<Who, { look: Look; paint?: Paint }> = {
  foreman: { look: SCARECROW }, sawyer: { look: HEDGEHOG }, passer: { look: SQUIRREL }, ladder: { look: SQUIRREL, paint: GREY }, roofer: { look: HEDGEHOG },
};

// What they say, a line at a time (the foreman's most; {n} is the row they're on).
const SAYS: Record<Who, string[]> = {
  foreman: [
    "Plumb! Keep it plumb!", "Row {n} of {rows}. Up she goes!", "Leave a gap for the hayloft.", "Who's doing the doors? Anyone?",
    "Red. It's always red.", "Mind the paint, it's still wet.", "It's a barn, not a shed. Bigger!", "Measure twice, nail once.",
    "I'd help, but I'm supervising.", "That one's crooked. Call it rustic.", "A gambrel roof. Very fancy.", "No napping in the hay yet.",
  ],
  sawyer: ["Saw, saw, saw!", "Fresh boards, coming up.", "Splinters. In my prickles.", "Is that straight? Straight-ish."],
  passer: ["Heads up!", "Board coming!", "Long one! Mind your tail.", "Pass it on, pass it on."],
  ladder: ["Don't look down.", "Mind the rungs!", "Whose idea was a ladder?", "Up she goes!"],
  roofer: ["Tap tap tap.", "Got it! Next!", "Nail. Nail. Nail.", "I can see the orchard from here."],
};
const SPEAKERS: Who[] = ["foreman", "sawyer", "foreman", "roofer", "foreman", "ladder", "foreman", "passer"];
const CHEERERS: Who[] = ["passer", "sawyer"];
const CHEERS = ["Hooray!", "What a barn!", "Barn sweet barn!", "Red as an apple!", "Three cheers!", "Who's bringing the cider?"];

interface Hand { who: Who; x: number; y: number; faces: -1 | 1; frame: 0 | 1; hop: boolean }

// Where the one on top has walked to: how far from the barn's left (px), which way it's going, and the
// beat that was on. It turns round at the ends of the row being laid; a new row is longer or shorter
// than the last, and it only steps in to the new end, still going the way it was.
export interface Walk { at: number; way: -1 | 1; tick: number }
export function walkOn(w: Walk, tick: number, step: number, from: number, to: number): Walk {
  let { at, way } = w;
  for (let k = w.tick; k < tick && from < to; k++) { // (on a row too short to walk it stays put)
    at += way * step;
    if (at >= to) { at = to; way = -1; } else if (at <= from) { at = from; way = 1; }
  }
  return { at: Math.max(from, Math.min(to, at)), way, tick };
}

// The crew at the barn, and the life about it once it's done (scene.ts's CrewProps).
export function BarnCrew({ left, bottom, built, rows, building, side, ground, still, peek, surface, rand = Math.random }: CrewProps & { rand?: () => number }) {
  const done = built >= rows;
  // They cheer when they've just finished it (not when it's already standing on a reload).
  const [seen, setSeen] = useState(false), [cheering, setCheering] = useState(false);
  if (building && !done && !seen) setSeen(true);
  if (done && seen) { setSeen(false); if (!still) setCheering(true); }
  useEffect(() => {
    if (!cheering) return;
    const t = setTimeout(() => setCheering(false), CHEER_MS);
    return () => clearTimeout(t);
  }, [cheering]);
  const cheer = cheering && done, working = building && !done;
  const peeking = usePeeking(done && !still && peek && !cheer, rand); // (once they've finished cheering)
  const tick = useSceneBeat(TICK_MS, !still && (working || cheer));
  const first = useRef(Math.floor(rand() * 1000)).current; // where in their lines they start

  const at = (column: number, row: number) => placed(left + column * PX, bottom + row * PX);
  const door = WINDOWS[0], loft = WINDOWS[1];
  // The crate by the door, on its side away from the window's middle; the squirrel brings apples from past the barn's end that way.
  const crate = side < 0 ? left + door.column * PX - 30 : left + (door.column + door.wide) * PX + 30;
  const from = side < 0 ? left - 40 : left + BARN_COLUMNS * PX + 40;
  return (
    <div className="autumn-barn-life" aria-hidden="true">
      {!still && (working || cheer) && (
        <Crew left={left} bottom={bottom} built={built} rows={rows} side={side} ground={ground} surface={surface} tick={tick} cheer={cheer} first={first} />
      )}
      {done && (
        <div className={still ? "barn-vane" : "barn-vane turning"} style={at(FLAG_COLUMN - 4, roofRow(rows, FLAG_COLUMN))}>
          {VANES.map((v, j) => <Pixels key={j} className={`vane-${j}`} rows={v} paint={IRON} />)}
        </div>
      )}
      {done && <div className="barn-crate" style={placed(crate, bottom)}><Pixels rows={CRATE} paint={FRUIT} /></div>}
      {done && !still && peek && !cheer && (
        <Visitor className="barn-fetch" x={crate} y={bottom} faces={(side < 0 ? 1 : -1)} look={SQUIRREL}
          style={{ "--away": `${from - crate}px`, "--fetch": `${FETCH_MS}ms` } as CSSProperties}>
          <span className="barn-apple"><Pixels rows={APPLE} paint={FRUIT} /></span>
        </Visitor>
      )}
      {done && peeking.map((k) => {
        const who = CRITTERS.looks[k % CRITTERS.looks.length];
        return (
          <div key={k} className="barn-head" style={at(loft.column, loft.row)}>
            <Pixels rows={who.frames[0].slice(0, 5)} paint={who.paint} />
          </div>
        );
      })}
    </div>
  );
}

// The crew at work (or cheering), in front of the barn: the outward end of it first.
function Crew({ left, bottom, built, rows, side, ground, surface, tick, cheer, first }: {
  left: number; bottom: number; built: number; rows: number; side: -1 | 1; ground: number; surface(x: number): number; tick: number; cheer: boolean; first: number;
}) {
  const wide = BARN_COLUMNS * PX, into = -side as -1 | 1;
  const edge = side < 0 ? left : left + wide;
  // Out past the barn's outward end, where they stand clear of its red wall (and on the window). With
  // less room there than they'd like (the Composer near the window's edge has the barn nearer still),
  // they close up to fit it, and there's no plan.
  const room = (side < 0 ? edge : window.innerWidth - edge) - EDGE;
  const planned = room >= OUT.plan, close = Math.min(1, Math.max(0, (room - OUT.ladder) / (OUT.foreman - OUT.ladder)));
  const out = (what: keyof typeof OUT) => {
    const px = Math.round(OUT.ladder + (OUT[what] - OUT.ladder) * close);
    return Math.min(window.innerWidth - EDGE, Math.max(EDGE, edge + side * px));
  };
  // Where a critter standing at x has its feet: on the leaves, but never far above the barn's foot.
  const leaves = (x: number) => Math.max(bottom, Math.min(surface ? surface(x) : ground, bottom + 6));
  const column = (x: number) => Math.min(BARN_COLUMNS - 1, Math.max(0, Math.floor((x - left) / PX)));
  const roof = (x: number) => bottom + roofRow(built, column(x)) * PX;

  const x: Record<Who, number> = { foreman: out("foreman"), sawyer: out("sawyer"), passer: out("passer"), ladder: out("ladder"), roofer: 0 };
  const y: Record<Who, number> = { foreman: leaves(x.foreman), sawyer: leaves(x.sawyer), passer: leaves(x.passer), ladder: 0, roofer: 0 };
  const faces: Record<Who, -1 | 1> = { foreman: into, sawyer: into, passer: into, ladder: into, roofer: into };
  // The ladder stands on the leaves against the barn's end wall and reaches just over its top there
  // (the eave, once it's that high); the one on it stands about two thirds of the way up.
  const wall = bottom + roofRow(built, side < 0 ? 1 : BARN_COLUMNS - 2) * PX;
  const foot = leaves(x.ladder), reach = Math.max(0, Math.min(wall, bottom + LADDER_MAX) - foot);
  y.ladder = foot + Math.floor((reach * 0.6) / (PX * 3)) * PX * 3;
  // On top: the row being laid, walked from its outward end to the other and back, tapping.
  const run = workRun(Math.max(0, built - 1));
  const a = run.from * PX + 8, b = Math.max(a, (run.to + 1) * PX - 8);
  const walk = useRef<Walk>({ at: side < 0 ? a : b, way: into, tick });
  walk.current = walkOn(walk.current, tick, STEP, a, b);
  x.roofer = left + walk.current.at;
  faces.roofer = walk.current.way;
  y.roofer = roof(x.roofer);

  let hands: Hand[] = WHO.map((who) => ({ who, x: x[who], y: y[who], faces: faces[who], frame: (who === "roofer" ? tick % 2 : 0) as 0 | 1, hop: false }));
  if (cheer) {
    // Down they come, and line up in front of it, hopping; two of them cry out in turn.
    const middle = left + wide / 2;
    hands = hands.map((h, k) => {
      const at = middle + (k - 2) * 30;
      return { ...h, x: at, y: leaves(at), faces: (k < 2 ? 1 : -1) as -1 | 1, frame: ((tick + k) % 2) as 0 | 1, hop: true };
    });
  }
  const link = (i: number) => (tick + i) % 2 === 0; // the board moving along link i on this beat
  const chain: Who[] = ["sawyer", "passer", "ladder", "roofer"];
  const sends = (who: Who) => !cheer && (who === "roofer" || (chain.indexOf(who) >= 0 && link(chain.indexOf(who))));
  const held = (who: Who) => [x[who], y[who] + HAND] as const;

  const slot = Math.floor(tick / LINE_MS), speaking = tick % LINE_MS < LINE_MS - 1;
  const speaker = cheer ? CHEERERS[slot % 2] : SPEAKERS[slot % SPEAKERS.length];
  const lines = cheer ? CHEERS : SAYS[speaker];
  const line = lines[(slot + first) % lines.length].replace("{n}", String(built)).replace("{rows}", String(rows));
  const talker = hands.find((h) => h.who === speaker)!;

  return (
    <>
      <div className="barn-ladder" style={{ ...placed(x.ladder, foot), height: Math.max(27, reach + 9) }} />
      <div className="barn-stack" style={placed(out("stack"), leaves(out("stack")))}>
        {[0, 1, 2].map((k) => <Pixels key={k} rows={BOARD} paint={WOOD} />)}
      </div>
      {planned && <div className="barn-plan" style={placed(out("plan"), leaves(out("plan")) + 12)} />}
      {hands.map((h) => (
        <Visitor key={h.who} className="barn-hand" x={h.x} y={h.y} faces={h.faces} frame={h.frame} look={LOOKS[h.who].look} paint={LOOKS[h.who].paint}
          hop={h.hop || sends(h.who) ? tick : undefined} />
      ))}
      {!cheer && chain.slice(0, -1).map((who, i) => link(i) && (
        <Lob key={`${i}-${tick}`} className="barn-pass" from={held(who)} to={held(chain[i + 1])} ms={TICK_MS - 60} peak={i === 0 ? 12 : 24}>
          <span className="barn-board-held"><Pixels rows={BOARD} paint={WOOD} /></span>
        </Lob>
      ))}
      {speaking && <Bubble key={slot} x={talker.x} y={talker.y + 41} text={line} />}
    </>
  );
}

// Which critter's at the hayloft, if any: one at a time, coming and going (the look's number, counting on).
function usePeeking(on: boolean, rand: () => number): number[] {
  const [at, setAt] = useState<number[]>([]);
  useEffect(() => {
    if (!on) { setAt([]); return; }
    let timer: ReturnType<typeof setTimeout>, n = Math.floor(rand() * 3);
    const next = () => {
      setAt((was) => (was.length ? [] : [n++]));
      timer = setTimeout(next, PEEK_MS[0] + (PEEK_MS[1] - PEEK_MS[0]) * rand());
    };
    timer = setTimeout(next, 800);
    return () => clearTimeout(timer);
  }, [on, rand]);
  return at;
}
