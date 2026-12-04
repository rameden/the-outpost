// Descent, on screen: Whiteout's skiing game (its rules are slope.ts). It's drawn on a canvas over
// the haze, which Whiteout.tsx lays over the page: the slope is the haze, the rider sits a third
// of the way down the window, and everything on the snow scrolls up past them.
//
// ← → steer a step at a time, ↓ tucks, ↑ snowploughs and space hops. While it runs those keys are
// the game's only (whatever had the keyboard is let go of); P and Esc are Whiteout.tsx's. Paused,
// it's all still here and nothing moves until you resume.
//
// What the slope says happened gets a small touch each: a spray of snow on a crash (and a puff on
// a mogul or a clipped pole), "+50" floating up off a pair of flags taken, and a call-out at each
// 100 m. The skis leave tracks. A run doesn't end yet (part 2 brings what chases you): Reset
// starts a new one, on a new slope.
//
// The pictures are looks.ts's, for the decoration that's on. The best score is kept in this
// browser under camp-whiteout-descent-best.

import { useCallback, useEffect, useRef, useState } from "react";
import { storeGet, storeSet } from "../services/api.service.ts";
import { GameBar, PausedPill } from "../components/GameBar.tsx";
import { usePause } from "../hooks/usePause.ts";
import { seasonNow } from "../stores/themes.store.ts";
import { GAMES, TITLE, type GameProps } from "./games.ts";
import { PIXEL, lookFor, riderFor, sizeOf, type Drawing, type Look } from "./looks.ts";
import {
  CRASH_LASTS, GATE, KINDS, RIDER, WOBBLE_LASTS, hopHeight, newGame, riderOnScreen, step, toScreen,
  type Field, type Game, type Input, type Obstacle, type SlopeEvent,
} from "./slope.ts";

export const BEST = "camp-whiteout-descent-best";
const BAR = 34; // the bar's height (styles/games.css): the slope stops above it
const STEER: Record<string, number> = { ArrowLeft: -1, ArrowRight: 1 };
const LEAN: Record<string, number> = { ArrowUp: -1, ArrowDown: 1 }; // ↑ snowplough, ↓ tuck
const HOP = " ";
const HOP_RISE = 16; // px the rider rises at the top of a hop
const TUCKED = 0.86; // how tall the rider's drawn, tucked
const SAVE_EVERY = 1; // seconds between writes of a rising best (and always on pause, Reset and leaving)
const newSeed = () => Math.floor(Math.random() * 2 ** 32);
const storedBest = () => Number(storeGet(BEST)) || 0;

// A fleck of snow (on the slope, px); a word floating up off it; a call-out across the window.
type Bit = { x: number; y: number; vx: number; vy: number; size: number; color: string; age: number; life: number };
type Popup = { x: number; y: number; text: string; age: number };
type Callout = { text: string; age: number };
type Shown = { metres: number; style: number; score: number; best: number; record: boolean };
const shownOf = (g: Game, hadBest: number): Shown => ({ metres: g.metres, style: g.style, score: g.score, best: g.best, record: g.beaten && hadBest > 0 });

// Each picture drawn once to a little canvas of its own, then stamped from there.
const stamps = new Map<Drawing, HTMLCanvasElement>();
function stampOf(d: Drawing): HTMLCanvasElement | null {
  const had = stamps.get(d);
  if (had) return had;
  const { w, h } = sizeOf(d);
  const cv = document.createElement("canvas");
  cv.width = w; cv.height = h;
  const ctx = cv.getContext?.("2d");
  if (!ctx) return null;
  d.rows.forEach((row, y) => [...row].forEach((ch, x) => {
    const color = d.paint[ch];
    if (!color) return;
    ctx.fillStyle = color;
    ctx.fillRect(x * PIXEL, y * PIXEL, PIXEL, PIXEL);
  }));
  stamps.set(d, cv);
  return cv;
}
// A picture with its bottom middle at (x, y), mirrored or turned (radians, about its middle) if asked.
function stamp(ctx: CanvasRenderingContext2D, d: Drawing, x: number, y: number, o: { mirrored?: boolean; turn?: number; squash?: number } = {}) {
  const img = stampOf(d);
  if (!img) return;
  const { w, h } = sizeOf(d), tall = h * (o.squash ?? 1);
  ctx.save();
  ctx.translate(Math.round(x), Math.round(y - tall / 2));
  if (o.turn) ctx.rotate(o.turn);
  if (o.mirrored) ctx.scale(-1, 1);
  ctx.drawImage(img, -w / 2, -tall / 2, w, tall);
  ctx.restore();
}

export function Descent({ paused, onPause, onResume, onClose, onGame }: GameProps) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const [shown, setShown] = useState<Shown>(() => ({ metres: 0, style: 0, score: 0, best: storedBest(), record: false }));
  const again = useRef<() => void>(() => {});
  const reset = useCallback(() => again.current(), []);
  const ctl = usePause(paused);

  useEffect(() => {
    const cv = canvas.current!;
    const ctx = cv.getContext?.("2d") ?? null;
    let stopped = false; // paused: nothing moves, and the keys are the page's
    let sky = { width: innerWidth, height: innerHeight };
    let field: Field = { width: 0, height: 0 };
    let game: Game, look: Look, hadBest = 0;
    let bits: Bit[] = [], popups: Popup[] = [], callouts: Callout[] = [];
    let tracks: { x: number; y: number; gap: boolean }[] = [];
    let lifted = false; // off the snow since the last point of the tracks (in the air, or tumbling)
    let saved = storedBest(), savedAt = 0, clock = 0;
    const held = new Set<string>();
    let tapped = 0, hopKey = false; // pressed since the last frame (a tap can come and go between two)

    (document.activeElement as HTMLElement | null)?.blur?.();

    const size = () => {
      sky = { width: innerWidth, height: innerHeight };
      field = { width: sky.width, height: Math.max(200, sky.height - BAR) };
      const dpr = devicePixelRatio || 1;
      cv.width = Math.round(sky.width * dpr);
      cv.height = Math.round(sky.height * dpr);
      ctx?.setTransform(dpr, 0, 0, dpr, 0, 0);
      if (ctx) ctx.imageSmoothingEnabled = false;
    };
    size();
    // The best, written down whenever it's gone up (at most every SAVE_EVERY seconds while it climbs).
    const save = () => { if (game.best > saved) { saved = game.best; storeSet(BEST, String(saved)); } savedAt = clock; };
    const tell = () => setShown(shownOf(game, hadBest));
    // A new run, on a new slope.
    const start = () => {
      hadBest = Math.max(saved, storedBest());
      game = newGame(newSeed(), field, hadBest);
      look = lookFor(seasonNow());
      bits = []; popups = []; callouts = []; tracks = [];
    };
    start();
    again.current = () => { save(); start(); tell(); };

    const mine = (ev: KeyboardEvent) => { ev.preventDefault(); ev.stopImmediatePropagation(); };
    const ours = (k: string) => k in STEER || k in LEAN || k === HOP;
    const onDown = (ev: KeyboardEvent) => {
      if (stopped || ev.metaKey || ev.ctrlKey || ev.altKey || !ours(ev.key)) return;
      mine(ev);
      if (!ev.repeat) { if (ev.key in STEER) tapped = STEER[ev.key]; if (ev.key === HOP) hopKey = true; }
      held.add(ev.key);
    };
    const onUp = (ev: KeyboardEvent) => { if (!stopped && ours(ev.key)) { mine(ev); held.delete(ev.key); } };
    const letGo = () => held.clear();
    addEventListener("keydown", onDown, true);
    addEventListener("keyup", onUp, true);
    addEventListener("blur", letGo);
    addEventListener("resize", size);

    // ---------- What the slope says happened, made visible ----------
    const spray = (x: number, y: number, n: number, fast: number) => {
      for (let i = 0; i < n; i++) {
        const a = Math.PI + Math.random() * Math.PI, v = 30 + Math.random() * fast; // thrown up (and back)
        bits.push({ x, y, vx: Math.cos(a) * v, vy: Math.sin(a) * v, size: Math.random() < 0.5 ? 2 : 4, color: look.spray[i % look.spray.length], age: 0, life: 0.35 + Math.random() * 0.4 });
      }
    };
    const show = (events: SlopeEvent[]) => {
      const r = game.rider;
      for (const e of events) {
        if (e.type === "crash") spray((r.x + e.x) / 2, (r.y + e.y) / 2, 34, 220);
        else if (e.type === "bump") spray(r.x, r.y + 4, 8, 90);
        else if (e.type === "wobble") spray(r.x, r.y, 5, 70);
        else if (e.type === "flags" && e.passed) popups.push({ x: e.x, y: e.y - 14, text: `+${e.points}`, age: 0 });
        else if (e.type === "mark") callouts.push({ text: `${e.metres} m`, age: 0 });
        else if (e.type === "best") callouts.push({ text: "New best", age: -0.4 });
      }
    };

    // ---------- Drawing ----------
    const draw = (c: CanvasRenderingContext2D) => {
      c.clearRect(0, 0, sky.width, sky.height);
      const r = game.rider, at = (y: number) => toScreen(game, y, field);
      // The tracks: two thin lines behind the rider, broken where they were in the air.
      c.strokeStyle = look.tracks;
      c.lineWidth = 1.5;
      for (const side of [-3, 3]) {
        c.beginPath();
        tracks.forEach((p, i) => { if (i === 0 || p.gap) c.moveTo(p.x + side, at(p.y)); else c.lineTo(p.x + side, at(p.y)); });
        c.stroke();
      }
      // Everything on the snow, the furthest up first, so what's nearer the bottom stands in front.
      const items: { foot: number; paint: () => void }[] = [];
      for (const o of game.things) {
        const k = KINDS[o.kind], y = at(o.y), foot = y + k.h / 2;
        if (foot < -60 || foot - 60 > field.height) continue;
        items.push({ foot, paint: () => drawThing(c, o, foot) });
      }
      const ry = riderOnScreen(field), rfoot = ry + RIDER.h / 2 + 4;
      items.push({ foot: rfoot, paint: () => drawRider(c, r.x, rfoot) });
      items.sort((a, b) => a.foot - b.foot).forEach((it) => it.paint());
      // Snow in the air, and words.
      for (const b of bits) { c.globalAlpha = Math.max(0, 1 - b.age / b.life); c.fillStyle = b.color; c.fillRect(b.x - b.size / 2, at(b.y) - b.size / 2, b.size, b.size); }
      c.globalAlpha = 1;
      c.textAlign = "center";
      c.textBaseline = "middle";
      c.fillStyle = look.ink;
      c.font = "700 13px ui-monospace, SFMono-Regular, Menlo, monospace";
      for (const t of popups) { c.globalAlpha = Math.max(0, Math.min(1, 1.6 - t.age * 1.6)); c.fillText(t.text, t.x, at(t.y)); }
      c.font = "700 22px ui-monospace, SFMono-Regular, Menlo, monospace";
      callouts.forEach((t, i) => { if (t.age < 0) return; c.globalAlpha = Math.max(0, Math.min(1, 1.5 - t.age)); c.fillText(t.text, sky.width / 2, field.height * 0.12 + i * 28 - t.age * 10); });
      c.globalAlpha = 1;
    };
    const drawThing = (c: CanvasRenderingContext2D, o: Obstacle, foot: number) => {
      if (o.kind === "flags") {
        // A clipped pole leans over.
        const lean = o.hit ? 0.35 : 0;
        stamp(c, look.flagLeft, o.x - GATE / 2, foot, { turn: -lean });
        stamp(c, look.flagRight, o.x + GATE / 2, foot, { turn: lean });
      } else if (o.kind === "skier") {
        if (o.hit) stamp(c, look.skier, o.x, foot + 4, { turn: Math.PI / 2 * o.dir }); // knocked flat
        else stamp(c, look.skier, o.x, foot, { mirrored: o.dir < 0 });
      } else if (o.kind === "ramp" || o.kind === "hut") {
        // (Their pictures come with the chase's canvas: until then, their boxes, faintly.)
        const k = KINDS[o.kind];
        c.fillStyle = look.tracks;
        c.fillRect(o.x - k.w / 2, foot - k.h, k.w, k.h);
      } else stamp(c, look[o.kind], o.x, foot);
    };
    const drawRider = (c: CanvasRenderingContext2D, x: number, foot: number) => {
      const r = game.rider;
      if (r.down > 0) {
        // Tumbling: the heap turns over and over, slowing as they come to a stop.
        const gone = 1 - r.down / CRASH_LASTS;
        stamp(c, look.tumble, x, foot, { turn: (1 - (1 - gone) ** 2) * Math.PI * 3 * (r.angle < 0 ? -1 : 1) });
        return;
      }
      const up = hopHeight(game) * HOP_RISE;
      if (up > 0) {
        // A shadow on the snow under a hop, shrinking as they rise.
        const s = 1 - up / HOP_RISE / 2;
        c.fillStyle = "rgba(40, 60, 90, 0.22)";
        c.beginPath();
        c.ellipse(x, foot - 1, 9 * s, 3 * s, 0, 0, Math.PI * 2);
        c.fill();
      }
      const { drawing, mirrored } = riderFor(look, r.angle);
      const wobble = r.wobble > 0 ? Math.sin(clock * 40) * 0.18 * (r.wobble / WOBBLE_LASTS) : 0;
      stamp(c, drawing, x, foot - up, { mirrored, turn: wobble, squash: held.has("ArrowDown") ? TUCKED : 1 });
    };

    // ---------- The loop ----------
    let frame = 0, last = performance.now(), told = "";
    const tick = (now: number) => {
      const dt = Math.min(0.05, Math.max(0, (now - last) / 1000));
      last = now;
      clock += dt;
      const x = (held.has("ArrowRight") ? 1 : 0) - (held.has("ArrowLeft") ? 1 : 0) || tapped;
      const y = (held.has("ArrowDown") ? 1 : 0) - (held.has("ArrowUp") ? 1 : 0);
      const input: Input = { x, y, hop: hopKey };
      tapped = 0; hopKey = false;
      show(step(game, input, dt, field));
      const r = game.rider;
      // The tracks: a point every few px of slope, broken in the air and while tumbling.
      if (r.hop === 0 && r.down === 0) {
        const prev = tracks[tracks.length - 1];
        if (!prev || lifted || Math.abs(r.y - prev.y) + Math.abs(r.x - prev.x) > 4) tracks.push({ x: r.x, y: r.y, gap: !prev || lifted });
        lifted = false;
      } else lifted = true;
      const top = r.y - riderOnScreen(field) - 20;
      if (tracks.length && tracks[0].y < top) tracks = tracks.filter((p) => p.y >= top);
      // A snowplough throws up a little snow.
      if (y < 0 && r.down === 0 && r.speed > 60 && Math.random() < dt * 30) spray(r.x, r.y + 8, 1, 60);
      bits = bits.filter((b) => { b.age += dt; b.x += b.vx * dt; b.y += b.vy * dt; b.vy += 300 * dt; b.vx *= 1 - 2 * dt; return b.age < b.life; });
      popups = popups.filter((t) => { t.age += dt; t.y -= 40 * dt; return t.age < 1; });
      callouts = callouts.filter((t) => { t.age += dt; return t.age < 1.5; });
      if (game.best > saved && clock - savedAt >= SAVE_EVERY) save();
      // The bar's numbers, only when one of them has changed.
      const now2 = shownOf(game, hadBest), said = JSON.stringify(now2);
      if (said !== told) { told = said; setShown(now2); }
      if (ctx) draw(ctx);
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);

    // Pausing stops the clock, lets go of the keys, writes down the best and clears the slope;
    // resuming carries on from the same moment.
    ctl.current = {
      pause() {
        if (stopped) return;
        stopped = true;
        cancelAnimationFrame(frame);
        held.clear(); tapped = 0; hopKey = false;
        save();
        ctx?.clearRect(0, 0, sky.width, sky.height);
      },
      resume() {
        if (!stopped) return;
        stopped = false;
        (document.activeElement as HTMLElement | null)?.blur?.();
        last = performance.now(); // (the time away doesn't count)
        frame = requestAnimationFrame(tick);
      },
    };

    return () => {
      cancelAnimationFrame(frame);
      save();
      removeEventListener("keydown", onDown, true);
      removeEventListener("keyup", onUp, true);
      removeEventListener("blur", letGo);
      removeEventListener("resize", size);
    };
  }, []);

  const says = `Descent · ${shown.metres} m · ${shown.score}`;
  return (
    <>
      <canvas className="whiteout-slope" ref={canvas} aria-hidden="true" />
      {paused ? <PausedPill title={TITLE} says={says} onResume={onResume} onClose={onClose} /> : (
        <GameBar title={TITLE} games={GAMES} game="descent" onGame={onGame}
          stats={[
            { label: "Metres", value: `${shown.metres} m`, title: "How far down the slope you've come this run" },
            { label: "Style", value: shown.style, title: "Points for going between a pair of flags" },
            { label: "Score", value: shown.score, title: "Metres plus style" },
            { label: "Best", value: shown.best, title: "Your best score, kept in this browser" },
          ]}
          status={shown.record ? { text: "New best", loud: true } : null}
          keys={[["← →", "steer"], ["↓", "tuck"], ["↑", "snowplough"], ["Space", "hop"], ["P", "pause"], ["Esc", "land"]]}
          resetTitle="Start a new run, on a new slope" onReset={reset} onPause={onPause} onClose={onClose} />
      )}
    </>
  );
}
