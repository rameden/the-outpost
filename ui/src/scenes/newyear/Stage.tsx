// What moves at the dwarves' party stage in New Year's confetti (the stage itself is drawn with the
// drift, in ../Ground.tsx; utils/newyearstage.ts is its shape). While it goes up a crew of six work
// at it, in front of it on the side away from the window's middle: one unloads party crates and
// boxes of bulbs from a heap beside a boombox, and they pass them hand to hand, along the ground, up
// a ladder and onto the top, where one catches each and another walks the row hanging bulbs, while
// a foreman in a hard hat with a megaphone calls out directions (and gets in the way). When it's
// done the sign's bulbs light up one by one in a chase, the crew cheer for a few seconds and go, and
// now and then a dwarf looks out of a window. While it stands, the stroke of midnight sets the
// finale off (finale.tsx). Only for looks: it takes no clicks and screen readers skip it. With less
// motion there are no dwarves, and the bulbs just shine.

import { useEffect, useRef, useState } from "react";
import { Bubble, Visitor, Lob, Pixels } from "../bits.tsx";
import { MIDNIGHT } from "../../visitors/midnight.ts";
import { DWARF, year } from "../../visitors/dwarves.ts";
import { d } from "../../visitors/moves.ts";
import { STAGE_COLUMNS, THE_STAGE, WINDOWS, chaseOrder, stageRoof, workRun } from "../../utils/newyearstage.ts";
import type { Paint } from "../../visitors/visit.ts";
import { PLAY_NOW } from "../Ground.tsx";
import type { CrewProps } from "../scene.ts";

const PX = 3;
const HEAD = DWARF.frames[0].slice(0, 6); // a dwarf's head, small enough for a window: its hat and its face
const PEEK_MS = [1_800, 4_200] as const; // from one dwarf at a window coming or going to the next
const MEGAPHONE = d("...RR", "KKRRR", "...RR");
const BOOMBOX = d(".AAAAA.", "AKAAAKA", "AAAAAAA");

const TICK_MS = 500;      // the crew's beat: a block moves on from each of them every other beat
const CHASE_MS = 3_000;   // how long the bulbs take to light, one after another
const CHEER_MS = 5_000;   // how long they cheer when it's done
const HAND = 20;          // how far up a dwarf a block is held (px above its feet)
const LADDER_MAX = 36 * PX; // the ladder reaches this far up, no more: from there the blocks are thrown
const LINE_MS = 6;        // how many beats one thing is said for
const RETRY_MS = 4_000, RETRIES = 30; // the finale asked for at midnight, again if something else is on

// The six: the foreman, the unloader and the passer on the ground, one up the ladder, and two on top.
type Who = "foreman" | "unloader" | "passer" | "ladder" | "catcher" | "rigger";
const JACKET = (c: string): Paint => ({ ...DWARF.paint, J: c });
const LOOKS: Record<Who, Paint> = {
  foreman: { ...DWARF.paint, P: "#f1c84b", C: "#b8901f" }, // a hard hat
  unloader: JACKET("#2f8f8f"),
  passer: JACKET("#c9503a"),
  ladder: JACKET("#d98a1f"),
  catcher: JACKET("#3b78b8"),
  rigger: DWARF.paint,
};
const WHO = Object.keys(LOOKS) as Who[];

// What they say, a line at a time (the foreman's most; {n} is the row they're on).
export const SAYS: Record<Who, string[]> = {
  foreman: [
    "Left a bit. No, my other left.", "More sparkle. Always more sparkle.", "That crate's a bulb box. Probably.", "Row {n} of {rows}. Nearly there.",
    "Who ordered the big rocket? Me.", "Is the rocket safe up there? Yes.", "Measure twice, glitter once.", "Faster! Midnight won't wait.",
    "No eating the party snacks.", "I'd help, but I'm supervising.", "It's not leaning, it's festive.", "Mind the bulbs. They're fragile.",
    "Hard hats on. Party hats under.", "Union says tea break at nine.", "Straight lines! Mostly straight.",
  ],
  unloader: ["Crates! Fresh crates!", "Which box says Fragile?", "All of them. Lift.", "Bulbs here, bunting there."],
  passer: ["Heads up!", "Catch! Gently!", "That one clinks.", "Pass it on, pass it on."],
  ladder: ["Don't look down.", "Mind the rungs!", "Whose idea was a ladder?", "Incoming bulbs!"],
  catcher: ["Got it! Next!", "Another? Lovely.", "I can see my house from here.", "Heave!"],
  rigger: ["Screw, screw, bulb. Screw, bulb.", "Testing, one two. Not lit.", "Level enough. Ish.", "Straight? Dwarf-straight, anyway."],
};
const SPEAKERS: Who[] = ["foreman", "unloader", "foreman", "catcher", "foreman", "ladder", "foreman", "rigger", "foreman", "passer"];
const CHEERERS: Who[] = ["unloader", "catcher"];
export const CHEERS = ["We did it!", "Look at that sign!", "Hip hip... hooray!", "Wait till midnight!", "Best stage ever.", "Shades on. It's bright.", "Happy {year}! Early."];

// Where one of the crew is on the beat: its feet's middle (page px), which way it faces, which leg.
interface Hand { who: Who; x: number; y: number; faces: -1 | 1; frame: 0 | 1; hop: boolean }

// left, bottom: the stage's foot, in page px from the window's left and bottom. built: the rows of it
// up so far, out of rows. building: the dwarves are at it now. side: which side of it the crew work
// from (-1 its left, 1 its right: the side away from the window's middle), and ground the confetti
// there (page px up). still: less motion. peek: dwarves may look out of its windows (not while they're
// up to something else at it). surface: how high the confetti is at a page x.
export function StageCrew({ left, bottom, built, rows, building, side, ground, still = false, peek = true, rand = Math.random, surface }: CrewProps & { rand?: () => number }) {
  const done = built >= rows;
  const peeking = usePeeking(done && !still && peek, rand);
  // They cheer when they've just finished it (not when it's already standing on a reload): the bulbs
  // chase round first.
  const [seen, setSeen] = useState(false), [phase, setPhase] = useState<"chase" | "cheer" | null>(null);
  if (building && !done && !seen) setSeen(true);
  if (done && seen) { setSeen(false); if (!still) setPhase("chase"); }
  useEffect(() => {
    if (phase == null) return;
    const t = setTimeout(() => setPhase(phase === "chase" ? "cheer" : null), phase === "chase" ? CHASE_MS : CHEER_MS);
    return () => clearTimeout(t);
  }, [phase]);
  const cheer = phase === "cheer" && done, working = building && !done;
  const tick = useBeat(!still && (working || cheer));
  const first = useRef(Math.floor(rand() * 1000)).current; // where in their lines they start
  useMidnight(done, peek);

  const top = bottom + built * PX;
  const bulbs = useRef(chaseOrder(THE_STAGE.bulbs)).current;
  return (
    <div className="ny-stage-life" aria-hidden="true">
      {!still && (working || cheer) && (
        <Crew left={left} bottom={bottom} top={top} built={built} rows={rows} side={side} ground={ground} surface={surface} tick={tick} cheer={cheer} first={first} />
      )}
      {done && bulbs.map((b, i) => (
        <i
          key={`${b.column},${b.row}`}
          className={`ny-lit c${(Math.floor(b.column / 3) + b.row) % 6}${b.year ? " year" : ""}${phase === "chase" ? " chasing" : ""}${!still && !b.year ? ` blink-${(b.column + b.row) % 2 ? "a" : "b"}` : ""}`}
          style={{ left: left + b.column * PX, bottom: bottom + b.row * PX, width: b.size * PX, height: b.size * PX, ["--at" as string]: `${Math.round((i / bulbs.length) * CHASE_MS)}ms` }}
        />
      ))}
      {done && WINDOWS.map((w, i) => peeking.includes(i) && (
        <div key={i} className="ny-head" style={{ left: left + (w.column + Math.floor((w.wide - HEAD[0].length) / 2)) * PX, bottom: bottom + w.row * PX }}>
          <Pixels rows={HEAD} paint={DWARF.paint} />
        </div>
      ))}
    </div>
  );
}

// The crew at work (or cheering), standing in front of the stage: the outward end of it first.
function Crew({ left, bottom, top, built, rows, side, ground, surface, tick, cheer, first }: {
  left: number; bottom: number; top: number; built: number; rows: number; side: -1 | 1; ground: number; surface?: (x: number) => number; tick: number; cheer: boolean; first: number;
}) {
  const wide = STAGE_COLUMNS * PX, into = -side as -1 | 1;
  const edge = side < 0 ? left : left + wide;
  const along = (px: number) => edge + into * px; // a way in from the stage's outward end
  // Where a dwarf standing at x has the confetti under it (never far above the stage's foot: it's under the stage).
  const snow = (x: number) => Math.max(bottom, Math.min(surface ? surface(x) : ground, bottom + 6));
  const column = (x: number) => Math.min(STAGE_COLUMNS - 1, Math.max(0, Math.floor((x - left) / PX)));
  const roof = (x: number) => bottom + stageRoof(THE_STAGE.shape, built, column(x)) * PX;

  const x: Record<Who, number> = { foreman: along(150), unloader: along(92), passer: along(58), ladder: along(22), catcher: 0, rigger: 0 };
  const y: Record<Who, number> = { foreman: snow(x.foreman), unloader: snow(x.unloader), passer: snow(x.passer), ladder: 0, catcher: 0, rigger: 0 };
  const faces: Record<Who, -1 | 1> = { foreman: side, unloader: side, passer: side, ladder: into, catcher: side, rigger: into };
  // The ladder leans on the stage's outward end as far as it reaches; the one on it stands about
  // two thirds of the way up.
  const foot = snow(x.ladder), reach = Math.max(0, Math.min(top, bottom + LADDER_MAX) - foot);
  y.ladder = foot + Math.floor((reach * 0.6) / (PX * 3)) * PX * 3;
  // On top: the widest unbroken run of the row being laid. One catches at its outward end; one walks
  // the rest of it, hanging bulbs.
  const run = workRun(THE_STAGE.shape, Math.max(0, built - 1));
  const from = left + run.from * PX + 14, to = left + (run.to + 1) * PX - 14;
  const middle = (from + to) / 2;
  x.catcher = to < from ? middle : side < 0 ? from : to;
  const start = to < from ? middle : x.catcher + into * 30, far = to < from ? middle : side < 0 ? to : from;
  const length = Math.max(0, (far - start) * into);
  const turn = length > 0 ? (tick * 18) % (2 * length) : 0, out = turn < length;
  x.rigger = start + into * (out ? turn : 2 * length - turn);
  faces.rigger = (out ? into : -into) as -1 | 1;
  y.catcher = roof(x.catcher);
  y.rigger = roof(x.rigger);

  let hands: Hand[] = WHO.map((who) => ({ who, x: x[who], y: y[who], faces: faces[who], frame: (who === "rigger" ? tick % 2 : 0) as 0 | 1, hop: false }));
  if (cheer) {
    // They come down and line up before the sign, hopping; two of them cry out in turn.
    const mid = left + wide / 2;
    hands = hands.map((h, k) => {
      const at = mid + (k - 2.5) * 34;
      return { ...h, x: at, y: snow(at), faces: (k < 3 ? 1 : -1) as -1 | 1, frame: ((tick + k) % 2) as 0 | 1, hop: true };
    });
  }
  const link = (i: number) => (tick + i) % 2 === 0; // is the block moving along link i on this beat
  // The block's passed from the unloader to the passer, up to the ladder, up to the catcher, and along to the rigger.
  const chain: Who[] = ["unloader", "passer", "ladder", "catcher", "rigger"];
  const sends = (who: Who) => !cheer && (who === "rigger" || (chain.indexOf(who) >= 0 && link(chain.indexOf(who))));
  const held = (who: Who) => [x[who], y[who] + HAND] as const;
  // A crate or a box of bulbs: one in three is bulbs.
  const kind = (i: number) => (Math.floor((tick + i) / 2) % 3 === 2 ? "ny-box-lob" : "ny-crate-lob");

  // What's said on this beat, and by whom.
  const slot = Math.floor(tick / LINE_MS), speaking = tick % LINE_MS < LINE_MS - 1;
  const speaker = cheer ? CHEERERS[slot % 2] : SPEAKERS[slot % SPEAKERS.length];
  const lines = cheer ? CHEERS : SAYS[speaker];
  const line = lines[(slot + first) % lines.length].replace("{n}", String(built)).replace("{rows}", String(rows)).replace("{year}", year());
  const at = hands.find((h) => h.who === speaker)!;
  const heap = along(120);

  return (
    <>
      <div className="ny-ladder" style={{ left: x.ladder, bottom: foot, height: Math.max(27, reach + 12) }} />
      <Heap x={heap} y={snow(heap)} />
      <div className={`ny-boombox${cheer ? " loud" : ""}`} style={{ left: along(176), bottom: snow(along(176)) }}><Pixels rows={BOOMBOX.rows} paint={BOOMBOX.paint} /><i className="ny-note" /></div>
      {hands.map((h) => (
        <Visitor key={h.who} className="ny-hand" look={DWARF} paint={LOOKS[h.who]} x={h.x} y={h.y} faces={h.faces} frame={h.frame} hop={h.hop || sends(h.who) ? tick : undefined}>
          {h.who === "foreman" && <span className="ny-hold"><Pixels rows={MEGAPHONE.rows} paint={MEGAPHONE.paint} /></span>}
        </Visitor>
      ))}
      {!cheer && chain.slice(0, -1).map((who, i) => link(i) && (
        <Lob key={`${i}-${tick}`} from={held(who)} to={held(chain[i + 1])} ms={TICK_MS - 60} peak={i === 0 ? 14 : 26}>
          <i className={`scene-lob-ball ${kind(i)}`} />
        </Lob>
      ))}
      {speaking && <Bubble key={slot} x={at.x} y={at.y + 41} text={line} />}
    </>
  );
}

// The crates and boxes of bulbs the blocks are taken from: a heap of them.
function Heap({ x, y }: { x: number; y: number }) {
  const cubes: [number, number, string][] = [[-14, 0, "crate"], [-4, 0, "box"], [6, 0, "crate"], [-9, 6, "crate"], [1, 6, "box"], [-4, 12, "crate"]];
  return (
    <>
      {cubes.map(([dx, dy, k], i) => <i key={i} className={`ny-cube ny-${k}-cube`} style={{ left: x + dx, bottom: y + dy }} />)}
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

// Which windows have a dwarf at them: one or two at a time, coming and going.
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

// At the stroke of midnight, while it stands, the finale goes off. If something else is on at the
// time (it's asked again every few seconds, for a couple of minutes, until the stage is down or the
// finale starts).
function useMidnight(done: boolean, peek: boolean) {
  const idle = useRef(peek);
  idle.current = peek;
  useEffect(() => {
    if (!done) return;
    let timer: ReturnType<typeof setInterval> | undefined;
    const ask = () => window.dispatchEvent(new CustomEvent(PLAY_NOW, { detail: "finale" }));
    const midnight = () => {
      clearInterval(timer);
      ask();
      let tries = 0;
      timer = setInterval(() => { if (++tries > RETRIES) clearInterval(timer); else if (idle.current) ask(); }, RETRY_MS);
    };
    window.addEventListener(MIDNIGHT, midnight);
    return () => { window.removeEventListener(MIDNIGHT, midnight); clearInterval(timer); };
  }, [done]);
}
