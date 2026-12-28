// A bank of what falls on the top edge of the Composer's box (a pack that has one says so:
// Pack.bank), which the pointer going along through it moves (touch.ts has the rules). What falls
// settles along the box's top edge a pixel at a time, quicker than on the drift and faster still
// while the crew are at work, as deep as the day of the season allows, and is kept between reloads.
//
// Winter's snow is rolled into a ball: it gathers what it passes, grows, and leaves the edge bare
// behind it, to fill again as more falls. Left alone a few seconds the ball sinks back into the bank
// where it stands; rolled to either end of the box it drops off the corner and breaks up.
//
// Autumn's leaves, Spring's petals, New Year's confetti and Halloween's sweets are kicked up: the
// top of what the pointer goes through flies up the way it was going and comes down a little way
// on (the light ones flutter, the sweets drop and bounce), so a stretch is thinned and never bared.
// What's kicked past either end of the box is gone.
//
// It's a thing of its own: the drift along the bottom of the window (Ground.tsx) is neither read nor
// changed by it. One canvas, placed over the box's top edge from where the box is measured to be, at
// the drift's level: over the page, under every menu, dialog and view. Nothing of it is drawn by
// React. It shows only while nothing else stands on the box (a run's status, a reply's bar, what's
// waiting), so it never covers what you read or press there: it goes out in steps when something
// comes to stand there, and comes back the same way (styles/scenes.css), rather than all at once.
//
// Only for looks: it takes no clicks, changes no cursor, and screen readers skip it. It moves for a
// mouse or a pen with no button held, and not while the pointer's over a control, a menu or a dialog,
// or anything laid over the page. For anyone who has asked for less motion it gathers in a lump every
// half minute and the pointer moves none of it.

import { useEffect, useRef } from "react";
import { storeGet, storeSet } from "../services/api.service.ts";
import { DRIFT_PX as PX } from "../utils/snowdrift.ts";
import { fall, fallPerSecond, resample } from "./drift.ts";
import type { Pack } from "./scene.ts";
import { ballCells, bankCaps, bankRows, bounced, inSnow, kick, leaving, put, radius, reach, roll, slump, take, type Ball, type Hand } from "./touch.ts";
import { dayOf } from "./useDrift.ts";
import { KEEP_CLEAR, useDepth } from "./useRoom.ts";
import "../styles/scenes.css";

type Of = NonNullable<Pack["bank"]>;

const TICK_MS = 400, STILL_TICK_MS = 30_000; // how often what falls lands (less motion: in a lump, now and then)
const FALLS = 3;                       // it builds up this many times as fast as the drift along the bottom does: a pixel's depth all
                                       // along the box every fifty seconds idle, every thirteen with one of the crew at work
const SAVE_MS = 5_000;
const LOOK_MS = 1_000;                 // the box is looked for again this often (it comes and goes with the page)
const MOST_AWAY_MS = 600_000;          // what fell while the page was hidden, counted up to this long
const KEEP_DAYS = 3;                   // a bank kept longer ago than this starts afresh
export const REST_MS = 3_000;          // a ball left alone stands this long, then sinks back into the bank...
export const SLUMP_MS = 450;           // ...over this long
const OFF_PX_MS = 0.22;                // how fast one rolls on off the end by itself (page px a ms)
const CATCH_PX_MS = 1.4;               // how fast one left standing rolls over to a pointer that's gone along the edge somewhere else,
const CATCH_FROM = 24;                 // when that's further off than this beyond its reach (nearer, it's there at once)
const GRAVITY = 0.0014;                // page px a ms, each ms: a ball off the end, and its bits
const BURSTS_AT = 30;                  // px below the box's top edge that a falling ball breaks up
const BITS_MOST = 48, BIT_MS = [320, 620] as const;
const BELOW = 6, ABOVE = 12;           // px under the edge and over the snow (or the ball) that the pointer still has it
const SIDE = 60, DROP = 110;           // the canvas's room beside the bank and below the edge, for a ball going off the end
const KICK_REACH = 2 * PX;             // a kick takes the top of what's this near the pointer's way, either side
const KICK_ROOM = 84;                  // the canvas's room over the edge for what's kicked up
const KICK_GRAVITY = 0.0009;           // page px a ms, each ms: lighter than a ball's, and it only comes down as fast as the pack says
const KICK_DRAG = 0.003;               // how much of its way along it loses each ms
const KICK_FASTEST = 2;                // a pointer going faster than this (page px a ms) kicks no harder
const FLYING_MOST = 140;               // this many in the air at once: past it, nothing more is kicked up

// What the pointer's over that nothing's to move under.
const CONTROLS = [
  "a[href]", "button", "input", "textarea", "select", "summary", "label", "dialog", '[contenteditable]:not([contenteditable="false"])',
  '[tabindex]:not([tabindex="-1"])', '[aria-modal="true"]',
  ...["button", "link", "menu", "menuitem", "menuitemradio", "dialog", "alertdialog", "listbox", "option", "tab", "switch", "slider", "textbox", "combobox", "treeitem"].map((r) => `[role="${r}"]`),
].join(", ");

// The colours scattered through it (a pack's flecks), as GroundView.tsx scatters them through the
// drift: the same seeded pattern over and over, a tile twelve pixels square with `count` of them in
// it. The colour at a column and a row up from the edge, or none there.
const FLECK_TILE = 12, FLECKS = 16;
export function flecked(colours: readonly string[] | undefined, count = FLECKS): (column: number, row: number) => string | null {
  if (!colours?.length) return () => null;
  let seed = 7;
  const roll = (n: number) => { seed = (seed * 9301 + 49297) % 233280; return Math.floor((seed / 233280) * n); };
  const tile = new Map<number, string>();
  for (let i = 0; i < count; i++) tile.set(roll(FLECK_TILE) * FLECK_TILE + roll(FLECK_TILE), colours[i % colours.length]);
  return (column, row) => tile.get((((column % FLECK_TILE) + FLECK_TILE) % FLECK_TILE) * FLECK_TILE + (((row % FLECK_TILE) + FLECK_TILE) % FLECK_TILE)) ?? null;
}

// Where the box is, in page px: its sides, its top edge, and how round its corners are (the bank
// keeps that far in from each side).
export interface Box { left: number; right: number; top: number; inset: number }

// The Composer's box that's drawn now: the first one on the page that is.
export const boxDrawn = (): Element | undefined => [...document.querySelectorAll(KEEP_CLEAR)].find((el) => { const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0; });

// Where it is. null when there's none, or when something else in its dock stands on it (the status
// line, a reply's bar, the rows that wait): the bank would cover that.
export function boxNow(el: Element | undefined = boxDrawn()): Box | null {
  if (!el) return null;
  const r = el.getBoundingClientRect();
  for (let at: Element | null = el, up = 0; at && up < 6 && !at.classList.contains("pc-dock"); at = at.parentElement, up++) {
    for (let s = at.previousElementSibling; s; s = s.previousElementSibling) {
      const on = s.getBoundingClientRect();
      if (on.height > 0 && on.width > 0 && on.bottom > r.top - 40 && on.bottom <= r.top + 2 && on.right > r.left && on.left < r.right && !/^(absolute|fixed)$/.test(getComputedStyle(s).position)) return null;
    }
  }
  return { left: Math.round(r.left), right: Math.round(r.right), top: Math.round(r.top), inset: Math.ceil((parseFloat(getComputedStyle(el).borderTopLeftRadius) || 0) / PX) * PX };
}

// What was kept under `key` for a bank this long, or a fresh one, half full: the first time, and when
// what was kept is more than KEEP_DAYS old.
function kept(key: string, caps: readonly number[], now = new Date()): number[] {
  try {
    const was = JSON.parse(storeGet(key) ?? "null") as { h?: unknown; day?: unknown } | null;
    const m = typeof was?.day === "string" ? /^(\d{4})-(\d{2})-(\d{2})$/.exec(was.day) : null;
    const days = m ? Math.round((new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime() - new Date(+m[1], +m[2] - 1, +m[3]).getTime()) / 86_400_000) : 0;
    const h = was?.h;
    if (days <= KEEP_DAYS && Array.isArray(h) && h.length > 0 && h.every((n) => Number.isInteger(n) && n >= 0 && n < 100)) return resample(h as number[], caps.length).map((n, i) => Math.min(n, caps[i]));
  } catch { /* not kept, or not readable: start afresh */ }
  return caps.map((c) => Math.ceil(c / 2));
}

export interface BankRun {
  place(box: Box | null, rows: number): void; // where the box is now (null: nowhere the bank can show), and how deep the bank may get today
  stop(): void;
}

// Keep a bank on a canvas until stop(). busy: how many of the crew are at work this moment. still: less
// motion. fleck: the colour scattered through it at a column and a row, if any. Exported for the tests.
export function startBank(canvas: HTMLCanvasElement, of: Of, { busy = () => 0, still = false, fleck = () => null }: { busy?: () => number; still?: boolean; fleck?: ReturnType<typeof flecked> } = {}): BankRun {
  const most = "ball" in of ? of.ball : 0, kicks = "kick" in of ? of.kick : null;
  const over = kicks ? KICK_ROOM : (most * 2 + 1) * PX; // (the canvas's room over the edge: a ball at its biggest and a pixel, or what's kicked up)
  let heights: number[] | null = null, caps: number[] = [];
  let box: Box | null = null, rows = 0, left = 0, width = 0; // where the bank's own left end is on the page, and how long it is
  let ball: Ball | null = null;
  let holding = false;                    // the pointer has it, and keeps it while it stays by the edge
  let aim: number | null = null;          // where one left standing is rolling over to: where the pointer was last, along the edge
  let off: -1 | 0 | 1 = 0;                // rolling on off an end by itself
  let movedAt = 0, sinking = 0;           // when it was last rolled; how fast it's sinking back (pixels a ms), once it is
  let dropped: { ball: Ball; y: number; vx: number; vy: number } | null = null; // one off the end, falling: its foot's height over the edge
  let bits: { x: number; y: number; vx: number; vy: number; born: number; life: number; lit: boolean }[] = [];
  let flying: { x: number; y: number; vx: number; vy: number; born: number; phase: number; colour: string | null }[] = []; // kicked up, and coming down (colour: a fleck's, or the body's own)
  let was: { x: number; y: number; t: number } | null = null; // where the pointer last was, and when, while it was by the edge
  let frame = 0, last = 0, lastTick = Date.now(), owed = 0, dirty = false, stopped = false;
  let ctx: CanvasRenderingContext2D | null | undefined;
  let body = "#fbfdff", rim = "#c3d9ea";
  let under: EventTarget | null = null, inWay = false;

  const lying = () => ({ heights: heights!, caps, px: PX });
  const hand: Hand = {
    take: (x, r, keep) => { const n = take(lying(), x, r, keep); if (n) dirty = true; return n; },
    put: (column, count) => { const n = put(lying(), column, count); if (n) dirty = true; return n; },
  };

  // Its own colours, from the scene's stylesheet: they differ light and dark, so they're read again
  // when the theme changes, and each time the box is looked for (a pack's stylesheet comes with the
  // pack, and may not be in yet when the bank starts).
  const colours = () => {
    const style = getComputedStyle(canvas);
    const b = style.getPropertyValue("--ground-body").trim() || body, r = style.getPropertyValue("--ground-rim").trim() || rim;
    if (b === body && r === rim) return;
    body = b; rim = r;
    draw();
  };

  // Whether what the pointer's over is in the way: a control (or in one), or something that stands
  // above the bank's layer (a menu, a view, a toast). Asked again only when it's over something else.
  const blocked = (target: EventTarget | null): boolean => {
    if (target === under) return inWay;
    under = target;
    inWay = false;
    if (!(target instanceof Element)) return false;
    if (target.closest(CONTROLS)) return (inWay = true);
    const level = Number(getComputedStyle(canvas).zIndex) || 0;
    for (let el: Element | null = target; el && el !== document.documentElement; el = el.parentElement) {
      const s = getComputedStyle(el);
      if (s.position !== "static" && Number(s.zIndex) > level) return (inWay = true);
    }
    return false;
  };

  // A ball's pixels, its foot `foot` px over the edge.
  const drawBall = (c: CanvasRenderingContext2D, b: Ball, foot: number) => {
    const cells = ballCells(b, most, PX), top = over - foot - cells.cells * PX;
    cells.rows.forEach((row, j) => {
      for (let i = 0; i < row.length; i++) {
        if (row[i] === ".") continue;
        c.fillStyle = row[i] === "l" ? rim : body;
        c.fillRect(SIDE + (cells.left + i) * PX, top + j * PX, PX, PX);
      }
    });
  };

  function draw() {
    if (!box || !heights) return;
    if (ctx === undefined) ctx = canvas.getContext("2d");
    if (!ctx) return;
    const c = ctx, dpr = canvas.width / Math.max(1, width + SIDE * 2);
    c.setTransform(dpr, 0, 0, dpr, 0, 0);
    c.clearRect(0, 0, width + SIDE * 2, over + DROP);
    heights.forEach((h, i) => {
      if (h <= 0) return;
      c.fillStyle = body;
      c.fillRect(SIDE + i * PX, over - h * PX, PX, h * PX);
      for (let j = 0; j < h - 1; j++) {
        const f = fleck(i, j);
        if (f) { c.fillStyle = f; c.fillRect(SIDE + i * PX, over - (j + 1) * PX, PX, PX); }
      }
      c.fillStyle = fleck(i, h - 1) ?? rim; // (its top pixel: the rim, or a fleck lying on it)
      c.fillRect(SIDE + i * PX, over - h * PX, PX, PX);
    });
    if (ball) drawBall(c, ball, 0);
    if (dropped) drawBall(c, dropped.ball, dropped.y);
    const now = performance.now();
    for (const b of bits) {
      c.globalAlpha = Math.max(0, 1 - Math.floor(((now - b.born) / b.life) * 4) / 4); // (it fades a step at a time)
      c.fillStyle = b.lit ? rim : body;
      c.fillRect(SIDE + Math.round(b.x), over - Math.round(b.y) - PX, PX, PX);
    }
    c.globalAlpha = 1;
    for (const f of flying) {
      c.fillStyle = f.colour ?? body;
      c.fillRect(SIDE + Math.round(swayed(f, now) / PX) * PX, over - Math.round(f.y / PX) * PX - PX, PX, PX); // (on the bank's own grid, so it's a pixel of it in the air)
    }
  }

  // Where one that's flying is, side to side: it sways as it comes down.
  const swayed = (f: (typeof flying)[number], now: number) => f.x + (kicks && f.vy < 0 ? Math.sin((now - f.born) / 90 + f.phase) * kicks.sway * Math.min(1, -f.vy / kicks.sink) : 0);

  // Kicked up from where the pointer went, the way it was going and as hard as it went.
  const fling = (from: number, to: number, speed: number) => {
    if (!kicks || !heights) return;
    const dir = Math.sign(to - from), hard = Math.min(KICK_FASTEST, speed) / KICK_FASTEST, now = performance.now();
    const off = new Map<number, number>(); // (how many have come off each column so far: kick takes a column's from its top down)
    for (const column of kick(lying(), from, to, KICK_REACH, FLYING_MOST - flying.length)) {
      const row = heights[column] + (off.get(column) ?? 0);
      off.set(column, (off.get(column) ?? 0) + 1);
      flying.push({
        x: column * PX + PX / 2, y: row * PX, born: now, phase: Math.random() * 6.28, colour: fleck(column, row),
        vx: dir * hard * KICK_FASTEST * kicks.along * (0.4 + Math.random() * 0.6),
        vy: kicks.up * (0.45 + hard * 0.3 + Math.random() * 0.25),
      });
      dirty = true;
    }
    if (flying.length) run();
  };
  // One that's come down lands where it is, at the nearest column with room (in a full bank it's gone).
  const land = (x: number) => { hand.put(Math.min(caps.length - 1, Math.max(0, Math.floor(x / PX))), 1); };

  // Off the end: it falls past the corner, and breaks up a little way down.
  const drop = (b: Ball, dir: -1 | 1) => { dropped = { ball: b, y: 0, vx: dir * OFF_PX_MS, vy: 0 }; };
  const burst = (d: NonNullable<typeof dropped>, now: number) => {
    const cells = ballCells(d.ball, most, PX), all: { x: number; y: number; lit: boolean }[] = [];
    cells.rows.forEach((row, j) => { for (let i = 0; i < row.length; i++) if (row[i] !== ".") all.push({ x: (cells.left + i) * PX, y: d.y + (cells.cells - 1 - j) * PX, lit: row[i] === "l" }); });
    const every = Math.max(1, Math.ceil(all.length / BITS_MOST));
    for (let i = 0; i < all.length; i += every) {
      bits.push({ ...all[i], vx: d.vx * 0.4 + (Math.random() - 0.5) * 0.3, vy: Math.random() * 0.22, born: now, life: BIT_MS[0] + Math.random() * (BIT_MS[1] - BIT_MS[0]) });
    }
  };

  const tick = (now: number) => {
    frame = 0;
    if (stopped) return;
    const dt = Math.min(100, Math.max(0, now - last));
    last = now;
    if (ball && !box) ball = null;
    if (ball) {
      if (off) {
        roll(ball, ball.x + off * OFF_PX_MS * dt, hand, most, PX);
        if (ball.x < 0 || ball.x > width) { drop(ball, off); ball = null; }
      } else if (aim !== null) {
        const from = ball.x, step = CATCH_PX_MS * dt, to = Math.abs(aim - from) <= step ? aim : from + Math.sign(aim - from) * step;
        roll(ball, to, hand, most, PX);
        movedAt = now;
        off = leaving(ball, from, width, most, PX);
        if (to === aim) { aim = null; holding = !!was; } // (there: the pointer has it, if it's still by the edge)
        if (off) { aim = null; holding = false; }
      } else if (now - movedAt >= REST_MS) {
        // It sinks back a share at a time; with nowhere left to put it, what's left is gone.
        sinking ||= Math.max(1, ball.mass) / SLUMP_MS;
        if (!slump(ball, hand, PX, Math.max(1, Math.ceil(sinking * dt))) || ball.mass <= 0) ball = null;
      }
    }
    if (!ball) { holding = false; off = 0; sinking = 0; aim = null; }
    if (dropped) {
      dropped.vy -= GRAVITY * dt;
      dropped.ball.x += dropped.vx * dt;
      dropped.ball.turned += dropped.vx * dt;
      dropped.y += dropped.vy * dt;
      if (dropped.y <= -BURSTS_AT) { burst(dropped, now); dropped = null; }
    }
    for (const b of bits) { b.vy -= GRAVITY * dt; b.x += b.vx * dt; b.y += b.vy * dt; }
    bits = bits.filter((b) => now - b.born < b.life);
    if (kicks && flying.length) {
      const still: typeof flying = [];
      for (const f of flying) {
        f.vy = Math.max(-kicks.sink, f.vy - KICK_GRAVITY * dt);
        f.vx *= Math.max(0, 1 - KICK_DRAG * dt);
        f.x += f.vx * dt;
        f.y += f.vy * dt;
        // Past an end of the box (beyond its corner) there's nothing to land on: it falls by, and is gone.
        const x = swayed(f, now), past = x < -(box?.inset ?? 0) || x > width + (box?.inset ?? 0);
        if (past) { if (f.y > -BURSTS_AT) still.push(f); continue; }
        const top = (heights?.[Math.min(caps.length - 1, Math.max(0, Math.floor(x / PX)))] ?? 0) * PX;
        if (f.vy >= 0 || f.y > top) { still.push(f); continue; }
        // Down: what's hard comes back up off it, lower each time, and lands when it's too slow to.
        const up = bounced(f.vy, kicks.bounce);
        if (up) { f.vy = up; f.y = top; f.vx *= 0.6; still.push(f); }
        else land(x);
      }
      flying = still;
    }
    draw();
    if (ball || dropped || bits.length || flying.length) frame = requestAnimationFrame(tick);
  };
  const run = () => { if (!frame && !stopped) { last = performance.now(); frame = requestAnimationFrame(tick); } };

  // The pointer has it: it rolls to x. One that was left standing some way off rolls over to it first.
  const push = (x: number) => {
    if (ball && (aim !== null || (!holding && Math.abs(x - ball.x) > reach(ball.mass, most, PX) + CATCH_FROM))) {
      aim = x;
      movedAt = performance.now();
      sinking = 0;
      return run();
    }
    ball ??= { x, mass: 0, turned: 0 };
    const from = ball.x;
    roll(ball, x, hand, most, PX);
    if (ball.mass <= 0) { ball = null; holding = false; return; } // nothing there to take
    holding = true;
    movedAt = performance.now();
    sinking = 0;
    off = leaving(ball, from, width, most, PX);
    run();
  };

  const move = (ev: PointerEvent) => {
    if (ev.pointerType !== "mouse" && ev.pointerType !== "pen") return;
    if (!box || !heights) return;
    const x = ev.clientX - left, y = box.top - ev.clientY;
    // Most moves: nowhere near the edge.
    const r = ball ? radius(ball.mass, most) * PX : 0;
    const by = y >= -BELOW && y < Math.max(rows * PX, r * 2) + ABOVE && x >= -SIDE / 2 && x <= width + SIDE / 2;
    const before = was;
    was = by ? { x, y, t: performance.now() } : null;
    if (!by || off) { holding = false; return; }
    // Under a control or a button held nothing moves: a ball it had waits where it is.
    if (ev.buttons || blocked(ev.target)) { holding = false; return; }
    // Going along the edge, not only crossing it on the way to the box.
    const along = !!before && x !== before.x && Math.abs(x - before.x) >= Math.abs(y - before.y);
    if (ball) {
      // It keeps one it has while it stays by the edge. One left standing it takes up again by coming
      // to it, or by going along the edge anywhere: there's the one ball, and it comes over (so what
      // it has cleared stays clear, however the pointer wandered off and back).
      const on = Math.abs(x - ball.x) <= reach(ball.mass, most, PX) + PX && y < r * 2 + PX;
      if (holding || on || along) push(x);
      return;
    }
    if (!along || !(inSnow(heights, PX, x, y) || (kicks && inSnow(heights, PX, before!.x, before!.y)))) return;
    // Going along through it: it's kicked up, or a ball starts.
    if (kicks) fling(before!.x, x, Math.abs(x - before!.x) / Math.max(1, was!.t - before!.t));
    else push(x);
  };

  // What's fallen since the last look lands (it waits while the page is hidden, and lands when it's seen).
  const lands = () => {
    if (document.hidden || !heights) return;
    const t = Date.now(), dt = Math.min(MOST_AWAY_MS, t - lastTick);
    lastTick = t;
    owed += (FALLS * fallPerSecond(heights.length, busy()) * dt) / 1000;
    const n = Math.floor(owed);
    owed -= n;
    if (n && fall(heights, n, caps)) { dirty = true; if (!frame) draw(); }
  };

  // What's in the air comes down where it is (what's past the box's ends is gone).
  const down = () => { if (heights) for (const f of flying) if (f.x >= 0 && f.x <= width) land(f.x); flying = []; };
  // Kept now and then, and as the page goes (a ball that's out goes back first, and what's kicked up comes down, so they're kept too).
  const save = () => { if (dirty && heights) { dirty = false; storeSet(of.kept, JSON.stringify({ h: heights, day: dayOf(new Date()) })); } };
  const leave = () => { if (ball && heights) { slump(ball, hand, PX); ball = null; } down(); save(); };

  const falling = setInterval(lands, still ? STILL_TICK_MS : TICK_MS), saving = setInterval(save, SAVE_MS);
  window.addEventListener("pagehide", leave);
  if (!still) window.addEventListener("pointermove", move, { passive: true });
  const watch = typeof MutationObserver === "function" ? new MutationObserver(colours) : null;
  watch?.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme", "data-palette", "data-pack", "data-season"] });
  const scheme = typeof matchMedia === "function" ? matchMedia("(prefers-color-scheme: dark)") : null;
  scheme?.addEventListener?.("change", colours);

  return {
    place(to, deep) {
      if (stopped) return;
      colours();
      if (box && to && rows === deep && box.left === to.left && box.right === to.right && box.top === to.top && box.inset === to.inset) return;
      if (!to) {
        // Nowhere to show: a ball that's out goes back, and what's in the air is gone. It's drawn so
        // once more, and then it goes out (scenes.css: .out, in steps). With no box, the pointer
        // moves none of it, and it's drawn no more, until it's placed again.
        if (ball && heights) slump(ball, hand, PX);
        down();
        ball = null; dropped = null; bits = []; was = null; holding = false; off = 0;
        draw();
        box = null;
        canvas.classList.add("out");
        return;
      }
      const columns = Math.max(0, Math.floor((to.right - to.left - to.inset * 2) / PX));
      if (!heights || columns !== caps.length || deep !== rows) {
        caps = bankCaps(columns, deep);
        heights = heights ? resample(heights, columns).map((h, i) => Math.min(h, caps[i])) : kept(of.kept, caps);
        if (ball) ball = null; // (laid out for the bank as it was)
      }
      box = to; rows = deep;
      left = to.left + to.inset; width = columns * PX;
      const w = width + SIDE * 2, h = over + DROP, dpr = Math.min(window.devicePixelRatio || 1, 2);
      canvas.width = Math.round(w * dpr); canvas.height = Math.round(h * dpr);
      canvas.style.cssText = `display: block; left: ${left - SIDE}px; top: ${to.top - over}px; width: ${w}px; height: ${h}px;${still ? " transition: none;" : ""}`;
      draw();
      // Back from being out: it comes in by the same steps (laid out first as it was, out, so there's something to come in from).
      if (canvas.classList.contains("out")) { void canvas.offsetWidth; canvas.classList.remove("out"); }
    },
    stop() {
      leave();
      stopped = true;
      if (frame) cancelAnimationFrame(frame);
      clearInterval(falling); clearInterval(saving);
      window.removeEventListener("pagehide", leave);
      window.removeEventListener("pointermove", move);
      watch?.disconnect();
      scheme?.removeEventListener?.("change", colours);
    },
  };
}

// pack: whose bank it is (one with none draws nothing). busy: the crew at work now. still: the page
// has been asked for less motion.
export function Bank({ pack, busy = 0, still = false }: { pack: Pack; busy?: number; still?: boolean }) {
  const of = pack.bank;
  const ref = useRef<HTMLCanvasElement>(null);
  const crew = useRef(busy);
  crew.current = busy;
  const depth = useDepth(pack.depth), rows = of ? bankRows(depth, of.rows) : 0;
  const run = useRef<{ bank: BankRun; look(): void } | null>(null);
  const deep = useRef(rows);
  deep.current = rows;
  useEffect(() => {
    if (!ref.current || !of) return;
    const bank = startBank(ref.current, of, { busy: () => crew.current, still, fleck: flecked(pack.flecks, pack.fleckCount) });
    // The box is measured when the window changes size, when it or its dock does (the box grows as
    // you type; a run's status comes and goes over it), and now and then besides: it's another box
    // on another page. Only what's measured is watched.
    let frame = 0;
    const watched = new Set<Element>();
    const look = () => {
      frame = 0;
      const el = boxDrawn(), dock = el?.closest(".pc-dock");
      const found = new Set([el, dock].filter((e): e is Element => !!e));
      for (const e of found) if (!watched.has(e)) { watched.add(e); sizes?.observe(e); }
      for (const e of watched) if (!found.has(e)) { watched.delete(e); sizes?.unobserve(e); }
      bank.place(boxNow(el), deep.current);
    };
    const soon = () => { if (!frame) frame = requestAnimationFrame(look); };
    const sizes = typeof ResizeObserver === "function" ? new ResizeObserver(soon) : null;
    window.addEventListener("resize", soon);
    const again = setInterval(look, LOOK_MS);
    look();
    run.current = { bank, look };
    return () => { bank.stop(); sizes?.disconnect(); window.removeEventListener("resize", soon); clearInterval(again); if (frame) cancelAnimationFrame(frame); run.current = null; };
  }, [of, still]);
  useEffect(() => { run.current?.look(); }, [rows]);
  if (!of) return null;
  return <canvas ref={ref} className="scene-bank" aria-hidden="true" data-scene={pack.id} />;
}
