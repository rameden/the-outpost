// The builders (gremlins.ts) on a canvas: a builder with its ladder and its tools, what's over its
// head, and what it's shouting. Barnstorm's Wreck draws them with this, and so does Whiteout's
// Avalanche, whose builders mend the page you ski through the same way.

import { PAINT, PIXEL } from "./flight.ts";
import { BANG, BUBBLE_LASTS, GREMLIN_DUCK, GREMLIN_FRAMES, HOP, NOTE, TOOL, ladderPhase, onLadder, type Gremlin } from "./gremlins.ts";
import { POWERS } from "./powerups.ts";
import type { Look } from "./skins.ts";

export const WET_PAINT = "#e85d9a"; // what the builders repaint the letters with, whatever colour they were
export const SAWDUST = "#c9a36b";
export type Bubble<G extends Gremlin = Gremlin> = { who: G; text: string; age: number }; // a builder, shouting

// A picture from rows of letters, its middle at (0, 0): every X in `ink`.
export function drawGlyph(g: CanvasRenderingContext2D, rows: string[], px: number, ink: string) {
  g.fillStyle = ink;
  rows.forEach((row, r) => [...row].forEach((ch, c) => { if (ch !== ".") g.fillRect((c - row.length / 2) * px, (r - rows.length / 2) * px, px, px); }));
}

// A builder, with whatever it's carrying or up to. Its boots stay on the ground line under
// (x, y) unless it's up its ladder or mid-jump. look: what it wears (skins.ts); onBreak: a tea
// break is on (tools down, a cup over its head).
const WOOD = "#a8733a", RUNG = "#c49556", STEEL = "#9aa3b2";
export const FEET = 5; // rows from its middle down to its soles
const LADDER_ROWS = 14;
export function drawGremlin(g: CanvasRenderingContext2D, it: Gremlin, look: Look, onBreak = false) {
  const ducking = !onBreak && it.duck > 0;
  const busy = !onBreak && !ducking;
  const tool = it.job ? TOOL[it.job.kind] : null;
  const atJob = it.state === "fix";
  const walking = busy && (it.state === "walk" || it.state === "leave");
  const ladder = onLadder(it);
  // A job from a ladder: stand it up, climb, work at the top, climb down. (Even its tea is had up there.)
  const up = atJob && ladder ? ladderPhase(it) : null;
  const working = busy && atJob && (!up || up.working);
  const { paint: wear, crew } = look;
  const rows = ducking ? crew?.duck ?? GREMLIN_DUCK : (crew?.frames ?? GREMLIN_FRAMES)[walking || (busy && up && !up.working && !up.lean) ? Math.floor(it.clock * 10) % 2 : 0];
  const px = PIXEL, top = (FEET - rows.length) * px;
  const climb = up ? up.rung * px : 0;
  const hop = it.hop > 0 ? Math.sin(Math.PI * (1 - it.hop / HOP)) * 9 : 0; // job done: a little jump
  const box = (c: number, r: number, w: number, h: number, color: string) => { g.fillStyle = color; g.fillRect(c * px, r * px, w * px, h * px); };
  // A ladder, its foot at (0, 0) and the rest of it going up.
  const drawLadder = () => {
    for (let r = -3; r > -LADDER_ROWS; r -= 3) box(-2, r, 4, 1, RUNG);
    box(-3, -LADDER_ROWS, 1, LADDER_ROWS, WOOD); box(2, -LADDER_ROWS, 1, LADDER_ROWS, WOOD);
  };

  g.save();
  g.translate(Math.round(it.x), Math.round(it.y));
  g.scale(it.facing, 1);
  box(-3.5, FEET, 7, 1, "rgba(0, 0, 0, .2)"); // its shadow, at its feet
  if (up) {
    // The ladder: swung up from flat to standing, then planted behind it (and not quite steady).
    g.save();
    g.translate((up.lean ? 0 : Math.sin(it.clock * 11) > 0.8 ? 1 : 0), FEET * px);
    g.rotate(up.lean * 1.2);
    drawLadder();
    g.restore();
  } else if (working && tool === "brush") {
    box(-8, FEET - 3, 3, 3, STEEL); box(-8, FEET - 3, 3, 1, WET_PAINT); // the paint pot, beside it
  }
  g.translate(0, -climb - hop);
  for (let r = 0; r < rows.length; r++) for (let c = 0; c < rows[r].length; c++) {
    const ch = rows[r][c];
    if (ch === ".") continue;
    g.fillStyle = wear[ch];
    g.fillRect((c - rows[r].length / 2) * px, top + r * px, px, px);
  }
  if (ladder && !atJob) {
    // Not at a job: the ladder's carried under one arm, level, sticking out in front and
    // behind and bouncing as it goes. It's drawn across the body, and then the arm over its
    // top rail, with a hand round it underneath: that's what tucks it in.
    const bounce = walking && Math.floor(it.clock * 10) % 2 ? -1 / 3 : 0;
    const at = FEET - (ducking ? 3 : 4) + bounce; // the row its top rail is at: just under the shoulder
    for (let c = -5; c <= 7; c += 3) box(c, at, 1, 3, RUNG);
    box(-7, at, 16, 1, WOOD); box(-7, at + 2, 16, 1, WOOD);
    box(2, at - 1, 2, 2, wear.T); // the arm over it
    box(2, at + 1, 2, 1, wear.S); // and the hand
  }
  if (working && tool === "hammer") {
    // Its hammer: up, then down on the job.
    if (Math.floor(it.clock * 9) % 2 === 0) { box(4, 1, 3, 1, WOOD); box(7, 0, 2, 3, STEEL); }
    else { box(4, -3, 1, 4, WOOD); box(3, -5, 3, 2, STEEL); }
  } else if (working && tool === "brush") {
    // A paintbrush, dabbing up and down: the letters go back on in whatever's in the pot.
    const dab = Math.floor(it.clock * 8) % 2 ? -2 : 0;
    box(5, -1 + dab, 1, 3, WOOD); box(4.5, -3 + dab, 2, 2, WET_PAINT);
  } else if (working && tool === "saw") {
    // A saw, back and forth.
    const slide = Math.floor(it.clock * 10) % 2;
    box(4 + slide, 0, 2, 3, WOOD); box(6 + slide, 1, 5, 1, "#c9d0da");
    for (let c = 0; c < 5; c += 2) box(6 + slide + c, 2, 1, 1, "#7d8796"); // its teeth
  }
  // Over its head: tea on its break, "!" when a shot has just missed, a tune on the way home.
  g.scale(it.facing, 1); // (not mirrored)
  const overhead = top - 4 * px;
  if (onBreak) { g.translate(0, overhead); drawGlyph(g, POWERS.tea.glyph, 2, POWERS.tea.color); }
  else if (ducking) { g.translate(0, overhead); drawGlyph(g, BANG, px, "#d8402f"); }
  else if (it.state === "leave" && Math.floor(it.clock * 2) % 3 !== 2) {
    g.translate(6 + Math.sin(it.clock * 5) * 3, overhead - Math.abs(Math.sin(it.clock * 4)) * 4);
    drawGlyph(g, NOTE, 2, "#7a4bd6");
  }
  g.restore();
}

// What a builder is shouting: a square speech bubble over its head, kept inside the window (width px across).
export function drawBubble(g: CanvasRenderingContext2D, b: Bubble, width: number) {
  if (b.age > BUBBLE_LASTS - 0.3 && Math.floor(b.age * 14) % 2) return; // it flickers out
  g.font = "bold 11px ui-monospace, Menlo, Consolas, monospace";
  g.textAlign = "left";
  const up = b.who.state === "fix" && onLadder(b.who) ? ladderPhase(b.who).rung * PIXEL : 0;
  const w = Math.ceil(g.measureText(b.text).width) + 12, h = 18;
  const tipX = Math.round(b.who.x), tipY = Math.round(b.who.y) - 8 * PIXEL - up;
  const left = Math.max(4, Math.min(width - w - 4, tipX - Math.round(w / 2))), bottom = Math.max(h + 4, tipY - 5);
  g.fillStyle = PAINT.D; g.fillRect(left - 2, bottom - h - 2, w + 4, h + 4);
  g.fillRect(Math.max(left + 2, Math.min(left + w - 8, tipX - 3)), bottom, 6, 5); // its tail
  g.fillStyle = "#fffdf5"; g.fillRect(left, bottom - h, w, h);
  g.fillStyle = PAINT.D; g.fillText(b.text, left + 6, bottom - 5);
}
