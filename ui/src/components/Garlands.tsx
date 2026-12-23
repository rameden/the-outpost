// What a decoration hangs under the top bar, other than the plain string of lights and the arcade's
// marquee (those are Lights in Decor.tsx): utils/garlands.ts says which each decoration offers, and
// Settings → Appearance which one is on. Each is a flat SVG strip hung from the top bar's bottom
// edge like the lights (out of the flow, so the bar keeps its height), hidden from screen readers,
// and clipped to the bar's width. It's a status bar too: while a crew member works, every so many
// pieces (STATUS, or a strip's own `every`) take their colour and blink, with a title saying who.
// The colours and the gentle motion (a sway, a twinkle, a bob) are CSS (styles/garlands.css), each
// piece on its own clock (twinkleTiming), and all of it stands still for less motion.

import { useEffect, useState, type CSSProperties, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { cClass, cx } from "../utils/format.ts";
import type { GarlandId } from "../utils/garlands.ts";

export const STATUS = 3; // every STATUS-th piece is a worker's, while anyone works
export const BULB_GAP = 34; // px from one bulb of a string to the next

// Each piece's own clock: how long its cycle runs and how far into it it starts, scattered but the
// same on every render, so no two neighbours move in step.
export function twinkleTiming(i: number): { len: number; at: number } {
  const len = 2.4 + ((i * 37) % 19) / 10;   // 2.4s to 4.2s
  const at = -(((i * 7919) % 97) / 97) * len; // anywhere in its cycle
  return { len: Math.round(len * 100) / 100, at: Math.round(at * 100) / 100 };
}
export function workingLine(names: string[]): string {
  const who = names.length < 2 ? names.join("") : `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
  return `${who} ${names.length === 1 ? "is" : "are"} working`;
}
// A number from 0 to n - 1 for the i-th piece, scattered (an integer hash, so neighbours don't step
// up or down in a row) but the same on every render.
export function scatter(i: number, n: number): number {
  let h = Math.imul(i + 1, 0x9e3779b1) >>> 0;
  h = Math.imul(h ^ (h >>> 15), 0x85ebca6b) >>> 0;
  return ((h ^ (h >>> 13)) >>> 0) % n;
}
// How far down a hanging thing hangs, scattered: from `min` to `min + spread - 1` px.
export function drop(i: number, min: number, spread: number): number { return min + scatter(i, spread); }

// The top bar, once the page has one, for a strip to hang from.
export function useTopBar(): Element | null {
  const [bar, setBar] = useState<Element | null>(null);
  useEffect(() => { setBar(document.querySelector("header.pc-top")); }, []);
  return bar;
}
// Wide enough for the widest this window can get on this screen.
const widest = () => Math.max(typeof screen === "undefined" ? 0 : screen.width, window.innerWidth, 1024);

// A strip's look: how far apart its pieces hang, how tall it is, whether a line runs along the
// bar's edge, how often a piece shows a worker (every; STATUS unless said), and a piece at x. Each
// piece's part that takes a worker's colour is .dp (filled) or .dps (stroked); --p is its colour.
type Look = { gap: number; height: number; line?: boolean; every?: number; piece: (x: number, i: number) => ReactNode };

const LEAF = "M0 0C-5 4-4.5 10 0 13C4.5 10 5 4 0 0Z";
const BAT = "M0 2c-1-2-3-3-7-2 2 1 2 2 1 3 1-1 3 0 4 1 1-1 1-2 2-2s1 1 2 2c1-1 3-2 4-1-1-1-1-2 1-3-4-1-6 0-7 2z";
const INVADER = "M2 0h1v1H2zM5 0h1v1H5zM1 1h6v1H1zM0 2h2v1H0zM3 2h2v1H3zM6 2h2v1H6zM0 3h8v1H0zM1 4h1v1H1zM3 4h2v1H3zM6 4h1v1H6zM0 5h1v1H0zM7 5h1v1H7z";
const HEART = "M1 0h2v1H1zM4 0h2v1H4zM0 1h7v2H0zM1 3h5v1H1zM2 4h3v1H2zM3 5h1v1H3z";
const star = (x: number, y: number, r: number) => Array.from({ length: 10 }, (_, k) => {
  const a = (Math.PI / 5) * k - Math.PI / 2, d = k % 2 ? r * 0.42 : r;
  return `${(x + Math.cos(a) * d).toFixed(2)},${(y + Math.sin(a) * d).toFixed(2)}`;
}).join(" ");
const thread = (x: number, to: number) => <line className="decor-thread" x1={x} y1="1" x2={x} y2={to} />;

export const LOOKS: Record<Exclude<GarlandId, "lights" | "marquee" | "garland">, Look> = {
  // Spring
  bunting: { gap: 18, height: 13, line: true, piece: (x) => <polygon className="dp" points={`${x - 6},1 ${x + 6},1 ${x},12`} /> },
  daisies: { gap: 18, height: 12, line: true, piece: (x) => <><circle className="dp" cx={x} cy="6" r="4.5" /><circle className="decor-eye" cx={x} cy="6" r="1.7" /></> },
  blossoms: { gap: 18, height: 24, piece: (x, i) => { const y = drop(i, 6, 12); return <>{thread(x, y)}<circle className="dp" cx={x} cy={y + 3} r="3.6" /><circle className="decor-eye" cx={x} cy={y + 3} r="1.2" /></>; } },
  // Autumn
  leaves: { gap: 18, height: 16, line: true, piece: (x, i) => <path className="dp" d={LEAF} transform={`translate(${x} 1) rotate(${(i % 2 ? -1 : 1) * (10 + ((i * 7) % 11))})`} /> },
  acorns: { gap: 18, height: 16, line: true, piece: (x, i) => i % 2
    ? <><line className="decor-stalk" x1={x} y1="1" x2={x} y2="3" /><ellipse className="dp" cx={x} cy="9" rx="3.4" ry="5.5" /><path className="decor-scales" d={`M${x - 3} 7h6M${x - 3.3} 10h6.6M${x - 2.5} 13h5`} /></>
    : <><line className="decor-stalk" x1={x} y1="1" x2={x} y2="4" /><ellipse className="dp" cx={x} cy="9.5" rx="3" ry="4" /><path className="decor-acorn-cap" d={`M${x - 4} 7a4 3 0 0 1 8 0z`} /></> },
  lanterns: { gap: 22, height: 15, line: true, piece: (x) => <>
    <rect className="decor-lantern-cap" x={x - 1.5} y="1" width="3" height="2" />
    <rect className="dp" x={x - 4} y="3" width="8" height="10" rx="3" />
    <path className="decor-rib" d={`M${x - 1.5} 3.5v9M${x + 1.5} 3.5v9`} />
    <rect className="decor-lantern-cap" x={x - 1.5} y="13" width="3" height="1.5" />
  </> },
  // Halloween
  pumpkins: { gap: 22, height: 12, line: true, piece: (x) => <>
    <rect className="decor-stalk-green" x={x - 0.8} y="1" width="1.6" height="2.5" />
    <ellipse className="dp" cx={x} cy="7" rx="4.6" ry="4" />
    <path className="decor-face" d={`M${x - 3} 5.1l1.2 1.6h-2.4zM${x + 3} 5.1l1.2 1.6h-2.4zM${x - 2} 8.5h4l-2 1.3z`} />
  </> },
  webs: { gap: 20, height: 22, line: true, piece: (x, i) => {
    if (i % STATUS === 1) { // a web strung under the edge, between two spiders
      const spokes = [20, 55, 90, 125, 160].map((a) => { const r = (a * Math.PI) / 180; return `M${x} 1L${(x + Math.cos(r) * 10).toFixed(1)} ${(1 + Math.sin(r) * 10).toFixed(1)}`; }).join("");
      return <path className="decor-web" d={`${spokes}M${x - 5.5} 3Q${x} 7 ${x + 5.5} 3M${x - 8.6} 4.5Q${x} 12 ${x + 8.6} 4.5`} />;
    }
    const y = drop(i, 4, 12);
    return <g className="decor-dangle" style={{ "--drop": y } as CSSProperties}>
      {thread(x, y)}
      <g className="decor-spider"><circle className="dp" cx={x} cy={y + 1.5} r="2.2" />
        <path className="decor-legs" d={`M${x - 2} ${y + 0.5}l-2.5-1.5M${x - 2} ${y + 2}h-3M${x - 2} ${y + 3}l-2.5 1.8M${x + 2} ${y + 0.5}l2.5-1.5M${x + 2} ${y + 2}h3M${x + 2} ${y + 3}l2.5 1.8`} /></g>
    </g>;
  } },
  bats: { gap: 24, height: 22, line: true, piece: (x, i) => { const y = drop(i, 5, 11); return <>{thread(x, y)}<g className="decor-flap"><path className="dp" d={BAT} transform={`translate(${x} ${y})`} /></g></>; } },
  // Winter
  icicles: { gap: 5, height: 14, line: true, every: 7, piece: (x, i) => { const len = 3 + scatter(i * 3 + 1, 9); return <>
    <polygon className="dp" points={`${x - 1.6},1 ${x + 1.6},1 ${x},${1 + len}`} />
    <line className="decor-ice-glint" x1={x - 0.4} y1="2" x2={x - 0.2} y2={1 + len * 0.6} />
  </>; } },
  // New Year
  tinsel: { gap: 6, height: 11, line: true, every: 6, piece: (x, i) => <path className="dps" d={`M${x - 3} 1L${x} ${7 + (i % 3)}L${x + 3} 1`} /> },
  stars: { gap: 20, height: 24, piece: (x, i) => { const y = drop(i, 6, 12); return <>{thread(x, y)}<polygon className="dp" points={star(x, y + 4, 4.5)} /></>; } },
  disco: { gap: 28, height: 24, piece: (x, i) => { const y = drop(i, 6, 11); return <>
    {thread(x, y)}
    <circle className="dp" cx={x} cy={y + 4} r="4.2" />
    <path className="decor-facets" d={`M${x - 4} ${y + 2.6}h8M${x - 4} ${y + 5.4}h8M${x - 1.4} ${y}v8M${x + 1.4} ${y}v8`} />
    <circle className="decor-sparkle" cx={x - 1.6} cy={y + 2.4} r="0.9" />
  </>; } },
  // Retro Arcade
  invaders: { gap: 22, height: 13, piece: (x) => <path className="dp" d={INVADER} transform={`translate(${x - 6} 3) scale(1.5)`} /> },
  hearts: { gap: 16, height: 13, piece: (x) => <path className="dp" d={HEART} transform={`translate(${x - 5.25} 3) scale(1.5)`} /> },
};
export type StripKind = keyof typeof LOOKS;
export const isStrip = (id: string | null): id is StripKind => !!id && id in LOOKS;

// One strip of `kind` along the top bar.
export function Strip({ kind, working }: { kind: StripKind; working: string[] }) {
  const bar = useTopBar();
  if (!bar) return null;
  const look = LOOKS[kind], every = look.every ?? STATUS;
  const n = Math.ceil(widest() / look.gap) + 1, w = n * look.gap;
  return createPortal(
    <div className="decor-lights decor-strip" data-kind={kind} aria-hidden="true" style={{ height: look.height }}>
      <svg width={w} height={look.height} viewBox={`0 0 ${w} ${look.height}`} focusable="false">
        {look.line && <line className="decor-line" x1="0" y1="1" x2={w} y2="1" />}
        <g className="decor-row">
          {Array.from({ length: n }, (_, i) => {
            const x = i * look.gap + look.gap / 2;
            const who = working.length && i % every === 0 ? working[(i / every) % working.length] : null;
            const tw = twinkleTiming(i);
            return (
              <g key={i} className={cx("decor-piece", `k${i % 4}`, who && "busy", who && cClass(who))}
                style={{ "--tw-len": `${tw.len}s`, "--tw-at": `${tw.at}s` } as CSSProperties}>
                {who && <title>{workingLine(working)}</title>}
                {look.piece(x, i)}
              </g>
            );
          })}
        </g>
      </svg>
    </div>,
    bar,
  );
}

// Winter's garland: an evergreen bough along the bar's edge, a sprig of holly every BULB_GAP with
// three red berries, and between each two sprigs one of the string's bulbs, in Winter's colours with
// its sparkle (styles/decorations.css). The bulbs are the status bar, as on the plain string.
export function HollyLights({ working }: { working: string[] }) {
  const bar = useTopBar();
  if (!bar) return null;
  const n = Math.ceil(widest() / BULB_GAP) + 1, w = n * BULB_GAP;
  return createPortal(
    <div className="decor-lights decor-garland" aria-hidden="true">
      <svg width={w} height="12" viewBox={`0 0 ${w} 12`} focusable="false">
        <line className="decor-bough" x1="0" y1="1" x2={w} y2="1" />
        {Array.from({ length: n - 1 }, (_, i) => {
          const x = (i + 1) * BULB_GAP; // halfway between two sprigs
          const who = working.length && i % STATUS === 0 ? working[(i / STATUS) % working.length] : null;
          const tw = twinkleTiming(i);
          return (
            <g key={`b${i}`} className={cx("decor-bulb", `b${i % 6}`, who && "busy", who && cClass(who))}
              style={{ "--tw-len": `${tw.len}s`, "--tw-at": `${tw.at}s` } as CSSProperties}>
              {who && <title>{workingLine(working)}</title>}
              <rect className="decor-cap" x={x - 1.5} y="1" width="3" height="2.5" />
              <ellipse cx={x} cy="7.2" rx="2.8" ry="3.8" />
              <circle className="decor-glint" cx={x - 0.9} cy="6" r="0.9" />
            </g>
          );
        })}
        {Array.from({ length: n }, (_, i) => {
          const x = i * BULB_GAP + BULB_GAP / 2;
          return (
            <g key={`h${i}`} className="decor-sprig">
              <path className="decor-leaf" d={`M${x} 2.5Q${x - 4} 0 ${x - 8.5} 3.5Q${x - 4} 6.5 ${x} 2.5Z`} />
              <path className="decor-leaf l2" d={`M${x} 2.5Q${x + 4} 0 ${x + 8.5} 3.5Q${x + 4} 6.5 ${x} 2.5Z`} />
              <circle className="decor-berry" cx={x - 1.4} cy="4.6" r="1.7" />
              <circle className="decor-berry" cx={x + 1.5} cy="5" r="1.7" />
              <circle className="decor-berry" cx={x} cy="3.3" r="1.5" />
            </g>
          );
        })}
      </svg>
    </div>,
    bar,
  );
}
