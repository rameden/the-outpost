// The elves' snowball fight in Winter's drift (scenes/Ground.tsx starts and stops it): one
// elf behind each snow fort, lobbing a snowball at the other fort, turn and turn about more often than
// not, each hopping as it throws. One ball is in the air at a time, and the next isn't thrown till it's
// down. Not every throw hits: some fall short (now and then barely out of the thrower's hands), some
// sail over the other fort, and once in a while one goes clean off the screen. A ball bursts where it
// lands, unless that's off the screen. About half the time, once a ball's down, one of them has something
// to say about it: the thrower crows at a hit (or the elf it hit sulks), the other jeers at a miss.
// Only for looks, like the drift: it takes no clicks and screen readers skip it. It's never started for
// anyone who's asked for less motion.

import { useEffect, useRef, useState, type CSSProperties } from "react";
import { ELF } from "../../visitors/elves.ts";
import { Pixels } from "../../visitors/Visitors.tsx";
import { Bubble } from "../bits.tsx";
import { pick } from "./mounds.tsx";

// One side of the fight: where its elf stands (its middle, and its feet, in page px from the
// window's left and bottom), which way it faces, and the top of its fort (where balls aimed at it land).
export interface Side { x: number; y: number; faces: -1 | 1; fortX: number; fortTop: number }

// Where the fight is: how high the drift's top is at x (where a ball that misses lands), and the window's width.
export interface Field { ground(x: number): number; width: number }

// How a throw turns out, and how often (out of 1).
export type Outcome = "hit" | "short" | "dribble" | "long" | "away";
const OUTCOMES: readonly (readonly [Outcome, number])[] = [["hit", 0.4], ["short", 0.2], ["dribble", 0.1], ["long", 0.2], ["away", 0.1]];

interface Ball { id: number; from: 0 | 1; to: readonly [number, number]; peak: number; ms: number; splat: boolean }

const FIRST_MS = 500;
const PAUSE_MS = [700, 1500] as const;  // from one ball landing to the next throw
const FLIGHT_MS = [750, 950] as const;  // a throw at the other fort; shorter and longer ones take less and more
const HAND = { ahead: 10, up: 20 };     // where a ball leaves the thrower, from its middle and feet
const PAST = [25, 80] as const;         // how far past the other fort's middle a long one lands
const OFF = 40;                         // how far off the screen's edge one that goes away is aimed
const SAYS = 0.5;                       // how often a landing gets a word from one of them
const CROWS = 0.7;                      // of the hits that do, how often it's the thrower (else the one hit sulks)

// What's said when a ball comes down: by the thrower, at a hit; by the other, at a hit (sulking) or a miss.
const CROW = ["Bullseye!", "Right on the wall!", "Ho ho HO!", "Naughty list for you!", "Did that sting?"];
const SULK = ["Lucky shot.", "My fort!", "That one doesn't count."];
const JEER: Record<Exclude<Outcome, "hit">, readonly string[]> = {
  short: ["Not even close!", "Need a ladder?", "Throw it, don't pat it!"],
  dribble: ["Butterfingers!", "Did you drop it?", "Mittens too thick?"],
  long: ["Too high!", "Over here, silly!", "Missed by a mile!"],
  away: ["That's for the North Pole!", "Bye, snowball!", "Who are you aiming at?"],
};

// What one side says, and when it said it (the ball's id, so a new line starts its bubble again).
export interface Taunt { who: 0 | 1; text: string; id: number }

export const outcome = (rand: () => number): Outcome => pick(rand, OUTCOMES.map(([o]) => o), OUTCOMES.map(([, p]) => p));

// Whether anyone says anything when a ball thrown by `from` lands, and who and what if so.
export function taunt(o: Outcome, from: 0 | 1, rand: () => number): Omit<Taunt, "id"> | null {
  if (rand() >= SAYS) return null;
  const one = (lines: readonly string[]) => lines[Math.min(lines.length - 1, Math.floor(rand() * lines.length))];
  const other = from === 0 ? 1 : 0;
  if (o !== "hit") return { who: other, text: one(JEER[o]) };
  return rand() < CROWS ? { who: from, text: one(CROW) } : { who: other, text: one(SULK) };
}

// Where a ball from `from` at `to` lands, how high it goes above the higher end, and how long it flies.
export function aim(o: Outcome, from: Side, to: Side, field: Field, rand: () => number): Omit<Ball, "id" | "from"> {
  const lerp = ([a, b]: readonly [number, number]) => a + (b - a) * rand();
  const x0 = from.x + from.faces * HAND.ahead, way = Math.sign(to.fortX - x0) || 1;
  const reach = Math.abs(to.fortX - x0), flight = lerp(FLIGHT_MS);
  const lands = (x: number, splat = true) => ({ x, y: Math.max(0, field.ground(x)), splat });
  let at: { x: number; y: number; splat: boolean }, peak = 40 + reach * 0.12, ms = flight;
  switch (o) {
    case "hit": at = { x: to.fortX + Math.round((rand() - 0.5) * 26), y: to.fortTop, splat: true }; break;
    case "short": at = lands(x0 + way * reach * lerp([0.45, 0.8])); ms = flight * 0.85; break;
    case "dribble": at = lands(x0 + way * reach * lerp([0.08, 0.25])); peak = 14 + rand() * 12; ms = flight * 0.5; break;
    case "long": {
      const x = to.fortX + way * lerp(PAST);
      at = x < 0 || x > field.width ? { x, y: field.ground(to.fortX) + 10, splat: false } : lands(x);
      peak += 15; ms = flight * 1.15;
      break;
    }
    case "away": at = { x: way > 0 ? field.width + OFF : -OFF, y: from.y + 30 + rand() * 40, splat: false }; peak += 40; ms = flight * 1.3; break;
  }
  return { to: [Math.round(at.x), Math.round(at.y)], peak: Math.round(peak), ms: Math.round(ms), splat: at.splat };
}

export function SnowballFight({ sides, field, rand = Math.random }: { sides: readonly [Side, Side]; field: Field; rand?: () => number }) {
  const [balls, setBalls] = useState<readonly Ball[]>([]);
  const [said, setSaid] = useState<Taunt | null>(null);
  const where = useRef({ sides, field });
  where.current = { sides, field }; // read at each throw, so a redrawn drift doesn't start the fight over
  useEffect(() => {
    let n = 0, turn: 0 | 1 = rand() < 0.5 ? 0 : 1, timer: ReturnType<typeof setTimeout>, saying: ReturnType<typeof setTimeout> | undefined;
    const lerp = ([a, b]: readonly [number, number]) => a + (b - a) * rand();
    const one = () => {
      turn = rand() < 0.75 ? (turn === 0 ? 1 : 0) : turn; // mostly turn about; now and then twice running
      const { sides, field } = where.current;
      const o = outcome(rand);
      const ball: Ball = { id: ++n, from: turn, ...aim(o, sides[turn], sides[turn === 0 ? 1 : 0], field, rand) };
      setBalls((was) => [...was.slice(-1), ball]); // the one before has landed by now; it's kept so its thrower's hop isn't cut
      const line = taunt(o, turn, rand);
      if (line) saying = setTimeout(() => setSaid({ ...line, id: ball.id }), ball.ms); // once it's down
      timer = setTimeout(one, ball.ms + lerp(PAUSE_MS));
    };
    timer = setTimeout(one, FIRST_MS);
    return () => { clearTimeout(timer); clearTimeout(saying); };
  }, [rand]);

  // The last ball each side threw: its elf hops for it (a new key starts the hop again).
  const last = [0, 1].map((s) => balls.filter((b) => b.from === s).at(-1)?.id ?? 0);
  const flying = balls.at(-1);
  return (
    <div className="snow-fight" aria-hidden="true">
      {sides.map((side, s) => (
        <div key={s} className="fight-elf" style={{ left: side.x, bottom: side.y, transform: side.faces < 0 ? "scaleX(-1)" : undefined }}>
          <div key={last[s]} className={last[s] ? "fight-body hop" : "fight-body"}>
            <Pixels rows={ELF.frames[0]} paint={ELF.paint} />
          </div>
        </div>
      ))}
      {said && (
        <div key={said.id} className="fight-say">
          <Bubble x={sides[said.who].x} y={sides[said.who].y + 41} text={said.text} />
        </div>
      )}
      {flying && (() => {
        const from = sides[flying.from];
        const x0 = from.x + from.faces * HAND.ahead, y0 = from.y + HAND.up;
        const [x1, y1] = flying.to;
        const peak = y0 - Math.max(y0, y1) - flying.peak; // above the higher end (up is negative)
        const vars = { left: x0, bottom: y0, "--dx": `${x1 - x0}px`, "--peak": `${peak}px`, "--land": `${y0 - y1}px`, "--t": `${flying.ms}ms` } as CSSProperties;
        return (
          <div key={flying.id} className="fight-ball" style={vars}>
            <i />
            {flying.splat && <b className="fight-splat" />}
          </div>
        );
      })()}
    </div>
  );
}
