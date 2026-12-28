// A sculpture on top of a mound: an elf packs snow into a block, chips it into shape with a chisel
// (chips flying), and shows what it's made: a reindeer, a snowflake or a bust of a grumpy camp leader.
// Then something goes wrong, and each in its own way (scenes/Ground.tsx shows and stops it).
// Only for looks: it takes no clicks.

import { useMemo, useState, type CSSProperties } from "react";
import { PX, type Activity, type Doing, type Stage, type ViewProps } from "../scene.ts";
import { Bubble, Visitor, Lob, Pixels, placed } from "../bits.tsx";
import { useSceneClock } from "../clock.ts";
import { Poof, SNOW, depthAt, pick, roomFor, useCues } from "./mounds.tsx";
import { d, SPARK } from "../../visitors/moves.ts";

// Where it stands: the middle of its plinth, and which side of it the elf works on (1: right).
export interface Site { x: number; side: 1 | -1 }

const WIDE = 15;      // columns it's drawn in
const HALF = (WIDE * PX) / 2;
const STAND = 38;     // from its middle to the elf
const MIN_DEPTH = 4;  // drift pixels deep at its middle
const FLAT = 5;       // and no more different across it than this

// The deepest flat place with room for it and an elf beside, the first of the nearly-deepest picked
// by the stage's `rand`, or null.
export function site(stage: Stage): Site | null {
  const flat = (x: number) => {
    const depths: number[] = [];
    for (let a = x - HALF; a <= x + HALF; a += PX) depths.push(depthAt(stage, a));
    return Math.max(...depths) - Math.min(...depths) <= FLAT;
  };
  const found: { x: number; depth: number; sides: (1 | -1)[] }[] = [];
  for (let x = 40; x <= stage.width - 40; x += PX) {
    const depth = depthAt(stage, x);
    if (depth < MIN_DEPTH || !flat(x)) continue;
    const sides = ([1, -1] as const).filter((s) => roomFor(stage, Math.min(x - HALF, x + s * (STAND + 16)), Math.max(x + HALF, x + s * (STAND + 16))));
    if (sides.length) found.push({ x, depth, sides });
  }
  if (!found.length) return null;
  const top = Math.max(...found.map((f) => f.depth));
  const best = found.filter((f) => f.depth >= top - 1);
  const one = best[Math.floor(stage.rand() * best.length)];
  return { x: one.x, side: one.sides[Math.floor(stage.rand() * one.sides.length)] };
}

// ---------- Drawings (WIDE columns each; W snow, L its shade) ----------
const PLINTH = ["..WWWWWWWWWWW..", "WWWWWWWWWWWWWWW", "LLLLLLLLLLLLLLL"];
const REINDEER = [
  ".W.W.......W.W.", ".W.W.......W.W.", ".WWW.......WWW.", "..WW.......WW..", "..WWWWWWWWWWW..", ".LWWWWWWWWWWWL.",
  "..WWKWWWWWKWW..", "..WWWWWWWWWWW..", "...WWWWWWWWW...", "....WWRRRWW....", ".....WWWWW.....", "......WWW......",
];
const FLAKE = [
  "......L.L......", ".......L.......", "..W....W....W..", "...W...W...W...", "....W..W..W....", ".....W.W.W.....", "......WWW......",
  ".WWWWWWLWWWWWW.", "......WWW......", ".....W.W.W.....", "....W..W..W....", "...W...W...W...", "..W....W....W..",
];
const HEAD = [
  "..LLLLLLL..", ".LLLLLLLLL.", "WWWWWWWWWWW", ".WWWWWWWWW.", ".WKKKWKKKW.", ".WWKWWWKWW.", ".WWWWLWWWW.", ".WKKKKKKKW.", ".WWKKKKKWW.", "..WWWWWWW..",
];
const SHOULDERS = ["....WWWWWWW....", ".WWWWWWWWWWWWW.", "WWWWWWWWWWWWWWW", "WWWWWLWWWWWLWWW"];
const BUST = [...HEAD.map((row) => ".." + row + ".."), ...SHOULDERS];
const RUBBLE = ["......WW.......", "...WWWWWWWW....", ".WWWLWWWWWWWW..", "WWWWWWWLWWWWWWW"];
const BIRD = d("..NNN..", ".ONKNN.", "..NRRNN", "...RRNN", "....Y.Y");
const CHISEL = d("S", "S", "N", "N");

type DesignName = "reindeer" | "snowflake" | "bust";
interface Design { name: DesignName; art: readonly string[]; reveal: string }
const DESIGNS: readonly Design[] = [
  { name: "reindeer", art: REINDEER, reveal: "Rudolph. Mind the nose." },
  { name: "snowflake", art: FLAKE, reveal: "Behold: nothing like it. Ever." },
  { name: "bust", art: BUST, reveal: "The Quartermaster. Spitting image." },
];

// The rows of a piece cut back to its shape plus `n` cells all round (a rough first cut gets finer
// as n comes down), within its own width; one solid colour.
export function blob(art: readonly string[], n: number): string[] {
  const cells: [number, number][] = [];
  art.forEach((row, y) => [...row].forEach((c, x) => { if (c !== ".") cells.push([x, y]); }));
  return art.map((row, y) => [...row].map((_, x) => (cells.some(([cx, cy]) => Math.abs(cx - x) + Math.abs(cy - y) <= n) ? "W" : ".")).join(""));
}
// A block of snow, rows high (rounded on top), WIDE across.
export const block = (rows: number): string[] => Array.from({ length: rows }, (_, y) => y === rows - 1 ? ".WWWWWWWWWWWWW." : "W".repeat(WIDE - 1) + "L");

// ---------- The scene, in ms ----------
const LOBS = [700, 1600, 2500, 3400];            // when each lob of snow is thrown
const LOB_MS = 600;
const BLOCK = [3, 6, 10, 14];                    // rows of block each makes
const CARVE = 4300, TAP = 500;
const CUT = [5, 5, 4, 4, 3, 3, 2, 1];            // a tap's cut: cells to spare round the shape
const REVEAL = CARVE + CUT.length * TAP + 100;
const FATE = REVEAL + 1500;
const FATES: Record<DesignName, number> = { reindeer: 4800, snowflake: 6000, bust: 5600 };
export const SCULPTURE_MS = 18_000;

// What the sculpture and elf say, and the chips and puffs, from `f` ms into what goes wrong.
const END = { reindeer: ["Ah... ah...", "ACHOO!", "I'll call it Rubble.", ""], snowflake: ["Tweet.", "", "Nature's critic.", ""], bust: ["", "", "He had a neck. I swear.", "Improves him, honestly."] };

export function SculptureScene({ stage, doing, site: at, rand }: { stage: Stage; doing: Doing; site: Site; rand: () => number }) {
  const t = useSceneClock();
  const [design] = useState(() => pick(rand, DESIGNS));
  const [opening] = useState(() => pick(rand, ["Today: art.", "Don't look yet.", "Hmm. Inspiration."]));
  const { x, side } = at;
  const f = t - FATE;
  const end = FATES[design.name];
  useCues(t, [[LOBS[0] + 100, () => doing.pile(x, HALF + 4, 3)], [FATE + end + 800, () => doing.done()]]);

  // The plinth stands on the highest snow under it; the elf on the snow where it stands.
  let base = 0;
  for (let a = x - HALF; a <= x + HALF; a += PX) base = Math.max(base, stage.surface(a));
  const elfX = x + side * STAND, elfY = stage.surface(elfX);
  const left = Math.round(x - HALF), art = base + PLINTH.length * PX;
  const hand: [number, number] = [elfX - side * 12, elfY + 24];

  const poured = LOBS.filter((l) => t >= l + LOB_MS).length;   // lobs landed
  const lob = LOBS.findLastIndex((l) => t >= l);
  const tap = t >= CARVE ? Math.min(CUT.length, Math.floor((t - CARVE) / TAP) + 1) : 0;
  const carving = t >= CARVE && t < REVEAL - 100;
  const revealed = t >= REVEAL;

  // What's standing there.
  const full = design.name === "bust" ? BUST : design.art;
  const cut = useMemo(() => (tap ? blob(full, CUT[tap - 1]) : null), [full, tap]);   // (worked out a tap at a time, not a step)
  let rows: string[] = [], head: string[] | null = null;
  if (!revealed) rows = cut ?? (poured ? block(BLOCK[poured - 1]) : []);
  else rows = [...design.art];
  const bustHead = design.name === "bust" && revealed;
  if (bustHead) { rows = [...SHOULDERS]; head = HEAD; }
  const crumbled = (design.name === "reindeer" && f >= 2600) || (design.name === "snowflake" && f >= 3700);
  const headOff = design.name === "bust" && f >= 1900;
  if (crumbled) rows = RUBBLE;
  const plinth = rows.length > 0 || crumbled;
  const shaking = design.name === "reindeer" && f >= 1700 && f < 2600;
  const tiltAt = design.name === "snowflake" && !crumbled ? (f >= 3300 ? 30 : f >= 2800 ? 14 : f >= 2200 ? 6 : 0) : 0;
  const topY = art + rows.length * PX;

  // The elf: packing snow, chiselling, standing back.
  const doingNow = t < CARVE ? "pack" : carving ? "tap" : "back";
  const elfHop = doingNow === "pack" && lob >= 0 ? `l${lob}` : doingNow === "tap" ? `t${tap}` : f >= 2700 && design.name === "bust" ? "fell" : revealed && f < 0 ? "ta" : undefined;
  const say = t < LOBS[0] ? opening : revealed && f < 0 ? design.reveal : f >= 2700 && f < 4300 && design.name === "bust" ? END.bust[2]
    : design.name === "bust" && f >= 4300 ? END.bust[3] : crumbled && f >= (design.name === "reindeer" ? 3200 : 4300) ? (design.name === "reindeer" ? END.reindeer[2] : END.snowflake[2]) : null;
  const hit: [number, number] = [x + side * HALF, art + 16];

  return (
    <div className="sculpt-scene">
      {plinth && <Pixels className="sculpt-piece" rows={PLINTH} paint={SNOW} style={placed(left, base)} />}
      <div className="sculpt-art" style={{ ...placed(left, art), width: WIDE * PX, transform: tiltAt ? `rotate(${-side * tiltAt}deg)` : undefined }}>
        {rows.length > 0 && <Pixels key={revealed ? "art" : crumbled ? "ruin" : "rough"} className={shaking ? "sculpt-shake" : revealed ? "sculpt-pop" : undefined} rows={rows} paint={SNOW} />}
        {design.name === "snowflake" && f >= 1300 && f < 3300 && !crumbled && <Pixels className="sculpt-perch" rows={BIRD.rows} paint={BIRD.paint} style={{ bottom: rows.length * PX - 3 }} />}
      </div>
      {head && !headOff && <Pixels className={f >= 900 ? "sculpt-piece sculpt-wobble" : "sculpt-piece"} rows={head} paint={SNOW} style={{ ...placed(left + 2 * PX, art + SHOULDERS.length * PX) }} />}
      {head && headOff && f < 2600 && <Lob key="head" from={[x, art + SHOULDERS.length * PX + 12]} to={[x + side * 30, stage.surface(x + side * 30) + 9]} ms={700} peak={22}><Pixels className="sculpt-spin" rows={head} paint={SNOW} /></Lob>}
      {head && headOff && f >= 2600 && <Pixels className="sculpt-piece sculpt-lying" rows={head} paint={SNOW} style={{ ...placed(x + side * 30 - 17, stage.surface(x + side * 30)) }} />}
      {revealed && f < 800 && [[-10, 6], [10, 10], [0, 22], [-16, 18]].map(([dx, dy], i) => <Pixels key={i} className="sculpt-spark" rows={SPARK.rows} paint={SPARK.paint} style={{ ...placed(x + dx - 4, topY + dy), animationDelay: `${i * 90}ms` }} />)}
      {revealed && f < 0 && <Poof key="reveal" x={x} y={topY} />}

      {design.name === "snowflake" && f >= 600 && f < 1300 && <Lob key="in" from={[x - side * 90, topY + 70]} to={[x, topY]} ms={700} peak={6}><Pixels rows={BIRD.rows} paint={BIRD.paint} /></Lob>}
      {design.name === "snowflake" && f >= 3300 && <Lob key="out" from={[x, topY]} to={[x - side * 120, topY + 90]} ms={800} peak={14}><Pixels rows={BIRD.rows} paint={BIRD.paint} /></Lob>}
      {crumbled && <Chips key={design.name} at={[x, art + 12]} n={9} spread={26} />}
      {design.name === "snowflake" && f >= 1300 && f < 2200 && <Bubble x={x} y={topY + 24} text={END.snowflake[0]} />}
      {design.name === "reindeer" && f >= 700 && f < 1700 && <Bubble x={x} y={topY + 6} text={END.reindeer[0]} />}
      {design.name === "reindeer" && f >= 1700 && f < 2600 && <Bubble x={x} y={topY + 6} text={END.reindeer[1]} />}

      {lob >= 0 && t < CARVE && <Lob key={lob} from={hand} to={[x + side * 8, art + BLOCK[lob] * PX]} ms={LOB_MS} peak={24} splat />}
      {carving && tap > 0 && <Chips key={tap} at={hit} n={4} spread={20} outward={side} />}
      <Visitor x={elfX} y={elfY} faces={-side as 1 | -1} hop={elfHop} frame={doingNow === "pack" ? 0 : 1}>
        {carving && <Pixels key={tap} className="sculpt-chisel" rows={CHISEL.rows} paint={CHISEL.paint} />}
      </Visitor>
      {say && <Bubble x={elfX} y={elfY + 41} text={say} />}
    </div>
  );
}

// A few chips of snow flying off from `at`: out the way `outward` says (or every way).
function Chips({ at: [x, y], n, spread, outward = 0 }: { at: [number, number]; n: number; spread: number; outward?: number }) {
  return (
    <>
      {Array.from({ length: n }, (_, i) => {
        const way = outward || (i % 2 ? 1 : -1);
        const vars = { ...placed(x, y), "--dx": `${way * (6 + ((i * 7) % spread))}px`, "--dy": `${10 + ((i * 11) % 22)}px` } as CSSProperties;
        return <i key={i} className="sculpt-chip" style={vars} />;
      })}
    </>
  );
}

export const SCULPTURE: Activity = {
  name: "sculpture",
  ms: SCULPTURE_MS,
  can: (stage) => site(stage) != null,
  View: ({ stage, doing, rand }: ViewProps) => {
    const [at] = useState(() => site(stage));
    return at ? <SculptureScene stage={stage} doing={doing} site={at} rand={rand} /> : null;
  },
};
