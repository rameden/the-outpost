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
// again (Enter, Space or its button; Reset works too). Every picture and word is the look's, and
// so is what falls through the haze over it all (Winter's snow), unless motion's turned down.
//
// The pictures are looks.ts's, for the decoration that's on, drawn by draw.ts (as Avalanche's are),
// and the keys are keys.ts's. The best score is kept in this browser under camp-whiteout-descent-best.

import { useCallback, useEffect, useRef, useState } from "react";
import { storeGet, storeSet } from "../services/api.service.ts";
import { GameBar, PausedPill } from "../components/GameBar.tsx";
import { usePause } from "../hooks/usePause.ts";
import { seasonNow } from "../stores/themes.store.ts";
import {
  CAUGHT_SHOW, RAMP_RISE, SHELTER_SAYS, TRICK_NAMES, cap, caughtFrame, chaseStatus, drawBits, drawChaser, drawChaserAbove, drawFall, drawRider,
  drawTracks, drawWords, keysFor, moveBits, moveCallouts, moveFall, movePopups, newFall, pulseRate, spray as throwUp, stamp,
  type Bit, type Callout, type Flake, type Footing, type Popup, type Status, type Track,
} from "./draw.ts";
import { GAMES, TITLE, type GameProps } from "./games.ts";
import { SkiKeys } from "./keys.ts";
import { chaserFrame, lookFor, type Look } from "./looks.ts";
import { RunOver } from "./RunOver.tsx";
import {
  CHASER, GATE, KINDS, RIDER, airborne, chaserWarning, inHut, newGame, pouncing, riderOnScreen, step, toScreen,
  type Field, type Game, type Obstacle, type SlopeEvent,
} from "./slope.ts";

// What's drawn, decided without a canvas, is draw.ts's (shared with Avalanche); the tests and the
// app still find it here.
export { CAUGHT_FPS, CAUGHT_SHOW, SHELTER_SAYS, TRICK_NAMES, airPose, caughtFrame, chaseStatus, keysFor, offTop, pulseRate, warnPulse } from "./draw.ts";
export type { Footing, Status } from "./draw.ts";

export const BEST = "camp-whiteout-descent-best";
const BAR = 34; // the bar's height (styles/games.css): the slope stops above it
const SAVE_EVERY = 1; // seconds between writes of a rising best (and always on pause, Reset, caught and leaving)
const newSeed = () => Math.floor(Math.random() * 2 ** 32);
const storedBest = () => Number(storeGet(BEST)) || 0;

type Shown = {
  metres: number; style: number; score: number; best: number; record: boolean;
  status: Status | null; footing: Footing;
  ended: string | null; // the run-over card's heading (the look's words), once it's up
};
const blank = (): Shown => ({ metres: 0, style: 0, score: 0, best: storedBest(), record: false, status: null, footing: "snow", ended: null });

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
    let tracks: Track[] = [];
    let fall: Flake[] = []; // what falls through the haze (the look's), none with reduced motion
    const still = typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;
    let lifted = false; // off the snow since the last point of the tracks (in the air, or tumbling)
    let saved = storedBest(), savedAt = 0, clock = 0;
    let sheltered = 0; // seconds left of the bar saying you're safe in a hut
    let pulse = 0; // the warning's pulsing, counted in pulses
    let caughtAt = -1, ended = false; // when it caught you (on the clock), and whether the run-over card's up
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
      fall = still ? [] : newFall(look, sky.width, sky.height);
      bits = []; popups = []; callouts = []; tracks = [];
      sheltered = 0; pulse = 0; caughtAt = -1; ended = keys.ended = false;
      keys.clear();
    };
    start();
    again.current = () => { save(); start(); tell(); };
    addEventListener("resize", size);

    // ---------- What the slope says happened, made visible ----------
    const spray = (x: number, y: number, n: number, fast: number) => throwUp(bits, look.spray, x, y, n, fast);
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
      drawTracks(c, look, tracks, at);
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
        items.push({ foot: inHut(game) && hutFoot ? hutFoot - 0.5 : rfoot, paint: () => drawRider(c, look, r, r.x, rfoot, clock, keys.tucked) });
        if (ch.mode === "chasing" || ch.mode === "leaving") {
          const frame = chaserFrame(look, clock, pouncing(game)), foot = at(ch.y) + CHASER.h / 2;
          if (foot > 0) items.push({ foot, paint: () => drawChaser(c, look, ch, frame, foot, r.x, field.width) });
        }
      }
      items.sort((a, b) => a.foot - b.foot).forEach((it) => it.paint());
      drawChaserAbove(c, look, ch, at(ch.y) + CHASER.h / 2, pulse, clock, game.over, field.width);
      drawBits(c, bits, at);
      drawFall(c, look, fall);
      drawWords(c, look, popups, callouts, at, sky.width, field.height * 0.12);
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

    // ---------- The loop ----------
    let frame = 0, last = performance.now();
    const tick = (now: number) => {
      const dt = Math.min(0.05, Math.max(0, (now - last) / 1000));
      last = now;
      clock += dt;
      const input = keys.input();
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
      if (input.y < 0 && r.down === 0 && r.air === 0 && !game.over && r.speed > 60 && Math.random() < dt * 30) spray(r.x, r.y + 8, 1, 60);
      bits = moveBits(bits, dt);
      moveFall(fall, dt, sky.width, sky.height);
      popups = movePopups(popups, dt);
      callouts = moveCallouts(callouts, dt);
      sheltered = Math.max(0, sheltered - dt);
      pulse = game.chaser.mode === "warning" ? pulse + dt * pulseRate(chaserWarning(game)) : 0;
      if (game.over && !ended && clock - caughtAt >= CAUGHT_SHOW) { ended = keys.ended = true; keys.clear(); }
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
        stopped = keys.stopped = true;
        cancelAnimationFrame(frame);
        keys.clear();
        save();
        ctx?.clearRect(0, 0, sky.width, sky.height);
      },
      resume() {
        if (!stopped) return;
        stopped = keys.stopped = false;
        (document.activeElement as HTMLElement | null)?.blur?.();
        last = performance.now(); // (the time away doesn't count)
        frame = requestAnimationFrame(tick);
      },
    };

    return () => {
      cancelAnimationFrame(frame);
      save();
      keys.dispose();
      removeEventListener("resize", size);
    };
  }, []);

  const says = `Descent · ${shown.metres} m · ${shown.score}`;
  return (
    <>
      <canvas className="whiteout-slope" ref={canvas} aria-hidden="true" />
      {paused ? <PausedPill title={TITLE} says={says} onResume={onResume} onClose={onClose} /> : <>
      {shown.ended && (
        <RunOver heading={shown.ended} record={shown.record} onAgain={reset}
          rows={[["Metres", `${shown.metres} m`], ["Style", shown.style], ["Score", shown.score], ["Best", shown.best]]} />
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
