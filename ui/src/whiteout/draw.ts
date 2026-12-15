// What Whiteout's two games draw alike, Descent (Descent.tsx) and Avalanche (Avalanche.tsx): the
// pictures stamped from looks.ts, the rider (every angle, the tuck, a hop or a ramp's air over
// its shadow, the tricks, the tumble) and the tracks its skis leave, the chaser and its warning
// at the top edge, the snow thrown up, the words floating off it and the call-outs across the
// window; and the small decisions about them that need no canvas (the bar's chase status and
// key hints, the air pose, the warning's pulse).
//
// Each game says where a y is on its screen (`at`): Descent's slope scrolls past a rider who
// stays a third of the way down, and Avalanche's is the window itself, so its `at` is y as it is.

import type { KeyHint } from "../components/GameBar.tsx";
import { PIXEL, chaserFrame, riderFor, sizeOf, spinFrame, type Drawing, type Look } from "./looks.ts";
import { CRASH_LASTS, WOBBLE_LASTS, airHeight, trickNow, type Chaser, type Rider, type Trick } from "./slope.ts";

export const HOP_RISE = 16; // px the rider rises at the top of a hop
export const RAMP_RISE = 34; // …and at the top of a ramp's air
export const TUCKED = 0.86; // how tall the rider's drawn, tucked
export const CAUGHT_SHOW = 1.6; // seconds of the caught scene before the run-over card comes up
export const CAUGHT_FPS = 6; // the caught scene's frames a second
export const SHELTER_SAYS = 2; // seconds the bar says you're safe, after going in at a hut's door
const SHADOW = "rgba(40, 60, 90, 0.22)";
const MONO = "ui-monospace, SFMono-Regular, Menlo, monospace";
export const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
export const TRICK_NAMES: Record<Trick, string> = { spin: "Spin", flip: "Flip", grab: "Grab" };
type Y = (y: number) => number; // where a y is on the screen

// ---------- What's drawn, decided without a canvas ----------
export type Status = { text: string; loud?: boolean };
// The bar's status for the chase, in the look's words; null when it's nowhere about.
export function chaseStatus(g: { over: boolean; chaser: Chaser }, look: Look, sheltered: boolean): Status | null {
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

// ---------- Snow in the air, and words ----------
// A fleck of snow (px, in the game's own y); a word floating up off it; a call-out across the window.
export type Bit = { x: number; y: number; vx: number; vy: number; size: number; color: string; age: number; life: number };
export type Popup = { x: number; y: number; text: string; age: number };
export type Callout = { text: string; age: number };
// n flecks thrown up (and back) from (x, y), in turn through `colors`.
export function spray(bits: Bit[], colors: readonly string[], x: number, y: number, n: number, fast: number) {
  for (let i = 0; i < n; i++) {
    const a = Math.PI + Math.random() * Math.PI, v = 30 + Math.random() * fast;
    bits.push({ x, y, vx: Math.cos(a) * v, vy: Math.sin(a) * v, size: Math.random() < 0.5 ? 2 : 4, color: colors[i % colors.length], age: 0, life: 0.35 + Math.random() * 0.4 });
  }
}
// A moment on: snow falls and slows, words float up, call-outs fade. Each answers what's left.
export const moveBits = (bits: Bit[], dt: number) => bits.filter((b) => { b.age += dt; b.x += b.vx * dt; b.y += b.vy * dt; b.vy += 300 * dt; b.vx *= 1 - 2 * dt; return b.age < b.life; });
export const movePopups = (popups: Popup[], dt: number) => popups.filter((t) => { t.age += dt; t.y -= 40 * dt; return t.age < 1; });
export const moveCallouts = (callouts: Callout[], dt: number) => callouts.filter((t) => { t.age += dt; return t.age < 1.5; });

export function drawBits(c: CanvasRenderingContext2D, bits: Bit[], at: Y) {
  for (const b of bits) { c.globalAlpha = Math.max(0, 1 - b.age / b.life); c.fillStyle = b.color; c.fillRect(b.x - b.size / 2, at(b.y) - b.size / 2, b.size, b.size); }
  c.globalAlpha = 1;
}
// The words: popups where they happened, and call-outs stacked across the window near its top.
export function drawWords(c: CanvasRenderingContext2D, look: Look, popups: Popup[], callouts: Callout[], at: Y, width: number, top: number) {
  c.textAlign = "center";
  c.textBaseline = "middle";
  c.fillStyle = look.ink;
  c.font = `700 13px ${MONO}`;
  for (const t of popups) { c.globalAlpha = Math.max(0, Math.min(1, 1.6 - t.age * 1.6)); c.fillText(t.text, t.x, at(t.y)); }
  c.font = `700 22px ${MONO}`;
  callouts.forEach((t, i) => { if (t.age < 0) return; c.globalAlpha = Math.max(0, Math.min(1, 1.5 - t.age)); c.fillText(t.text, width / 2, top + i * 28 - t.age * 10); });
  c.globalAlpha = 1;
}

// ---------- What falls through the haze ----------
// The look's fall (snow, petals…): flecks in the window's own px, drifting down and swaying, each
// coming back in at the top once it's gone out of the bottom. None with no fall, or reduced motion.
export type Flake = { x: number; y: number; vy: number; phase: number; size: number; color: string };
export function newFall(look: Look, width: number, height: number, rand = Math.random): Flake[] {
  const f = look.fall;
  if (!f || f.count <= 0 || f.colors.length === 0) return [];
  return Array.from({ length: f.count }, (_, i) => ({
    x: rand() * width, y: rand() * height, vy: f.speed * (0.6 + rand() * 0.8), phase: rand() * Math.PI * 2,
    size: (rand() < 0.7 ? 1 : 2) * PIXEL, color: f.colors[i % f.colors.length],
  }));
}
export function moveFall(flakes: Flake[], dt: number, width: number, height: number, rand = Math.random) {
  for (const k of flakes) {
    k.y += k.vy * dt;
    k.phase += dt * 1.6;
    if (k.y > height + k.size) { k.y = -k.size; k.x = rand() * width; }
  }
}
export function drawFall(c: CanvasRenderingContext2D, look: Look, flakes: Flake[]) {
  const sway = look.fall?.sway ?? 0;
  for (const k of flakes) { c.fillStyle = k.color; c.fillRect(Math.round(k.x + Math.sin(k.phase) * sway), Math.round(k.y), k.size, k.size); }
}

// ---------- Pictures ----------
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
export type Stamping = { mirrored?: boolean; turn?: number; squash?: number; grow?: number };
export function stamp(ctx: CanvasRenderingContext2D, d: Drawing, x: number, y: number, o: Stamping = {}) {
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

// ---------- The rider ----------
// A point of the tracks, in the game's own y; gap: the line's broken before it (the rider was off the snow).
export type Track = { x: number; y: number; gap: boolean };
// The tracks: two thin lines behind the rider, broken where they were in the air.
export function drawTracks(c: CanvasRenderingContext2D, look: Look, tracks: Track[], at: Y) {
  c.strokeStyle = look.tracks;
  c.lineWidth = 1.5;
  for (const side of [-3, 3]) {
    c.beginPath();
    tracks.forEach((p, i) => { if (i === 0 || p.gap) c.moveTo(p.x + side, at(p.y)); else c.lineTo(p.x + side, at(p.y)); });
    c.stroke();
  }
}
function shadow(c: CanvasRenderingContext2D, x: number, foot: number, s: number) {
  c.fillStyle = SHADOW;
  c.beginPath();
  c.ellipse(x, foot - 1, 9 * s, 3 * s, 0, 0, Math.PI * 2);
  c.fill();
}
// The rider, their feet at (x, foot). clock: seconds, for a wobble; tucked: ↓ held.
export function drawRider(c: CanvasRenderingContext2D, look: Look, r: Rider, x: number, foot: number, clock: number, tucked: boolean) {
  if (r.down > 0) {
    // Tumbling: the heap turns over and over, slowing as they come to a stop.
    const gone = 1 - r.down / CRASH_LASTS;
    stamp(c, look.tumble, x, foot, { turn: (1 - (1 - gone) ** 2) * Math.PI * 3 * (r.angle < 0 ? -1 : 1) });
    return;
  }
  // In the air (a hop, or off a ramp, higher): lifted off a shadow that shrinks as they rise.
  const ramp = r.air > 0, rise = ramp ? RAMP_RISE : HOP_RISE, up = airHeight({ rider: r }) * rise;
  if (up > 0) shadow(c, x, foot, 1 - up / rise / 2);
  const pose = ramp ? airPose(look, r.angle, trickNow({ rider: r })) : { ...riderFor(look, r.angle), turn: 0 };
  const wobble = r.wobble > 0 ? Math.sin(clock * 40) * 0.18 * (r.wobble / WOBBLE_LASTS) : 0;
  // (↓ is a grab off a ramp, not a tuck.)
  stamp(c, pose.drawing, x, foot - up, { mirrored: pose.mirrored, turn: pose.turn + wobble, squash: !ramp && tucked ? TUCKED : 1 });
}

// ---------- The chaser ----------
// On the snow, its feet at foot: facing the way it's going (at the rider, at riderX, or off to
// the side it's wandering to), faint and puzzled while it's lost you.
export function drawChaser(c: CanvasRenderingContext2D, look: Look, ch: Chaser, frame: Drawing, foot: number, riderX: number, width: number) {
  const left = ch.mode === "leaving" ? ch.x < width / 2 : riderX < ch.x - 6;
  if (ch.lost) c.globalAlpha = 0.5;
  stamp(c, frame, ch.x, foot, { mirrored: left });
  if (ch.lost) {
    c.globalAlpha = 1;
    c.fillStyle = look.ink;
    c.textAlign = "center";
    c.textBaseline = "middle";
    c.font = `700 18px ${MONO}`;
    c.fillText("?", ch.x, foot - sizeOf(frame).h - 10);
  }
}
// The chaser where it can't be seen: coming in (its warning picture pulsing at the top edge, at
// `pulse`, counted in pulses), or chasing from above the window (the same picture, steady, over
// where it is). foot: where its feet are on the screen; over: the run's over (it's in the caught scene).
export function drawChaserAbove(c: CanvasRenderingContext2D, look: Look, ch: Chaser, foot: number, pulse: number, clock: number, over: boolean, width: number) {
  const warnFoot = sizeOf(look.chaser.warn).h + 6;
  if (ch.mode === "warning") {
    const p = warnPulse(pulse);
    c.globalAlpha = 0.35 + 0.65 * p;
    stamp(c, look.chaser.warn, ch.x, warnFoot, { grow: 1 + 0.2 * p });
    c.globalAlpha = 1;
  } else if (!over && ch.mode === "chasing" && offTop(foot, sizeOf(chaserFrame(look, clock, false)).h)) {
    c.globalAlpha = ch.lost ? 0.45 : 0.9;
    stamp(c, look.chaser.warn, Math.max(16, Math.min(width - 16, ch.x)), warnFoot);
    c.globalAlpha = 1;
  }
}
