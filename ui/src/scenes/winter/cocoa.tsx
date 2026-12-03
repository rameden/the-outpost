// A cocoa break on the castle, once it's finished: four elves sit along the battlements with mugs,
// steam curling up. They clink, sip, one burns its tongue, one spills its cocoa down the wall, a
// marshmallow's tossed over, and they toast the castle. About fifteen seconds, run by a clock of
// half-second beats. Only for looks: it takes no clicks (styles/snow-siege.css has its looks).
import { useEffect, useRef, useState } from "react";
import { d } from "../../visitors/moves.ts";
import { cx } from "../../utils/format.ts";
import { Bubble, Visitor, Lob, Pixels } from "../bits.tsx";
import type { Activity, BuildAt, Stage, ViewProps } from "../scene.ts";

const BEAT_MS = 500;
const END = 29; // the beat it's done on

const MUG = d("kkkk.", "RRRRR", "RRRR.", "rrrr.");

// Where they sit along the battlements, as a share of the castle's width: two pairs, each facing
// the other. Faces: 1 looks right.
const PAIRS = [{ at: 0.3, apart: [-1, 1] }, { at: 0.7, apart: [-1, 1] }] as const;

// What each says, and on which beat (len: how many beats it stays up).
const SAYS: readonly { t: number; who: number; text: string; len: number }[] = [
  { t: 1, who: 0, text: "Finally, a break.", len: 3 },
  { t: 4, who: 1, text: "Cheers!", len: 2 },
  { t: 7, who: 2, text: "Is it hot?", len: 2 },
  { t: 10, who: 2, text: "OW! My tongue!", len: 3 },
  { t: 13, who: 1, text: "Told you. Blow first.", len: 3 },
  { t: 15, who: 3, text: "My cocoa!", len: 3 },
  { t: 18, who: 2, text: "Marshmallow?", len: 2 },
  { t: 20, who: 3, text: "Best day ever.", len: 3 },
  { t: 23, who: 0, text: "There's snow in mine.", len: 3 },
  { t: 26, who: 1, text: "To the castle!", len: 3 },
];
// When each hops (it clinks, it burns, it spills, it catches).
const HOPS: readonly (readonly number[])[] = [[4, 26], [4, 26], [10, 18, 26], [15, 20, 26]];
const CLINKS = [4, 26];

interface Spot { x: number; y: number; faces: -1 | 1 }

// Where the four sit, on the castle as it is now.
function spots(c: BuildAt): Spot[] {
  const w = c.right - c.left, gap = Math.max(32, w * 0.16);
  return PAIRS.flatMap((pair) => {
    const mid = c.left + w * pair.at;
    return pair.apart.map((s): Spot => {
      const x = mid + s * gap / 2;
      return { x, y: c.roof(x), faces: (-s) as -1 | 1 };
    });
  });
}

const last = (list: readonly number[], t: number) => list.filter((n) => n <= t).at(-1);

export function Cocoa({ stage, doing }: ViewProps) {
  const [beat, setBeat] = useState(0);
  const live = useRef({ doing });
  live.current = { doing };
  useEffect(() => {
    let t = 0;
    const id = setInterval(() => {
      t += 1;
      setBeat(t);
      if (t >= END) { clearInterval(id); live.current.doing.done(); }
    }, BEAT_MS);
    return () => clearInterval(id);
  }, []);
  // The castle gone from under them (dug or melted): nothing to sit on.
  const c = stage.build;
  useEffect(() => { if (!c) live.current.doing.done(); }, [c]);
  if (!c) return null;

  const sat = spots(c);
  const raised = (beat >= 4 && beat < 6) || (beat >= 26 && beat < 29);
  const sipping = (i: number) => (i === 2 && beat >= 8 && beat < 10) || (i === 0 && beat >= 12 && beat < 14) || (i === 1 && beat >= 21 && beat < 23);
  const spilled = beat >= 15, mallowed = beat >= 20;
  const mid = (a: Spot, b: Spot) => ({ x: (a.x + b.x) / 2, y: Math.max(a.y, b.y) + 24 });
  return (
    <>
      {sat.map((s, i) => {
        const empty = i === 3 && spilled;
        return (
          <Visitor key={i} x={s.x} y={s.y} faces={s.faces} hop={last(HOPS[i], beat)} className={cx("siege-guy", i === 2 && beat >= 10 && beat < 13 && "cocoa-hot")}>
            <div className={cx("cocoa-mug", (raised || (i === 2 && beat === 18)) && "up", sipping(i) && "sip")}>
              <Pixels {...MUG} />
              {i === 3 && mallowed && <i className="cocoa-mallow" />}
            </div>
            {!empty && <div className="cocoa-steam"><i /><i /><i /></div>}
          </Visitor>
        );
      })}
      {CLINKS.filter((t) => beat >= t && beat < t + 2).flatMap((t) => (t === 4 ? [mid(sat[0], sat[1])] : [mid(sat[0], sat[1]), mid(sat[2], sat[3])]).map((m, k) => (
        <i key={`${t}-${k}`} className="cocoa-clink" style={{ left: m.x, bottom: m.y }} />
      )))}
      {beat >= 15 && beat < 18 && (
        <Lob key="spill" from={[sat[3].x + sat[3].faces * 9, sat[3].y + 12]} to={[sat[3].x + sat[3].faces * 16, stage.surface(sat[3].x)]} ms={1200} peak={0}>
          <i className="cocoa-drop" />
        </Lob>
      )}
      {beat >= 18 && beat < 21 && (
        <Lob key="mallow" from={[sat[2].x + 9, sat[2].y + 24]} to={[sat[3].x + sat[3].faces * 9, sat[3].y + 24]} ms={800} peak={22}>
          <i className="cocoa-mallow-flying" />
        </Lob>
      )}
      {SAYS.filter((s) => beat >= s.t && beat < s.t + s.len).map((s) => (
        <Bubble key={s.t} x={sat[s.who].x} y={sat[s.who].y + 41} text={s.text} />
      ))}
    </>
  );
}

export const COCOA: Activity = {
  name: "cocoa",
  ms: 15_000,
  onBuild: true, // (in the while the castle stands before the siege)
  can: (stage: Stage) => !!stage.build?.done,
  View: Cocoa,
};
