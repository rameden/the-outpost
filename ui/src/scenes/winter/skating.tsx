// Skating on a frozen pond: a dip is dug in a low, flat stretch of the drift and ice forms over it.
// One elf skates across and back, spins, and falls and slides on its back; the other watches with a
// hot drink, then has a go itself, slips, loses the drink and slides into the first. The ice cracks
// and breaks in a splash, and they paddle out to the banks. (Found and run as snowmen.tsx's are.)

import { useRef, useState, type CSSProperties } from "react";
import { cx } from "../../utils/format.ts";
import { d } from "../../visitors/moves.ts";
import type { Drawing } from "../../visitors/visit.ts";
import { PX, type Activity, type ViewProps } from "../scene.ts";
import { Bubble, Visitor, Lob, Pixels } from "../bits.tsx";
import { ELF } from "../../visitors/elves.ts";
import { findSpot, useScript, type Wish } from "../script.ts";

const POND = 240;         // the ice's width (px)
const REACH = 150;        // how far out from its middle the drift is dug level
const BANK = 132;         // from its middle to where an elf stands on the bank
const WISH: Wish = { span: 320, minDepth: 1, maxRange: 8, lowest: true };
const UP = 3;             // how far the ice's top is over the snow beside it
const SLIDE = 80;         // how far a fall slides on (px)
const MS = 22_000;

// The ice: a lens two rows deep, the lower row darker. The water under it once it's gone.
const wide = POND / PX;
const lens = (light: string, dark: string) => [`...${light.repeat(wide - 6)}...`, dark.repeat(wide)];
const ICE = { rows: lens("I", "i"), paint: { I: "#d7f0fb", i: "#a9d6ee" } };
const WATER = { rows: lens("W", "w"), paint: { W: "#5aaee0", w: "#3f8fc4" } };
const GLINT = d(".W.", "WWW", ".W.");
const CRACK = { rows: ["..c", ".c.", "c..", ".cc", "..c"], paint: { c: "#4f8db8" } };
const FLOE = { rows: ["IIIIII", ".iiii."], paint: ICE.paint };
const MUG = d("WWWW.", "RRRRR", "RRRR.");
const STEAM = d("W.", ".W", "W.");
const PAINTS = [ELF.paint, { ...ELF.paint, G: "#3b6ea8", T: "#2d6a8f" }] as const;

type Mode = "stand" | "glide" | "wobble" | "fall";
interface Skater {
  x: number; faces: -1 | 1; frame: 0 | 1; go: number; hop: number; say: string | null;
  mode: Mode; n: number;   // n: how many glides so far (to start each stroke again)
  sunk: boolean;           // in the water to its waist
}
interface Show {
  ice: "none" | "whole" | "cracked" | "broken";
  skaters: readonly [Skater, Skater];
  holding: boolean;        // the second elf still has its drink
  mug: { id: number; from: [number, number]; to: [number, number] } | null;
  leaving: boolean;
}

const skater = (x: number, faces: -1 | 1): Skater => ({ x, faces, frame: 0, go: 0, hop: 0, say: null, mode: "stand", n: 0, sunk: false });
const start = (c: number): Show => ({
  ice: "none", skaters: [skater(c - BANK, 1), skater(c + BANK, -1)], holding: true, mug: null, leaving: false,
});

// How deep the shallowest column is within reach of x, in drift pixels (where the dip is dug to).
const lowest = (drift: readonly number[], x: number) => {
  const from = Math.max(0, Math.floor((x - REACH) / PX)), to = Math.min(drift.length - 1, Math.ceil((x + REACH) / PX));
  return Math.floor(Math.min(...drift.slice(from, to + 1), Infinity));
};

function Skating({ stage, doing, rand }: ViewProps) {
  const [c] = useState(() => findSpot(stage, WISH, rand) ?? stage.width / 2);
  const [show, set] = useState(() => start(c));
  const now = useRef(stage);
  now.current = stage;

  useScript((at) => {
    const skaters = (i: 0 | 1, p: Partial<Skater> | ((s: Skater) => Partial<Skater>)) =>
      set((w) => ({ ...w, skaters: w.skaters.map((s, j) => j === i ? { ...s, ...(typeof p === "function" ? p(s) : p) } : s) as unknown as Show["skaters"] }));
    const hop = (i: 0 | 1) => skaters(i, (s) => ({ hop: s.hop + 1 }));
    const say = (i: 0 | 1, t: number, text: string, ms = 1700) => {
      at(t, () => skaters(i, { say: text }));
      at(t + ms, () => set((w) => w.skaters[i].say === text ? { ...w, skaters: w.skaters.map((s, j) => j === i ? { ...s, say: null } : s) as unknown as Show["skaters"] } : w));
    };
    // Skating along to x in ms: leaning into it, legs going.
    const glide = (i: 0 | 1, t: number, x: number, ms: number) => {
      at(t, () => skaters(i, (s) => ({ x, faces: x > s.x ? 1 : -1, go: ms, frame: 1, mode: "glide", n: s.n + 1 })));
      for (let k = 1; k * 400 < ms; k++) at(t + k * 400, () => skaters(i, { frame: k % 2 ? 0 : 1 }));
      at(t + ms, () => skaters(i, { frame: 0, go: 0, mode: "stand" }));
    };
    // Walking (not skating) to x: with arms out, on the ice.
    const wobble = (i: 0 | 1, t: number, x: number, ms: number) => {
      at(t, () => skaters(i, (s) => ({ x, faces: x > s.x ? 1 : -1, go: ms, frame: 1, mode: "wobble" })));
      for (let k = 1; k * 300 < ms; k++) at(t + k * 300, () => skaters(i, { frame: k % 2 ? 0 : 1 }));
      at(t + ms, () => skaters(i, { frame: 0, go: 0, mode: "stand" }));
    };
    // Facing one way then the other quickly, hopping up: a spin.
    const spin = (i: 0 | 1, t: number, ms: number) => {
      at(t, () => hop(i));
      for (let k = 0; k * 100 < ms; k++) at(t + k * 100, () => skaters(i, (s) => ({ faces: s.faces === 1 ? -1 : 1 })));
      at(t + ms, () => skaters(i, { faces: 1 }));
    };
    // Over on its back, sliding on; then up again where it stopped.
    const fall = (i: 0 | 1, t: number, ms: number) => {
      at(t, () => skaters(i, { mode: "fall", go: ms }));
      at(t + ms + 500, () => skaters(i, (s) => ({ mode: "stand", x: s.x + s.faces * SLIDE, go: 0, hop: s.hop + 1 })));
    };

    // The dip's dug level and the ice forms.
    at(100, () => {
      doing.dig(c, REACH, Math.max(1, lowest(now.current.drift, c)));
      set((w) => ({ ...w, ice: "whole" }));
    });
    // The first skates in and goes across and back.
    glide(0, 1100, c - 70, 1200);
    say(0, 2400, "Watch this!");
    glide(0, 2800, c + 60, 1800);
    glide(0, 4800, c - 60, 2000);
    // A spin, and a fall.
    spin(0, 7000, 1200);
    say(0, 7000, "Triple axel!", 1500);
    say(1, 8300, "Ten out of ten!", 1500);
    glide(0, 8600, c - 40, 800);
    fall(0, 9500, 1500);
    say(0, 11500, "Meant to do that.", 1500);
    // The second puts its drink down, goes out, and slips.
    say(1, 10600, "My turn. Hold my cocoa.", 1700);
    wobble(1, 12200, c + 110, 1100);
    at(13500, () => skaters(1, { faces: -1 }));
    at(13500, () => set((w) => ({
      ...w, holding: false,
      mug: { id: 1, from: [w.skaters[1].x - 10, now.current.surface(w.skaters[1].x) + UP + 22], to: [c - 20, now.current.surface(c) + UP + 3] },
    })));
    fall(1, 13500, 1000);
    // It slides into the first, who's thrown over.
    at(14200, () => skaters(0, { faces: -1 }));
    fall(0, 14300, 900);
    say(0, 15600, "Ow.", 1000);
    say(1, 15900, "Ow. Twice.", 1000);
    // Cracks, and a splash.
    at(16700, () => set((w) => ({ ...w, ice: "cracked" })));
    say(0, 16800, "Was that you?", 1100);
    at(17900, () => set((w) => ({ ...w, ice: "broken", skaters: w.skaters.map((s) => ({ ...s, mode: "stand", go: 0, sunk: true })) as unknown as Show["skaters"] })));
    say(1, 18000, "COLD!", 1000);
    // They paddle out to the banks, and climb out shivering.
    at(18300, () => set((w) => ({ ...w, skaters: w.skaters.map((s, i) => ({ ...s, x: c + (i ? BANK : -BANK), faces: i ? 1 : -1, go: 1000 })) as unknown as Show["skaters"] })));
    at(19350, () => set((w) => ({ ...w, skaters: w.skaters.map((s) => ({ ...s, sunk: false, go: 0, faces: s.x < c ? 1 : -1, hop: s.hop + 1 })) as unknown as Show["skaters"] })));
    say(0, 19500, "Brrr!", 1200);
    at(20400, () => { doing.pile(c, REACH, 2); set((w) => ({ ...w, leaving: true })); });
    at(21200, () => doing.done());
  });

  const top = stage.surface(c) + UP;    // the ice's top, where the skaters' feet are
  const left = c - POND / 2;
  const yOf = (s: Skater) => s.sunk ? top - UP - 14 : Math.abs(s.x - c) < POND / 2 - 6 ? top : stage.surface(s.x);
  const lying = (s: Skater) => s.mode === "fall";
  const water = show.ice === "broken";
  return (
    <div className={cx("sk-stage", show.leaving && "leaving")} aria-hidden="true">
      {show.ice !== "none" && !water && (
        <div className="sk-art sk-ice" style={{ left, bottom: top - UP - 3 }}>
          <Pixels rows={ICE.rows} paint={ICE.paint} />
          <Art art={GLINT} x={POND * 0.25} y={4} className="sk-glint" />
          <Art art={GLINT} x={POND * 0.7} y={3} className="sk-glint late" />
        </div>
      )}
      {show.ice === "cracked" && [-46, 6, 52].map((off, k) => <Art key={off} art={CRACK} x={c + off} y={top - UP - 3 + (k === 1 ? 0 : 1)} className="sm-pop" />)}
      {water && (
        <>
          <div className="sk-art sk-water" style={{ left, bottom: top - UP - 3 }}><Pixels rows={WATER.rows} paint={WATER.paint} /></div>
          {[-70, 10, 62].map((off, k) => <Art key={off} art={FLOE} x={c + off} y={top - UP + 2} className="sk-floe" style={{ animationDelay: `${k * 0.3}s` }} />)}
          <div className="sk-splash" style={{ left: c - 3, bottom: top }} />
        </>
      )}
      {show.skaters.map((s, i) => {
        const dir = s.faces;
        const vars = { "--go": `${s.go}ms`, "--lean": `${dir * 7}deg`, "--tip": `${dir * -90}deg`, "--slide": `${dir * SLIDE}px` } as CSSProperties;
        return (
          <Visitor key={i} x={s.x} y={yOf(s)} faces={s.faces} frame={s.frame} hop={s.hop || undefined}
            className={cx("sk-elf", s.mode === "glide" && (s.n % 2 ? "glide-a" : "glide-b"), s.mode === "wobble" && "wobble", lying(s) && "fall")}
            style={vars} paint={PAINTS[i]}>
            {i === 1 && show.holding && (
              <>
                <div className="sk-mug"><Pixels rows={MUG.rows} paint={MUG.paint} /></div>
                <div className="sk-steam"><Pixels rows={STEAM.rows} paint={STEAM.paint} /></div>
              </>
            )}
          </Visitor>
        );
      })}
      {water && <div className="sk-front" style={{ left, bottom: top - UP - 18, width: POND, height: 20 }} />}
      {show.mug && <Lob key={show.mug.id} from={show.mug.from} to={show.mug.to} ms={900} peak={50}><Pixels rows={MUG.rows} paint={MUG.paint} /></Lob>}
      {show.skaters.map((s, i) => s.say && (
        <Bubble key={`${i}${s.say}`} x={s.x + (lying(s) ? s.faces * SLIDE : 0)} y={yOf(s) + (lying(s) ? 22 : 41)} text={s.say} />
      ))}
    </div>
  );
}

// A drawing placed with its left edge at x and its bottom at y (px), or at y up from the ice's own box.
function Art({ art, x, y, className, style }: { art: Drawing; x: number; y: number; className?: string; style?: CSSProperties }) {
  return <div className={cx("sk-art", className)} style={{ left: x, bottom: y, ...style }}><Pixels rows={art.rows} paint={art.paint} /></div>;
}

export const SKATING: Activity = {
  name: "skating",
  ms: MS,
  can: (stage) => findSpot(stage, WISH) !== null,
  View: Skating,
};
