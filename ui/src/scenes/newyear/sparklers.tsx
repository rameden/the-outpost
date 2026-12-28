// Sparklers: a dwarf lights one and writes in the air with it, in sparks that hang there and fade:
// the year, "HI", a heart. Then something goes slightly wrong, a different way each time: it fizzles
// out half way through the heart, a spark lands in its beard, or it turns out not to be a sparkler.
// The counterpart of Winter's sculpture (scenes/Ground.tsx shows and stops it). Only for looks: it
// takes no clicks (styles/newyear-party.css).

import { useEffect, useRef, useState } from "react";
import type { Activity, ViewProps } from "../scene.ts";
import { Bubble, Lob, Visitor, placed } from "../bits.tsx";
import { useSceneClock } from "../clock.ts";
import { findSpot } from "../script.ts";
import { year } from "../../visitors/dwarves.ts";
import { pick, useCues } from "../winter/mounds.tsx";

const SPAN = 150;     // px it needs: the year (about 105 wide) and room to spare
const CELL = 7;       // px between one spark and the next in a letter
const STEP = 50;      // ms from one spark to the next
const BASE = 62;      // px from its feet to the bottom of the writing
const FADE = 2600 + STEP; // how long a spark hangs before it's faded right out (spk-fade in newyear-party.css, and a step in hand)
const LIT = 1000;     // when the sparkler's lit
const GAP = 1500;     // from the end of one thing written to the start of the next
const HAND = { ahead: 13, up: 22 };
const WRONG = ["fizzle", "singe", "rocket"] as const;
type Wrong = (typeof WRONG)[number];

// ---------- Letters, three sparks wide and five tall ----------
const LETTERS: Readonly<Record<string, readonly string[]>> = {
  0: ["XXX", "X.X", "X.X", "X.X", "XXX"], 1: [".X.", "XX.", ".X.", ".X.", "XXX"], 2: ["XXX", "..X", "XXX", "X..", "XXX"],
  3: ["XXX", "..X", "XXX", "..X", "XXX"], 4: ["X.X", "X.X", "XXX", "..X", "..X"], 5: ["XXX", "X..", "XXX", "..X", "XXX"],
  6: ["XXX", "X..", "XXX", "X.X", "XXX"], 7: ["XXX", "..X", "..X", "..X", "..X"], 8: ["XXX", "X.X", "XXX", "X.X", "XXX"],
  9: ["XXX", "X.X", "XXX", "..X", "XXX"], H: ["X.X", "X.X", "XXX", "X.X", "X.X"], I: ["XXX", ".X.", ".X.", ".X.", "XXX"],
};
const HEART = [".XX.XX.", "XXXXXXX", "XXXXXXX", ".XXXXX.", "..XXX..", "...X..."];

interface Dot { x: number; y: number }   // from the middle of the writing's width, and its bottom, in px

// What's written: its dots in the order a hand would make them (left to right, top to bottom).
export function dotsOf(rows: readonly string[]): Dot[] {
  const out: Dot[] = [];
  const wide = Math.max(...rows.map((r) => r.length));
  for (let c = 0; c < wide; c++) rows.forEach((row, r) => { if (row[c] === "X") out.push({ x: (c - (wide - 1) / 2) * CELL, y: (rows.length - 1 - r) * CELL }); });
  return out;
}
export function wordOf(text: string): string[] {
  const rows = ["", "", "", "", ""];
  [...text].forEach((ch, i) => LETTERS[ch].forEach((row, r) => { rows[r] += (i ? "." : "") + row; }));
  return rows;
}

// ---------- The plan: what's written when (ms from the start) ----------
interface Item { dots: Dot[]; from: number; to: number }
interface Plan { items: Item[]; gag: Wrong; at: number; end: number; fizzled: number }

function planFor(gag: Wrong, now = new Date()): Plan {
  const rows = [wordOf(year(now)), wordOf("HI"), HEART];
  let at = LIT + 400, fizzled = Infinity;
  const items = rows.map((r, i): Item => {
    let dots = dotsOf(r);
    if (gag === "fizzle" && i === 2) dots = dots.slice(0, Math.ceil(dots.length * 0.6));
    const item = { dots, from: at, to: at + dots.length * STEP };
    at = item.to + GAP;
    if (gag === "fizzle" && i === 2) fizzled = item.to;
    return item;
  });
  const len = { fizzle: 3600, singe: 4400, rocket: 4000 }[gag];
  const start = gag === "fizzle" ? fizzled + 200 : at;
  return { items, gag, at: start, end: start + len, fizzled };
}

// ---------- The scene ----------
// `ground` is the confetti's top where the dwarf stood when it began, which the writing hangs over;
// `feet` is where it is now, for the dwarf and what's in its hand (confetti comes down under it as it goes).
function Sparklers({ x, faces, ground, feet, plan, doing, line }: { x: number; faces: 1 | -1; ground: number; feet: number; plan: Plan; doing: ViewProps["doing"]; line: string }) {
  const t = useSceneClock(STEP);
  useCues(t, [[plan.end, () => doing.done()]]);
  const { gag, at } = plan;
  const hand = { x: x + faces * HAND.ahead, y: feet + HAND.up };
  const lit = t >= LIT && !(gag === "fizzle" && t >= plan.fizzled) && !(gag === "rocket" && t >= at + 1500);

  // Where the tip is: the last spark written while writing, otherwise held up.
  const writing = plan.items.find((it) => t >= it.from && t < it.to + 150);
  let tip = { x: hand.x + faces * 2, y: hand.y + 14 };
  if (writing) {
    const n = Math.min(writing.dots.length, Math.max(1, Math.floor((t - writing.from) / STEP)));
    const dot = writing.dots[n - 1];
    tip = { x: x + dot.x, y: ground + BASE + dot.y };
  }
  const held = !(gag === "rocket" && t >= at + 1500);
  const dx = tip.x - hand.x, dy = tip.y - hand.y;

  const flame = gag === "singe" && t >= at && t < at + 2200;
  const say = ((): string | null => {
    if (t < 1300) return t >= 100 ? "Got a light?" : null;
    const done = plan.items[0].to + 300;
    if (t >= done && t < done + 1800) return `${year()}. You're welcome.`;
    const hi = plan.items[1].to + 300;
    if (t >= hi && t < hi + 1500) return "Hi. That's the whole message.";
    if (gag === "fizzle") return t >= at && t < at + 1700 ? "Fizzled. Like last year." : t >= at + 1700 ? "Call it a heart. Squint." : null;
    if (gag === "singe") return t >= at && t < at + 1800 ? "Beard. Beard. BEARD." : t >= at + 2200 ? line : null;
    return t >= at + 300 && t < at + 1400 ? "Is it meant to hiss?" : t >= at + 2400 ? "That wasn't a sparkler." : null;
  })();

  return (
    <div className="spk-scene" aria-hidden="true">
      {plan.items.map((it, i) => it.dots.map((dot, k) => t >= it.from + k * STEP && t < it.from + k * STEP + FADE && (
        <i key={`${i}-${k}`} className={`spk-dot s${(k + i) % 3}`} style={{ ...placed(x + dot.x, ground + BASE + dot.y) }} />
      )))}
      <Visitor x={x} y={feet} faces={faces} hop={flame ? Math.floor(t / 300) : undefined}>
        {flame && <i className="spk-flame" />}
      </Visitor>
      {held && (
        <>
          <i className="spk-stick" style={{ ...placed(hand.x, hand.y), width: Math.hypot(dx, dy), transform: `rotate(${-Math.atan2(dy, dx)}rad)` }} />
          {lit && <i className={gag === "rocket" && t >= at ? "spk-tip hot" : "spk-tip"} style={{ ...placed(tip.x, tip.y) }} />}
        </>
      )}
      {gag === "fizzle" && t >= plan.fizzled && t < plan.fizzled + 600 && <i className="spk-drop" style={{ ...placed(tip.x, tip.y) }} />}
      {gag === "rocket" && t >= at + 1500 && t < at + 1500 + 4000 && (
        <>
          <Lob key="rocket" from={[hand.x, hand.y + 14]} to={[x + faces * 14, ground + 190]} ms={900} peak={0}><i className="spk-rocket" /></Lob>
          {t >= at + 2400 && t < at + 3600 && <b className="spk-boom" style={{ ...placed(x + faces * 14, ground + 190) }} />}
        </>
      )}
      {say && <Bubble x={x} y={feet + 41} text={say} />}
    </div>
  );
}

const BEARD = ["Still ginger. Mostly.", "Dry hair. Lesson learned.", "Eyebrows intact. Probably."];

export const SPARKLERS: Activity = {
  name: "sparklers",
  ms: 20_000,
  can: (stage) => findSpot(stage, { span: SPAN, minDepth: 0, maxRange: 8 }, stage.rand) != null,
  View: ({ stage, doing, rand }: ViewProps) => {
    const [pick1] = useState(() => {
      const x = findSpot(stage, { span: SPAN, minDepth: 0, maxRange: 8 }, rand);
      if (x == null) return null;
      const gag = pick(rand, WRONG);
      return { x, ground: stage.surface(x), faces: (x < stage.width / 2 ? 1 : -1) as 1 | -1, plan: planFor(gag), line: pick(rand, BEARD) };
    });
    const live = useRef(doing);
    live.current = doing;
    useEffect(() => { if (!pick1) live.current.done(); }, [pick1]); // (no room for it after all: it's over at once)
    return pick1 ? <Sparklers x={pick1.x} faces={pick1.faces} ground={pick1.ground} feet={stage.surface(pick1.x)} plan={pick1.plan} doing={doing} line={pick1.line} /> : null;
  },
};
