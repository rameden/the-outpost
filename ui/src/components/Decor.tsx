// What a decoration draws (seasons.ts has the list; themes.store.ts says which is on): something falling
// across the window, something hung under the top bar (a string of lights, or another of the
// decoration's choices: utils/garlands.ts, drawn in Garlands.tsx), and for some a visitor who drops by
// now and then (visitors/Visitors.tsx): an elf in Winter, a pumpkin-head, a ghost or one of their
// friends at Halloween, a dwarf dressed for the party at New Year; and for some a scene along the
// bottom of the window that the visitors work and play in (scenes/packs.ts says which: Winter's
// snowdrift and igloo camp, New Year's confetti, Autumn's pile of leaves that the critters rake; the
// arcade's is its own, scenes/arcade/: falling blocks that stack up and clear in rows). Only for looks: it takes no clicks (but for the odd hidden find,
// finds/Finds.tsx), screen readers skip it, and it's loaded only while a decoration is on (see App.tsx).
//
// The falling is one canvas over the whole window, drawn in flat shapes: circles for snow, a
// handful of bat silhouettes, paper rectangles and ribbons of confetti, which come down a few at
// a time like the snow, all at once when an expedition finishes, and wave after wave for a few
// seconds at New Year's midnight (visitors/Midnight.tsx), Spring's petals, Autumn's leaves
// (which tumble), and the arcade's square pixels, which blink as they drift down. It runs at
// about thirty frames a second, stops while the tab is hidden, and never starts for anyone who
// has asked their system for less motion. It follows the crew: the more of them are busy, the
// more falls and the brisker it moves (utils/weather.ts), settling back once they're idle; and at
// Halloween a run setting out startles a flock of bats that scatter from the middle of the window. The lights are a plain SVG strip hung from the top bar's bottom
// edge; their slow twinkle is CSS (styles/decorations.css), and stands down the same way. They're
// also a quiet status bar: while a crew member works, every third bulb takes that member's colour
// and blinks (steady, for less motion), and when everyone is idle they're the season's again. The
// arcade's are a marquee of square LEDs instead (Lights, below), still but for a pass along them
// when an expedition sets out or ends.
//
// In ambient (Settings → Appearance) a decoration is its falling, its lights and what piles up
// along the bottom (the scene's drift, Autumn's leaves, the arcade's stack), with nobody in it: no visitors (so
// nothing is built, played in or cleared but by the top bar's buttons), no hidden find, no
// pumpkins and no midnight show. With the piles off (Settings → Appearance, too) nothing builds up
// along the bottom: no drift and so no scene in it, and no arcade stack; the rest stays as it is.

import { Suspense, useEffect, useRef, useState, type CSSProperties } from "react";
import { createPortal } from "react-dom";
import { Finds } from "../finds/Finds.tsx";
import { MOMENT, RUN_DONE } from "../services/bus.service.ts";
import { decorAmbient, decorBank, decorPiles, garland, visitorPace, visitorsAtOnce } from "../stores/prefs.store.ts";
import { BULB_GAP, HollyLights, LOOKS, STATUS, Strip, isStrip, twinkleTiming, workingLine } from "./Garlands.tsx";
export { twinkleTiming, workingLine } from "./Garlands.tsx";
import { motionOK } from "../utils/motion.ts";
import { cClass, cx } from "../utils/format.ts";
import { seasonById, type Effect } from "../utils/seasons.ts";
import { howMany, intensity, pace, settle } from "../utils/weather.ts";
import { BUNNIES } from "../visitors/bunnies.ts";
import { CRITTERS } from "../visitors/critters.ts";
import { DWARVES } from "../visitors/dwarves.ts";
import { ELVES } from "../visitors/elves.ts";
import { SPOOKS } from "../visitors/spooks.ts";
import { SPRITES } from "../visitors/sprites.ts";
import { MIDNIGHT } from "../visitors/midnight.ts";
import { Midnight } from "../visitors/Midnight.tsx";
import { Visitors } from "../visitors/Visitors.tsx";
import { Ground } from "../scenes/Ground.tsx";
import { Bank } from "../scenes/Bank.tsx";
import { usePack } from "../scenes/packs.ts";
import { lazyView } from "../services/build.service.ts";
import { Pumpkins } from "../visitors/Pumpkins.tsx";
// The arcade's falling-block stack along the bottom (scenes/arcade/), loaded only with the arcade on.
const Stack = lazyView(() => import("../scenes/arcade/Stack.tsx"));

export const MAX_PARTICLES = 60;
export const MIDNIGHT_WAVES_MS = [0, 600, 1200, 1800, 2400]; // when each of midnight's bursts goes up
const FRAME_MS = 1000 / 30;
const REDUCE = "(prefers-reduced-motion: reduce)";
const ROLES = ["quartermaster", "scout", "scribe", "artificer", "warden", "wizard"] as const;
const CASTS = { elves: ELVES, spooks: SPOOKS, dwarves: DWARVES, bunnies: BUNNIES, critters: CRITTERS, sprites: SPRITES };

function useLessMotion(): boolean {
  // (Where the page can't tell, it counts as less motion, as everywhere else: see utils/motion.ts.)
  const [less, setLess] = useState(() => !motionOK());
  useEffect(() => {
    if (typeof matchMedia !== "function") return;
    const q = matchMedia(REDUCE);
    const on = () => setLess(!motionOK());
    q.addEventListener?.("change", on);
    return () => q.removeEventListener?.("change", on);
  }, []);
  return less;
}

// working: the crew members at work now, by name (Decorations.tsx reads it from the feed).
// finished: when recent expeditions finished (the state's finishedLately), for Halloween's pumpkins.
export function Decor({ season, working = [], finished }: { season: string | null; working?: string[]; finished?: readonly string[] }) {
  const s = seasonById(season);
  const less = useLessMotion();
  const pace = visitorPace.use(), many = visitorsAtOnce.use(); // (Settings → Appearance)
  const ambient = decorAmbient.use(); // the falling, the lights and the piles, nobody about (Settings → Appearance)
  const piles = decorPiles.use(); // what builds up along the bottom, and the scene in it (Settings → Appearance)
  const banked = decorBank.use(); // a bank of it on the message box, for the pointer to roll (Settings → Appearance)
  const hung = garland.use(s ? s.id : null); // what hangs under the top bar (utils/garlands.ts; Settings → Appearance)
  const scene = usePack(s ? s.id : null); // a scene along the bottom (scenes/packs.ts), once it's loaded
  // How far what's hung reaches below the top bar, told to the page as --rail-drop so the crew bar
  // under it can start lower (styles/decorations.css) and the two don't sit on each other.
  const hang = hangOf(s ? s.id : null, hung);
  useEffect(() => {
    if (!hang) return;
    const root = document.documentElement;
    root.style.setProperty("--rail-drop", `${hang}px`);
    return () => { root.style.removeProperty("--rail-drop"); };
  }, [hang]);
  if (!s) return null;
  const visitors = ambient ? undefined : s.visitors;
  return (
    <>
      {s.effect && !less && <Fall effect={s.effect} busy={working.length} />}
      {s.effect && !less && !ambient && <Finds season={s.id} effect={s.effect} />}{/* (the one piece of the falling that takes a click) */}
      {(hung === "lights" || hung === "marquee") && <Lights working={working} marquee={hung === "marquee"} />}
      {hung === "garland" && <HollyLights working={working} />}
      {isStrip(hung) && <Strip kind={hung} working={working} />}
      {scene && piles && <Ground pack={scene} busy={working.length} visitors={!!visitors && !less && pace > 0} still={less} />}
      {scene?.bank && banked && <Bank pack={scene} busy={working.length} still={less} />}
      {s.id === "arcade" && !less && piles && <Suspense fallback={null}><Stack busy={working.length} /></Suspense>}
      {s.id === "halloween" && !ambient && <Pumpkins finished={finished} />}
      {visitors && !less && pace > 0 && <Visitors cast={CASTS[visitors]} pace={pace} many={many} />}
      {visitors === "dwarves" && pace > 0 && <Midnight still={less} />}
    </>
  );
}

// The height of what a decoration hangs, in px: a strip's own, and for the string of lights, the
// marquee and the garland what styles/decorations.css gives .decor-lights (Winter's is taller, for
// its bulbs' glow). 0 when nothing hangs.
export function hangOf(season: string | null, hung: string | null): number {
  if (!season || !hung) return 0;
  if (isStrip(hung)) return LOOKS[hung].height;
  if (hung === "marquee") return 14;
  return season === "winter" ? 17 : 12;
}

// ---------- The lights ----------

const GAP = BULB_GAP; // px from one bulb to the next

// A straight wire along the top bar's bottom edge, with small flat bulbs in the crew's six
// colours. It hangs from the bar (absolutely placed, so the bar keeps its height and nothing
// moves), and is clipped to the bar's width. While anyone works, every STATUS-th bulb is theirs
// instead (taking turns when there are several), with a title saying who, for a pointer that
// rests on one; the strip is still hidden from screen readers.
// (STATUS is Garlands.tsx's, shared by every strip.)

// The arcade's lights are a marquee instead, as along the top of a cabinet: square LEDs in the neon
// colours, each in a dark socket, closer together, lit steady. They move only when something happens:
// an expedition setting out sends one bright pass along them from the left, and one finishing (or
// failing, or merged back) sends one home from the right (CHASE). Nothing chases for less motion. The
// status bulbs are the same as the others' (every STATUS-th, in a worker's colour), breathing slowly
// rather than blinking; a TETRIS! (scenes/arcade/Stack.tsx) still sets them all flashing for a moment.
const LED_GAP = 12;
export const CHASE = { sweepMs: 1600, ledMs: 500 } as const; // the pass takes sweepMs end to end, each LED lit ledMs of it
type Chase = { dir: "in" | "out"; n: number };

// The pass along the marquee: set when a moment comes (MOMENT), cleared once it's gone by. n tells
// one pass from the next, so a second before the first is done starts it afresh.
function useChase(on: boolean): Chase | null {
  const [chase, setChase] = useState<Chase | null>(null);
  useEffect(() => {
    if (!on) return;
    let n = 0, done: ReturnType<typeof setTimeout> | undefined;
    const go = (ev: Event) => {
      if (!motionOK() || document.hidden) return;
      setChase({ dir: (ev as CustomEvent).detail === "start" ? "in" : "out", n: ++n });
      clearTimeout(done);
      done = setTimeout(() => setChase(null), CHASE.sweepMs + CHASE.ledMs);
    };
    window.addEventListener(MOMENT, go);
    return () => { window.removeEventListener(MOMENT, go); clearTimeout(done); };
  }, [on]);
  return chase;
}

function Lights({ working, marquee = false }: { working: string[]; marquee?: boolean }) {
  const [bar, setBar] = useState<Element | null>(null);
  useEffect(() => { setBar(document.querySelector("header.pc-top")); }, []);
  const chase = useChase(marquee);
  if (!bar) return null;
  // Enough bulbs for the widest this window can get on this screen.
  const wide = Math.max(typeof screen === "undefined" ? 0 : screen.width, window.innerWidth, 1024);
  if (marquee) {
    const n = Math.ceil(wide / LED_GAP) + 1;
    return createPortal(
      <div className="decor-lights decor-marquee" aria-hidden="true" data-chase={chase?.dir}>
        <svg key={chase?.n ?? 0} width={n * LED_GAP} height="12" viewBox={`0 0 ${n * LED_GAP} 12`} focusable="false">
          <line className="decor-wire" x1="0" y1="0.5" x2={n * LED_GAP} y2="0.5" />
          {Array.from({ length: n }, (_, i) => {
            const x = i * LED_GAP + LED_GAP / 2;
            const who = working.length && i % STATUS === 0 ? working[(i / STATUS) % working.length] : null;
            const at = (chase?.dir === "out" ? n - 1 - i : i) / n; // how far along the pass reaches it, 0 to 1
            return (
              <g key={i} className={cx("decor-bulb", "decor-led", `b${i % 4}`, who && "busy", who && cClass(who))}
                style={{ "--at": at.toFixed(3) } as CSSProperties}>
                {who && <title>{workingLine(working)}</title>}
                <rect className="decor-socket" x={x - 3} y="2" width="6" height="6" />
                <rect className="decor-lamp" x={x - 2} y="3" width="4" height="4" />
              </g>
            );
          })}
        </svg>
      </div>,
      bar,
    );
  }
  const n = Math.ceil(wide / GAP) + 1;
  return createPortal(
    <div className="decor-lights" aria-hidden="true">
      <svg width={n * GAP} height="12" viewBox={`0 0 ${n * GAP} 12`} focusable="false">
        <line className="decor-wire" x1="0" y1="0.5" x2={n * GAP} y2="0.5" />
        {Array.from({ length: n }, (_, i) => {
          const x = i * GAP + GAP / 2;
          const who = working.length && i % STATUS === 0 ? working[(i / STATUS) % working.length] : null;
          const tw = twinkleTiming(i);
          return (
            <g key={i} className={cx("decor-bulb", `b${i % ROLES.length}`, who && "busy", who && cClass(who))}
              style={{ "--tw-len": `${tw.len}s`, "--tw-at": `${tw.at}s` } as CSSProperties}>
              {who && <title>{workingLine(working)}</title>}
              <rect className="decor-cap" x={x - 1.5} y="1" width="3" height="2.5" />
              <ellipse cx={x} cy="7.2" rx="2.8" ry="3.8" />
              <circle className="decor-glint" cx={x - 0.9} cy="6" r="0.9" />
            </g>
          );
        })}
      </svg>
    </div>,
    bar,
  );
}

// ---------- The falling ----------

function Fall({ effect, busy }: { effect: Effect; busy: number }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const crew = useRef(busy);
  crew.current = busy;
  useEffect(() => (ref.current ? startFall(ref.current, effect, () => crew.current) : undefined), [effect]);
  return <canvas ref={ref} className="decor-fall" data-effect={effect} aria-hidden="true" />;
}

interface Bit {
  x: number; y: number; vx: number; vy: number;
  size: number;   // snow: radius; bat: half its wingspan; confetti: its long side
  phase: number;  // where it is in its sway, flap or tumble
  speed: number;  // how fast that phase turns
  alpha: number;
  colour: number; // confetti: which of the crew's colours, or (after them) the decoration's gold; petals, leaves, pixels: which of the decoration's four
  thin?: number;  // confetti: its short side, as a part of the long one (paper, a ribbon, a square)
  once?: boolean; // thrown once (confetti when an expedition finished, bats startled when one set out), so it goes and isn't replaced
}

const rand = (a: number, b: number) => a + Math.random() * (b - a);

// Half a bat, as points from its nose round to its tail (it's mirrored for the other wing).
// x is in half-wingspans, y in the same unit; the wing's lower edge is three flat scallops.
const BAT: [number, number][] = [[0, -0.24], [0.1, -0.48], [0.18, -0.24], [0.42, -0.32], [1, -0.42], [0.86, -0.02], [0.68, -0.14], [0.52, 0.14], [0.34, -0.04], [0.16, 0.26], [0, 0.4]];

// How many bats a run setting out startles.
const SCATTER = 14;

// Draw on a canvas until the returned function is called; busy says how many of the crew are
// working this moment. Exported for the tests.
export function startFall(canvas: HTMLCanvasElement, effect: Effect, busy: () => number = () => 0): () => void {
  const ctx = canvas.getContext("2d");
  if (!ctx) return () => {};
  let w = 0, h = 0;
  let bits: Bit[] = [];
  let ink = "#888";
  let inks: string[] = [];
  let tints: string[] = []; // petals, leaves and pixels: the decoration's four colours (--decor-bit-1 … 4)
  let frame = 0, last = 0, stopped = false;
  let most = 0; // the most of the steady falling this window takes; how much of it falls follows the crew
  let k = intensity(busy()); // how heavy it is now, 0 at rest to 1 (it moves toward what the crew says, gradually)

  // The colours come from the stylesheet, so they follow light and dark, the palette and the pack:
  // the canvas's own `color` for snow and bats, the crew's six and the decoration's gold for confetti.
  const readColours = () => {
    ink = getComputedStyle(canvas).color || ink;
    const probe = document.createElement("i");
    probe.style.display = "none";
    canvas.after(probe);
    inks = ROLES.map((r) => { probe.style.color = `var(--c-${r})`; return getComputedStyle(probe).color || ink; });
    probe.style.color = "var(--decor-ochre, #f1c84b)";
    inks.push(getComputedStyle(probe).color || ink);
    tints = [1, 2, 3, 4].map((n) => { probe.style.color = `var(--decor-bit-${n}, ${ink})`; return getComputedStyle(probe).color || ink; });
    probe.remove();
  };
  const resize = () => {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    w = window.innerWidth; h = window.innerHeight;
    canvas.width = Math.round(w * dpr); canvas.height = Math.round(h * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  };

  const flake = (anywhere: boolean): Bit => ({ x: rand(0, w), y: anywhere ? rand(0, h) : -6, vx: rand(8, 22), vy: rand(14, 42), size: rand(1.2, 3.2), phase: rand(0, 6.28), speed: rand(0.4, 1.1), alpha: rand(0.55, 0.95), colour: 0 });
  const bat = (anywhere: boolean): Bit => {
    const right = Math.random() < 0.5;
    const size = rand(9, 16);
    return { x: anywhere ? rand(0, w) : right ? -size : w + size, y: rand(h * 0.08, h * 0.6), vx: (right ? 1 : -1) * rand(26, 58), vy: rand(6, 14), size, phase: rand(0, 6.28), speed: rand(5, 8), alpha: rand(0.4, 0.65), colour: 0 };
  };
  // Confetti: paper, mostly, with a ribbon or a small square here and there, and more gold than any other colour.
  const paper = (i: number) => ({ size: rand(6, 11), phase: rand(0, 6.28), colour: i % 3 === 0 ? ROLES.length : i % ROLES.length, thin: i % 5 === 0 ? 0.22 : i % 7 === 0 ? 0.9 : 0.5 });
  // A piece that drifts down as the snow does, turning as it comes.
  const drift = (i: number, anywhere: boolean): Bit => ({ ...paper(i), x: rand(0, w), y: anywhere ? rand(0, h) : -12, vx: rand(10, 30), vy: rand(24, 62), speed: rand(1, 3), alpha: rand(0.7, 0.95) });
  // Petals and leaves drift and sway like the snow, bigger and turning; a pixel only drifts down.
  const petal = (anywhere: boolean): Bit => ({ x: rand(0, w), y: anywhere ? rand(0, h) : -8, vx: rand(14, 34), vy: rand(16, 38), size: rand(3, 5.5), phase: rand(0, 6.28), speed: rand(0.7, 1.6), alpha: rand(0.6, 0.9), colour: Math.floor(rand(0, 4)) });
  const leaf = (anywhere: boolean): Bit => ({ x: rand(0, w), y: anywhere ? rand(0, h) : -12, vx: rand(28, 60), vy: rand(22, 48), size: rand(6, 10), phase: rand(0, 6.28), speed: rand(0.8, 1.8), alpha: rand(0.7, 0.95), colour: Math.floor(rand(0, 4)) });
  const pixel = (anywhere: boolean): Bit => ({ x: Math.round(rand(0, w) / 6) * 6, y: anywhere ? rand(0, h) : -8, vx: 0, vy: rand(18, 46), size: [3, 4, 6][Math.floor(rand(0, 3))], phase: rand(0, 6.28), speed: rand(1.5, 4), alpha: rand(0.55, 0.9), colour: Math.floor(rand(0, 4)) });
  const spawn = { petals: petal, leaves: leaf, pixels: pixel } as const;
  const one = (i: number, anywhere: boolean): Bit => (effect === "snow" ? flake(anywhere) : effect === "bats" ? bat(anywhere) : effect === "confetti" ? drift(i, anywhere) : spawn[effect](anywhere));
  const fill = () => {
    if (effect === "petals" || effect === "leaves" || effect === "pixels") most = Math.min(effect === "pixels" ? 48 : effect === "petals" ? 40 : 28, Math.max(10, Math.round(w / (effect === "leaves" ? 50 : 36))));
    else if (effect === "snow") most = Math.min(MAX_PARTICLES, Math.max(12, Math.round(w / 26)));
    else if (effect === "bats") most = Math.min(8, Math.max(3, Math.round(w / 280)));
    else most = Math.min(MAX_PARTICLES, Math.max(14, Math.round(w / 30)));
    // (What was thrown once, an expedition's confetti or startled bats, is still on its way: it stays.)
    bits = [...Array.from({ length: howMany(most, k) }, (_, i) => one(i, true)), ...bits.filter((b) => b.once)];
  };
  // An expedition finished: a burst from along the top as well, which falls away and is gone.
  // (keep: what an earlier one threw stays, as it does for the waves at midnight.)
  const toss = (keep = false) => {
    if (stopped) return;
    bits = [...bits.filter((b) => keep || !b.once), ...Array.from({ length: MAX_PARTICLES }, (_, i): Bit => ({ ...paper(i), x: rand(0, w), y: rand(-h * 0.25, -8), vx: rand(-40, 40), vy: rand(90, 220), speed: rand(2, 6), alpha: 0.9, once: true }))];
    run();
  };
  const burst = () => toss();
  // New Year's midnight (visitors/Midnight.tsx): a few seconds of it, wave after wave.
  const waves: ReturnType<typeof setTimeout>[] = [];
  const midnight = () => MIDNIGHT_WAVES_MS.forEach((ms) => waves.push(setTimeout(() => toss(true), ms)));
  // A run set out: a flock of bats startled from the middle of the window, flying fast every way
  // out, and gone. A second before the first has flown takes its place.
  const scatter = (ev: Event) => {
    if (stopped || (ev as CustomEvent).detail !== "start") return;
    const cx = w / 2, cy = h * 0.4;
    bits = [...bits.filter((b) => !b.once), ...Array.from({ length: SCATTER }, (): Bit => {
      const a = rand(0, Math.PI * 2), v = rand(170, 320);
      return { x: cx + rand(-60, 60), y: cy + rand(-30, 30), vx: Math.cos(a) * v, vy: Math.sin(a) * v * 0.6, size: rand(7, 12), phase: rand(0, 6.28), speed: rand(11, 15), alpha: rand(0.45, 0.7), colour: 0, once: true };
    })];
    run();
  };

  const step = (dt: number) => {
    // Heavier or lighter as the crew gets busy or idle: more pieces, and everything a little quicker.
    k = settle(k, intensity(busy()), dt);
    const go = dt * pace(k);
    // One too many: a piece that goes out isn't replaced. One too few: one more comes in (below).
    let extra = bits.reduce((n, b) => n + (b.once ? 0 : 1), 0) - howMany(most, k);
    const renew = (i: number) => { if (extra > 0) { bits.splice(i, 1); extra--; } else bits[i] = one(i, false); };
    for (let i = bits.length - 1; i >= 0; i--) {
      const b = bits[i];
      b.phase += b.speed * go;
      if (effect === "petals" || effect === "leaves" || effect === "pixels") {
        b.x += Math.sin(b.phase * 0.7) * b.vx * go; b.y += b.vy * go;
        if (b.y > h + 12) renew(i);
      } else if (effect === "snow") {
        b.x += Math.sin(b.phase) * b.vx * go; b.y += b.vy * go;
        if (b.y > h + 6) renew(i);
      } else if (effect === "bats" && b.once) {
        b.x += b.vx * dt; b.y += b.vy * dt;
        if (b.x < -b.size * 2 || b.x > w + b.size * 2 || b.y < -b.size * 2 || b.y > h + b.size * 2) bits.splice(i, 1);
      } else if (effect === "bats") {
        b.x += b.vx * go; b.y += Math.sin(b.phase * 0.25) * b.vy * go;
        if (b.x < -b.size * 2 || b.x > w + b.size * 2) renew(i);
      } else if (b.once) {
        b.vy += 160 * dt; b.x += (b.vx + Math.sin(b.phase) * 30) * dt; b.y += b.vy * dt;
        if (b.y > h + 12) bits.splice(i, 1);
      } else {
        b.x += Math.sin(b.phase * 0.6) * b.vx * go; b.y += b.vy * go;
        if (b.y > h + 12) renew(i);
      }
    }
    if (extra < 0) bits.push(one(bits.length, false));
  };
  const draw = () => {
    ctx.clearRect(0, 0, w, h);
    for (const b of bits) {
      ctx.globalAlpha = b.alpha;
      if (effect === "petals") {
        // An oval that turns as it falls.
        ctx.fillStyle = tints[b.colour] ?? ink;
        ctx.beginPath(); ctx.ellipse(b.x, b.y, b.size, b.size * 0.55, b.phase, 0, Math.PI * 2); ctx.fill();
      } else if (effect === "leaves") {
        // A pointed leaf with its middle vein left out, turning, and tumbling over (it narrows and widens).
        ctx.fillStyle = tints[b.colour] ?? ink;
        ctx.save(); ctx.translate(b.x, b.y); ctx.rotate(b.phase * 0.8); ctx.scale(1, 0.25 + 0.75 * Math.abs(Math.cos(b.phase * 1.3)));
        const s = b.size;
        ctx.beginPath(); ctx.moveTo(-s, 0); ctx.quadraticCurveTo(0, -s * 0.75, s, 0); ctx.quadraticCurveTo(0, s * 0.75, -s, 0); ctx.fill();
        ctx.restore();
      } else if (effect === "pixels") {
        // Whole squares on whole pixels, blinking down to dim now and then.
        ctx.globalAlpha = Math.sin(b.phase) > -0.5 ? b.alpha : b.alpha * 0.3;
        ctx.fillStyle = tints[b.colour] ?? ink;
        ctx.fillRect(Math.round(b.x), Math.round(b.y), b.size, b.size);
      } else if (effect === "snow") {
        ctx.fillStyle = ink;
        ctx.beginPath(); ctx.arc(b.x, b.y, b.size, 0, Math.PI * 2); ctx.fill();
      } else if (effect === "bats") {
        const flap = 0.72 + 0.28 * Math.sin(b.phase); // the wings draw in and out
        ctx.fillStyle = ink;
        ctx.beginPath();
        BAT.forEach(([x, y], i) => (i ? ctx.lineTo(b.x + x * b.size * flap, b.y + y * b.size) : ctx.moveTo(b.x + x * b.size * flap, b.y + y * b.size)));
        for (let i = BAT.length - 2; i > 0; i--) ctx.lineTo(b.x - BAT[i][0] * b.size * flap, b.y + BAT[i][1] * b.size);
        ctx.closePath(); ctx.fill();
      } else {
        // It turns flat on, and over: its short side comes and goes as it tumbles.
        const short = b.size * (b.thin ?? 0.5) * (0.35 + 0.65 * Math.abs(Math.cos(b.phase * 1.7)));
        ctx.fillStyle = inks[b.colour] ?? ink;
        ctx.save(); ctx.translate(b.x, b.y); ctx.rotate(b.phase);
        ctx.fillRect(-b.size / 2, -short / 2, b.size, short);
        ctx.restore();
      }
    }
    ctx.globalAlpha = 1;
  };

  const tick = (now: number) => {
    frame = 0;
    if (stopped || document.hidden) return;
    if (now - last >= FRAME_MS - 1) { // about thirty a second, whatever the screen refreshes at
      step(Math.min((now - last) / 1000, 0.1));
      last = now;
      draw();
    }
    if (bits.length) frame = requestAnimationFrame(tick);
  };
  function run() {
    if (frame || stopped || document.hidden || !bits.length) return;
    last = performance.now();
    frame = requestAnimationFrame(tick);
  }
  const pause = () => { if (frame) cancelAnimationFrame(frame); frame = 0; };
  const onVisible = () => (document.hidden ? pause() : run());
  const onResize = () => { resize(); fill(); draw(); };

  resize(); readColours(); fill(); run();
  window.addEventListener("resize", onResize);
  document.addEventListener("visibilitychange", onVisible);
  if (effect === "confetti") window.addEventListener(RUN_DONE, burst);
  if (effect === "bats") window.addEventListener(MOMENT, scatter);
  if (effect === "confetti") window.addEventListener(MIDNIGHT, midnight);
  // Light or dark, the palette or the pack changed: take the colours again.
  const watch = typeof MutationObserver === "function" ? new MutationObserver(readColours) : null;
  watch?.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme", "data-palette", "data-pack", "data-season"] });
  const scheme = typeof matchMedia === "function" ? matchMedia("(prefers-color-scheme: dark)") : null;
  scheme?.addEventListener?.("change", readColours);

  return () => {
    stopped = true;
    pause();
    window.removeEventListener("resize", onResize);
    document.removeEventListener("visibilitychange", onVisible);
    window.removeEventListener(RUN_DONE, burst);
    window.removeEventListener(MOMENT, scatter);
    window.removeEventListener(MIDNIGHT, midnight);
    waves.forEach((wave) => clearTimeout(wave));
    watch?.disconnect();
    scheme?.removeEventListener?.("change", readColours);
  };
}
