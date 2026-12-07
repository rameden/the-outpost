// What moves at the spooks' candy cottage in Halloween's heap of sweets (the cottage itself is drawn
// with the heap, in ../Ground.tsx; utils/cottage.ts is its shape). While it goes up a crew of six
// work at it, in front of it on the side away from the window's middle: a pumpkin-head takes sweets
// from a heap of them, and they pass them on hand to hand, along the ground, up a candy-cane ladder
// and onto the top, where one catches each and another walks the row icing it into place, while the
// witch reads out the recipe (and gets in the way). The ghost hangs about the corner it's bitten out
// of the cottage, chewing. When it's done the crew cheer for a few seconds, and go, and now and then a
// spook looks out of the door or the window. The window glows steadily: nothing here flickers. Only
// for looks: it takes no clicks and screen readers skip it. With less motion there are no spooks.

import { useEffect, useRef, useState } from "react";
import { Bubble, Visitor, Lob, Pixels, placed } from "../bits.tsx";
import { useSceneBeat } from "../clock.ts";
import { d } from "../../visitors/moves.ts";
import { BONES, COUNT, GHOST, JACK, WITCH } from "../../visitors/spooks.ts";
import { BITE, COTTAGE_COLUMNS, WINDOWS, roofRow, workRun } from "../../utils/cottage.ts";
import type { CrewProps } from "../scene.ts";
import type { Look, Paint } from "../../visitors/visit.ts";

const PX = 3;
// Who looks out: a pumpkin's head, and a ghost's.
const HEADS = [
  d("..G..", ".OOO.", "OKOKO", "OOOOO", ".OOO."),
  { rows: [".WWW.", "WWWWW", "WKWKW", "WWWWW", "WWWWW"], paint: GHOST.paint },
];
const PEEK_MS = [2_000, 4_500] as const; // from one spook at a window coming or going to the next

const TICK_MS = 500; // the crew's beat: a sweet moves on from each of them every other beat
const CHEER_MS = 5_000; // how long they cheer when it's done
const HAND = 20; // how far up a spook a sweet is held (px above its feet)
const LADDER_MAX = 36 * PX; // the ladder reaches this far up, no more
const LINE_MS = 6; // how many beats one thing is said for
const HOVER = 9; // how far the ghost hangs above where its feet would be

// The six, and the ghost: the witch with the recipe, the pumpkin-head at the heap and the skeleton
// on the ground, the count up the ladder, and two on top.
type Who = "witch" | "baker" | "passer" | "ladder" | "catcher" | "icer" | "ghost";
const LOOKS: Record<Who, Look> = { witch: WITCH, baker: JACK, passer: BONES, ladder: COUNT, catcher: JACK, icer: BONES, ghost: GHOST };
const PAINTS: Partial<Record<Who, Paint>> = {
  catcher: { ...JACK.paint, V: "#2f8f6a" }, // a green coat
  icer: { ...BONES.paint, U: "#e0409a" },   // an apron
};
const WHO = Object.keys(LOOKS) as Who[];

// What they say, a line at a time (the witch's most; {n} is the row they're on).
const SAYS: Record<Who, string[]> = {
  witch: [
    "Two cups of gumdrops. Three!", "Row {n} of {rows}. Smells lovely.", "More icing on that corner.", "Leave a hole for the chimney.",
    "Who's doing the door? Chocolate!", "The recipe says 'bake'. We'll skip that.", "Stir widdershins, stack sunwise.",
    "No licking the walls.", "I'd help, but I'm reading.", "Straight rows, you lot!", "It's a cottage, not a cake. Mostly.",
  ],
  baker: ["Fresh from the heap!", "Is this one a wall or a snack?", "Sticky, sticky, sticky.", "Pick a sweet, any sweet."],
  passer: ["Heads up!", "Mind your fingers. Bones.", "That one's a heavy one.", "Pass it on, pass it on."],
  ladder: ["I vant to go higher.", "Mind the rungs! They're minty.", "Up she goes!", "Never trust a candy-cane ladder."],
  catcher: ["Got it! Next!", "Another one? Lovely.", "Heave!", "Tasty view from up here."],
  icer: ["Ice, ice, everywhere.", "A drip there. And there.", "Icing's the mortar.", "Smooth as a gravestone."],
  ghost: ["Just one bite.", "Quality control!", "It's load-bearing? Oops.", "Mmm. Structural."],
};
const SPEAKERS: Who[] = ["witch", "baker", "witch", "ghost", "witch", "ladder", "witch", "icer", "witch", "passer", "ghost", "catcher"];
const CHEERERS: Who[] = ["baker", "ghost"];
const CHEERS = ["Home sweet home!", "Don't eat the door!", "So pretty!", "Three cheers!", "Smells delicious.", "Who's for supper?"];

// Where one of the crew is on the beat: its feet's middle (page px), which way it faces, which leg.
interface Hand { who: Who; x: number; y: number; faces: -1 | 1; frame: 0 | 1; hop: boolean }

// The crew at it (scene.ts, CrewProps): left, bottom the cottage's foot; built of rows up so far;
// building: they're at it now; side: which side of it they work from (the one away from the window's
// middle), and ground the sweets there; still: less motion; peek: spooks may look out once it's done;
// surface: how high the heap is at a page x.
export function CottageCrew({ left, bottom, built, rows, building, side, ground, still = false, peek = true, rand = Math.random, surface }: CrewProps & { rand?: () => number }) {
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

  return (
    <div className="cottage-life" aria-hidden="true">
      {!still && (working || cheer) && (
        <Crew left={left} bottom={bottom} built={built} rows={rows} side={side} ground={ground} surface={surface} tick={tick} cheer={cheer} first={first} />
      )}
      {done && WINDOWS.map((w, i) => peeking.includes(i) && (
        <div key={i} className="cottage-head" style={{ ...placed(left + (w.column + Math.floor((w.wide - 5) / 2)) * PX, bottom + (w.row + 1) * PX) }}>
          <Pixels {...HEADS[i % HEADS.length]} />
        </div>
      ))}
    </div>
  );
}

// The crew at work (or cheering), standing in front of the cottage: the outward end of it first.
function Crew({ left, bottom, built, rows, side, ground, surface, tick, cheer, first }: {
  left: number; bottom: number; built: number; rows: number; side: -1 | 1; ground: number; surface?: (x: number) => number; tick: number; cheer: boolean; first: number;
}) {
  const top = bottom + built * PX;
  const wide = COTTAGE_COLUMNS * PX, into = -side as -1 | 1;
  const edge = side < 0 ? left : left + wide;
  const along = (px: number) => edge + into * px; // a way in from the cottage's outward end
  // Where a spook standing at x has the sweets under it (never far above the cottage's foot: it's under it).
  const heap = (x: number) => Math.max(bottom, Math.min(surface ? surface(x) : ground, bottom + 6));
  const column = (x: number) => Math.min(COTTAGE_COLUMNS - 1, Math.max(0, Math.floor((x - left) / PX)));
  const roof = (x: number) => bottom + roofRow(built, column(x)) * PX;

  const x: Record<Who, number> = { witch: along(160), baker: along(100), passer: along(66), ladder: along(36), catcher: 0, icer: 0, ghost: 0 };
  const y: Record<Who, number> = { witch: heap(x.witch), baker: heap(x.baker), passer: heap(x.passer), ladder: 0, catcher: 0, icer: 0, ghost: 0 };
  const faces: Record<Who, -1 | 1> = { witch: side, baker: side, passer: side, ladder: into, catcher: side, icer: into, ghost: -1 };
  // The ladder leans on the cottage's outward end as far as it reaches; the one on it stands about
  // two thirds of the way up.
  const foot = heap(x.ladder), reach = Math.max(0, Math.min(top, bottom + LADDER_MAX) - foot);
  y.ladder = foot + Math.floor((reach * 0.6) / (PX * 3)) * PX * 3;
  // On top: the widest unbroken run of the row being laid. One catches at its outward end; one walks
  // the rest of it, icing.
  const run = workRun(Math.max(0, built - 1));
  const from = left + run.from * PX + 14, to = left + (run.to + 1) * PX - 14;
  const middle = (from + to) / 2;
  x.catcher = to < from ? middle : side < 0 ? from : to;
  const start = to < from ? middle : x.catcher + into * 30, far = to < from ? middle : side < 0 ? to : from;
  const length = Math.max(0, (far - start) * into);
  const turn = length > 0 ? (tick * 18) % (2 * length) : 0, out = turn < length;
  x.icer = start + into * (out ? turn : 2 * length - turn);
  faces.icer = (out ? into : -into) as -1 | 1;
  y.catcher = roof(x.catcher);
  y.icer = roof(x.icer);
  // The ghost hangs just off the corner it's bitten, chewing, rising with the rows till that's up.
  x.ghost = left + (BITE.column + 3) * PX;
  y.ghost = Math.max(heap(x.ghost), bottom + Math.min(BITE.row, built) * PX) + HOVER;

  let hands: Hand[] = WHO.map((who) => ({ who, x: x[who], y: y[who], faces: faces[who], frame: (who === "icer" || who === "ghost" ? tick % 2 : 0) as 0 | 1, hop: false }));
  if (cheer) {
    // They come down and line up in front of it, hopping; two of them cry out in turn.
    const middle = left + wide / 2;
    hands = hands.map((h, k) => {
      const at = middle + (k - 3) * 30;
      return { ...h, x: at, y: heap(at) + (h.who === "ghost" ? HOVER : 0), faces: (k < 3 ? 1 : -1) as -1 | 1, frame: ((tick + k) % 2) as 0 | 1, hop: true };
    });
  }
  const link = (i: number) => (tick + i) % 2 === 0; // is the sweet moving along link i on this beat
  // The sweet's passed from the baker to the passer, to the ladder, up to the catcher, and along to the icer.
  const chain: Who[] = ["baker", "passer", "ladder", "catcher", "icer"];
  const sends = (who: Who) => !cheer && (who === "icer" || (chain.indexOf(who) >= 0 && link(chain.indexOf(who))));
  const held = (who: Who) => [x[who], y[who] + HAND] as const;

  // What's said on this beat, and by whom.
  const slot = Math.floor(tick / LINE_MS), speaking = tick % LINE_MS < LINE_MS - 1;
  const speaker = cheer ? CHEERERS[slot % 2] : SPEAKERS[slot % SPEAKERS.length];
  const lines = cheer ? CHEERS : SAYS[speaker];
  const line = lines[(slot + first) % lines.length].replace("{n}", String(built)).replace("{rows}", String(rows));
  const at = hands.find((h) => h.who === speaker)!;

  return (
    <>
      <div className="cottage-ladder" style={{ ...placed(x.ladder, foot), height: Math.max(27, reach + 12) }} />
      <Sweets x={along(128)} y={heap(along(128))} />
      <div className="cottage-recipe" style={{ ...placed(along(190), heap(along(190)) + 12) }} />
      {hands.map((h) => (
        <Visitor key={h.who} className="cottage-hand" x={h.x} y={h.y} faces={h.faces} frame={h.frame} look={LOOKS[h.who]} paint={PAINTS[h.who]} hop={h.hop || sends(h.who) ? tick : undefined} />
      ))}
      {!cheer && chain.slice(0, -1).map((who, i) => link(i) && (
        <Lob key={`${i}-${tick}`} from={held(who)} to={held(chain[i + 1])} ms={TICK_MS - 60} peak={i === 0 ? 14 : 26}>
          <i className="scene-lob-ball cottage-sweet" />
        </Lob>
      ))}
      {speaking && <Bubble key={slot} x={at.x} y={at.y + 41} text={line} />}
    </>
  );
}

// The sweets they take from: a little heap of pink wafers.
function Sweets({ x, y }: { x: number; y: number }) {
  const blocks: [number, number][] = [[-14, 0], [-4, 0], [6, 0], [-9, 6], [1, 6], [-4, 12]];
  return (
    <>
      {blocks.map(([dx, dy], i) => <i key={i} className="cottage-sweet" style={{ ...placed(x + dx, y + dy) }} />)}
    </>
  );
}

// Which of its door and window have a spook at them: one or the other or both, coming and going.
function usePeeking(on: boolean, rand: () => number): number[] {
  const [at, setAt] = useState<number[]>([]);
  useEffect(() => {
    if (!on) { setAt([]); return; }
    let timer: ReturnType<typeof setTimeout>;
    const next = () => {
      setAt((was) => {
        const w = Math.floor(rand() * WINDOWS.length);
        return was.includes(w) ? was.filter((x) => x !== w) : [...was, w];
      });
      timer = setTimeout(next, PEEK_MS[0] + (PEEK_MS[1] - PEEK_MS[0]) * rand());
    };
    timer = setTimeout(next, 600);
    return () => clearTimeout(timer);
  }, [on, rand]);
  return at;
}
