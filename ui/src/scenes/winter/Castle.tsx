// What moves at the elves' snow castle in Winter's drift (the castle itself is drawn with the drift,
// in ../Ground.tsx; utils/snowcastle.ts is its shape). While it goes up a crew of six work at it, in
// front of it on the side away from the window's middle: one cuts blocks from a pile of snow, and they
// pass them on hand to hand, along the ground, up a ladder and onto the top, where one catches each and
// another walks the row patting it into place, while a foreman with a blueprint calls out directions
// (and gets in the way). When it's done the crew cheer for a few seconds, and go; flags fly from the
// keep and the two turrets, and now and then an elf looks out of a window. Only for looks: it takes no
// clicks and screen readers skip it. With less motion there are no elves, and the flags hang still.

import { useEffect, useRef, useState } from "react";
import { Bubble, Visitor, Lob, Pixels } from "../bits.tsx";
import { ELF } from "../../visitors/elves.ts";
import { CASTLE_COLUMNS, FLAG_COLUMN, TOWER_FLAGS, WINDOWS, roofRow, workRun } from "../../utils/snowcastle.ts";
import type { Paint } from "../../visitors/visit.ts";

const PX = 3;
// An elf's head, small enough for a window: its hat, and its face.
const HEAD = ["..W..", "..G..", ".GGG.", "RRRRR", "ESKSE"];
// The flag on its pole, flying one way and then the other.
const FLAGS = [
  ["NRRRR.", "NRRYRR", "NRRRR.", "N.....", "N.....", "N.....", "N.....", "N....."],
  ["NRRR..", "NRRYR.", "NRRRRR", "N.....", "N.....", "N.....", "N.....", "N....."],
];
const PAINT = { ...ELF.paint, N: "#7a4a22", Y: "#ffd84a" };
const PEEK_MS = [1_800, 4_200] as const; // from one elf at a window coming or going to the next

const TICK_MS = 500; // the crew's beat: a block moves on from each of them every other beat
const CHEER_MS = 5_000; // how long they cheer when it's done
const HAND = 20; // how far up an elf a block is held (px above its feet)
const LADDER_MAX = 36 * PX; // the ladder reaches this far up, no more: from there the blocks are thrown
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
    "Left a bit. No, my left.", "Taller! The king insists.", "That tower's leaning. Or is it me?", "More battlements. Always more.",
    "Row {n} of {rows}. Looking grand!", "Who asked for a moat?", "Careful, the plans are wet.", "Is it meant to be that pointy?",
    "Faster, cutters! Snow waits for no elf.", "No eating the building materials.", "I'd do it myself, but I'm supervising.",
    "Measure twice, pat once.", "Straight lines, people! Mostly straight.", "It's not leaning, it's got character.",
  ],
  cutter: ["Chop, chop, chop!", "Fresh blocks, straight off the pile.", "Is that square? Square-ish.", "My arms are icicles."],
  passer: ["Heads up!", "Catch! Gently!", "That one's a heavy one.", "Pass it on, pass it on."],
  ladder: ["Don't look down.", "Mind the rungs!", "Whose idea was a ladder?", "Incoming, from the ladder!"],
  catcher: ["Got it! Next!", "Another one? Lovely.", "Heave!", "I can see my house from here."],
  patter: ["Pat pat pat. Snug as a snowball.", "Level enough.", "Mortar's just more snow.", "Mind the wet paint. It's snow."],
};
const SPEAKERS: Who[] = ["foreman", "cutter", "foreman", "catcher", "foreman", "ladder", "foreman", "patter", "foreman", "passer"];
const CHEERERS: Who[] = ["cutter", "catcher"];
const CHEERS = ["Huzzah!", "We did it!", "Three cheers!", "It's magnificent!", "Ho ho hooray!", "Best castle ever!"];

// Where one of the crew is on the beat: its feet's middle (page px), which way it faces, which leg.
interface Hand { who: Who; x: number; y: number; faces: -1 | 1; frame: 0 | 1; hop: boolean }

// left, bottom: the castle's foot, in page px from the window's left and bottom. built: the rows of
// it up so far, out of rows. building: the elves are at it now. side: which side of it the crew work
// from (-1 its left, 1 its right: the side away from the window's middle), and ground the snow there
// (page px up). still: less motion.
// peek: elves may look out of its windows (not while the elves are up to something else at it).
// surface: how high the snow is at a page x (where an elf there stands).
export function CastleCrew({ left, bottom, built, rows, building, side, ground, still = false, peek = true, rand = Math.random, surface }: {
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
  const tick = useBeat(!still && (working || cheer));
  const first = useRef(Math.floor(rand() * 1000)).current; // where in their lines they start

  const top = bottom + built * PX;
  const flagAt = (column: number, row: number) => ({ left: left + column * PX, bottom: bottom + row * PX });
  return (
    <div className="snow-castle-life" aria-hidden="true">
      {!still && (working || cheer) && (
        <Crew left={left} bottom={bottom} top={top} built={built} rows={rows} side={side} ground={ground} surface={surface} tick={tick} cheer={cheer} first={first} />
      )}
      {done && [flagAt(FLAG_COLUMN, rows), ...TOWER_FLAGS.map((c) => flagAt(c, roofRow(rows, c)))].map((at, i) => (
        <div key={i} className={still ? "castle-flag" : "castle-flag flying"} style={at}>
          {FLAGS.map((f, j) => <Pixels key={j} className={`flag-${j}`} rows={f} paint={PAINT} />)}
        </div>
      ))}
      {done && WINDOWS.map((w, i) => peeking.includes(i) && (
        <div key={i} className="castle-head" style={{ left: left + (w.column + Math.floor((w.wide - HEAD[0].length) / 2)) * PX, bottom: bottom + w.row * PX }}>
          <Pixels rows={HEAD} paint={PAINT} />
        </div>
      ))}
    </div>
  );
}

// The crew at work (or cheering), standing in front of the castle: the outward end of it first.
function Crew({ left, bottom, top, built, rows, side, ground, surface, tick, cheer, first }: {
  left: number; bottom: number; top: number; built: number; rows: number; side: -1 | 1; ground: number; surface?: (x: number) => number; tick: number; cheer: boolean; first: number;
}) {
  const wide = CASTLE_COLUMNS * PX, into = -side as -1 | 1;
  const edge = side < 0 ? left : left + wide;
  const along = (px: number) => edge + into * px; // a way in from the castle's outward end
  // Where an elf standing at x has the snow under it (never far above the castle's foot: it's under the castle).
  const snow = (x: number) => Math.max(bottom, Math.min(surface ? surface(x) : ground, bottom + 6));
  const column = (x: number) => Math.min(CASTLE_COLUMNS - 1, Math.max(0, Math.floor((x - left) / PX)));
  const roof = (x: number) => bottom + roofRow(built, column(x)) * PX;

  const x: Record<Who, number> = { foreman: along(150), cutter: along(92), passer: along(58), ladder: along(22), catcher: 0, patter: 0 };
  const y: Record<Who, number> = { foreman: snow(x.foreman), cutter: snow(x.cutter), passer: snow(x.passer), ladder: 0, catcher: 0, patter: 0 };
  const faces: Record<Who, -1 | 1> = { foreman: side, cutter: side, passer: side, ladder: into, catcher: side, patter: into };
  // The ladder leans on the castle's outward end as far as it reaches; the one on it stands about
  // two thirds of the way up.
  const foot = snow(x.ladder), reach = Math.max(0, Math.min(top, bottom + LADDER_MAX) - foot);
  y.ladder = foot + Math.floor((reach * 0.6) / (PX * 3)) * PX * 3;
  // On top: the widest unbroken run of the row being laid. One catches at its outward end; one walks
  // the rest of it, patting.
  const run = workRun(Math.max(0, built - 1));
  const from = left + run.from * PX + 14, to = left + (run.to + 1) * PX - 14;
  const middle = (from + to) / 2;
  x.catcher = to < from ? middle : side < 0 ? from : to;
  const start = to < from ? middle : x.catcher + into * 30, far = to < from ? middle : side < 0 ? to : from;
  const length = Math.max(0, (far - start) * into);
  const turn = length > 0 ? (tick * 18) % (2 * length) : 0, out = turn < length;
  x.patter = start + into * (out ? turn : 2 * length - turn);
  faces.patter = (out ? into : -into) as -1 | 1;
  y.catcher = roof(x.catcher);
  y.patter = roof(x.patter);

  let hands: Hand[] = WHO.map((who) => ({ who, x: x[who], y: y[who], faces: faces[who], frame: (who === "patter" ? tick % 2 : 0) as 0 | 1, hop: false }));
  if (cheer) {
    // They come down and line up before the gate, hopping; two of them cry out in turn.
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
      <div className="castle-ladder" style={{ left: x.ladder, bottom: foot, height: Math.max(27, reach + 12) }} />
      <Pile x={along(120)} y={snow(along(120))} />
      <div className="castle-plan" style={{ left: along(182), bottom: snow(along(182)) + 12 }} />
      {hands.map((h) => (
        <Visitor key={h.who} className="castle-hand" x={h.x} y={h.y} faces={h.faces} frame={h.frame} paint={LOOKS[h.who]} hop={h.hop || sends(h.who) ? tick : undefined} />
      ))}
      {!cheer && chain.slice(0, -1).map((who, i) => link(i) && (
        <Lob key={`${i}-${tick}`} from={held(who)} to={held(chain[i + 1])} ms={TICK_MS - 60} peak={i === 0 ? 14 : 26}>
          <i className="scene-lob-ball castle-cube" />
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
      {cubes.map(([dx, dy], i) => <i key={i} className="castle-cube" style={{ left: x + dx, bottom: y + dy }} />)}
    </>
  );
}

// A beat every half second while the crew are up.
function useBeat(on: boolean): number {
  const [n, setN] = useState(0);
  useEffect(() => {
    if (!on) return;
    const id = setInterval(() => setN((x) => x + 1), TICK_MS);
    return () => clearInterval(id);
  }, [on]);
  return n;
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
