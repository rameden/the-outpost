// The balloon-animal contest, a party's counterpart to the snowman contest (winter/snowmen.tsx): three
// dwarves each twist a balloon animal, one more ambitious than the last (a dog, a giraffe, a dragon),
// a judge dwarf with a clipboard goes along them giving verdicts, and the dragon pops on the way.
// Found and run as snowmen.tsx's are (findSpot, useScript), on a stretch about 270 px across: the
// dwarves stand at the ends and beside the middle, their animals between them and the judge.

import { useState, type CSSProperties } from "react";
import { cx } from "../../utils/format.ts";
import { d } from "../../visitors/moves.ts";
import { DWARF } from "../../visitors/dwarves.ts";
import type { Paint } from "../../visitors/visit.ts";
import type { Activity, ViewProps } from "../scene.ts";
import { PX } from "../scene.ts";
import { Bubble, Visitor, Pixels } from "../bits.tsx";
import { findSpot, useScript, type Wish } from "../script.ts";

// ---------- The drawings ----------

// An animal as it's finally drawn, each part of it a letter, and the order the dwarf twists them in
// (a part may be several letters: the head and its eye). The rest of it isn't there until its turn.
interface Creature { rows: readonly string[]; paint: Paint; stages: readonly (readonly string[])[]; at: number; scale: number }

const DOG: Creature = {
  rows: ["c.......dd..", "c.aaaaaadded", "ccaaaaaa.ddd", "..b.b..b.b..", "..b.b..b.b.."],
  paint: { a: "#e0409a", b: "#35c4c9", c: "#ffd84a", d: "#7d48c4", e: "#14181f" },
  stages: [["a"], ["b"], ["d", "e"], ["c"]], at: -106, scale: 1,
};
// (Its neck's the thin part, and as twisty as it looks.)
const GIRAFFE: Creature = {
  rows: ["......hh..", ".....hhhe.", "......n...", ".....n....", "......n...", "......n...", "..aaaaaaa.", ".aaoaaoaa.", "..aaaaaaa.", "..l.l.l.l.", "..l.l.l.l."],
  paint: { a: "#ffd84a", o: "#c8641e", l: "#e8b92d", n: "#f6d65c", h: "#ffd84a", e: "#14181f" },
  stages: [["a", "o"], ["l"], ["n"], ["h", "e"]], at: -44, scale: 1,
};
// The dragon's drawn at twice the size (6 px to a pixel), to look as ambitious as it is.
const DRAGON: Creature = {
  rows: [".b..b.dd..", "bbbbbbdded", "caaaaaadff", "caaaaaaa..", ".l.l..l.l.", ".l.l..l.l."],
  paint: { a: "#5cc96b", l: "#3e9b4d", b: "#7d48c4", c: "#35c4c9", d: "#5cc96b", e: "#14181f", f: "#ff8a3d" },
  stages: [["a"], ["l"], ["b"], ["c"], ["d", "e"], ["f"]], at: 46, scale: 2,
};
const CREATURES = [DOG, GIRAFFE, DRAGON] as const;
const SCRAP = { rows: ["..b.b..", "bbbbbbb", ".d.c.d."], paint: { b: "#7d48c4", d: "#5cc96b", c: "#35c4c9" } };
const CLIP = d(".SSS.", "NNNNN", "NWWWN", "NWKWN", "NWWWN", "NWKWN", "NNNNN");

// What the animal looks like with `n` of its stages twisted.
export function made(cr: Creature, n: number): string[] {
  const shown = new Set(cr.stages.slice(0, n).flat());
  return cr.rows.map((row) => [...row].map((ch) => (shown.has(ch) ? ch : ".")).join(""));
}

// The dwarves' own colours: three builders and a judge in black.
const dress = (kit: Paint): Paint => ({ ...DWARF.paint, ...kit });
const PAINTS = [dress({}), dress({ P: "#35c4c9", C: "#e0409a", J: "#2f9d8e" }), dress({ P: "#ff8a3d", C: "#35c4c9", J: "#e0409a" }), dress({ J: "#1f2537", P: "#14181f", C: "#ffd84a" })] as const;

// ---------- The scene ----------

interface Hand { x: number; faces: -1 | 1; frame: 0 | 1; go: number; hop: number; say: string | null; twist: boolean }
interface Show {
  hands: readonly Hand[];   // the three builders, then the judge
  made: readonly number[];  // how many stages of each animal are twisted
  swell: boolean;           // the dragon's about to go
  popped: boolean;
  leaving: boolean;
}

const SPAN = 272;         // the width of the stretch it needs (px)
const WISH: Wish = { span: SPAN, minDepth: 2, maxRange: 14 }; // (confetti piles high: each of them stands on it where they are)
const MS = 26_000;
// Where each stands from the middle: the builders (the middle one and the last face back towards
// the first, so the judge's two stops, each between two animals, see all three), and the judge's.
const AT = [-122, 2, 122] as const;
const FACES = [1, -1, -1] as const;
const FIRST = -56, SECOND = 29;

const hand = (x: number, faces: -1 | 1): Hand => ({ x, faces, frame: 0, go: 0, hop: 0, say: null, twist: false });
const start = (c: number): Show => ({
  hands: [...AT.map((o, i) => hand(c + o, FACES[i])), hand(c + FIRST, -1)],
  made: [0, 0, 0], swell: false, popped: false, leaving: false,
});

function Balloons({ stage, doing }: ViewProps) {
  const [c] = useState(() => findSpot(stage, WISH, stage.rand) ?? stage.width / 2);
  const [show, set] = useState(() => start(c));

  useScript((at) => {
    const hands = (i: number, p: Partial<Hand> | ((h: Hand) => Partial<Hand>)) =>
      set((w) => ({ ...w, hands: w.hands.map((h, j) => j === i ? { ...h, ...(typeof p === "function" ? p(h) : p) } : h) }));
    const hop = (i: number) => hands(i, (h) => ({ hop: h.hop + 1 }));
    const say = (i: number, t: number, text: string, ms = 1800) => {
      at(t, () => hands(i, { say: text }));
      at(t + ms, () => set((w) => w.hands[i].say === text ? { ...w, hands: w.hands.map((h, j) => j === i ? { ...h, say: null } : h) } : w));
    };
    const walk = (i: number, t: number, x: number, ms: number) => {
      at(t, () => hands(i, (h) => ({ x, faces: x > h.x ? 1 : -1, go: ms, frame: 1 })));
      for (let k = 1; k * 260 < ms; k++) at(t + k * 260, () => hands(i, { frame: k % 2 ? 0 : 1 }));
      at(t + ms, () => hands(i, { frame: 0, go: 0 }));
    };
    const turn = (i: number, t: number, faces: -1 | 1) => at(t, () => hands(i, { faces }));
    // A dwarf twists, squeaking, and a part of the animal is there: one time for each.
    const twist = (i: number, times: readonly number[]) => times.forEach((t, n) => {
      at(t - 700, () => hands(i, { twist: true }));
      at(t, () => { hands(i, (h) => ({ twist: false, hop: h.hop + 1 })); set((w) => ({ ...w, made: w.made.map((m, j) => j === i ? n + 1 : m) })); });
    });

    say(3, 300, "Balloon animals. Go!", 2000);
    twist(0, [1100, 2300, 3500, 4700]);
    say(0, 900, "Dog. Safe choice.", 1800);
    say(0, 5000, "Sausage with legs. Dog.", 2000);
    twist(1, [1500, 3300, 5100, 6900]);
    say(1, 1400, "Giraffe. Ambitious.", 1800);
    say(1, 7200, "Giraffe. Probably.", 1800);
    twist(2, [1700, 2900, 4100, 5300, 6500, 7700]);
    say(2, 1600, "I'm doing a dragon.", 1800);
    say(2, 5000, "It's getting big.", 1600);
    say(2, 8300, "One more puff.", 1000);
    // It goes. They all jump.
    at(8300, () => set((w) => ({ ...w, swell: true })));
    at(9400, () => {
      set((w) => ({ ...w, swell: false, popped: true, made: w.made.map((m, j) => j === 2 ? 0 : m), hands: w.hands.map((h) => ({ ...h, hop: h.hop + 1 })) }));
    });
    say(2, 9700, "It was a dragon.", 1800);

    // The judge: the dog, the giraffe (from the same spot), then along to the dragon.
    say(3, 10300, "Hm. Verdicts.", 1100);
    turn(3, 10300, -1);
    say(3, 11500, "A dog. Yes. Seven.", 1600);
    say(0, 12700, "Woof.", 1000);
    turn(3, 13500, 1);
    say(3, 13700, "Is that… a giraffe?", 2000);
    say(1, 15700, "It's a giraffe.", 1500);
    say(3, 16800, "Six. The neck is doing its best.", 2200);
    walk(3, 19100, c + SECOND, 1300);
    turn(3, 20500, 1);
    say(3, 20600, "And the dragon?", 1500);
    say(2, 22200, "Gone.", 1000);
    say(3, 23200, "Ten. For the bang.", 1600);
    at(24200, () => hop(0));
    at(24300, () => hop(1));
    at(24400, () => hop(2));
    at(25000, () => set((w) => ({ ...w, leaving: true })));
    at(25700, () => doing.done());
  });

  const y = (x: number) => stage.surface(x);
  return (
    <div className={cx("bl-stage", show.leaving && "leaving")} aria-hidden="true">
      {CREATURES.map((cr, k) => show.made[k] > 0 && (
        <div key={k} className="bl-art" style={{ left: c + cr.at, bottom: y(c + cr.at + (cr.rows[0].length * PX * cr.scale) / 2) + 1, transform: `scale(${cr.scale})` }}>
          <div key={show.made[k]} className={cx("bl-made", k === 2 && show.swell && "bl-shake")}>
            <Pixels rows={made(cr, show.made[k])} paint={cr.paint} />
          </div>
        </div>
      ))}
      {show.popped && (
        <>
          <div className="bl-burst" style={{ left: c + DRAGON.at + 30, bottom: y(c + DRAGON.at + 30) + 18 }} />
          <div className="bl-art" style={{ left: c + DRAGON.at + 10, bottom: y(c + DRAGON.at + 30) + 1 }}><Pixels rows={SCRAP.rows} paint={SCRAP.paint} /></div>
        </>
      )}
      {show.hands.map((h, i) => (
        <Visitor key={i} x={h.x} y={y(h.x)} faces={h.faces} frame={h.frame} hop={h.hop || undefined} paint={PAINTS[i]}
          className={cx("bl-slide", h.twist && "bl-twist")} style={{ "--go": `${h.go}ms` } as CSSProperties}>
          {i === 3 && <div className="bl-clip"><Pixels rows={CLIP.rows} paint={CLIP.paint} /></div>}
        </Visitor>
      ))}
      {show.hands.map((h, i) => h.say && <Bubble key={`${i}${h.say}`} x={h.x} y={y(h.x) + 41} text={h.say} />)}
    </div>
  );
}

export const BALLOONS: Activity = {
  name: "balloons",
  ms: MS,
  can: (stage) => findSpot(stage, WISH) !== null,
  View: Balloons,
};
