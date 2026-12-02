// What the casts share: the moves a part can make (each a CSS animation whose keyframes are in
// styles/visitors.css, timed as a share of the job's length, --work), the colours the drawings
// are painted in, a few drawings both casts use, and the jobs both do in their own dress (a
// present, a wipe, a sweep, a throw, a nap, a juggle, a list).

import type { Drawing, Job, Paint, Part, Visit } from "./visit.ts";
import { pick } from "./visit.ts";

// ---------- Moves ----------
// f: when it starts, as a share of the work (0 its start, 1 its end). len: how long, the same way.

const at = (f: number) => `calc(var(--work) * ${f})`;
// It's there from then on; and gone from then on.
export const pop = (f = 0) => `v-pop 1ms linear ${at(f)} both`;
export const gone = (f: number) => `v-gone 1ms linear ${at(f)} forwards`;
// It comes up from the floor a row at a time; unrolls from its top; or comes out from its near side.
export const rise = (f = 0, len = 0.2, steps = 6) => `v-rise ${at(len)} steps(${steps}, jump-none) ${at(f)} both`;
export const unroll = (f = 0, len = 0.2, steps = 6) => `v-unroll ${at(len)} steps(${steps}, jump-none) ${at(f)} both`;
export const reach = (f = 0, len = 0.2, steps = 6) => `v-reach ${at(len)} steps(${steps}, jump-none) ${at(f)} both`;
export const grow = (f = 0, len = 0.15) => `${pop(f)}, v-grow ${at(len)} steps(4, jump-none) ${at(f)} both`;
// It appears and blinks from then on; or, already there, starts to blink.
export const twinkle = (f = 0, secs = 0.8, off = 0) => `v-twinkle ${secs}s steps(1) calc(${at(f)} + ${off}s) infinite both`;
export const blink = (f = 0, secs = 0.8, off = 0) => `v-twinkle ${secs}s steps(1) calc(${at(f)} + ${off}s) infinite`;
// It floats off by --dx, --dy and fades, over and over (steam, notes, sparks).
export const drift = (f = 0, secs = 1.6, off = 0) => `v-drift ${secs}s linear calc(${at(f)} + ${off}s) infinite both`;
// It goes to --dx, --dy and stays there; or arrives from there.
export const fly = (f: number, len: number, ease = "linear") => `v-fly ${at(len)} ${ease} ${at(f)} both`;
export const fall = (f: number, len: number, ease = "ease-in") => `${pop(f)}, v-fall ${at(len)} ${ease} ${at(f)} both`;
// It opens out from its middle and fades (a firework, a flash).
export const burst = (f: number, len = 0.3) => `${pop(f)}, v-burst ${at(len)} ease-out ${at(f)} forwards`;
// It rocks about where it's held; glows and dims; or is one of two pictures shown turn about.
export const swing = (secs = 0.4, f = 0) => `v-swing ${secs}s steps(1) ${at(f)} infinite`;
export const pulse = (f = 0, secs = 1.2) => `${pop(f)}, v-pulse ${secs}s ease-in-out ${at(f)} infinite`;
export const turn = (f: number, secs: number, second = false) => second ? twinkle(f, secs) : `${pop(f)}, v-step ${secs}s steps(1) ${at(f)} infinite`;

// ---------- Colours ----------
// One paintbox for nearly every drawing: capitals, with a small letter for the same colour in
// shade. 1 to 6 are the crew's own colours, so they follow the palette and the pack.
export const INK: Paint = {
  R: "#d8382e", r: "#b32b23", G: "#2f8f4a", g: "#246f39", B: "#3b6ea8", b: "#2d5686", Y: "#ffd84a", y: "#d9a92a",
  W: "#f3f5f8", w: "#eaf4fb", L: "#b7d5ea", M: "#8fd3ea", K: "#14181f", k: "#3a2110", N: "#7a4a22", n: "#a8733a",
  O: "#f08a1c", P: "#e0409a", V: "#6b3fa0", S: "#c9ced8", s: "#8e96a6", T: "#b5713a", A: "#8a8f99",
  1: "var(--c-quartermaster)", 2: "var(--c-scout)", 3: "var(--c-scribe)", 4: "var(--c-artificer)", 5: "var(--c-warden)", 6: "var(--c-wizard)",
};
export const CREW = ["1", "2", "3", "4", "5", "6"] as const;
export const d = (...rows: string[]): Drawing => ({ rows, paint: INK });
// The same drawing with one colour changed for another.
export const dyed = (drawing: Drawing, from: string, to: string): Drawing => ({ rows: drawing.rows.map((row) => row.replaceAll(from, to)), paint: drawing.paint });
export const PX = 3; // page px to one of a drawing's

// ---------- Drawings both casts use ----------

export const SPARK = d(".Y.", "YYY", ".Y.");
export const STAR = d("..Y..", ".YYY.", "YYYYY", ".YYY.", ".Y.Y.");
export const NOTE = d("..Y", "..Y", ".YY", "YY.");
export const POST = d(...Array<string>(8).fill("N"));
export const RING = d("Y.", ".Y", ".Y", "Y.");
const Z = d("MMMM", "..M.", ".M..", "MMMM");
const CLOTH: Drawing = { rows: ["YY.", "YYY", ".Yy"], paint: INK };
const BROOM = d("....n", "...n.", "..n..", ".YYY.", "YYYYY", "YyYyY");
const SCROLL = d("nWWWWWn", ".WAAAW.", ".WWWWW.", ".WAAAW.", ".WWWWW.", ".WAAAW.", ".WWWWW.", "nWWWWWn");
const TICK = d("..G", "G.G", ".G.");
const CROSS = d("R.R", ".R.", "R.R");
// The digits, three pixels by five.
const DIGITS = [
  ["YYY", "Y.Y", "Y.Y", "Y.Y", "YYY"], [".Y.", "YY.", ".Y.", ".Y.", "YYY"], ["YYY", "..Y", "YYY", "Y..", "YYY"], ["YYY", "..Y", "YYY", "..Y", "YYY"], ["Y.Y", "Y.Y", "YYY", "..Y", "..Y"],
  ["YYY", "Y..", "YYY", "..Y", "YYY"], ["YYY", "Y..", "YYY", "Y.Y", "YYY"], ["YYY", "..Y", ".Y.", ".Y.", ".Y."], ["YYY", "Y.Y", "YYY", "Y.Y", "YYY"], ["YYY", "Y.Y", "YYY", "..Y", "YYY"],
];
export const digit = (n: number): Drawing => d(...DIGITS[n % 10]);

// ---------- Parts both casts use ----------

// Three or so sparks about a spot, coming on one after another and twinkling from then on.
export const sparks = (f: number, spots: readonly (readonly [number, number])[]): Part[] =>
  spots.map(([x, y], i) => ({ k: "spark", ...SPARK, x, y, a: [twinkle(f, 0.8, i * 0.25)] }));
// Things that float up and away, one after another, over and over.
export const floats = (k: string, drawings: readonly Drawing[], x: number, y: number, f: number, secs = 1.8, spread = 14): Part[] =>
  drawings.map((drawing, i) => ({ k, ...drawing, x: x + i * 4, y, vars: { "--dx": `${(i - (drawings.length - 1) / 2) * spread + 8}px`, "--dy": "-34px" }, a: [drift(f, secs, (i * secs) / drawings.length)] }));
export const notes = (x: number, y: number, f = 0.1): Part[] => floats("note", [NOTE, dyed(NOTE, "Y", "P"), dyed(NOTE, "Y", "M")], x, y, f);
// Something thrown: up by dy and along by dx in an arc, coming down drop px below where it left
// the hand, over secs. It stays where it lands.
export const lob = (k: string, drawing: Drawing, x: number, y: number, dx: number, dy: number, f: number, secs = 0.8, drop = 0): Part => ({
  k: "lob", x, y, w: 0, h: 0, vars: { "--dx": `${dx}px`, "--dy": `${dy}px`, "--drop": `${drop}px` }, a: [pop(f), `v-lob-x ${secs}s linear ${at(f)} both`],
  kids: [{ k, ...drawing, x: 0, y: 0, a: [`v-lob-y ${secs}s linear ${at(f)} both`] }],
});
// A box whose insides read the right way round whichever side the visitor came from (what's on
// the floor is turned round with it, which is no good for a number).
export const upright = (x: number, y: number | string, w: number, h: number, kids: readonly Part[]): Part => ({ k: "upright", x, y, w, h, kids });
// A number, a digit at a time from f on, in a box of its own.
export const number = (text: string, x: number, y: number, f: number, gap = 0.12): Part =>
  upright(x, y, text.length * 12 - 3, 15, [...text].map((ch, i) => ({ k: "digit", ...digit(Number(ch)), x: i * 12, y: 0, a: [pop(f + i * gap)] })));

// ---------- Jobs both casts do ----------
// Each takes the cast's own lines and drawings, and gives back the rest of the job.

type Lines = Pick<Job, "hello" | "done">;

// A present, in two parts so the lid can come off: a bow and a lid, and the box. wraps: the
// papers (R the paper, r the same in shade, Y the ribbon). gifts: what might be inside.
const GIFT_LID = ["..Y.Y..", "...Y...", "RRRYRRR"];
const GIFT_BOX = ["rrrYrrr", "rrrYrrr", "rrrYrrr"];
export function present(lines: Lines, wraps: readonly Paint[], gifts: readonly Drawing[]): Job {
  const wrap = (v: Visit) => pick(wraps, v.a);
  return {
    name: "present", share: 3, ms: 3400, ...lines,
    held: (v) => [{ k: "held-gift", rows: [...GIFT_LID, ...GIFT_BOX], paint: wrap(v), x: 15, y: 6, on: ["in", "hello"] }],
    // Set down, the lid comes off, what's inside comes up.
    parts: (v) => [
      { k: "gift-out", ...pick(gifts, v.b), x: 21, y: 3 },
      { k: "gift-box", rows: GIFT_BOX, paint: wrap(v), x: 18, y: 0 },
      { k: "gift-lid", rows: GIFT_LID, paint: wrap(v), x: 18, y: 9 },
      ...sparks(0.68, [[38, 28], [48, 12], [12, 30]]),
    ],
  };
}

// A patch of the screen, misted over: the cloth clears it a row at a time, then it glints.
export function wipe(lines: Lines): Job {
  return {
    name: "wipe", share: 2, ms: 3200, ...lines,
    held: () => [{ k: "held-cloth", ...CLOTH, x: 23, y: 9, on: ["in", "hello", "done", "out"] }],
    parts: () => [
      { k: "wipe-patch", x: 24, y: 8, w: 66, h: 45, kids: [{ k: "wipe-frost", x: 0, y: 0 }, { k: "wipe-glint", x: -34, y: -10, w: 10, h: 65 }] },
      { k: "wipe-cloth", ...CLOTH, x: 24, y: 8 },
      ...sparks(0.72, [[20, 30], [88, 26], [56, 8]]),
    ],
  };
}

// A broom pushed back towards the edge, and the pile that grows ahead of it.
export function sweep(lines: Lines, pile: Drawing): Job {
  return {
    name: "sweep", share: 2, travel: { speed: 55, span: 190 }, ...lines,
    held: () => [
      { k: "held-broom", ...BROOM, x: 19, y: 0, busy: swing(0.3) },
      { k: "sweep-pile", ...pile, x: 32, y: 0, on: ["work", "done"] },
    ],
  };
}

// It comes up from under the edge, throws something up and ahead (the visit's dx, dy), and that
// leaves a mark where it lands, which slides off.
export function throws(name: string, lines: Lines, ball: Drawing, mark: Drawing): Job {
  return {
    name, pops: true, ms: 2200, ...lines,
    held: () => [{ k: "held-ball", ...ball, x: 24, y: 9, on: ["hello"] }],
    parts: (v) => {
      const vars = { "--dx": `${v.dx}px`, "--dy": `${v.dy}px` };
      return [
        { k: "ball-x", x: 14, y: 18, w: 0, h: 0, vars, a: ["v-lob-x .7s linear both"], kids: [{ k: "ball-y", ...ball, x: 0, y: 0, a: ["v-throw .7s cubic-bezier(.2, .7, .4, 1) both"] }] },
        { k: "splat", ...mark, x: 5 + v.dx, y: 9 - v.dy, a: ["v-pop 1ms linear .7s both", "v-slide 2.6s ease-in .9s both"] },
      ];
    },
  };
}

// Forty winks, flat out on the floor.
export function nap(lines: Lines, pillow: Drawing): Job {
  return {
    name: "nap", ms: 4200, pose: "lie", ...lines,
    parts: () => [
      { k: "pillow", ...pillow, x: -44, y: 0, a: [pop(0.06), gone(0.9)] },
      ...[0, 1, 2].map((i): Part => upright(-34 + i * 5, 22, 12, 12, [{ k: "zed", ...Z, x: 0, y: 0, vars: { "--dx": `${6 + i * 6}px`, "--dy": "-30px" }, a: [drift(0.2, 1.8, i * 0.6), gone(0.86)] }])),
    ],
  };
}

// Three things kept in the air.
export function juggle(lines: Lines, balls: readonly [Drawing, Drawing, Drawing]): Job {
  return {
    name: "juggle", ms: 4000, pose: "still", ...lines,
    parts: () => balls.map((ball, i): Part => ({ k: "juggled", ...ball, x: -3, y: 14, a: [`v-juggle .9s linear ${-i * 0.3}s infinite`] })),
  };
}

// A list unrolled and gone down a line at a time: a tick by each, or a cross by the last.
export function list(name: string, lines: Lines, last: "tick" | "cross"): Job {
  return {
    name, ms: 3800, ...lines,
    parts: () => [
      { k: "scroll", ...SCROLL, x: 20, y: 6, a: [unroll(0, 0.3, 8)] },
      ...[0, 1, 2].map((i): Part => ({ k: "tick", ...(i === 2 && last === "cross" ? CROSS : TICK), x: 44, y: 21 - i * 6, a: [pop(0.42 + i * 0.16)] })),
    ],
  };
}

