// Avalanche, on screen: Whiteout's second game (its rules are laps.ts, the page under the rider
// ground.ts). The page itself is the slope, under a thin haze (games.ts's HAZE): the rider comes
// in at the top of the window, skis down it, and out of the bottom is in at the top again, a lap,
// each a little faster. Nothing scrolls; the canvas is drawn in the window's own px.
//
// The keys are Descent's (keys.ts), and so is the rider, drawn the same way (draw.ts): the angles,
// the tuck, a hop or a heading's air over its shadow, the tricks, the tumble, the tracks. What
// it skis into on the page (a Piste) gets a touch each: a spray in the colour of whatever it
// ploughed through, a bigger one of snow on a crash into something solid, a trick's name and
// points off a heading and the jump's total on landing, and a call-out each lap. This lap's hut,
// if it has one, stands where laps.ts put it, and the chaser and its warning are drawn as in
// Descent, from above the window too.
//
// Before the rider gets there, the page is marked (the Piste's marks(), taken at the start of each
// lap, on resize and on coming back from a pause): orange netting round everything solid, a blue
// line under every heading with a kicker at its left end (games.ts's MARK, the same in every look).
// The netting flashes red for a moment on a crash into it, and a mark goes while what it's on is
// ploughed away with what holds it (and comes back when that's mended).
//
// The builders are Barnstorm's (egg/gremlins.ts), with the Piste as the site they mend: they turn
// out once something's down, more the more there is (crewFor, SPAWN_EVERY), and put the page back
// as the Wreck's do, drawn by egg/builders.ts. Ski into one on the snow (not in the air) and it's
// knocked flat, with a shout and BUILDER_POINTS of style; it drops what it was on, lies there a
// moment, and gets up and back to work (and can't be knocked again for a little while after).
//
// The page is never changed for real: pausing puts it back for now (and it's usable, keys and
// all) and resuming takes it apart again as it was; Reset puts it back and starts a new run;
// landing (Esc), switching to Descent and leaving put it back for good. Caught, the look's caught
// scene plays, then the run-over card (RunOver.tsx), as in Descent. The best is kept in this
// browser under camp-whiteout-avalanche-best, apart from Descent's.

import { useCallback, useEffect, useRef, useState } from "react";
import { storeGet, storeSet } from "../services/api.service.ts";
import { GameBar, PausedPill, type Legend } from "../components/GameBar.tsx";
import { usePause } from "../hooks/usePause.ts";
import { seasonNow } from "../stores/themes.store.ts";
import { PIXEL as BUILDER_PIXEL } from "../egg/flight.ts";
import { FEET, drawBubble, drawGremlin, type Bubble } from "../egg/builders.ts";
import {
  BUBBLES_MAX, BUBBLE_LASTS, CHATTER, GREMLIN_PAINT, HEAD_START, HUSH, QUOTES, SPAWN_EVERY,
  crewFor, dropJob, newGremlin, pickLine, stepGremlin,
  type Box as Mended, type Gremlin, type QuoteKind,
} from "../egg/gremlins.ts";
import type { Look as Wear } from "../egg/skins.ts";
import type { Wreck } from "../egg/targets.ts";
import {
  CAUGHT_SHOW, RAMP_RISE, SHELTER_SAYS, TRICK_NAMES, cap, caughtFrame, chaseStatus, drawBits, drawChaser, drawChaserAbove, drawRider,
  drawTracks, drawWords, keysFor, moveBits, moveCallouts, movePopups, pulseRate, spray as throwUp, stamp,
  type Bit, type Callout, type Footing, type Popup, type Status, type Track,
} from "./draw.ts";
import { GAMES, HIT_FLASH, MARK, MARK_FILL, TITLE, type GameProps } from "./games.ts";
import { Piste, type Mark, type Marks } from "./ground.ts";
import { SkiKeys } from "./keys.ts";
import { airborne, chaserWarning, inHut, knock, newRun, pouncing, stepRun, type LapEvent, type Run } from "./laps.ts";
import { chaserFrame, lookFor, type Look } from "./looks.ts";
import { RunOver } from "./RunOver.tsx";
import { CHASER, KINDS, RIDER, overlaps, riderBox, type Box, type Field } from "./slope.ts";

export const BEST = "camp-whiteout-avalanche-best";
const BAR = 34; // the bar's height (styles/games.css): the slope stops above it
const SAVE_EVERY = 1; // seconds between writes of a rising best (and always on pause, Reset, caught and leaving)
export const KNOCKED_FOR = 1.4; // seconds a knocked builder lies flat before it gets up
export const KNOCK_AGAIN = 3; // seconds from being knocked before it can be again
// What the builders wear: the dwarves' own for now, whatever the decoration (part 4 dresses them for each).
const BUILDERS: Wear = { paint: GREMLIN_PAINT };
// What one shouts when it's skied into: its lines for a near miss, less the one that says it was.
export const KNOCKED_LINES = QUOTES.miss.filter((l) => l !== "Missed me!");
const SPARKS = ["#ffffff", "#ffd84a"]; // off something a builder's just put back
// What the marks mean, in the bar beside the keys.
export const LEGEND: Legend[] = [
  { color: MARK.solid, drawn: "box", says: "orange: crash", title: "Orange netting: something solid. Ski round it, or hop over (Space)." },
  { color: MARK.ramp, drawn: "line", says: "blue: jump", title: "A blue line: a heading, a ramp into the air. Trick off it with the arrows." },
];
export const KICKER = { w: 10, h: 6 }; // the little wedge at a heading's left end, standing on its line
const newSeed = () => Math.floor(Math.random() * 2 ** 32);
const storedBest = () => Number(storeGet(BEST)) || 0;

// ---------- Knocking a builder over, decided without a canvas ----------
type Builder = Gremlin<Wreck>;
// A builder's box: about its body, from its hat to its boots (it's drawn at egg/flight.ts's
// PIXEL, with its middle at (x, y)).
export const builderBox = (g: Pick<Gremlin, "x" | "y">): Box => ({ x: g.x, y: g.y, w: 20, h: 26 });
// Whether the rider's skiing into it right now: on the snow (a hop or a heading's air goes over),
// not tumbling, and the run not over.
export const knocks = (run: Run, g: Pick<Gremlin, "x" | "y">) =>
  !run.over && run.rider.down === 0 && !airborne(run) && overlaps(riderBox(run.rider), builderBox(g));

// ---------- The marks, drawn ----------
// Under everything else on the canvas (and over the haze): each solid thing in orange netting, a
// 2px square border over a faint orange tint, red while `hit` says so; each heading a 2px blue line
// along its bottom with a kicker at its left end. Square corners only. shows: whether a mark's thing
// is still there (not ploughed away with what holds it).
export function drawMarks(c: CanvasRenderingContext2D, marks: Marks, shows: (m: Mark) => boolean, hit: (id: number) => boolean) {
  c.save();
  c.lineWidth = 2;
  c.lineJoin = "miter";
  for (const m of marks.solids) {
    if (!shows(m)) continue;
    const left = Math.round(m.x - m.w / 2), top = Math.round(m.y - m.h / 2), w = Math.round(m.w), h = Math.round(m.h);
    const color = hit(m.id) ? MARK.hit : MARK.solid;
    c.globalAlpha = MARK_FILL;
    c.fillStyle = color;
    c.fillRect(left, top, w, h);
    c.globalAlpha = 1;
    c.strokeStyle = color;
    c.strokeRect(left + 1, top + 1, w - 2, h - 2);
  }
  c.fillStyle = MARK.ramp;
  for (const m of marks.ramps) {
    if (!shows(m)) continue;
    const left = Math.round(m.x - m.w / 2), bottom = Math.round(m.y + m.h / 2), w = Math.round(m.w);
    c.fillRect(left, bottom - 2, w, 2);
    c.beginPath();
    c.moveTo(left, bottom - 2);
    c.lineTo(left + KICKER.w, bottom - 2);
    c.lineTo(left + KICKER.w, bottom - 2 - KICKER.h);
    c.closePath();
    c.fill();
  }
  c.restore();
}

type Shown = {
  lap: number; flattened: number; style: number; score: number; best: number; record: boolean;
  status: Status | null; footing: Footing;
  ended: string | null; // the run-over card's heading (the look's words), once it's up
};
const blank = (): Shown => ({ lap: 1, flattened: 0, style: 0, score: 0, best: storedBest(), record: false, status: null, footing: "snow", ended: null });

export function Avalanche({ paused, onPause, onResume, onClose, onGame }: GameProps) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const [shown, setShown] = useState<Shown>(blank);
  const again = useRef<() => void>(() => {});
  const reset = useCallback(() => again.current(), []);
  const ctl = usePause(paused);

  useEffect(() => {
    const cv = canvas.current!;
    const ctx = cv.getContext?.("2d") ?? null;
    // The page, as the slope. The game's own overlay (the haze, this canvas, the bar and the card,
    // all inside Whiteout's root) is never part of it.
    const piste = new Piste(() => cv.parentElement);
    let stopped = false; // paused: nothing moves, the page is put back for now, and the keys are the page's
    let sky = { width: innerWidth, height: innerHeight };
    let field: Field = { width: 0, height: 0 };
    let run: Run, look: Look, hadBest = 0;
    let bits: Bit[] = [], popups: Popup[] = [], callouts: Callout[] = [];
    let tracks: Track[] = [];
    let lifted = false; // off the snow since the last point of the tracks (in the air, or tumbling)
    let saved = storedBest(), savedAt = 0, clock = 0;
    let sheltered = 0; // seconds left of the bar saying you're safe in a hut
    let pulse = 0; // the warning's pulsing, counted in pulses
    let caughtAt = -1, ended = false; // when it caught you (on the clock), and whether the run-over card's up
    // The builders: when the first thing went down (-1: nothing yet), the next one's wait, and what they're shouting.
    let builders: Builder[] = [], since = -1, nextBuilder = 0;
    let bubbles: Bubble<Builder>[] = [], hush = 0, lastLine = "";
    let knocked = new Map<Builder, { at: number; way: number }>(); // when each was last knocked flat, and which way it fell
    let marks: Marks = { solids: [], ramps: [] }; // what's solid and what's a heading on the page, as of the lap's start
    let hits = new Map<number, number>(); // when (on the clock) each solid thing was last crashed into
    // The page marked again as it is now (a fresh frame first: it may have moved since the last).
    const mark = () => { piste.tick(); marks = piste.marks(field); };
    const leaving = new WeakSet<Builder>(); // who has already said their goodbyes
    const keys = new SkiKeys(() => again.current());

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
    const resized = () => { size(); mark(); };
    // The best, written down whenever it's gone up (at most every SAVE_EVERY seconds while it climbs).
    const save = () => { if (run.best > saved) { saved = run.best; storeSet(BEST, String(saved)); } savedAt = clock; };
    const shownNow = (): Shown => ({
      lap: run.lap, flattened: run.flattened, style: run.style, score: run.score, best: run.best, record: run.beaten && hadBest > 0,
      status: chaseStatus(run, look, sheltered > 0) ?? (run.beaten && hadBest > 0 ? { text: "New best", loud: true } : null),
      footing: run.over ? "over" : run.rider.air > 0 ? "air" : "snow",
      ended: ended ? look.words.caught : null,
    });
    let told = "";
    const tell = () => { const s = shownNow(), said = JSON.stringify(s); if (said !== told) { told = said; setShown(s); } };
    // A new run, from the top of the window, with the page as it is now.
    const start = () => {
      hadBest = Math.max(saved, storedBest());
      run = newRun(newSeed(), field, hadBest);
      look = lookFor(seasonNow());
      bits = []; popups = []; callouts = []; tracks = [];
      sheltered = 0; pulse = 0; caughtAt = -1; ended = keys.ended = false;
      builders = []; since = -1; nextBuilder = 0; bubbles = []; hush = 0; knocked = new Map();
      hits = new Map();
      keys.clear();
      mark();
    };
    start();
    // Reset: the page put back whole, and a new run on it.
    again.current = () => { save(); piste.restore(); start(); tell(); };
    addEventListener("resize", resized);

    // ---------- The builders' say ----------
    // Now and then one says its piece (CHATTER, as in Barnstorm): a good pause before the next,
    // only a couple up together, nobody talking over themselves. always: this one's worth saying
    // whatever (it's just been skied into), in place of the oldest bubble if need be.
    const yell = (who: Builder | undefined, kind: QuoteKind, always = false, lines: readonly string[] = QUOTES[kind]) => {
      if (!who || bubbles.some((b) => b.who === who)) return;
      if (!always && (Math.random() > CHATTER[kind] || hush > 0 || bubbles.length >= BUBBLES_MAX)) return;
      if (bubbles.length >= BUBBLES_MAX) bubbles.shift();
      lastLine = pickLine(kind, lastLine, Math.random, lines);
      bubbles.push({ who, text: lastLine, age: 0 });
      hush = HUSH;
    };
    const nearest = (x: number, y: number) => builders.reduce<Builder | undefined>((best, it) =>
      !best || Math.hypot(it.x - x, it.y - y) < Math.hypot(best.x - x, best.y - y) ? it : best, undefined);
    // Skied into: flat on its back, what it was on let go for another, a shout, and the style.
    const knockOver = (g: Builder) => {
      dropJob(g);
      g.duck = 0; g.hop = 0;
      knocked.set(g, { at: clock, way: run.rider.x < g.x ? 1 : -1 });
      yell(g, "miss", true, KNOCKED_LINES);
      show([knock(run, g.x, g.y)]);
    };
    // Something a builder's just put back: a few sparks drifting up off it.
    const sparkle = (box: Mended) => {
      const n = Math.max(5, Math.min(20, Math.round((box.width + box.height) / 12)));
      for (let i = 0; i < n; i++) bits.push({
        x: box.left + Math.random() * box.width, y: box.top + Math.random() * box.height,
        vx: (Math.random() - 0.5) * 40, vy: -60 - Math.random() * 60, size: 3, color: SPARKS[i % 2], age: 0, life: 0.3 + Math.random() * 0.3,
      });
    };

    // ---------- What the run says happened, made visible ----------
    const spray = (x: number, y: number, n: number, fast: number, colors: readonly string[] = look.spray) => throwUp(bits, colors, x, y, n, fast);
    const say = (x: number, y: number, text: string) => popups.push({ x, y, text, age: 0 });
    const show = (events: LapEvent[]) => {
      const r = run.rider;
      for (const e of events) {
        if (e.type === "plough") {
          // Whatever it was, flung up in its own colour (with a little snow).
          spray(e.x, e.y, 8, 140, [e.color, e.color, e.color, look.spray[0]]);
          if (since < 0) since = 0;
          yell(nearest(e.x, e.y), "wrecked");
        } else if (e.type === "smash" || e.type === "crash") {
          spray((r.x + e.x) / 2, (r.y + e.y) / 2, 34, 220);
          if (e.type === "smash") hits.set(e.id, clock);
        }
        else if (e.type === "bail") { spray(e.x, e.y, 34, 220); say(e.x, e.y - 24, "Bail!"); }
        else if (e.type === "launch") spray(e.x, e.y + 6, 10, 90);
        else if (e.type === "trick") say(r.x, r.y - RAMP_RISE - 14, `${TRICK_NAMES[e.trick]} +${e.points}`);
        else if (e.type === "land" && e.points > 0) { say(e.x, e.y - 24, `Landed +${e.points}`); spray(e.x, e.y + 6, 8, 80); }
        else if (e.type === "knock") { say(e.x, e.y - 30, `+${e.points}`); spray(e.x, e.y, 12, 120); }
        else if (e.type === "lap") { callouts.push({ text: `Lap ${e.lap}`, age: 0 }); tracks = []; mark(); }
        else if (e.type === "best") callouts.push({ text: "New best", age: -0.4 });
        else if (e.type === "hut") sheltered = SHELTER_SAYS;
        else if (e.type === "giveup") callouts.push({ text: `${cap(look.words.chaser)} gives up`, age: 0 });
        else if (e.type === "caught") { caughtAt = clock; spray(e.x, e.y, 30, 200); save(); }
      }
    };

    // ---------- Drawing ----------
    const same = (y: number) => y; // (the window is the slope: a y is where it is)
    const draw = (c: CanvasRenderingContext2D) => {
      c.clearRect(0, 0, sky.width, sky.height);
      drawMarks(c, marks, (m) => piste.shows(m), (id) => clock - (hits.get(id) ?? -Infinity) < HIT_FLASH);
      const r = run.rider, ch = run.chaser;
      drawTracks(c, look, tracks, same);
      // Everything on the snow, the furthest up first, so what's nearer the bottom stands in front.
      const items: { foot: number; paint: () => void }[] = [];
      const hut = run.hut, hutFoot = hut ? hut.y + KINDS.hut.h / 2 : 0;
      if (hut) items.push({ foot: hutFoot, paint: () => stamp(c, look.hut, hut.x, hutFoot) });
      const rfoot = r.y + RIDER.h / 2 + 4;
      if (run.over) {
        // Caught: the look's caught scene where you were, in place of you and it.
        items.push({ foot: rfoot, paint: () => stamp(c, caughtFrame(look, clock - caughtAt), r.x, rfoot) });
      } else {
        // Through a hut's door, just behind the cabin's front.
        items.push({ foot: inHut(run) && hut ? hutFoot - 0.5 : rfoot, paint: () => drawRider(c, look, r, r.x, rfoot, clock, keys.tucked) });
        if (ch.mode === "chasing" || ch.mode === "leaving") {
          const frame = chaserFrame(look, clock, pouncing(run)), foot = ch.y + CHASER.h / 2;
          if (foot > 0) items.push({ foot, paint: () => drawChaser(c, look, ch, frame, foot, r.x, field.width) });
        }
      }
      for (const g of builders) items.push({ foot: g.y + FEET * BUILDER_PIXEL, paint: () => drawBuilder(c, g) });
      items.sort((a, b) => a.foot - b.foot).forEach((it) => it.paint());
      drawChaserAbove(c, look, ch, ch.y + CHASER.h / 2, pulse, clock, run.over, field.width);
      drawBits(c, bits, same);
      for (const b of bubbles) drawBubble(c, b, sky.width);
      drawWords(c, look, popups, callouts, same, sky.width, field.height * 0.12);
    };
    // A builder, or one that's been skied into: on its side, about its boots, the way it was knocked.
    const drawBuilder = (c: CanvasRenderingContext2D, g: Builder) => {
      const k = knocked.get(g);
      if (!k || clock - k.at >= KNOCKED_FOR) { drawGremlin(c, g, BUILDERS); return; }
      const fx = g.x, fy = g.y + FEET * BUILDER_PIXEL;
      c.save();
      c.translate(fx, fy);
      c.rotate((k.way * Math.PI) / 2);
      c.translate(-fx, -fy);
      drawGremlin(c, g, BUILDERS);
      c.restore();
    };

    // ---------- The loop ----------
    let frame = 0, last = performance.now();
    const tick = (now: number) => {
      const dt = Math.min(0.05, Math.max(0, (now - last) / 1000));
      last = now;
      clock += dt;
      piste.tick();
      const input = keys.input();
      show(stepRun(run, input, dt, field, piste));
      const r = run.rider;

      // The builders: they start turning out a moment after the first thing goes down, one at a
      // time, as many as there's wreckage to keep busy, and each mends what it can reach.
      if (since >= 0) since += dt;
      nextBuilder -= dt;
      if (since >= HEAD_START && nextBuilder <= 0 && builders.length < crewFor(piste.count)) {
        builders.push(newGremlin<Wreck>(sky));
        yell(builders.at(-1), "arrive");
        nextBuilder = SPAWN_EVERY;
      }
      for (const g of builders) {
        const k = knocked.get(g);
        if (k && clock - k.at < KNOCKED_FOR) continue; // flat on its back
        const fixed = stepGremlin(g, dt, piste, sky);
        if (fixed.length) { fixed.forEach(sparkle); yell(g, "done"); }
        if (g.state !== "leave") leaving.delete(g);
        else if (!leaving.has(g)) { leaving.add(g); yell(g, "leave"); }
        if ((!k || clock - k.at >= KNOCK_AGAIN) && knocks(run, g)) knockOver(g);
      }
      hush -= dt;
      bubbles = bubbles.filter((b) => (b.age += dt) < BUBBLE_LASTS && builders.includes(b.who) && !b.who.gone);
      builders = builders.filter((g) => !g.gone); // (the ones that have walked off home)

      // The tracks: a point every few px, broken in the air and while tumbling (and new each lap).
      if (!airborne(run) && r.down === 0 && !run.over) {
        const prev = tracks[tracks.length - 1];
        if (!prev || lifted || Math.abs(r.y - prev.y) + Math.abs(r.x - prev.x) > 4) tracks.push({ x: r.x, y: r.y, gap: !prev || lifted });
        lifted = false;
      } else lifted = true;
      // A snowplough throws up a little snow.
      if (input.y < 0 && r.down === 0 && r.air === 0 && !run.over && r.speed > 60 && Math.random() < dt * 30) spray(r.x, r.y + 8, 1, 60);
      bits = moveBits(bits, dt);
      popups = movePopups(popups, dt);
      callouts = moveCallouts(callouts, dt);
      sheltered = Math.max(0, sheltered - dt);
      pulse = run.chaser.mode === "warning" ? pulse + dt * pulseRate(chaserWarning(run)) : 0;
      if (run.over && !ended && clock - caughtAt >= CAUGHT_SHOW) { ended = keys.ended = true; keys.clear(); }
      if (run.best > saved && clock - savedAt >= SAVE_EVERY) save();
      tell(); // (the bar, only when something on it has changed)
      if (ctx) draw(ctx);
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);

    // Pausing stops the clock, lets go of the keys, writes down the best, clears the canvas and
    // puts the page back whole for now; resuming takes it apart again as it was and carries on
    // from the same moment.
    ctl.current = {
      pause() {
        if (stopped) return;
        stopped = keys.stopped = true;
        cancelAnimationFrame(frame);
        keys.clear();
        save();
        ctx?.clearRect(0, 0, sky.width, sky.height);
        piste.suspend();
      },
      resume() {
        if (!stopped) return;
        stopped = keys.stopped = false;
        piste.resume();
        mark(); // (the page was yours meanwhile: it may have changed)
        (document.activeElement as HTMLElement | null)?.blur?.();
        last = performance.now(); // (the time away doesn't count)
        frame = requestAnimationFrame(tick);
      },
    };

    // Leaving (landing, or switching to Descent): the page put back for good.
    return () => {
      cancelAnimationFrame(frame);
      save();
      keys.dispose();
      removeEventListener("resize", resized);
      piste.dispose();
    };
  }, []);

  const says = `Avalanche · Lap ${shown.lap} · ${shown.score}`;
  return (
    <>
      <canvas className="whiteout-slope" ref={canvas} aria-hidden="true" />
      {paused ? <PausedPill title={TITLE} says={says} onResume={onResume} onClose={onClose} /> : <>
      {shown.ended && (
        <RunOver heading={shown.ended} record={shown.record} onAgain={reset}
          rows={[["Laps", shown.lap], ["Flattened", shown.flattened], ["Style", shown.style], ["Score", shown.score], ["Best", shown.best]]} />
      )}
      <GameBar title={TITLE} games={GAMES} game="avalanche" onGame={onGame}
        stats={[
          { label: "Lap", value: shown.lap, title: "Laps down the window this run: each a little faster than the last" },
          { label: "Flattened", value: shown.flattened, title: "What you've ploughed through this run. The builders put it back." },
          { label: "Score", value: shown.score, title: "What you've flattened, plus 100 a lap, plus tricks and builders knocked over" },
          { label: "Best", value: shown.best, title: "Your best score at Avalanche, kept in this browser" },
        ]}
        status={shown.status}
        keys={keysFor(shown.footing)} legend={LEGEND}
        resetTitle="Put the page back together and start a new run" onReset={reset} onPause={onPause} onClose={onClose} />
      </>}
    </>
  );
}
