// Cross-country skiing: two elves ski in from one edge of the window and out the other, one behind
// the other, kicking and gliding over the top of the drift, poles going, and having a nice chat on
// the way. (components/scenes/Ground.tsx shows and stops it.) Only for looks: it takes no clicks.

import { useState, type CSSProperties } from "react";
import { d } from "../../visitors/moves.ts";
import { ELF } from "../../visitors/elves.ts";
import { PX, type Activity, type Stage, type ViewProps } from "../scene.ts";
import { Bubble, Visitor, Pixels } from "../bits.tsx";
import { useSceneClock } from "../clock.ts";
import { lerp, pick, useCues } from "./mounds.tsx";

const GAP = 46;            // from the leader to the one behind (px)
const OFF = 34;            // how far past each edge they start and finish
const SHORTEST = 19_000;   // a crossing never quicker than this, so the chat has its time
const LONGEST = 30_000;    // nor slower than this, on a very wide window
export const SKIING_MS = LONGEST + 1000;
const STRIDE = 900;        // one kick and glide
const CHAT_FROM = 1600;    // the first line, once they're well in
const LINE = 2700;         // one line to the next
const SAID = 2300;         // how long each stays up
const DEEP = 2;            // snow at least this deep (drift pixels)...
const COVERED = 0.7;       // ...under this much of the window

// Skis, the tip turned up at the front; a pole, its basket at the foot.
const SKI = d("...............R", "RRRRRRRRRRRRRRR.");
const POLE = d("s", "S", "S", "S", "S", "S", "s", "K");
// The one behind in a blue tunic and green skis, so the two are told apart.
const LOOKS = [
  { elf: ELF.paint, ski: SKI.paint },
  { elf: { ...ELF.paint, G: "#3b6ea8", T: "#2d6a8f" }, ski: { ...SKI.paint, R: "#2f8f4a" } },
] as const;

// What they talk about, the leader first, taking turns.
const CHATS: readonly (readonly string[])[] = [
  ["Lovely day for it.", "Isn't it just.", "Finished your wrapping?", "Mostly.", "How mostly?", "Hardly."],
  ["Heard they fixed that test.", "The flaky test?", "That's the one.", "Flaked on the way out, I bet.", "Twice. Then passed.", "Classic."],
  ["How's the knee?", "Better on skis than off.", "Same with most things.", "Ha. True enough.", "Race you to the castle?", "Not a chance."],
  ["You know what I love?", "Cocoa?", "Cocoa.", "Same.", "Should've brought some.", "I did. It's frozen."],
  ["Snow's good today.", "Crunchy on top.", "Soft underneath.", "Like a mince pie.", "Everything's like a mince pie to you.", "It's the season."],
];

// Whether there's snow enough the whole way across.
export function snowy(stage: Stage): boolean {
  const deep = stage.drift.filter((n) => n >= DEEP).length;
  return stage.columns > 0 && deep / stage.columns >= COVERED;
}

// How the crossing goes: which way, from where to where, and how long it takes.
export function course(width: number, rand: () => number) {
  const way: 1 | -1 = rand() < 0.5 ? 1 : -1;
  const from = way > 0 ? -OFF : width + OFF, to = way > 0 ? width + OFF + GAP : -OFF - GAP;
  const ms = Math.min(LONGEST, Math.max(SHORTEST, Math.abs(to - from) / 0.07));   // about 70 px a second
  return { way, from, to, ms };
}

// How the ground tilts under x, in degrees: taken over the skis' length, so one step in the drift
// doesn't tip them, in steps of 5 and no steeper than 15.
function tilt(stage: Stage, x: number): number {
  const rise = stage.surface(x + PX * 6) - stage.surface(x - PX * 6);
  const deg = -Math.atan2(rise, PX * 12) * 180 / Math.PI;
  return Math.max(-15, Math.min(15, Math.round(deg / 5) * 5));
}

function Skier({ stage, x, faces, t, who }: { stage: Stage; x: number; faces: 1 | -1; t: number; who: 0 | 1 }) {
  const kick = (t + who * STRIDE / 2) % STRIDE < STRIDE / 2;     // the one behind is half a stride out of step
  const pole = { "--pole": kick ? "28deg" : "-34deg" } as CSSProperties;
  const lean = tilt(stage, x);
  return (
    <Visitor x={x} y={stage.surface(x)} faces={faces} frame={kick ? 1 : 0} paint={LOOKS[who].elf} className="ski-elf"
      style={lean ? { transform: `rotate(${lean}deg)` } : undefined}>
      <span className="ski-skis"><Pixels rows={SKI.rows} paint={LOOKS[who].ski} /></span>
      {[-1, 1].map((s) => <span key={s} className={s < 0 ? "ski-pole far" : "ski-pole"} style={{ left: s * 12, ...pole }}><Pixels rows={POLE.rows} paint={POLE.paint} /></span>)}
    </Visitor>
  );
}

function Skiing({ stage, doing, rand }: ViewProps) {
  const t = useSceneClock();
  const [run] = useState(() => ({ ...course(stage.width, rand), chat: pick(rand, CHATS) }));
  const { way, from, to, ms, chat } = run;
  useCues(t, [[ms, () => doing.done()]]);

  const lead = lerp(from, to, Math.min(1, t / ms)), xs = [lead, lead - way * GAP] as const;
  // The line being said now, if any, and only while whoever says it is in the window.
  const n = Math.floor((t - CHAT_FROM) / LINE), saying = n >= 0 && n < chat.length && t - CHAT_FROM - n * LINE < SAID ? n : -1;
  const by = saying >= 0 ? xs[saying % 2] : 0;
  const seen = by > 20 && by < stage.width - 20;
  return (
    <div className="ski-scene">
      {xs.map((x, i) => <Skier key={i} stage={stage} x={x} faces={way} t={t} who={i as 0 | 1} />)}
      {saying >= 0 && seen && <Bubble key={saying} x={by} y={stage.surface(by) + 41} text={chat[saying]} />}
    </div>
  );
}

export const SKIING: Activity = {
  name: "skiing",
  ms: SKIING_MS,
  can: snowy,
  View: Skiing,
};
