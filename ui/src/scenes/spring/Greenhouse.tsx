// What moves at the bunnies' greenhouse in Spring's petals (the greenhouse itself is drawn with the
// drift, in ../Ground.tsx; utils/greenhouse.ts is its shape). While it goes up a crew of six work at
// it, in front of it on the side away from the window's middle: a bunny takes panes of glass from a
// crate and passes them along, along the ground and up a ladder, to the bee, who flies each one up to
// a bunny on top fitting them, while the duckling, with a plan, calls out directions. When it's done
// they cheer for a few seconds, and go; then a bunny with a watering can stands at its end watering,
// shuffling along now and then, and the bee buzzes about over its roof. Only for looks: it takes no
// clicks and screen readers skip it. With less motion there's nobody about it at all. Nothing here
// flickers: everything that moves, moves from place to place.

import { useEffect, useRef, useState } from "react";
import { Bubble, Lob, Visitor, placed } from "../bits.tsx";
import { useSceneBeat } from "../clock.ts";
import type { CrewProps } from "../scene.ts";
import { BUNNIES, BUNNY } from "../../visitors/bunnies.ts";
import { GREENHOUSE_COLUMNS, roofRow, rowSpan } from "../../utils/greenhouse.ts";
import type { Look, Paint } from "../../visitors/visit.ts";

const PX = 3;
const lookOf = (name: string): Look => BUNNIES.looks.find((l) => l.name === name) ?? BUNNY;
export const DUCKLING = lookOf("duckling"), BEE = lookOf("bee");

const TICK_MS = 500;    // the crew's beat: a pane moves on from each of them every other beat
const CHEER_MS = 5_000; // how long they cheer when it's done
const HAND = 20;        // how far up a bunny a pane is held (px above its feet)
const HOVER = 16;       // how far over the row being laid the bee flies
const LADDER_MAX = 36 * PX; // the ladder reaches this far up, no more
const LINE_MS = 6;      // how many beats one thing is said for
const STEP = 18;        // how far the one on top walks each beat (px)
const WATER_MS = 3_000; // the bunny with the watering can shuffles along this often

// The six: the duckling with the plan, the bunny at the crate and the one passing on the ground, one
// up the ladder, the bee flying panes up, and one on top fitting them.
type Who = "foreman" | "glazier" | "passer" | "ladder" | "bee" | "fitter";
const dungarees = (colour: string): Paint => ({ ...BUNNY.paint, G: colour });
const LOOKS: Record<Who, { look: Look; paint?: Paint }> = {
  foreman: { look: DUCKLING },
  glazier: { look: BUNNY, paint: dungarees("#3b78b8") },
  passer: { look: BUNNY, paint: dungarees("#7a4fa8") },
  ladder: { look: BUNNY, paint: dungarees("#d98a1f") },
  bee: { look: BEE },
  fitter: { look: BUNNY },
};
const WHO = Object.keys(LOOKS) as Who[];

// What they say, a line at a time (the duckling's most; {n} is the row they're on).
const SAYS: Record<Who, string[]> = {
  foreman: [
    "Quack! Panes up, please!", "Row {n} of {rows}. Looking glassy!", "Mind the seedlings!", "Straight frames, straight frames.",
    "Leave room for the tomatoes.", "It's a greenhouse, not a fishbowl.", "Careful, it's see-through.", "Who's on the door? Anyone?",
    "The plan says pitched roof. Pitch it.", "No fingerprints on the glass!", "I'd help, but I'm the duck in charge.", "Measure twice, glaze once.",
  ],
  glazier: ["Fresh panes, straight from the crate.", "Handle with care!", "This one's a bit smudgy.", "Clean side out!"],
  passer: ["Heads up!", "Catch! Gently!", "Glass coming through!", "Pass it on, pass it on."],
  ladder: ["Don't look down.", "Mind the rungs!", "Up she goes!", "To the bee! Bzz!"],
  bee: ["Bzz! Got it!", "Special delivery! Bzz.", "Air mail!", "Bzzzz. Heavy one."],
  fitter: ["Snug as a bug.", "Click. Next!", "I can see right through this.", "Putty, please!"],
};
const SPEAKERS: Who[] = ["foreman", "glazier", "foreman", "bee", "foreman", "ladder", "foreman", "fitter", "foreman", "passer"];
const CHEERERS: Who[] = ["glazier", "fitter"];
const CHEERS = ["Hooray!", "Grow, little ones!", "What a glasshouse!", "Three cheers!", "Who's got the seeds?", "Best greenhouse ever!"];

// Where one of the crew is on the beat: its feet's middle (page px), which way it faces, which leg.
interface Hand { who: Who; x: number; y: number; faces: -1 | 1; frame: 0 | 1; hop: boolean }

// Where the one on top has walked to: how far from the greenhouse's left (px), which way it's going, and the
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

// left, bottom: the greenhouse's foot, in page px from the window's left and bottom. built: the rows
// of it up so far, out of rows. building: the bunnies are at it now. side: which side of it the crew
// work from (-1 its left, 1 its right: the side away from the window's middle). still: less motion.
// peek: the bunny with the watering can and the bee may be about it once it's done (not while the
// visitors are up to something else at it). surface: how high the petals are at a page x (where a
// bunny there stands).
export function GreenhouseCrew({ left, bottom, built, rows, building, side, still = false, peek = true, rand = Math.random, surface }: Omit<CrewProps, "still" | "peek"> & {
  still?: boolean; peek?: boolean; rand?: () => number;
}) {
  const done = built >= rows;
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
  const tending = done && !still && peek && !cheer;

  return (
    <div className="gh-life" aria-hidden="true">
      {!still && (working || cheer) && (
        <Crew left={left} bottom={bottom} built={built} rows={rows} side={side} surface={surface} tick={tick} cheer={cheer} first={first} />
      )}
      {tending && <Tending left={left} bottom={bottom} rows={rows} side={side} surface={surface} rand={rand} />}
    </div>
  );
}

// The crew at work (or cheering), standing in front of the greenhouse: the outward end of it first.
function Crew({ left, bottom, built, rows, side, surface, tick, cheer, first }: {
  left: number; bottom: number; built: number; rows: number; side: -1 | 1; surface(x: number): number; tick: number; cheer: boolean; first: number;
}) {
  const wide = GREENHOUSE_COLUMNS * PX, into = -side as -1 | 1, top = bottom + built * PX;
  const edge = side < 0 ? left : left + wide;
  const along = (px: number) => edge + into * px; // a way in from the greenhouse's outward end
  // Where a bunny standing at x has the petals under it (never far above the greenhouse's foot: it's under it).
  const petals = (x: number) => Math.max(bottom, Math.min(surface(x), bottom + 6));
  const column = (x: number) => Math.min(GREENHOUSE_COLUMNS - 1, Math.max(0, Math.floor((x - left) / PX)));
  const roof = (x: number) => bottom + roofRow(built, column(x)) * PX;

  const x: Record<Who, number> = { foreman: along(150), glazier: along(92), passer: along(58), ladder: along(22), bee: 0, fitter: 0 };
  const y: Record<Who, number> = { foreman: petals(x.foreman), glazier: petals(x.glazier), passer: petals(x.passer), ladder: 0, bee: 0, fitter: 0 };
  const faces: Record<Who, -1 | 1> = { foreman: side, glazier: side, passer: side, ladder: into, bee: into, fitter: into };
  // The ladder leans on the greenhouse's outward end as far as it reaches; the one on it stands about
  // two thirds of the way up.
  const foot = petals(x.ladder), reach = Math.max(0, Math.min(top, bottom + LADDER_MAX) - foot);
  y.ladder = foot + Math.floor((reach * 0.6) / (PX * 3)) * PX * 3;
  // On top: the row being laid. The bee hovers over its outward end; the fitter walks the rest of it.
  const run = rowSpan(Math.max(0, built - 1));
  const from = left + run.from * PX + 14, to = left + (run.to + 1) * PX - 14;
  const middle = (from + to) / 2;
  x.bee = to < from ? middle : side < 0 ? from : to;
  // Its walk, from a little in from the bee to the far end; on a row too short for that it stays at the end.
  const far = to < from ? middle : side < 0 ? to : from;
  const near = into > 0 ? Math.min(x.bee + 24, far) : Math.max(x.bee - 24, far);
  const walk = useRef<Walk>({ at: near - left, way: into, tick });
  walk.current = walkOn(walk.current, tick, STEP, Math.min(near, far) - left, Math.max(near, far) - left);
  x.fitter = left + walk.current.at;
  faces.fitter = walk.current.way;
  y.bee = roof(x.bee) + HOVER;
  y.fitter = roof(x.fitter);

  let hands: Hand[] = WHO.map((who) => ({ who, x: x[who], y: y[who], faces: faces[who], frame: (who === "fitter" ? tick % 2 : 0) as 0 | 1, hop: false }));
  if (cheer) {
    // They come down and line up in front of it, hopping (the bee bobbing over them); two cry out in turn.
    const mid = left + wide / 2;
    hands = hands.map((h, k) => {
      const at = mid + (k - 2.5) * 34;
      return { ...h, x: at, y: petals(at) + (h.who === "bee" ? HOVER : 0), faces: (k < 3 ? 1 : -1) as -1 | 1, frame: ((tick + k) % 2) as 0 | 1, hop: true };
    });
  }
  const link = (i: number) => (tick + i) % 2 === 0; // is the pane moving along link i on this beat
  // The pane's passed from the glazier to the passer, up to the ladder, up to the bee, and over to the fitter.
  const chain: Who[] = ["glazier", "passer", "ladder", "bee", "fitter"];
  const sends = (who: Who) => !cheer && (who === "fitter" || (chain.indexOf(who) >= 0 && link(chain.indexOf(who))));
  const held = (who: Who) => [x[who], y[who] + (who === "bee" ? 6 : HAND)] as const;

  // What's said on this beat, and by whom.
  const slot = Math.floor(tick / LINE_MS), speaking = tick % LINE_MS < LINE_MS - 1;
  const speaker = cheer ? CHEERERS[slot % 2] : SPEAKERS[slot % SPEAKERS.length];
  const lines = cheer ? CHEERS : SAYS[speaker];
  const line = lines[(slot + first) % lines.length].replace("{n}", String(built)).replace("{rows}", String(rows));
  const at = hands.find((h) => h.who === speaker)!;

  return (
    <>
      <div className="gh-ladder" style={{ ...placed(x.ladder, foot), height: Math.max(27, reach + 12) }} />
      <Crate x={along(120)} y={petals(along(120))} />
      <div className="gh-plan" style={{ ...placed(along(182), petals(along(182)) + 12) }} />
      {hands.map((h) => (
        <Visitor key={h.who} className="gh-hand" x={h.x} y={h.y} faces={h.faces} frame={h.frame} look={LOOKS[h.who].look} paint={LOOKS[h.who].paint}
          hop={h.hop || sends(h.who) ? tick : undefined} />
      ))}
      {!cheer && chain.slice(0, -1).map((who, i) => link(i) && (
        <Lob key={`${i}-${tick}`} from={held(who)} to={held(chain[i + 1])} ms={TICK_MS - 60} peak={i === 0 ? 14 : i === 2 ? 10 : 26}>
          <i className="scene-lob-ball gh-pane" />
        </Lob>
      ))}
      {speaking && <Bubble key={slot} x={at.x} y={at.y + 41} text={line} />}
    </>
  );
}

// The crate the panes come from: a few leaning in it.
function Crate({ x, y }: { x: number; y: number }) {
  return (
    <div className="gh-crate" style={{ ...placed(x, y) }}>
      <i className="gh-pane" style={{ left: -12, bottom: 9 }} /><i className="gh-pane" style={{ left: -5, bottom: 10 }} /><i className="gh-pane" style={{ left: 2, bottom: 9 }} />
      <b />
    </div>
  );
}

// Once it's up: a bunny with a watering can at its outward end, watering the petals and shuffling
// along a step now and then, and the bee buzzing slowly about over its roof.
function Tending({ left, bottom, rows, side, surface, rand }: {
  left: number; bottom: number; rows: number; side: -1 | 1; surface(x: number): number; rand: () => number;
}) {
  const steps = useSceneBeat(WATER_MS);
  const wide = GREENHOUSE_COLUMNS * PX, into = -side as -1 | 1;
  const edge = side < 0 ? left : left + wide;
  const sway = useRef(rand()).current;
  const x = edge - into * (18 + ((steps + Math.floor(sway * 3)) % 3) * 9);
  const y = Math.max(bottom, Math.min(surface(x), bottom + 6));
  const roof = bottom + rows * PX;
  return (
    <>
      <Visitor className="gh-waterer" x={x} y={y} faces={into} frame={(steps % 2) as 0 | 1} look={BUNNY}>
        <span className="gh-can"><i /><b /><b /><b /></span>
      </Visitor>
      <div className="gh-bee-about" style={{ ...placed(left + wide / 2, roof - 6), animationDelay: `${-Math.round(sway * 9)}s` }}>
        <Visitor x={0} y={0} look={BEE} />
      </div>
    </>
  );
}
