// The Retro Arcade's scene along the bottom of the window: the falling blocks game, left running by
// itself as an arcade cabinet does between players (stack.ts has its rules and its player). Pieces
// drop into the wells along the bottom (none under the Composer), sliding and turning on their
// way down, now and then slammed straight down with a streak behind them; a row full across its well
// flashes, bursts into sparks and goes, with its call over it (DOUBLE, TRIPLE, TETRIS!, which sets
// the lights along the top bar flashing too), and clears in quick succession make a combo. A well
// emptied right out is an ALL CLEAR; one stacked too high goes grey row by row, says GAME OVER, is
// wiped and starts again. The crew at work turn the level up: pieces fall faster and more at a time.
// An expedition finishing drops a piece into every well at once. The best score is kept (this browser).
//
// One canvas, about thirty frames a second, resting while the tab is hidden. Only for looks: it
// takes no clicks, screen readers skip it, and it sits under every menu and dialog. Decor.tsx draws
// it only for the arcade (ambient too: it's what piles up), and not for anyone who has asked for less motion.

import { useEffect, useRef } from "react";
import { storeGet, storeSet } from "../../services/api.service.ts";
import { RUN_DONE } from "../../services/bus.service.ts";
import type { Clear, Ledge } from "../../utils/snowdrift.ts";
import { useMeasured } from "../useRoom.ts";
import { textPixels, textWidth, GLYPH_H } from "./font.ts";
import {
  ALL_CLEAR_BONUS, CALLS, CELL, DEAD, HIGH, KINDS, SKY, TURNS, clearRows, fits, fullRows, isEmpty, junk, landing,
  lock, plan, points, slots, tempo, top, toppedOut, wide, tall as tallOf, type Block, type Grid, type Move, type Slot,
} from "./stack.ts";

export const HI_KEY = "camp-arcade-hi"; // the best score, in this browser
export const FLASH_ATTR = "arcadeFlash"; // on <html> while the lights flash for a TETRIS!
const FRAME_MS = 1000 / 30;
const MOVE_MS = 70;                       // a falling piece turns or slides a block this often
const HARD_ODDS = 0.3;                    // how often a piece, once lined up, is slammed down
const SETTLE_MS = 160;                    // after one lands, before the next may come into its well
const FLASH_MS = 520, BIG_FLASH_MS = 760, BLINK_MS = 80; // full rows flash this long (four at once longer), blinking
const GLINT_MS = 90;                      // a piece shines as it locks
const TRAIL_MS = 170;                     // a slammed piece's streak
const POP_MS = 1400;                      // a call hangs over its well this long, rising
const COMBO_MS = 4_000;                   // clears this close together make a combo
const GREY_MS = 70, HOLD_MS = 1_400, WIPE_MS = 55, RESTART_MS = 1_000; // game over: greying a row, the hold, wiping a row, and the wait
const LIGHTS_MS = 1_400;                  // the lights flash this long for a TETRIS!
const ROOM_OVER = 34;                     // px over the highest a well can be, for the calls

interface Falling { kind: number; turn: number; x: number; y: number; goal: Move; hard: boolean; born: number; nextMove: number; nextFall: number }
interface Well {
  slot: Slot;
  g: Grid;
  piece: Falling | null;
  rest: number;                                         // no piece comes in before this
  flash: { rows: number[]; start: number; until: number } | null;
  glint: { blocks: Block[]; x: number; y: number; until: number } | null;
  over: { start: number; rows: number; greyed: number; wiped: number } | null;
}
interface Spark { x: number; y: number; vx: number; vy: number; colour: number; size: number; born: number; life: number }
interface Pop { x: number; y: number; lines: { text: string; scale: number; colour: number | "rainbow" }[]; born: number }
interface Trail { x: number; w: number; from: number; to: number; colour: number; born: number }

const rand = (a: number, b: number) => a + Math.random() * (b - a);
const key = (s: Slot) => `${s.col}:${s.width}`;

export interface StackGame { place(width: number, boxes: readonly Clear[], ledges: readonly Ledge[]): void; stop(): void }

// Run the game on a canvas until stop(); busy says how many of the crew are at work this moment.
// Exported for the tests.
export function startStack(canvas: HTMLCanvasElement, busy: () => number = () => 0): StackGame {
  const ctx = canvas.getContext("2d");
  if (!ctx) return { place() {}, stop() {} };
  let wells: Well[] = [];
  let sparks: Spark[] = [], pops: Pop[] = [], trails: Trail[] = [];
  let w = 0, h = 0, t = 0;                 // the canvas's size, and the game's own clock (ms; it stops while the tab's hidden)
  let frame = 0, last = 0, stopped = false;
  let nextIn = 600, bag: number[] = [];
  let score = 0, hi = Number(storeGet(HI_KEY)) || 0, beat = false;
  let lastClear = -Infinity, combo = 0, level = tempo(busy()).level;
  let colours: string[] = [], shade = "#140a2e";
  let lightsOff: ReturnType<typeof setTimeout> | undefined;

  // The colours come from the stylesheet (styles/decorations.css), so they follow light and dark.
  const readColours = () => {
    const probe = document.createElement("i");
    probe.style.display = "none";
    canvas.after(probe);
    const read = (v: string, or: string) => { probe.style.color = `var(${v}, ${or})`; return getComputedStyle(probe).color || or; };
    colours = ["transparent", ...[1, 2, 3, 4, 5, 6, 7].map((n) => read(`--arcade-${n}`, "#ff3fb4")), read("--arcade-dead", "#6b5b8f")];
    shade = read("--arcade-shade", shade);
    probe.remove();
  };

  // Where a block is drawn: its left, and its top as the canvas has it.
  const blockX = (well: Well, c: number) => (well.slot.col + c) * CELL;
  const blockY = (well: Well, r: number) => h - well.slot.floor - (r + 1) * CELL;

  const nextKind = () => {
    if (!bag.length) { bag = KINDS.map((_, i) => i); for (let i = bag.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [bag[i], bag[j]] = [bag[j], bag[i]]; } }
    return bag.pop()!;
  };

  const pop = (well: Well, row: number, lines: Pop["lines"]) => {
    pops.push({ x: blockX(well, 0) + (well.slot.width * CELL) / 2, y: blockY(well, row), lines, born: t });
  };

  const gameOver = (well: Well) => {
    well.piece = null;
    well.flash = null;
    well.over = { start: t, rows: Math.max(1, top(well.g)), greyed: 0, wiped: 0 };
    pop(well, Math.min(top(well.g), HIGH - 3), [{ text: "GAME OVER", scale: 2, colour: 5 }]);
  };

  // A piece comes into a well: it starts lined up across the middle, over the stack, and the player
  // has already picked where it's going.
  const spawn = (well: Well): boolean => {
    const kind = nextKind();
    const goal = plan(well.g, kind);
    const blocks = TURNS[kind][0];
    const x = Math.floor((well.slot.width - wide(blocks)) / 2);
    const y = Math.min(HIGH - tallOf(blocks), top(well.g) + SKY);
    if (!goal || !fits(well.g, blocks, x, y)) { gameOver(well); return false; }
    const { fallMs } = tempo(busy());
    well.piece = { kind, turn: 0, x, y, goal, hard: Math.random() < HARD_ODDS, born: t, nextMove: t + MOVE_MS * 2, nextFall: t + fallMs * 1.5 };
    return true;
  };

  const ready = (well: Well) => !well.piece && !well.flash && !well.over && t >= well.rest;

  const land = (well: Well) => {
    const p = well.piece!;
    const blocks = TURNS[p.kind][p.turn];
    lock(well.g, blocks, p.x, p.y, p.kind + 1);
    well.glint = { blocks, x: p.x, y: p.y, until: t + GLINT_MS };
    well.piece = null;
    well.rest = t + SETTLE_MS;
    const full = fullRows(well.g);
    if (full.length) well.flash = { rows: full, start: t, until: t + (full.length >= 4 ? BIG_FLASH_MS : FLASH_MS) };
    else if (toppedOut(well.g)) gameOver(well);
  };

  const flashLights = () => {
    document.documentElement.dataset[FLASH_ATTR] = "";
    clearTimeout(lightsOff);
    lightsOff = setTimeout(() => { delete document.documentElement.dataset[FLASH_ATTR]; }, LIGHTS_MS);
  };

  // The flashing rows go: sparks from every block of them, the points and the call.
  const clear = (well: Well) => {
    const rows = well.flash!.rows;
    well.flash = null;
    for (const r of rows) {
      for (let c = 0; c < well.slot.width; c++) {
        const colour = well.g[r][c];
        for (let k = 0; k < 2; k++) {
          sparks.push({ x: blockX(well, c) + CELL / 2, y: blockY(well, r) + CELL / 2, vx: rand(-70, 70), vy: rand(-230, -70), colour: Math.random() < 0.25 ? 0 : colour, size: Math.random() < 0.5 ? 2 : 3, born: t, life: rand(500, 950) });
        }
      }
    }
    clearRows(well.g, rows);
    const n = rows.length, lvl = tempo(busy()).level;
    let got = points(n, lvl);
    combo = t - lastClear <= COMBO_MS ? combo + 1 : 1;
    lastClear = t;
    const lines: Pop["lines"] = [];
    if (CALLS[Math.min(4, n)]) lines.push({ text: CALLS[Math.min(4, n)], scale: n >= 4 ? 3 : 2, colour: n >= 4 ? "rainbow" : n === 3 ? 6 : 2 });
    if (combo >= 2) lines.push({ text: `COMBO X${combo}`, scale: 2, colour: 4 });
    if (isEmpty(well.g)) { got += ALL_CLEAR_BONUS * lvl; lines.push({ text: "ALL CLEAR", scale: 2, colour: "rainbow" }); }
    lines.push({ text: `+${got}`, scale: 2, colour: 1 });
    score += got;
    if (score > hi) {
      if (hi > 0 && !beat) lines.push({ text: "HI-SCORE!", scale: 2, colour: "rainbow" });
      beat = true;
      hi = score;
      storeSet(HI_KEY, String(hi));
    }
    pop(well, rows[0], lines);
    if (n >= 4) flashLights();
    if (toppedOut(well.g)) gameOver(well);
  };

  // An expedition finished: a piece into every well that can take one, all at once.
  const bonus = () => {
    if (stopped) return;
    const open = wells.filter(ready);
    open.forEach(spawn);
    const mid = open[Math.floor(open.length / 2)];
    if (mid) pop(mid, Math.min(top(mid.g) + SKY + 3, HIGH - 2), [{ text: "STAGE CLEAR!", scale: 2, colour: "rainbow" }]);
    run();
  };

  const stepPiece = (well: Well) => {
    const p = well.piece!;
    const { fallMs } = tempo(busy());
    while (well.piece === p && t >= p.nextMove) {
      p.nextMove += MOVE_MS;
      const turns = TURNS[p.kind];
      if (p.turn !== p.goal.turn) {
        const next = (p.turn + 1) % turns.length;
        if (fits(well.g, turns[next], p.x, p.y)) p.turn = next; else p.goal = { ...p.goal, turn: p.turn, x: p.x };
      } else if (p.x !== p.goal.x) {
        const dx = Math.sign(p.goal.x - p.x);
        if (fits(well.g, turns[p.turn], p.x + dx, p.y)) p.x += dx; else p.goal = { ...p.goal, x: p.x };
      } else if (p.hard) {
        const to = landing(well.g, turns[p.turn], p.x, p.y);
        if (to < p.y) {
          for (let c = 0; c < wide(turns[p.turn]); c++) {
            const rs = turns[p.turn].filter((b) => b[0] === c).map((b) => b[1]);
            trails.push({ x: blockX(well, p.x + c), w: CELL, from: blockY(well, p.y + Math.min(...rs)) + CELL, to: blockY(well, to + Math.min(...rs)) + CELL, colour: p.kind + 1, born: t });
          }
        }
        p.y = to;
        land(well);
      } else break;
    }
    while (well.piece === p && t >= p.nextFall) {
      p.nextFall += fallMs;
      if (fits(well.g, TURNS[p.kind][p.turn], p.x, p.y - 1)) p.y -= 1;
      else land(well);
    }
  };

  const stepOver = (well: Well) => {
    const o = well.over!;
    const greyed = Math.min(o.rows, Math.floor((t - o.start) / GREY_MS));
    for (; o.greyed < greyed; o.greyed++) {
      const r = o.rows - 1 - o.greyed;
      well.g[r] = well.g[r].map((v) => (v ? DEAD : 0));
    }
    const wipeFrom = o.start + o.rows * GREY_MS + HOLD_MS;
    const wiped = Math.max(0, Math.min(o.rows, Math.floor((t - wipeFrom) / WIPE_MS)));
    for (; o.wiped < wiped; o.wiped++) {
      const r = o.rows - 1 - o.wiped;
      for (let c = 0; c < well.slot.width; c++) if (well.g[r][c]) sparks.push({ x: blockX(well, c) + CELL / 2, y: blockY(well, r) + CELL / 2, vx: rand(-30, 30), vy: rand(-60, 0), colour: DEAD, size: 2, born: t, life: rand(300, 600) });
      well.g[r] = well.g[r].map(() => 0);
    }
    if (t >= wipeFrom + o.rows * WIPE_MS + RESTART_MS) {
      well.g = junk(well.slot.width, Math.floor(Math.random() * 3));
      well.over = null;
      well.rest = t + 400;
      pop(well, top(well.g) + 1, [{ text: "READY", scale: 2, colour: 2 }]);
    }
  };

  const step = (dt: number) => {
    t += dt;
    const tp = tempo(busy());
    if (tp.level > level) { const any = wells[Math.floor(Math.random() * wells.length)]; if (any) pop(any, Math.min(top(any.g) + SKY + 2, HIGH - 2), [{ text: `LEVEL ${tp.level}`, scale: 2, colour: 4 }]); }
    level = tp.level;
    for (const well of wells) {
      if (well.over) stepOver(well);
      else if (well.flash) { if (t >= well.flash.until) clear(well); }
      else if (well.piece) stepPiece(well);
      if (well.glint && t >= well.glint.until) well.glint = null;
    }
    // Another piece comes in, into a well picked at random, while fewer than the most are falling.
    if (t >= nextIn) {
      const falling = wells.filter((x) => x.piece).length, open = wells.filter(ready);
      if (falling < tp.most && open.length) spawn(open[Math.floor(Math.random() * open.length)]);
      nextIn = t + rand(...tp.gapMs);
    }
    const s = dt / 1000;
    sparks = sparks.filter((p) => t - p.born < p.life);
    for (const p of sparks) { p.vy += 520 * s; p.x += p.vx * s; p.y += p.vy * s; }
    pops = pops.filter((p) => t - p.born < POP_MS);
    trails = trails.filter((p) => t - p.born < TRAIL_MS);
  };

  // ---------- Drawing ----------

  const block = (x: number, y: number, colour: number, white = false) => {
    ctx.fillStyle = white ? "#ffffff" : colours[colour] ?? colours[1];
    ctx.fillRect(x, y, CELL, CELL);
    if (white) return;
    ctx.fillStyle = "rgba(255,255,255,0.5)";
    ctx.fillRect(x, y, CELL, 1); ctx.fillRect(x, y + 1, 1, CELL - 1);
    ctx.fillStyle = "rgba(0,0,0,0.32)";
    ctx.fillRect(x + 1, y + CELL - 1, CELL - 1, 1); ctx.fillRect(x + CELL - 1, y + 1, 1, CELL - 2);
    ctx.fillStyle = "rgba(255,255,255,0.75)";
    ctx.fillRect(x + 2, y + 2, 1, 1);
  };

  const text = (s: string, cx: number, y: number, scale: number, colour: number | "rainbow", alpha: number) => {
    const left = Math.round(Math.min(Math.max(2, cx - (textWidth(s) * scale) / 2), w - textWidth(s) * scale - 2));
    const px = textPixels(s);
    ctx.globalAlpha = alpha;
    ctx.fillStyle = shade;
    for (const [x, py] of px) ctx.fillRect(left + (x + 1) * scale, y + (py + 1) * scale, scale, scale);
    for (const [x, py] of px) {
      ctx.fillStyle = colour === "rainbow" ? colours[1 + ((Math.floor(t / 90) + Math.floor(x / 4)) % 7)] : colours[colour];
      ctx.fillRect(left + x * scale, y + py * scale, scale, scale);
    }
    ctx.globalAlpha = 1;
  };

  const draw = () => {
    ctx.clearRect(0, 0, w, h);
    for (const tr of trails) {
      ctx.globalAlpha = 0.35 * (1 - (t - tr.born) / TRAIL_MS);
      ctx.fillStyle = colours[tr.colour];
      ctx.fillRect(tr.x + 2, tr.from, tr.w - 4, tr.to - tr.from);
    }
    ctx.globalAlpha = 1;
    for (const well of wells) {
      const flashing = well.flash ? new Set(well.flash.rows) : null;
      const blink = well.flash ? Math.floor((t - well.flash.start) / BLINK_MS) % 2 === 0 : false;
      for (let r = 0; r < HIGH; r++) {
        const row = well.g[r];
        if (!row.some((v) => v)) continue;
        for (let c = 0; c < row.length; c++) if (row[c]) block(blockX(well, c), blockY(well, r), row[c], !!flashing?.has(r) && blink);
      }
      if (well.glint) for (const [c, r] of well.glint.blocks) block(blockX(well, well.glint.x + c), blockY(well, well.glint.y + r), 0, true);
      const p = well.piece;
      if (p) {
        // It blinks in as it arrives.
        ctx.globalAlpha = t - p.born < 160 && Math.floor((t - p.born) / 55) % 2 === 0 ? 0.35 : 1;
        for (const [c, r] of TURNS[p.kind][p.turn]) block(blockX(well, p.x + c), blockY(well, p.y + r), p.kind + 1);
        ctx.globalAlpha = 1;
      }
    }
    for (const s of sparks) {
      ctx.globalAlpha = Math.max(0, 1 - (t - s.born) / s.life);
      ctx.fillStyle = s.colour ? colours[s.colour] : "#ffffff";
      ctx.fillRect(Math.round(s.x), Math.round(s.y), s.size, s.size);
    }
    ctx.globalAlpha = 1;
    for (const p of pops) {
      const age = (t - p.born) / POP_MS;
      const rise = Math.round(age * 26);
      const alpha = age < 0.7 ? 1 : Math.max(0, 1 - (age - 0.7) / 0.3);
      let y = p.y - rise;
      for (const line of [...p.lines].reverse()) {
        y -= (GLYPH_H + 2) * line.scale;
        text(line.text, p.x, Math.max(0, y), line.scale, line.colour, alpha);
      }
    }
  };

  // ---------- Running ----------

  const tick = (now: number) => {
    frame = 0;
    if (stopped || document.hidden) return;
    if (now - last >= FRAME_MS - 1) {
      step(Math.min(now - last, 100));
      last = now;
      draw();
    }
    frame = requestAnimationFrame(tick);
  };
  function run() {
    if (frame || stopped || document.hidden || !wells.length) return;
    last = performance.now();
    frame = requestAnimationFrame(tick);
  }
  const pause = () => { if (frame) cancelAnimationFrame(frame); frame = 0; };
  const onVisible = () => (document.hidden ? pause() : run());

  const resize = (width: number, height: number) => {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    w = width; h = height;
    canvas.width = Math.round(w * dpr); canvas.height = Math.round(h * dpr);
    canvas.style.width = `${w}px`; canvas.style.height = `${h}px`;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.imageSmoothingEnabled = false;
  };

  readColours();
  document.addEventListener("visibilitychange", onVisible);
  window.addEventListener(RUN_DONE, bonus);
  const watch = typeof MutationObserver === "function" ? new MutationObserver(readColours) : null;
  watch?.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme", "data-palette", "data-pack", "data-season"] });
  const scheme = typeof matchMedia === "function" ? matchMedia("(prefers-color-scheme: dark)") : null;
  scheme?.addEventListener?.("change", readColours);

  return {
    // The window's width, the Composer's box and the rails along the bottom (useRoom's useMeasured):
    // the wells are laid out again, each one that's still where it was keeping its stack.
    place(width, boxes, ledges) {
      if (stopped) return;
      const lift = Math.max(0, ...ledges.map((l) => l.top));
      const height = lift + HIGH * CELL + ROOM_OVER;
      const was = new Map(wells.map((x) => [key(x.slot), x]));
      wells = slots(width, boxes, ledges, height).map((slot) => {
        const old = was.get(key(slot));
        if (old) { old.slot = slot; return old; }
        return { slot, g: junk(slot.width, 1 + Math.floor(Math.random() * 3)), piece: null, rest: t + rand(0, 1500), flash: null, glint: null, over: null };
      });
      sparks = []; pops = []; trails = [];
      resize(width, height);
      draw();
      run();
    },
    stop() {
      stopped = true;
      pause();
      clearTimeout(lightsOff);
      delete document.documentElement.dataset[FLASH_ATTR];
      document.removeEventListener("visibilitychange", onVisible);
      window.removeEventListener(RUN_DONE, bonus);
      watch?.disconnect();
      scheme?.removeEventListener?.("change", readColours);
    },
  };
}

// busy: the crew at work now (more of them, a higher level).
export default function Stack({ busy = 0 }: { busy?: number }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const crew = useRef(busy);
  crew.current = busy;
  const { width, boxes, ledges } = useMeasured();
  const game = useRef<StackGame | null>(null);
  useEffect(() => {
    if (!ref.current) return;
    const g = startStack(ref.current, () => crew.current);
    game.current = g;
    return () => { g.stop(); game.current = null; };
  }, []);
  useEffect(() => { game.current?.place(width, boxes, ledges); }, [width, boxes, ledges]);
  return <canvas ref={ref} className="arcade-stack" aria-hidden="true" />;
}
