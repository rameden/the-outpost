// A decoration's hidden find on the page (what it is and the count of catches are in finds.ts):
// about once a minute one odd piece comes down with the falling, bigger than the rest and a
// little slower, and it's the only piece you can click. It's a button, so Tab reaches it too, and
// it holds still while the pointer is on it or it has the focus. Catch it and a small "1 of 3"
// floats up where it was; the third brings the decoration's rare visitor (visitors/rares.ts), or in
// Winter sends Santa's sleigh over (visitors/Sleigh.tsx).
//
// Decor.tsx puts this on the page only where it draws the falling: never for anyone who has asked
// for less motion. How it moves is CSS (styles/finds.css).

import { useEffect, useState, type CSSProperties } from "react";
import { cx } from "../utils/format.ts";
import type { Effect } from "../utils/seasons.ts";
import { RARES } from "../visitors/rares.ts";
import { Sleigh } from "../visitors/Sleigh.tsx";
import { SLEIGH } from "../visitors/sleigh.ts";
import { Visitors } from "../visitors/Visitors.tsx";
import { EVERY_MS, FINDS, FIRST_MS, TO_CATCH, between, catchOne, crossing } from "./finds.ts";

const RETRY_MS = [10_000, 20_000] as const; // nobody was looking: it tries again
const NOTE_MS = 1600;                       // how long the "1 of 3" stays
const GRACE_MS = 60_000;                    // the longest it stays past its crossing

interface Piece { n: number; at: number; ms: number; from: -1 | 1 }
interface Note { n: number; x: number; y: number; text: string }

export function Finds({ season, effect, rand = Math.random }: { season: string; effect: Effect; rand?: () => number }) {
  const find = FINDS[effect];
  const rare = RARES[season], sleigh = season === "winter";
  const reward = sleigh ? SLEIGH : rare?.event;
  const [piece, setPiece] = useState<Piece | null>(null);
  const [note, setNote] = useState<Note | null>(null);
  const [heard, setHeard] = useState("");
  const [first, setFirst] = useState(true);

  // The next one, a while after the last went (caught or not).
  useEffect(() => {
    if (piece) return;
    let timer: ReturnType<typeof setTimeout>;
    const wait = (range: readonly [number, number]) => {
      timer = setTimeout(() => {
        // Not to an empty room, and not into the middle of a dogfight.
        if (document.hidden || document.querySelector(".barnstorm:not(.paused)")) return wait(RETRY_MS);
        setFirst(false);
        setPiece((was) => ({ n: (was?.n ?? 0) + 1, at: between([0.1, 0.9], rand()), ms: crossing(find, window.innerWidth, window.innerHeight), from: rand() < 0.5 ? -1 : 1 }));
      }, between(range, rand()));
    };
    wait(first ? FIRST_MS : EVERY_MS);
    return () => clearTimeout(timer);
  }, [piece, first, find, rand]);

  // It's gone once it's crossed the window (its animation's end); and, whatever happens to that, a
  // while after (held still under the pointer meanwhile, perhaps).
  useEffect(() => {
    if (!piece) return;
    const timer = setTimeout(() => setPiece(null), piece.ms + GRACE_MS);
    return () => clearTimeout(timer);
  }, [piece]);

  useEffect(() => {
    if (!note) return;
    const timer = setTimeout(() => setNote(null), NOTE_MS);
    return () => clearTimeout(timer);
  }, [note]);

  const caught = (el: HTMLElement) => {
    const box = el.getBoundingClientRect();
    const { count, rare: comes } = catchOne(season);
    setPiece(null);
    setNote({ n: Date.now(), x: box.left + box.width / 2, y: box.top, text: `${count} of ${TO_CATCH}` });
    setHeard(comes && reward ? `Caught ${find.name}: that's ${TO_CATCH}. ${sleigh ? "Here comes Santa's sleigh." : "Someone rare is coming."}` : `Caught ${find.name}: ${count} of ${TO_CATCH}.`);
    if (comes && reward) window.dispatchEvent(new CustomEvent(reward));
  };

  const style = { "--at": piece?.at, "--ms": `${piece?.ms}ms` } as CSSProperties;
  return (
    <>
      {piece && (
        <button
          key={piece.n}
          type="button"
          className={cx("find", find.across ? (piece.from < 0 ? "across from-left" : "across from-right") : "falling")}
          data-effect={effect}
          aria-label={`Catch ${find.name}`}
          style={style}
          onClick={(e) => caught(e.currentTarget)}
          onAnimationEnd={(e) => { if (e.target === e.currentTarget) setPiece(null); }}
        >
          <span className="find-art" aria-hidden="true"><Art effect={effect} /></span>
        </button>
      )}
      {note && <div key={note.n} className="find-note" aria-hidden="true" style={{ left: note.x, top: note.y }}>{note.text}</div>}
      <div className="sr-only" aria-live="polite">{heard}</div>
      {sleigh ? <Sleigh /> : rare && <Visitors cast={rare} called />}
    </>
  );
}

// ---------- The pieces ----------
// Each drawn on a 32 × 32 grid, with a darker edge so it shows on a light page and a dark one.

// Half a bat, nose round to tail, mirrored for the other wing (the same shape as Decor.tsx's bats).
const HALF_BAT: [number, number][] = [[0, -0.24], [0.1, -0.48], [0.18, -0.24], [0.42, -0.32], [1, -0.42], [0.86, -0.02], [0.68, -0.14], [0.52, 0.14], [0.34, -0.04], [0.16, 0.26], [0, 0.4]];
const BAT_PATH = (() => {
  const at = ([x, y]: [number, number]) => `${(16 + x * 15).toFixed(1)} ${(16 + y * 15).toFixed(1)}`;
  const back = HALF_BAT.slice(1, -1).reverse().map(([x, y]): [number, number] => [-x, y]);
  return `M${[...HALF_BAT, ...back].map(at).join(" L")} Z`;
})();
const ARM = "M16 16 V3 M16 8 L12 5 M16 8 L20 5 M16 12 L13 10 M16 12 L19 10";
// The coin, a pixel at a time: Y gold, y its shade, W a shine.
const COIN = ["...YYYY...", "..YyyyyY..", ".YyWYYYyY.", "YyWYYYYYyY", "YyYYyYYYyY", "YyYYyYYYyY", "YyYYYYYYyY", ".YyYYYYyY.", "..YyyyyY..", "...YYYY..."];
const COIN_PAINT: Record<string, string> = { Y: "#ffd84a", y: "#b8861b", W: "#fff6c8" };

function Art({ effect }: { effect: Effect }) {
  if (effect === "snow") {
    return (
      <svg viewBox="0 0 32 32" width="32" height="32" focusable="false">
        {[0, 60, 120, 180, 240, 300].map((r) => <path key={r} d={ARM} transform={`rotate(${r} 16 16)`} stroke="#4f8fcf" strokeWidth="4" strokeLinecap="round" fill="none" />)}
        {[0, 60, 120, 180, 240, 300].map((r) => <path key={r} d={ARM} transform={`rotate(${r} 16 16)`} stroke="#ffffff" strokeWidth="2" strokeLinecap="round" fill="none" />)}
        <circle cx="16" cy="16" r="2.6" fill="#ffffff" />
      </svg>
    );
  }
  if (effect === "bats") return <svg viewBox="0 0 32 32" width="34" height="34" focusable="false"><path d={BAT_PATH} fill="#f08a1c" stroke="#8a3f0a" strokeWidth="1" strokeLinejoin="round" /><circle cx="14.6" cy="13.2" r=".9" fill="#ffd84a" /><circle cx="17.4" cy="13.2" r=".9" fill="#ffd84a" /></svg>;
  if (effect === "confetti") return <svg viewBox="0 0 32 32" width="30" height="30" focusable="false"><rect x="6" y="11" width="20" height="10" fill="#f1c84b" stroke="#b8861b" strokeWidth="1.2" /><path d="M9 13 L14 13" stroke="#fff6c8" strokeWidth="1.4" /></svg>;
  if (effect === "leaves") {
    return (
      <svg viewBox="0 0 32 32" width="32" height="32" focusable="false">
        <path d="M16 3 L19 9 L25 7 L23 13 L29 16 L23 19 L25 25 L19 23 L16 29 L13 23 L7 25 L9 19 L3 16 L9 13 L7 7 L13 9 Z" fill="#f1c84b" stroke="#b8861b" strokeWidth="1.2" strokeLinejoin="round" />
        <path d="M16 8 V27 M16 15 L11 11 M16 15 L21 11 M16 20 L11 18 M16 20 L21 18" stroke="#b8861b" strokeWidth="1" fill="none" />
      </svg>
    );
  }
  if (effect === "petals") return <svg viewBox="0 0 32 32" width="30" height="30" focusable="false"><path d="M16 29 C6 22 6 10 11 4 L16 9 L21 4 C26 10 26 22 16 29 Z" fill="#ff8fbf" stroke="#c9437f" strokeWidth="1.2" strokeLinejoin="round" /><path d="M16 26 V14" stroke="#ffc6dd" strokeWidth="1.4" /></svg>;
  return (
    <svg viewBox="0 0 10 10" width="30" height="30" shapeRendering="crispEdges" focusable="false">
      {COIN.flatMap((row, y) => [...row].map((c, x) => (COIN_PAINT[c] ? <rect key={`${x},${y}`} x={x} y={y} width="1" height="1" fill={COIN_PAINT[c]} /> : null)))}
    </svg>
  );
}
