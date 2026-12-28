// Santa's sleigh going over the page, Winter's rare one (what it looks like, its path and how a
// present falls are in sleigh.ts). It waits for its window event (finds/Finds.tsx sends it on the
// third bright snowflake), then crosses on a canvas over the page with a sparkle trail behind it,
// drops one or two presents that land on the drift (or the window's bottom where there's none),
// and goes once they've sat a while. Only for looks: screen readers skip it and it takes no clicks.

import { useEffect, useRef, useState } from "react";
import { KEEP_CLEAR } from "../scenes/useRoom.ts";
import { PX } from "./moves.ts";
import { BACK_PAINT, DEER, GIFT, GIFT_PX, NOSE, PAINT, SACK, SLEIGH, SLEIGH_ART, TAIL, TEAM_H, TEAM_W, TRAIL, drop, fall, onPage, place, plan, shows, team, type Flight, type Gift } from "./sleigh.ts";

const READ_MS = 1_000; // how often a present on the drift looks at it again

interface Spark { x: number; y: number; vx: number; vy: number; age: number; ms: number; colour: string }

export function Sleigh({ rand = Math.random }: { rand?: () => number }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const [flight, setFlight] = useState<Flight | null>(null);

  // Sent over: one at a time (asked again while it's out, it's already coming).
  useEffect(() => {
    const go = () => setFlight((was) => was ?? plan(window.innerWidth, window.innerHeight, rand, overDrift()));
    window.addEventListener(SLEIGH, go);
    return () => window.removeEventListener(SLEIGH, go);
  }, [rand]);

  useEffect(() => {
    const canvas = ref.current, c = canvas?.getContext("2d");
    if (!flight || !canvas || !c) return;
    const w = window.innerWidth, h = window.innerHeight, dpr = window.devicePixelRatio || 1;
    canvas.width = Math.round(w * dpr);
    canvas.height = Math.round(h * dpr);
    let floor = driftTop(h), read = 0;
    const gifts: Gift[] = [], sparks: Spark[] = [];
    let t = 0, last = 0, frame = 0, painted = "";

    // Its time is its own, added up a frame at a time: a hidden tab gets no frames, and a flight
    // timed by the clock would come back past its end with a present never dropped.
    const tick = (now: number) => {
      const dt = last ? Math.min(50, now - last) : 0;
      last = now; t += dt;
      const u = t / flight.ms, trailing = sparks.length > 0;
      const p = u <= 1 ? place(flight, u) : null;
      if (p) {
        const tail = onPage(p, flight.dir, TAIL);
        sparks.push({ x: tail.x, y: tail.y, vx: (rand() - 0.5) * 0.03 - flight.dir * 0.02, vy: (rand() - 0.6) * 0.03, age: 0, ms: 500 + rand() * 400, colour: TRAIL[Math.floor(rand() * TRAIL.length)] });
        const sack = onPage(p, flight.dir, SACK), next = flight.drops[gifts.length];
        if (next !== undefined && (sack.x - next) * flight.dir >= 0) gifts.push(drop(sack, flight.dir, flight.paper[gifts.length]));
      }
      // The drift changes under a present that's sitting on it (it settles, builds up, gets
      // shovelled): read it again now and then, and keep the present on top.
      if (t - read > READ_MS) {
        floor = driftTop(h); read = t;
        for (const g of gifts) if (g.landed !== null) g.y = floor(g.x + GIFT_PX / 2) - GIFT_PX;
      }
      for (const g of gifts) fall(g, dt, t, floor);
      // The canvas is the whole window, so it's painted only when something on it has changed: a
      // present just sitting there is left as it was.
      const look = gifts.map((g) => `${Math.round(g.x)},${Math.round(g.y)},${shows(g, t)}`).join(" ");
      if (p || trailing || look !== painted) { paint(p, dt); painted = look; }
      // Gone once it's crossed, its presents have gone and its trail's out.
      if (!p && gifts.every((g) => shows(g, t) === 0) && !sparks.length) { setFlight(null); return; }
      frame = requestAnimationFrame(tick);
    };
    const paint = (p: ReturnType<typeof place> | null, dt: number) => {
      c.setTransform(dpr, 0, 0, dpr, 0, 0);
      c.clearRect(0, 0, w, h);
      if (p) drawTeam(c, p, flight.dir, t);
      for (const g of gifts) {
        c.globalAlpha = shows(g, t);
        pixels(c, GIFT, g.x, g.y, false, (ch) => (ch === "C" ? g.paper : PAINT[ch]));
      }
      c.globalAlpha = 1;
      for (let i = sparks.length - 1; i >= 0; i--) {
        const s = sparks[i];
        s.age += dt;
        if (s.age > s.ms) { sparks.splice(i, 1); continue; }
        s.vy += 0.0003 * dt; s.x += s.vx * dt; s.y += s.vy * dt;
        c.globalAlpha = 1 - s.age / s.ms;
        c.fillStyle = s.colour;
        c.fillRect(Math.round(s.x / PX) * PX, Math.round(s.y / PX) * PX, PX, PX);
      }
      c.globalAlpha = 1;
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [flight, rand]);

  return flight ? <canvas ref={ref} className="sleigh" aria-hidden="true" data-presents={flight.drops.length} /> : null;
}

// A drawing, a pixel (PX square) a letter, from its top left; mirrored, it faces left.
function pixels(c: CanvasRenderingContext2D, rows: readonly string[], x: number, y: number, mirror: boolean, paint: (ch: string) => string | undefined) {
  const wide = Math.max(...rows.map((row) => row.length));
  x = Math.round(x); y = Math.round(y);
  rows.forEach((row, j) => {
    for (let i = 0; i < wide; i++) {
      const ch = row[mirror ? wide - 1 - i : i];
      const colour = ch && ch !== "." ? paint(ch) : undefined;
      if (!colour) continue;
      c.fillStyle = colour;
      c.fillRect(x + i * PX, y + j * PX, PX, PX);
    }
  });
}

// The team at p, facing dir, leaning with its path: the harness first, then the reindeer, then the sleigh.
function drawTeam(c: CanvasRenderingContext2D, p: { x: number; y: number; tilt: number }, dir: -1 | 1, t: number) {
  const mirror = dir < 0, X = (lx: number, w = 0) => p.x + (mirror ? TEAM_W - lx - w : lx);
  const deer = team(t), lit = Math.floor(t / 260) % 2 === 0;
  c.save();
  c.translate(p.x + TEAM_W / 2, p.y + TEAM_H / 2);
  c.rotate(p.tilt);
  c.translate(-p.x - TEAM_W / 2, -p.y - TEAM_H / 2);
  c.strokeStyle = PAINT.Y;
  c.lineWidth = 2;
  c.beginPath();
  c.moveTo(X(19 * PX), p.y + 26);
  for (const d of deer.filter((one) => !one.back)) { c.lineTo(X(d.x + 2 * PX), p.y + d.y + 15); c.lineTo(X(d.x + 12 * PX), p.y + d.y + 15); }
  c.stroke();
  for (const d of deer) {
    const paint = d.back ? BACK_PAINT : PAINT;
    pixels(c, DEER[d.frame], X(d.x, 15 * PX), p.y + d.y, mirror, (ch) => (ch === "N" && d.rudolph ? (lit ? NOSE.on : NOSE.off) : paint[ch]));
  }
  pixels(c, SLEIGH_ART, X(0, 20 * PX), p.y, mirror, (ch) => PAINT[ch]);
  c.restore();
}

// Where something stands over the drift (the Composer: what the drift keeps clear of, scenes/useRoom.ts),
// from its left to its right.
function overDrift(): [number, number][] {
  return [...document.querySelectorAll(KEEP_CLEAR)].flatMap((el): [number, number][] => {
    const r = el.getBoundingClientRect();
    return r.width && r.height ? [[r.left, r.right]] : [];
  });
}

// The top of the drift at x (page px from the window's top), read off the drift's own drawing
// (scenes/GroundView.tsx) a column at a time and kept; the window's bottom where there's no drift.
function driftTop(bottom: number): (x: number) => number {
  const svg = document.querySelector<SVGSVGElement>("svg.scene-ground"), body = svg?.querySelector<SVGPathElement>(".scene-body");
  if (!svg || !body || typeof body.isPointInFill !== "function" || typeof DOMPoint !== "function") return () => bottom;
  const box = svg.getBoundingClientRect(), kept = new Map<number, number>();
  return (x) => {
    const col = Math.round(x / PX);
    let top = kept.get(col);
    if (top === undefined) {
      top = bottom;
      for (let y = 0; y < box.height; y += PX) if (body.isPointInFill(new DOMPoint(col * PX - box.left, y + 1))) { top = box.top + y; break; }
      kept.set(col, top);
    }
    return top;
  };
}
