// A decoration's visitors on the page (what a visit is, is in visit.ts): when one turns up, and
// the figure, what it says, what's in its hands and what its job puts on the floor. Only for
// looks, like the rest of a decoration: screen readers skip it, none turns up while the tab is
// hidden or Barnstorm is being played, and Decor.tsx doesn't put this on the page at all for
// anyone who has asked for less motion, or who has set visitors to never come. The figure itself
// takes a click, and nothing else does: it says something back, and a third click sends it off.
//
// Besides turning up now and then, one drops by when something happens in the camp (an expedition
// sets out, finishes, fails, or a quest's work is merged: MOMENT in bus.service.ts), if its cast
// has something to say about it, and not more than once in a little while.
//
// How often they come, and how many can be about at once, are yours to choose (Settings →
// Appearance; stores/prefs.store.ts keeps them). Each of the ones that can be about keeps its own
// time, and a newcomer finds a place away from the others. One sent to work a stretch of floor
// (the drift's Clear) comes over and above that number, if need be: somebody's waiting for it.
//
// How it moves is CSS (styles/visitors.css): a visit is five stages, and the page only says which
// one it's in and how long that one lasts.

import { memo, useEffect, useRef, useState, type CSSProperties } from "react";
import { KEEP_CLEAR } from "../scenes/useRoom.ts";
import { MOMENT } from "../services/bus.service.ts";
import { cx } from "../utils/format.ts";
import { PX } from "./moves.ts";
import { keepOff, placeVisit, turnBack } from "./reroute.ts";
import { PACE, STAGES, VISIT_PACES, lasts, pick, planVisit, type Answer, type Cast, type Job, type Moment, type Paint, type Part, type Stage, type Visit } from "./visit.ts";

// (How often they come is in visit.ts, as VISIT_PACES. These are the usual pace's.)
export const FIRST_MS = VISIT_PACES[PACE]!.first;
export const EVERY_MS = VISIT_PACES[PACE]!.every;
export const RETRY_MS = [15_000, 30_000] as const; // nobody was looking: it tries again
// How many of the lines said lately the next one keeps off (and it keeps off the last third of the jobs).
const LINES_KEPT = 24;
// A newcomer keeps this far from the others (px, up or across), if it can in a few tries.
const APART = { up: 70, across: 220 };
const TRIES = 6;
// After one has dropped by for something that happened, the next waits at least this long (ms).
export const ANSWER_GAP = 20_000;
// Clicked a third time, it goes, saying one of these.
export const SHOO = ["Okay, okay!", "I can take a hint.", "Off I go, then!", "Fine, fine!", "Back to work!"];
export const POKES_TO_GO = 3;

interface Here { slot: number; visit: Visit; stage: Stage; pokes: number; said?: string }

// A job on the window's bottom edge (in Winter's drift) has started on the snow: where, and for how
// long, so the drift can clear under it (scenes/Ground.tsx). From x to to, over ms: a job done
// on the move works its way along, one done in place stays put (x is to).
export const DIG = "camp:dig";
// What a cast's window event may ask for: a job by name, or a job and the stretch of floor to work
// it on (from x back to to, page px), as the drift asks the elves to shovel it clear.
export interface Ask { job?: string; x?: number; to?: number }
export interface Dig { job: string; x: number; to: number; ms: number }
// Where something stands on the window's bottom edge (the Composer: what the drift keeps clear of),
// from its left to its right.
const standing = () => [...document.querySelectorAll(KEEP_CLEAR)].flatMap((el): [number, number][] => {
  const r = el.getBoundingClientRect();
  return r.width && r.height ? [[r.left, r.right]] : [];
});
function dug(v: Visit) {
  window.dispatchEvent(new CustomEvent<Dig>(DIG, { detail: { job: v.job.name, x: v.x, to: v.to, ms: lasts(v, "work") } }));
}

// called: it never drops by on its own, only when its cast's event asks (a rare visitor: finds/Finds.tsx).
export function Visitors({ cast, rand = Math.random, pace = PACE, many = 1, called = false }: { cast: Cast; rand?: () => number; pace?: number; many?: number; called?: boolean }) {
  const [now, setNow] = useState<readonly Here[]>([]);
  const poke = useRef<(slot: number) => void>(() => {});
  useEffect(() => {
    const when = VISIT_PACES[pace];
    if (!when && !called) return;
    const slots = Math.max(1, Math.floor(many));
    const timers: (ReturnType<typeof setTimeout> | undefined)[] = Array(slots).fill(undefined);
    const here: (Here | null)[] = Array(slots).fill(null);
    const show = () => setNow(here.filter((h): h is Here => !!h));
    const jobs: string[] = [], lines: string[] = []; // done, and said, a little while back
    const wait = (slot: number, range: readonly [number, number]) => { timers[slot] = setTimeout(() => arrive(slot), range[0] + (range[1] - range[0]) * rand()); };
    const play = (slot: number, visit: Visit, i: number) => {
      const was = here[slot]?.visit === visit ? here[slot] : null;
      here[slot] = { slot, visit, stage: STAGES[i], pokes: was?.pokes ?? 0, said: STAGES[i] === "out" && (was?.pokes ?? 0) >= POKES_TO_GO ? was?.said : undefined };
      show();
      if (STAGES[i] === "work" && visit.job.ground) dug(visit);
      timers[slot] = setTimeout(() => {
        const next = visit.straight && STAGES[i + 1] === "hello" ? i + 2 : i + 1;
        if (next < STAGES.length) return play(slot, visit, next);
        here[slot] = null; show(); if (when && !called && slot < slots) wait(slot, when.every);
      }, lasts(visit, STAGES[i]));
    };
    // Where it walks: up the window, and along it.
    const floor = (v: Visit) => v.rise * Math.max(0, window.innerHeight - 270);
    const clear = (v: Visit) => here.every((h) => !h || Math.abs(floor(h.visit) - floor(v)) > APART.up || Math.abs(h.visit.to - v.to) > APART.across);
    const arrive = (slot: number, asked = false, only?: Job, answer?: Answer, stretch?: readonly [number, number]) => {
      if (here[slot]) return;
      clearTimeout(timers[slot]);
      // Not to an empty room, and not into the middle of a dogfight (unless it was asked for).
      if (!asked && (document.hidden || document.querySelector(".barnstorm:not(.paused)"))) return wait(slot, RETRY_MS);
      const lately = new Set([...jobs, ...lines]);
      const blocked = stretch ? [] : standing();
      const plan = () => keepOff(planVisit(cast, window.innerWidth, rand, lately, only, answer), blocked, rand);
      let visit = plan();
      for (let t = 1; t < TRIES && !clear(visit); t++) visit = plan();
      if (stretch) visit = placeVisit(visit, ...stretch);
      jobs.push(visit.job.name); lines.push(...(visit.straight ? [] : [visit.hello]), visit.done);
      jobs.splice(0, jobs.length - Math.ceil(cast.jobs.length / 3)); lines.splice(0, lines.length - LINES_KEPT);
      play(slot, visit, 0);
    };
    // Asked for (the cast's window event): one comes now, if there's room for one more, to do the job
    // named, or whichever is next. Asked to work a stretch of floor, one comes however many are
    // about, in a place of its own past the others if they're all taken (once: the drift asks
    // again until the work starts, and one that's on its way there is the answer).
    const room = () => here.findIndex((h, slot) => !h && slot < slots);
    const asked = (ev: Event) => {
      const want = (ev as CustomEvent<string | Ask | undefined>).detail;
      const ask: Ask = typeof want === "object" && want ? want : { job: want };
      const only = cast.jobs.find((job) => job.name === ask.job);
      if (ask.x == null || ask.to == null) { const slot = room(); if (slot >= 0) arrive(slot, true, only); return; }
      const x = Math.round(ask.x), to = Math.round(ask.to);
      if (here.some((h) => h?.visit.straight && h.visit.job === only && h.visit.x === x && h.visit.to === to && (h.stage === "in" || h.stage === "work"))) return;
      const free = here.findIndex((h) => !h), slot = free < 0 ? here.length : free;
      if (free < 0) { here.push(null); timers.push(undefined); }
      arrive(slot, true, only, undefined, [x, to]);
    };
    // Something happened in the camp: one drops by about it, if the cast has an answer, there's
    // room, someone's looking, and none came about something else a moment ago.
    let answered = -Infinity;
    const happened = (ev: Event) => {
      const answer = cast.on?.[(ev as CustomEvent<Moment>).detail];
      const slot = room();
      if (!answer || slot < 0 || Date.now() - answered < ANSWER_GAP) return;
      if (document.hidden || document.querySelector(".barnstorm:not(.paused)")) return;
      answered = Date.now();
      arrive(slot, true, undefined, answer);
    };
    // Clicked: it says something back; the third time, it goes (from where it stopped, if its work
    // hadn't started). Not while it's on the move, walking or working: that's no fair target.
    poke.current = (slot: number) => {
      const h = here[slot];
      if (!h || h.stage === "in" || h.stage === "out" || (h.stage === "work" && h.visit.job.travel)) return;
      const pokes = h.pokes + 1;
      if (pokes >= POKES_TO_GO) {
        clearTimeout(timers[slot]);
        const visit = h.stage === "hello" ? turnBack(h.visit) : h.visit;
        here[slot] = { ...h, visit, pokes, said: pick(SHOO, rand()) };
        return play(slot, visit, STAGES.indexOf("out"));
      }
      here[slot] = { ...h, pokes, said: pick(cast.pokes?.length ? cast.pokes : SHOO, rand()) };
      show();
    };
    if (when && !called) for (let slot = 0; slot < slots; slot++) wait(slot, when.first);
    window.addEventListener(cast.event, asked);
    window.addEventListener(MOMENT, happened);
    return () => { timers.forEach((timer) => clearTimeout(timer)); window.removeEventListener(cast.event, asked); window.removeEventListener(MOMENT, happened); poke.current = () => {}; setNow([]); };
  }, [cast, rand, pace, many, called]);
  return <>{now.map((h) => <Scene key={h.slot} cast={cast} visit={h.visit} stage={h.stage} said={h.said} pokes={h.pokes} onPoke={() => poke.current(h.slot)} />)}</>;
}

// One moment of a visit.
// said: what it said back when it was last clicked (shown in place of its own line), and pokes how many times that's been.
export function Scene({ cast, visit: v, stage, said, pokes = 0, onPoke }: { cast: Cast; visit: Visit; stage: Stage; said?: string; pokes?: number; onPoke?: () => void }) {
  // What the job puts on the floor is there from when the work starts, and goes as the visitor does.
  const parts = stage === "work" || stage === "done" || stage === "out" ? v.job.parts?.(v) ?? [] : [];
  return (
    <div className="visitors" aria-hidden="true" data-cast={cast.id} data-job={v.job.name} data-stage={stage} data-side={v.side < 0 ? "left" : "right"} style={{ "--work": `${lasts(v, "work")}ms`, "--rise": v.rise } as CSSProperties}>
      {parts.length > 0 && (
        // Drawn as if the visitor faced right, and turned round with it.
        <div className="visitor-props" style={{ transform: `translateX(${v.x}px) scaleX(${-v.side})` }}>
          <div className={cx("visitor-set", stage === "out" && "going")}>{parts.map((part, i) => <Piece key={i} part={part} />)}</div>
        </div>
      )}
      <Figure v={v} stage={stage} said={said} pokes={pokes} onPoke={onPoke} />
    </div>
  );
}

function Figure({ v, stage, said, pokes, onPoke }: { v: Visit; stage: Stage; said?: string; pokes: number; onPoke?: () => void }) {
  const { job, look } = v;
  const [from, to] = job.pops ? [v.x, v.x] : stage === "in" ? [v.start, v.x] : stage === "hello" ? [v.x, v.x] : stage === "work" ? [v.x, v.to] : stage === "done" ? [v.to, v.to] : [v.to, v.start];
  const moving = from !== to;
  // It faces the way it's going; standing, it faces into the page (after work done on the move, it keeps facing the way it went).
  const facing = moving ? Math.sign(to - from) : job.travel && stage === "done" ? v.side : -v.side;
  const line = said ?? (stage === "hello" ? v.hello : stage === "done" ? v.done : "");
  const held = (job.held?.(v) ?? []).filter((thing) => !thing.on || thing.on.includes(stage));
  const style = { "--from": `${from}px`, "--to": `${to}px`, "--lasts": `${lasts(v, stage)}ms` } as CSSProperties;
  return (
    // (Keyed by stage, so each stage's movement starts afresh.)
    <div key={stage} className={cx("visitor", `s-${stage}`, moving && "walking", job.pops && "pops", stage === "work" && job.pose && `pose-${job.pose}`)} style={style}>
      {/* (It opens towards the middle of the window from where the figure stands, so it stays inside it.) */}
      {/* (Keyed by what's said, so a new line after a click shows for as long as a line does.) */}
      {line && <div key={`${pokes}:${line}`} className={cx("visitor-bubble", said && "poked", to < v.width / 2 ? "left" : "right")}>{line}</div>}
      <div className={cx("visitor-body", facing < 0 && "flip", look.floats && "floats")} data-look={look.name} onClick={onPoke}>
        <div className="visitor-sprite">
          {/* (Its jump when it's clicked is on a layer of its own, so the pose it's in goes on under it. Two
              names for the one jump, turn and turn about, start it again at the next click.) */}
          <div className={cx("visitor-jump", said && (pokes % 2 ? "poked" : "poked-again"))}>
            <Pixels className="v-a" rows={look.frames[0]} paint={look.paint} />
            <Pixels className="v-b" rows={look.frames[1]} paint={look.paint} />
            {look.glitter?.map((glint, i) => <Pixels key={i} className={cx("v-glit", i > 0 && "g1")} rows={glint.rows} paint={glint.paint} />)}
            {/* In its hands: placed from the figure's back foot, not from where it stands. */}
            {held.map((thing) => <Piece key={thing.k} part={thing} a={stage === "work" && thing.busy ? [thing.busy] : thing.a} />)}
          </div>
        </div>
      </div>
    </div>
  );
}

// One part: a drawing, or a box with more parts in it.
function Piece({ part, a = part.a }: { part: Part; a?: readonly string[] }) {
  const style = { left: part.x, bottom: part.y, width: part.w, height: part.h, background: part.fill, animation: a?.join(", "), ...part.vars } as CSSProperties;
  if (part.rows) return <Pixels className={cx("vp", part.k)} rows={part.rows} paint={part.paint ?? {}} style={style} />;
  return <div className={cx("vp", part.k)} style={style}>{part.kids?.map((kid, i) => <Piece key={i} part={kid} />)}</div>;
}

// A drawing, a pixel at a time, as Barnstorm draws its builders (egg/gremlins.ts): rows of
// letters, a letter a colour, a dot nothing, three page pixels to one of theirs. (Kept as it was
// while it's handed the same drawing: a scene draws many of these, many times a second.)
export const Pixels = memo(function Pixels({ rows, paint, className, style }: { rows: readonly string[]; paint: Paint; className?: string; style?: CSSProperties }) {
  const wide = Math.max(...rows.map((row) => row.length));
  const boxes: { x: number; y: number; n: number; fill: string }[] = [];
  rows.forEach((row, y) => {
    for (let x = 0; x < row.length;) {
      let n = 1;
      while (row[x + n] === row[x]) n++; // a run of one colour is one box
      if (paint[row[x]]) boxes.push({ x, y, n, fill: paint[row[x]] });
      x += n;
    }
  });
  return (
    <svg className={className} style={style} width={wide * PX} height={rows.length * PX} viewBox={`0 0 ${wide} ${rows.length}`} shapeRendering="crispEdges" focusable="false">
      {/* (The colour as a style: some are the crew's, which only a style can look up.) */}
      {boxes.map((box) => <rect key={`${box.x},${box.y}`} x={box.x} y={box.y} width={box.n} height={1} style={{ fill: box.fill }} />)}
    </svg>
  );
});
