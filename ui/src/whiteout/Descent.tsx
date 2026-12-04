// Descent, on screen: Whiteout's skiing game (its rules are slope.ts). It's drawn on a canvas over
// the haze, which Whiteout.tsx lays over the page: the slope is the haze, the rider sits a third
// of the way down the window, and everything on the snow scrolls up past them.
//
// ← → steer a step at a time, ↓ tucks, ↑ snowploughs and space hops. Off a ramp the same arrows
// are tricks (← → a spin, ↑ a flip, ↓ a grab), and the bar's key hints say so while you're up.
// While it runs those keys are the game's only (whatever had the keyboard is let go of); P and Esc
// are Whiteout.tsx's. Paused, it's all still here and nothing moves until you resume.
//
// What the slope says happened gets a small touch each: a spray of snow on a crash or a bail (and
// a puff on a mogul, a clipped pole or a take-off), "+50" floating up off a pair of flags taken, a
// trick's name and points as it's done and the jump's total on landing, and a call-out at each
// 100 m. The skis leave tracks, broken in the air. In the air the rider is lifted off their
// shadow, in the look's air pose, or spinning (spinFrame), turning over (a flip) or grabbing.
// Through a hut's door they're drawn behind the cabin.
//
// The chaser: while it's coming, its warning picture pulses at the top edge where it'll come in,
// faster as the warning runs out; then it's on the slope, running at you (pouncing when it's
// close), faint and puzzled while you're in the air and it's lost you. Above the window it's the
// warning picture again, steady, at the top edge over where it is. When it gives up it says so
// and wanders off. The bar's status says what it's up to. Caught, the look's caught scene plays
// where you were for a moment, then a card over the slope says how the run went, with a way to go
// again (Enter, Space or its button; Reset works too). Every picture and word is the look's.
//
// The pictures are looks.ts's, for the decoration that's on. The best score is kept in this
// browser under camp-whiteout-descent-best.

import { useCallback, useEffect, useRef, useState } from "react";
import { storeGet, storeSet } from "../services/api.service.ts";
import { GameBar, PausedPill, type KeyHint } from "../components/GameBar.tsx";
import { usePause } from "../hooks/usePause.ts";
import { seasonNow } from "../stores/themes.store.ts";
import { GAMES, TITLE, type GameProps } from "./games.ts";
import { PIXEL, chaserFrame, lookFor, riderFor, sizeOf, spinFrame, type Drawing, type Look } from "./looks.ts";
import {
  CHASER, CRASH_LASTS, GATE, KINDS, RIDER, WOBBLE_LASTS, airHeight, airborne, chaserWarning, inHut, newGame, pouncing,
  riderOnScreen, step, toScreen, trickNow,
  type Field, type Game, type Input, type Obstacle, type SlopeEvent, type Trick,
} from "./slope.ts";

export const BEST = "camp-whiteout-descent-best";
const BAR = 34; // the bar's height (styles/games.css): the slope stops above it
const STEER: Record<string, number> = { ArrowLeft: -1, ArrowRight: 1 };
const LEAN: Record<string, number> = { ArrowUp: -1, ArrowDown: 1 }; // ↑ snowplough, ↓ tuck
const HOP = " ";
const AGAIN = new Set(["Enter", " "]); // on the run-over card: go again
const HOP_RISE = 16; // px the rider rises at the top of a hop
const RAMP_RISE = 34; // …and at the top of a ramp's air
const TUCKED = 0.86; // how tall the rider's drawn, tucked
const SAVE_EVERY = 1; // seconds between writes of a rising best (and always on pause, Reset, caught and leaving)
export const CAUGHT_SHOW = 1.6; // seconds of the caught scene before the run-over card comes up
export const CAUGHT_FPS = 6; // the caught scene's frames a second
export const SHELTER_SAYS = 2; // seconds the bar says you're safe, after going in at a hut's door
const SHADOW = "rgba(40, 60, 90, 0.22)";
const newSeed = () => Math.floor(Math.random() * 2 ** 32);
const storedBest = () => Number(storeGet(BEST)) || 0;
const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
export const TRICK_NAMES: Record<Trick, string> = { spin: "Spin", flip: "Flip", grab: "Grab" };

// ---------- What's drawn, decided without a canvas ----------
export type Status = { text: string; loud?: boolean };
// The bar's status for the chase, in the look's words; null when it's nowhere about.
export function chaseStatus(g: Game, look: Look, sheltered: boolean): Status | null {
  const { chaser, hut, caught } = look.words, c = g.chaser;
  if (g.over) return { text: caught, loud: true };
  if (sheltered) return { text: `Safe in ${hut}` };
  if (c.mode === "warning") return { text: `${cap(chaser)} is coming!`, loud: true };
  if (c.mode === "chasing") return c.lost ? { text: `${cap(chaser)} has lost you` } : { text: `${cap(chaser)} is after you!`, loud: true };
  if (c.mode === "leaving") return { text: `${cap(chaser)} gives up` };
  return null;
}
// The bar's key hints: on the snow, in the air off a ramp, and once the run's over.
export type Footing = "snow" | "air" | "over";
export function keysFor(footing: Footing): KeyHint[] {
  const always: KeyHint[] = [["P", "pause"], ["Esc", "land"]];
  if (footing === "air") return [["← →", "spin"], ["↑", "flip"], ["↓", "grab"], ...always];
  if (footing === "over") return [["Enter", "go again"], ...always];
  return [["← →", "steer"], ["↓", "tuck"], ["↑", "snowplough"], ["Space", "hop"], ...always];
}
// The rider's picture in a ramp's air: the trick under way (a spin's frames, the air pose turned
// over for a flip, the grab), or the air pose with none. Mirrored for the left, as on the snow.
export function airPose(look: Look, angle: number, trick: ReturnType<typeof trickNow>): { drawing: Drawing; mirrored: boolean; turn: number } {
  const mirrored = angle < 0;
  if (!trick) return { drawing: look.poses.air, mirrored, turn: 0 };
  if (trick.trick === "spin") return { ...spinFrame(look, trick.progress, trick.dir), turn: 0 };
  if (trick.trick === "grab") return { drawing: look.poses.grab, mirrored, turn: 0 };
  return { drawing: look.poses.air, mirrored, turn: trick.progress * Math.PI * 2 * (mirrored ? -1 : 1) };
}
// The warning's pulse: how many a second, quickening from 1.5 to 6.5 as the warning (0..1) runs
// out; and how bright it is at a point in its pulsing (counted in pulses), 1 at each beat.
export const pulseRate = (warning: number) => 1.5 + 5 * Math.min(1, Math.max(0, warning));
export const warnPulse = (phase: number) => 0.5 + 0.5 * Math.cos(phase * Math.PI * 2);
// The chaser's mostly above the window: show where it is at the top edge instead.
export const offTop = (foot: number, tall: number) => foot < tall / 2;
// The caught scene's frame, seconds after the catch.
export const caughtFrame = (look: Look, seconds: number) => look.caught[Math.floor(Math.max(0, seconds) * CAUGHT_FPS) % look.caught.length];

// A fleck of snow (on the slope, px); a word floating up off it; a call-out across the window.
type Bit = { x: number; y: number; vx: number; vy: number; size: number; color: string; age: number; life: number };
type Popup = { x: number; y: number; text: string; age: number };
type Callout = { text: string; age: number };
type Shown = {
  metres: number; style: number; score: number; best: number; record: boolean;
  status: Status | null; footing: Footing;
  ended: string | null; // the run-over card's heading (the look's words), once it's up
};
const blank = (): Shown => ({ metres: 0, style: 0, score: 0, best: storedBest(), record: false, status: null, footing: "snow", ended: null });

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
// A picture with its bottom middle at (x, y), mirrored, turned (radians, about its middle),
// squashed (its height, times) or grown (both ways, from its bottom) if asked.
type Stamping = { mirrored?: boolean; turn?: number; squash?: number; grow?: number };
function stamp(ctx: CanvasRenderingContext2D, d: Drawing, x: number, y: number, o: Stamping = {}) {
  const img = stampOf(d);
  if (!img) return;
  const k = o.grow ?? 1, { w, h } = sizeOf(d), tall = h * (o.squash ?? 1);
  ctx.save();
  ctx.translate(Math.round(x), Math.round(y - (tall * k) / 2));
  if (o.turn) ctx.rotate(o.turn);
  ctx.scale(o.mirrored ? -k : k, k);
  ctx.drawImage(img, -w / 2, -tall / 2, w, tall);
  ctx.restore();
}

export function Descent({ paused, onPause, onResume, onClose, onGame }: GameProps) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const [shown, setShown] = useState<Shown>(blank);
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
    let sheltered = 0; // seconds left of the bar saying you're safe in a hut
    let pulse = 0; // the warning's pulsing, counted in pulses
    let caughtAt = -1, ended = false; // when it caught you (on the clock), and whether the run-over card's up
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
    const shownNow = (): Shown => ({
      metres: game.metres, style: game.style, score: game.score, best: game.best, record: game.beaten && hadBest > 0,
      status: chaseStatus(game, look, sheltered > 0) ?? (game.beaten && hadBest > 0 ? { text: "New best", loud: true } : null),
      footing: game.over ? "over" : game.rider.air > 0 ? "air" : "snow",
      ended: ended ? look.words.caught : null,
    });
    let told = "";
    const tell = () => { const s = shownNow(), said = JSON.stringify(s); if (said !== told) { told = said; setShown(s); } };
    // A new run, on a new slope.
    const start = () => {
      hadBest = Math.max(saved, storedBest());
      game = newGame(newSeed(), field, hadBest);
      look = lookFor(seasonNow());
      bits = []; popups = []; callouts = []; tracks = [];
      sheltered = 0; pulse = 0; caughtAt = -1; ended = false;
      held.clear(); tapped = 0; hopKey = false;
    };
    start();
    again.current = () => { save(); start(); tell(); };

    const mine = (ev: KeyboardEvent) => { ev.preventDefault(); ev.stopImmediatePropagation(); };
    const ours = (k: string) => k in STEER || k in LEAN || k === HOP;
    const onDown = (ev: KeyboardEvent) => {
      if (stopped || ev.metaKey || ev.ctrlKey || ev.altKey) return;
      if (ended && AGAIN.has(ev.key)) { mine(ev); if (!ev.repeat) again.current(); return; }
      if (!ours(ev.key)) return;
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
    const say = (x: number, y: number, text: string) => popups.push({ x, y, text, age: 0 });
    const show = (events: SlopeEvent[]) => {
      const r = game.rider;
      for (const e of events) {
        if (e.type === "crash") spray((r.x + e.x) / 2, (r.y + e.y) / 2, 34, 220);
        else if (e.type === "bail") { spray(e.x, e.y, 34, 220); say(e.x, e.y - 24, "Bail!"); }
        else if (e.type === "bump") spray(r.x, r.y + 4, 8, 90);
        else if (e.type === "wobble") spray(r.x, r.y, 5, 70);
        else if (e.type === "launch") spray(e.x, e.y + 6, 10, 90);
        else if (e.type === "flags" && e.passed) say(e.x, e.y - 14, `+${e.points}`);
        else if (e.type === "trick") say(r.x, r.y - RAMP_RISE - 14, `${TRICK_NAMES[e.trick]} +${e.points}`);
        else if (e.type === "land" && e.points > 0) { say(e.x, e.y - 24, `Landed +${e.points}`); spray(e.x, e.y + 6, 8, 80); }
        else if (e.type === "mark") callouts.push({ text: `${e.metres} m`, age: 0 });
        else if (e.type === "best") callouts.push({ text: "New best", age: -0.4 });
        else if (e.type === "hut") sheltered = SHELTER_SAYS;
        else if (e.type === "giveup") callouts.push({ text: `${cap(look.words.chaser)} gives up`, age: 0 });
        else if (e.type === "caught") { caughtAt = clock; spray(e.x, e.y, 30, 200); save(); }
      }
    };

    // ---------- Drawing ----------
    const draw = (c: CanvasRenderingContext2D) => {
      c.clearRect(0, 0, sky.width, sky.height);
      const r = game.rider, ch = game.chaser, at = (y: number) => toScreen(game, y, field);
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
      let hutFoot = 0;
      for (const o of game.things) {
        const k = KINDS[o.kind], y = at(o.y), foot = y + k.h / 2;
        if (o.id === r.inside) hutFoot = foot;
        if (foot < -60 || foot - 60 > field.height) continue;
        items.push({ foot, paint: () => drawThing(c, o, foot) });
      }
      const ry = riderOnScreen(field), rfoot = ry + RIDER.h / 2 + 4;
      if (game.over) {
        // Caught: the look's caught scene where you were, in place of you and it.
        items.push({ foot: rfoot, paint: () => stamp(c, caughtFrame(look, clock - caughtAt), r.x, rfoot) });
      } else {
        // Through a hut's door, just behind the cabin's front.
        items.push({ foot: inHut(game) && hutFoot ? hutFoot - 0.5 : rfoot, paint: () => drawRider(c, r.x, rfoot) });
        if (ch.mode === "chasing" || ch.mode === "leaving") {
          const frame = chaserFrame(look, clock, pouncing(game)), foot = at(ch.y) + CHASER.h / 2;
          if (foot > 0) items.push({ foot, paint: () => drawChaser(c, frame, foot) });
        }
      }
      items.sort((a, b) => a.foot - b.foot).forEach((it) => it.paint());
      // The chaser where it can't be seen: coming in, or chasing from above the window.
      const warnFoot = sizeOf(look.chaser.warn).h + 6;
      if (ch.mode === "warning") {
        const p = warnPulse(pulse);
        c.globalAlpha = 0.35 + 0.65 * p;
        stamp(c, look.chaser.warn, ch.x, warnFoot, { grow: 1 + 0.2 * p });
        c.globalAlpha = 1;
      } else if (!game.over && ch.mode === "chasing" && offTop(at(ch.y) + CHASER.h / 2, sizeOf(chaserFrame(look, clock, false)).h)) {
        c.globalAlpha = ch.lost ? 0.45 : 0.9;
        stamp(c, look.chaser.warn, Math.max(16, Math.min(field.width - 16, ch.x)), warnFoot);
        c.globalAlpha = 1;
      }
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
      } else stamp(c, look[o.kind], o.x, foot);
    };
    const shadow = (c: CanvasRenderingContext2D, x: number, foot: number, s: number) => {
      c.fillStyle = SHADOW;
      c.beginPath();
      c.ellipse(x, foot - 1, 9 * s, 3 * s, 0, 0, Math.PI * 2);
      c.fill();
    };
    const drawRider = (c: CanvasRenderingContext2D, x: number, foot: number) => {
      const r = game.rider;
      if (r.down > 0) {
        // Tumbling: the heap turns over and over, slowing as they come to a stop.
        const gone = 1 - r.down / CRASH_LASTS;
        stamp(c, look.tumble, x, foot, { turn: (1 - (1 - gone) ** 2) * Math.PI * 3 * (r.angle < 0 ? -1 : 1) });
        return;
      }
      // In the air (a hop, or off a ramp, higher): lifted off a shadow that shrinks as they rise.
      const ramp = r.air > 0, rise = ramp ? RAMP_RISE : HOP_RISE, up = airHeight(game) * rise;
      if (up > 0) shadow(c, x, foot, 1 - up / rise / 2);
      const pose = ramp ? airPose(look, r.angle, trickNow(game)) : { ...riderFor(look, r.angle), turn: 0 };
      const wobble = r.wobble > 0 ? Math.sin(clock * 40) * 0.18 * (r.wobble / WOBBLE_LASTS) : 0;
      // (↓ is a grab off a ramp, not a tuck.)
      stamp(c, pose.drawing, x, foot - up, { mirrored: pose.mirrored, turn: pose.turn + wobble, squash: !ramp && held.has("ArrowDown") ? TUCKED : 1 });
    };
    const drawChaser = (c: CanvasRenderingContext2D, frame: Drawing, foot: number) => {
      const ch = game.chaser, r = game.rider;
      // Facing the way it's going: at you, or off to the side it's wandering to.
      const left = ch.mode === "leaving" ? ch.x < field.width / 2 : r.x < ch.x - 6;
      if (ch.lost) c.globalAlpha = 0.5;
      stamp(c, frame, ch.x, foot, { mirrored: left });
      if (ch.lost) {
        c.globalAlpha = 1;
        c.fillStyle = look.ink;
        c.textAlign = "center";
        c.textBaseline = "middle";
        c.font = "700 18px ui-monospace, SFMono-Regular, Menlo, monospace";
        c.fillText("?", ch.x, foot - sizeOf(frame).h - 10);
      }
    };

    // ---------- The loop ----------
    let frame = 0, last = performance.now();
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
      if (!airborne(game) && r.down === 0 && !game.over) {
        const prev = tracks[tracks.length - 1];
        if (!prev || lifted || Math.abs(r.y - prev.y) + Math.abs(r.x - prev.x) > 4) tracks.push({ x: r.x, y: r.y, gap: !prev || lifted });
        lifted = false;
      } else lifted = true;
      const top = r.y - riderOnScreen(field) - 20;
      if (tracks.length && tracks[0].y < top) tracks = tracks.filter((p) => p.y >= top);
      // A snowplough throws up a little snow.
      if (y < 0 && r.down === 0 && r.air === 0 && !game.over && r.speed > 60 && Math.random() < dt * 30) spray(r.x, r.y + 8, 1, 60);
      bits = bits.filter((b) => { b.age += dt; b.x += b.vx * dt; b.y += b.vy * dt; b.vy += 300 * dt; b.vx *= 1 - 2 * dt; return b.age < b.life; });
      popups = popups.filter((t) => { t.age += dt; t.y -= 40 * dt; return t.age < 1; });
      callouts = callouts.filter((t) => { t.age += dt; return t.age < 1.5; });
      sheltered = Math.max(0, sheltered - dt);
      pulse = game.chaser.mode === "warning" ? pulse + dt * pulseRate(chaserWarning(game)) : 0;
      if (game.over && !ended && clock - caughtAt >= CAUGHT_SHOW) { ended = true; held.clear(); }
      if (game.best > saved && clock - savedAt >= SAVE_EVERY) save();
      tell(); // (the bar, only when something on it has changed)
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
      {paused ? <PausedPill title={TITLE} says={says} onResume={onResume} onClose={onClose} /> : <>
      {shown.ended && (
        <section className="whiteout-over" role="dialog" aria-label="Run over">
          <h2>{shown.ended}</h2>
          <dl>
            <div><dt>Metres</dt><dd>{shown.metres} m</dd></div>
            <div><dt>Style</dt><dd>{shown.style}</dd></div>
            <div><dt>Score</dt><dd>{shown.score}</dd></div>
            <div><dt>Best</dt><dd>{shown.best}</dd></div>
          </dl>
          {shown.record && <p className="whiteout-record">New best!</p>}
          <button type="button" onClick={reset}>Go again</button>
          <p>or press Enter</p>
        </section>
      )}
      <GameBar title={TITLE} games={GAMES} game="descent" onGame={onGame}
        stats={[
          { label: "Metres", value: `${shown.metres} m`, title: "How far down the slope you've come this run" },
          { label: "Style", value: shown.style, title: "Points for going between a pair of flags, and for tricks off a ramp" },
          { label: "Score", value: shown.score, title: "Metres plus style" },
          { label: "Best", value: shown.best, title: "Your best score, kept in this browser" },
        ]}
        status={shown.status}
        keys={keysFor(shown.footing)}
        resetTitle="Start a new run, on a new slope" onReset={reset} onPause={onPause} onClose={onClose} />
      </>}
    </>
  );
}
