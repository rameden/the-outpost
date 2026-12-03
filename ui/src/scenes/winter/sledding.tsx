// Sledding down a mound: an elf drags a sled up the slope, sits on it, whizzes down, is launched off
// the bottom, tumbles, and lands face first in the drift with its legs sticking out; a second elf
// judges. Twice. Only for looks: it takes no clicks (scenes/Ground.tsx shows and stops it).

import { Bubble, Visitor, Pixels, placed } from "../bits.tsx";
import { useSceneClock } from "../clock.ts";
import { ELF } from "../../visitors/elves.ts";
import { PX, type Activity, type Doing, type Stage, type ViewProps } from "../scene.ts";
import { Buried, Poof, depthAt, lerp, pick, roomFor, useCues } from "./mounds.tsx";
import { d } from "../../visitors/moves.ts";
import { useState, type CSSProperties, type ReactNode } from "react";

// The run: which way it goes down (1: right), the top of the slope (where the sled is boarded), its
// foot (where it's launched), and where it lands, and the judge stands (all x in page px).
export interface Course { dir: 1 | -1; top: number; foot: number; land: number; judge: number }

const MIN_DEPTH = 6;   // a mound at least this deep (drift pixels) at its top
const DROP = 4;        // and this much lower at its foot
const RUN = [2, 16] as const;      // columns from top to foot, at least and at most
const LAND = 66;       // px from the foot to where it lands
const JUDGE = 58;      // and on to the judge

// The best course on the stage (the tallest slope; the first of equals picked by `rand`), or null.
export function course(stage: Stage): Course | null {
  let best: (Course & { rise: number }) | null = null;
  for (let p = 0; p < stage.columns; p++) {
    const high = stage.drift[p] ?? 0;
    if (high < MIN_DEPTH) continue;
    for (const dir of [1, -1] as const) {
      let f = 0;
      for (let n = 1; n <= RUN[1]; n++) {
        const here = stage.drift[p + dir * n];
        if (here == null || here > high) break;       // not the top of it after all
        if (n >= RUN[0] && here <= high - DROP) { f = n; break; }
      }
      if (!f) continue;
      const top = (p + 0.5) * PX, foot = (p + dir * f + 0.5) * PX, land = foot + dir * LAND, judge = land + dir * JUDGE;
      if (!roomFor(stage, Math.min(top, judge), Math.max(top, judge)) || depthAt(stage, land) < 2) continue;
      const rise = high - (stage.drift[p + dir * f] ?? 0) + stage.rand() * 0.5;
      if (!best || rise > best.rise) best = { dir, top, foot, land, judge, rise };
    }
  }
  return best && { dir: best.dir, top: best.top, foot: best.foot, land: best.land, judge: best.judge };
}

// ---------- The scene, in ms ----------
// A run is these in turn; the elf starts at the foot, tows the sled to the top, and so on.
const CLIMB = 2800, BOARD = 600, RIDE = 1500, AIR = 1000, STUCK = 1800, POP = 800, BACK = 1500;
const STARTS = [0, CLIMB, CLIMB + BOARD, CLIMB + BOARD + RIDE, CLIMB + BOARD + RIDE + AIR, CLIMB + BOARD + RIDE + AIR + STUCK, CLIMB + BOARD + RIDE + AIR + STUCK + POP] as const;
const NAMES = ["climb", "board", "ride", "air", "stuck", "pop", "back"] as const;
type Phase = (typeof NAMES)[number];
const LENGTH = STARTS[6] + BACK;
const INTRO = 700;
const RUNS = 2;
export const SLEDDING_MS = INTRO + RUNS * LENGTH + 700;

// Where a time is in the run: which run, which phase, and how far through it (0 to 1).
export function where(t: number): { run: number; phase: Phase; p: number; over: boolean } {
  const u = Math.max(0, t - INTRO), run = Math.min(RUNS - 1, Math.floor(u / LENGTH)), local = u - run * LENGTH;
  const i = STARTS.findLastIndex((s) => local >= s);
  const len = (STARTS[i + 1] ?? LENGTH) - STARTS[i];
  return { run, phase: NAMES[i], p: Math.min(1, (local - STARTS[i]) / len), over: u >= RUNS * LENGTH };
}

// ---------- Drawings ----------
// The sled, facing right: a red seat on wood, on two curled runners.
const SLED = d("..........s", "..RRRRRRR.S", "..NNNNNNN.S", "SSSSSSSSSSs");
// An elf sitting, facing right: the standing elf's top half with its legs out in front.
const SITTING = [...ELF.frames[0].slice(0, 9).map((row) => row.padEnd(13, ".")), "..LLLLLLLLFF."];
// Stars for a dizzy head.
const STAR = d(".Y.", "YYY", ".Y.");

const SAYS = {
  up: ["Nearly there.", "It was shorter from the bottom.", "Just the one hill. Fine."],
  go: ["Wheee!", "Faster, faster!", "Mind the bumps!", "No brakes. Never had."],
  judge: [["Five. Landing was all face.", "Six. For the commitment."], ["Nine! The tumble!", "Ten. Ten! I cried."]],
  pop: ["I meant that.", "Again! Properly!", "I can't feel my hat."],
};

// How the ground tilts at x (degrees, clockwise when the left side's higher), in steps of 5.
function tilt(stage: Stage, x: number): number {
  const deg = (Math.atan2(stage.surface(x - 9) - stage.surface(x + 9), 18) * 180) / Math.PI;
  return Math.round(Math.max(-35, Math.min(35, deg)) / 5) * 5;
}

// The sled with or without an elf on it, at x (its runners on the ground at y), going `dir`.
function Rig({ x, y, dir, a, rider }: { x: number; y: number; dir: 1 | -1; a: number; rider: boolean }) {
  return (
    <div className="sled-rig" style={{ ...placed(x, y), transform: `rotate(${a}deg)` }}>
      <div className="sled-flip" style={{ transform: `scaleX(${dir})` }}>
        <Pixels className="sled-sled" rows={SLED.rows} paint={SLED.paint} />
        {rider && <Pixels className="sled-sitter" rows={SITTING} paint={ELF.paint} />}
      </div>
    </div>
  );
}

export function SledScene({ stage, doing, course: c, rand }: { stage: Stage; doing: Doing; course: Course; rand: () => number }) {
  const t = useSceneClock();
  useCues(t, [[INTRO + RUNS * LENGTH + 400, () => doing.done()]]);
  const [says] = useState(() => ({
    up: pick(rand, SAYS.up), go: [pick(rand, SAYS.go), pick(rand, SAYS.go)], pop: [pick(rand, SAYS.pop), pick(rand, SAYS.pop)],
    judge: SAYS.judge.map((lines) => pick(rand, lines)),
  }));
  const { run, phase, p, over } = where(t);
  const { dir, top, foot, land, judge } = c;
  const ground = (x: number) => stage.surface(x);
  const walking = Math.floor(t / 240) % 2 as 0 | 1;
  const stuck = phase === "stuck" || phase === "pop";

  // The elf, and where the sled is.
  let elf: ReactNode = null, sled: ReactNode = null, bubble: ReactNode = null;
  const stand = (x: number, faces: 1 | -1, frame: 0 | 1 = 0) => <Visitor x={x} y={ground(x)} faces={faces} frame={frame} />;
  if (phase === "back") {
    // Towing the sled back to the foot (and, after the last run, standing there).
    const x = lerp(land, foot, p), sx = x + dir * 18;
    elf = stand(x, -dir as 1 | -1, over ? 0 : walking);
    sled = <Rig x={sx} y={ground(sx)} dir={dir} a={tilt(stage, sx)} rider={false} />;
  } else if (phase === "climb" && t < INTRO) {
    elf = stand(foot, -dir as 1 | -1);
    sled = <Rig x={foot + dir * 18} y={ground(foot + dir * 18)} dir={dir} a={0} rider={false} />;
    bubble = <Bubble x={foot} y={ground(foot) + 41} text="Right. Up we go." />;
  } else if (phase === "climb") {
    const x = lerp(foot, top, p), sx = x + dir * 18;
    elf = stand(x, -dir as 1 | -1, walking);
    sled = <Rig x={sx} y={ground(sx)} dir={dir} a={tilt(stage, sx)} rider={false} />;
    if (p > 0.3 && p < 0.9) bubble = <Bubble x={x} y={ground(x) + 41} text={says.up} />;
  } else if (phase === "board" || phase === "ride") {
    const x = phase === "board" ? top : lerp(top, foot, p * p);
    sled = <Rig x={x} y={ground(x)} dir={dir} a={tilt(stage, x)} rider />;
    if (phase === "ride" && p < 0.6) bubble = <Bubble x={x} y={ground(x) + 46} text={says.go[run]} />;
  } else if (phase === "air") {
    const x = lerp(foot, land, p), y = lerp(ground(foot), ground(land), p) + 4 * 44 * p * (1 - p);
    const turn = Math.round(p * 10) / 10 * 720 * dir;
    elf = <Visitor x={x} y={y} faces={dir} frame={1} style={{ transform: `translateY(16px) rotate(${turn}deg) translateY(-16px)` }} />;
    const sx = lerp(foot, land + dir * 30, p), sy = lerp(ground(foot), ground(land + dir * 30), p) + 4 * 30 * p * (1 - p);
    sled = <div className="sled-spin" style={{ ...placed(sx, sy), transform: `rotate(${Math.round(p * 8) / 8 * 360 * dir}deg)` }}><Pixels rows={SLED.rows} paint={SLED.paint} /></div>;
  } else {
    // Head first in the drift, legs in the air (kicking), then up out of it, dizzy.
    const q = phase === "pop" ? Math.floor(p * 4) / 4 : 0;
    const lift = (1 - q) * (33 - Math.min(14, Math.max(6, depthAt(stage, land) * PX)));   // its head as deep as the snow lets
    const sx = land + dir * 30;
    elf = (
      <>
        <Buried x={land} y={ground(land)}>
          <Visitor x={0} y={lift} faces={dir} frame={Math.floor(t / 160) % 2 as 0 | 1} className={phase === "stuck" ? "sled-kick" : undefined}
            style={{ transform: `rotate(${180 + 180 * q}deg)` }} />
        </Buried>
        {phase === "stuck" && p < 0.5 && <Poof key={run} x={land} y={ground(land)} />}
        {phase === "pop" && <div className="sled-dizzy" style={{ ...placed(land, ground(land) + 36) }}><Pixels className="a" rows={STAR.rows} paint={STAR.paint} /><Pixels className="b" rows={STAR.rows} paint={STAR.paint} /></div>}
      </>
    );
    sled = <Rig x={sx} y={ground(sx)} dir={dir} a={tilt(stage, sx)} rider={false} />;
    if (phase === "stuck" && p > 0.25) bubble = <Bubble x={land} y={ground(land) + 46} text="Mmf!" />;
    if (phase === "pop" && p > 0.4) bubble = <Bubble x={land} y={ground(land) + 41} text={says.pop[run]} />;
  }

  // The judge: hops when the elf lands, and gives a mark.
  const marks = stuck && phase === "stuck" && p > 0.3 ? <Bubble x={judge} y={ground(judge) + 41} text={says.judge[run]} /> : null;
  return (
    <div className="sled-scene" style={{ "--dir": dir } as CSSProperties}>
      {sled}
      {elf}
      <Visitor x={judge} y={ground(judge)} faces={-dir as 1 | -1} hop={stuck ? run : undefined} />
      {bubble}
      {marks}
    </div>
  );
}

export const SLEDDING: Activity = {
  name: "sledding",
  ms: SLEDDING_MS,
  can: (stage) => course(stage) != null,
  View: ({ stage, doing, rand }: ViewProps) => {
    const [c] = useState(() => course(stage));
    return c ? <SledScene stage={stage} doing={doing} course={c} rand={rand} /> : null;
  },
};
