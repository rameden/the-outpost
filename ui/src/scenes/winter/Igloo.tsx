// What moves at the elves' igloo camp in Winter's drift (the igloo itself is drawn with the drift, in
// ../Ground.tsx; utils/igloo.ts is its shape). While it goes up a crew of six work at it, in front of
// it on the side away from the window's middle: one cuts blocks from a pile of snow, and they pass
// them on hand to hand, along the ground, up a ladder and onto the top, where one catches each and
// another walks the ring patting it into place, while a foreman with a plan calls out directions
// (and gets in the way). When it's done the crew cheer for a few seconds, and go; a flag flies from
// its top, smoke curls from its stovepipe, and now and then an elf looks out of a door or the window.
// Only for looks: it takes no clicks and screen readers skip it. With less motion there are no elves
// and no smoke, and the flag hangs still.

import { useEffect, useRef, useState } from "react";
import { Bubble, Visitor, Lob, Pixels, placed } from "../bits.tsx";
import { useSceneBeat } from "../clock.ts";
import { ELF } from "../../visitors/elves.ts";
import { FLAG_COLUMN, IGLOO_COLUMNS, PIPE_COLUMN, WINDOWS, roofRow, walkOn, workRun, type Walk } from "../../utils/igloo.ts";
import type { Paint } from "../../visitors/visit.ts";

const PX = 3;
// An elf's head, small enough for a doorway: its hat, and its face.
const HEAD = ["..W..", "..G..", ".GGG.", "RRRRR", "ESKSE"];
// The flag on its pole, flying one way and then the other.
const FLAGS = [
  ["NRRRR.", "NRRYRR", "NRRRR.", "N.....", "N.....", "N.....", "N.....", "N....."],
  ["NRRR..", "NRRYR.", "NRRRRR", "N.....", "N.....", "N.....", "N.....", "N....."],
];
const PAINT = { ...ELF.paint, N: "#7a4a22", Y: "#ffd84a" };
const PEEK_MS = [1_800, 4_200] as const; // from one elf at a window coming or going to the next

const TICK_MS = 500; // the crew's beat: a block moves on from each of them every other beat
const PAT = 18; // how far the one patting the roof gets each beat (px)
const CHEER_MS = 5_000; // how long they cheer when it's done
const HAND = 20; // how far up an elf a block is held (px above its feet)
const LADDER_MAX = 36 * PX; // the ladder reaches this far up, no more
const LINE_MS = 6; // how many beats one thing is said for

// The six: the foreman, the cutter and the passer on the ground, one up the ladder, and two on top.
type Who = "foreman" | "cutter" | "passer" | "ladder" | "catcher" | "patter";
const LOOKS: Record<Who, Paint> = {
  foreman: { ...ELF.paint, G: "#e5b53a", R: "#b9791f" }, // a hard hat
  cutter: { ...ELF.paint, T: "#3b78b8" },
  passer: { ...ELF.paint, T: "#7a4fa8" },
  ladder: { ...ELF.paint, T: "#d98a1f" },
  catcher: { ...ELF.paint, T: "#2f8f8f" },
  patter: ELF.paint,
};
const WHO = Object.keys(LOOKS) as Who[];

// What they say, a line at a time (the foreman's most; {n} is the row they're on).
const SAYS: Record<Who, string[]> = {
  foreman: [
    "Round! Keep it round!", "Lean them in a bit more.", "Ring {n} of {rows}. Nearly a dome!", "Leave a hole for the stovepipe.",
    "Who's doing the door? Anyone?", "It's an igloo, not a pancake.", "Careful, the plan's gone soggy.", "Spiral up, spiral up.",
    "Faster, cutters! Snow waits for no elf.", "No eating the building materials.", "I'd do it myself, but I'm supervising.",
    "Measure twice, pat once.", "That one's a bit wonky. It's character.", "Room for six. Well, five. Cosy six.",
  ],
  cutter: ["Chop, chop, chop!", "Fresh blocks, straight off the pile.", "Is that square? Square-ish.", "My arms are icicles."],
  passer: ["Heads up!", "Catch! Gently!", "That one's a heavy one.", "Pass it on, pass it on."],
  ladder: ["Don't look down.", "Mind the rungs!", "Whose idea was a ladder?", "Up she goes!"],
  catcher: ["Got it! Next!", "Another one? Lovely.", "Heave!", "I can see my house from here. It's this one."],
  patter: ["Pat pat pat. Snug as a snowball.", "Round enough.", "Mortar's just more snow.", "Mind the wet paint. It's snow."],
};
const SPEAKERS: Who[] = ["foreman", "cutter", "foreman", "catcher", "foreman", "ladder", "foreman", "patter", "foreman", "passer"];
const CHEERERS: Who[] = ["cutter", "catcher"];
const CHEERS = ["Huzzah!", "Home sweet igloo!", "So cosy!", "Three cheers!", "Who's bringing the cocoa?", "Best igloo ever!"];

// Where one of the crew is on the beat: its feet's middle (page px), which way it faces, which leg.
interface Hand { who: Who; x: number; y: number; faces: -1 | 1; frame: 0 | 1; hop: boolean }

// left, bottom: the igloo camp's foot, in page px from the window's left and bottom. built: the rows of
// it up so far, out of rows. building: the elves are at it now. side: which side of it the crew work
// from (-1 its left, 1 its right: the side away from the window's middle), and ground the snow there
// (page px up). still: less motion.
// peek: elves may look out of its doors and window (not while the elves are up to something else at it).
// surface: how high the snow is at a page x (where an elf there stands).
export function IglooCrew({ left, bottom, built, rows, building, side, ground, still = false, peek = true, rand = Math.random, surface }: {
  left: number; bottom: number; built: number; rows: number; building: boolean; side: -1 | 1; ground: number; still?: boolean; peek?: boolean; rand?: () => number;
  surface?: (x: number) => number;
}) {
  const done = built >= rows;
  const peeking = usePeeking(done && !still && peek, rand);
  // The crew cheer when they've just finished it (not when it's already standing on a reload).
  const [seen, setSeen] = useState(false), [cheering, setCheering] = useState(false);
  if (building && !done && !seen) setSeen(true);
  if (done && seen) { setSeen(false); if (!still) setCheering(true); }
  useEffect(() => {
    if (!cheering) return;
    const t = setTimeout(() => setCheering(false), CHEER_MS);
    return () => clearTimeout(t);
  }, [cheering]);
  const cheer = cheering && done, working = building && !done;
  const tick = useSceneBeat(TICK_MS, !still && (working || cheer)); // a beat every half second while the crew are up
  const first = useRef(Math.floor(rand() * 1000)).current; // where in their lines they start

  const top = bottom + built * PX;
  const at = (column: number, row: number) => ({ left: left + column * PX, bottom: bottom + row * PX });
  return (
    <div className="snow-igloo-life" aria-hidden="true">
      {!still && (working || cheer) && (
        <Crew left={left} bottom={bottom} top={top} built={built} rows={rows} side={side} ground={ground} surface={surface} tick={tick} cheer={cheer} first={first} />
      )}
      {done && (
        <div className={still ? "igloo-flag" : "igloo-flag flying"} style={at(FLAG_COLUMN, roofRow(rows, FLAG_COLUMN))}>
          {FLAGS.map((f, j) => <Pixels key={j} className={`flag-${j}`} rows={f} paint={PAINT} />)}
        </div>
      )}
      {done && !still && <div className="igloo-smoke" style={at(PIPE_COLUMN + 1, rows)}><i /><i /><i /></div>}
      {done && WINDOWS.map((w, i) => peeking.includes(i) && (
        <div key={i} className="igloo-head" style={{ ...placed(left + (w.column + Math.floor((w.wide - HEAD[0].length) / 2)) * PX, bottom + w.row * PX) }}>
          <Pixels rows={HEAD} paint={PAINT} />
        </div>
      ))}
    </div>
  );
}

// The crew at work (or cheering), standing in front of the igloo camp: the outward end of it first.
function Crew({ left, bottom, top, built, rows, side, ground, surface, tick, cheer, first }: {
  left: number; bottom: number; top: number; built: number; rows: number; side: -1 | 1; ground: number; surface?: (x: number) => number; tick: number; cheer: boolean; first: number;
}) {
  const wide = IGLOO_COLUMNS * PX, into = -side as -1 | 1;
  const edge = side < 0 ? left : left + wide;
  const along = (px: number) => edge + into * px; // a way in from the camp's outward end
  // Where an elf standing at x has the snow under it (never far above the camp's foot: it's under the camp).
  const snow = (x: number) => Math.max(bottom, Math.min(surface ? surface(x) : ground, bottom + 6));
  const column = (x: number) => Math.min(IGLOO_COLUMNS - 1, Math.max(0, Math.floor((x - left) / PX)));
  const roof = (x: number) => bottom + roofRow(built, column(x)) * PX;

  const x: Record<Who, number> = { foreman: along(150), cutter: along(92), passer: along(58), ladder: along(22), catcher: 0, patter: 0 };
  const y: Record<Who, number> = { foreman: snow(x.foreman), cutter: snow(x.cutter), passer: snow(x.passer), ladder: 0, catcher: 0, patter: 0 };
  const faces: Record<Who, -1 | 1> = { foreman: side, cutter: side, passer: side, ladder: into, catcher: side, patter: into };
  // The ladder leans on the camp's outward end as far as it reaches; the one on it stands about
  // two thirds of the way up.
  const foot = snow(x.ladder), reach = Math.max(0, Math.min(top, bottom + LADDER_MAX) - foot);
  y.ladder = foot + Math.floor((reach * 0.6) / (PX * 3)) * PX * 3;
  // On top: the widest unbroken run of the ring being laid. One catches at its outward end; one walks
  // the rest of it, patting.
  const run = workRun(Math.max(0, built - 1));
  const from = left + run.from * PX + 14, to = left + (run.to + 1) * PX - 14;
  const middle = (from + to) / 2;
  x.catcher = to < from ? middle : side < 0 ? from : to;
  const start = to < from ? middle : x.catcher + into * 30, far = to < from ? middle : side < 0 ? to : from;
  // (Where it's got to is kept, not worked out from the beat: the ring's another length once a row's
  // laid, and it carries on from where it was, held to the new ring's ends.)
  const end = (far - start) * into > 0 ? far : start;
  const [walk, setWalk] = useState<Walk & { tick: number }>({ x: start, way: into, tick });
  let on: Walk = walk;
  if (tick !== walk.tick) {
    for (let k = walk.tick; k < tick; k++) on = walkOn(on, PAT, start, end);
    setWalk({ ...on, tick });
  }
  x.patter = walkOn(on, 0, start, end).x;
  faces.patter = on.way;
  y.catcher = roof(x.catcher);
  y.patter = roof(x.patter);

  let hands: Hand[] = WHO.map((who) => ({ who, x: x[who], y: y[who], faces: faces[who], frame: (who === "patter" ? tick % 2 : 0) as 0 | 1, hop: false }));
  if (cheer) {
    // They come down and line up in front of it, hopping; two of them cry out in turn.
    const middle = left + wide / 2;
    hands = hands.map((h, k) => {
      const at = middle + (k - 2.5) * 34;
      return { ...h, x: at, y: snow(at), faces: (k < 3 ? 1 : -1) as -1 | 1, frame: ((tick + k) % 2) as 0 | 1, hop: true };
    });
  }
  const link = (i: number) => (tick + i) % 2 === 0; // is the block moving along link i on this beat
  // The block's passed from the cutter to the passer, up to the ladder, up to the catcher, and along to the patter.
  const chain: Who[] = ["cutter", "passer", "ladder", "catcher", "patter"];
  const sends = (who: Who) => !cheer && (who === "patter" || (chain.indexOf(who) >= 0 && link(chain.indexOf(who))));
  const held = (who: Who) => [x[who], y[who] + HAND] as const;

  // What's said on this beat, and by whom.
  const slot = Math.floor(tick / LINE_MS), speaking = tick % LINE_MS < LINE_MS - 1;
  const speaker = cheer ? CHEERERS[slot % 2] : SPEAKERS[slot % SPEAKERS.length];
  const lines = cheer ? CHEERS : SAYS[speaker];
  const line = lines[(slot + first) % lines.length].replace("{n}", String(built)).replace("{rows}", String(rows));
  const at = hands.find((h) => h.who === speaker)!;

  return (
    <>
      <div className="igloo-ladder" style={{ ...placed(x.ladder, foot), height: Math.max(27, reach + 12) }} />
      <Pile x={along(120)} y={snow(along(120))} />
      <div className="igloo-plan" style={{ ...placed(along(182), snow(along(182)) + 12) }} />
      {hands.map((h) => (
        <Visitor key={h.who} className="igloo-hand" x={h.x} y={h.y} faces={h.faces} frame={h.frame} paint={LOOKS[h.who]} hop={h.hop || sends(h.who) ? tick : undefined} />
      ))}
      {!cheer && chain.slice(0, -1).map((who, i) => link(i) && (
        <Lob key={`${i}-${tick}`} from={held(who)} to={held(chain[i + 1])} ms={TICK_MS - 60} peak={i === 0 ? 14 : 26}>
          <i className="scene-lob-ball igloo-cube" />
        </Lob>
      ))}
      {speaking && <Bubble key={slot} x={at.x} y={at.y + 41} text={line} />}
    </>
  );
}

// The snow the blocks are cut from: a heap of them.
function Pile({ x, y }: { x: number; y: number }) {
  const cubes: [number, number][] = [[-14, 0], [-4, 0], [6, 0], [-9, 6], [1, 6], [-4, 12]];
  return (
    <>
      {cubes.map(([dx, dy], i) => <i key={i} className="igloo-cube" style={{ ...placed(x + dx, y + dy) }} />)}
    </>
  );
}

// Which windows have an elf at them: one or two at a time, coming and going.
function usePeeking(on: boolean, rand: () => number): number[] {
  const [at, setAt] = useState<number[]>([]);
  useEffect(() => {
    if (!on) { setAt([]); return; }
    let timer: ReturnType<typeof setTimeout>;
    const next = () => {
      setAt((was) => {
        const w = Math.floor(rand() * WINDOWS.length);
        if (was.includes(w)) return was.filter((x) => x !== w);
        return [...was, w].slice(-2);
      });
      timer = setTimeout(next, PEEK_MS[0] + (PEEK_MS[1] - PEEK_MS[0]) * rand());
    };
    timer = setTimeout(next, 600);
    return () => clearTimeout(timer);
  }, [on, rand]);
  return at;
}
