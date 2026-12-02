// A decoration's visitors on the page (what a visit is, is in visit.ts): when one turns up, and
// the figure, what it says, what's in its hands and what its job puts on the floor. Only for
// looks, like the rest of a decoration: it takes no clicks, screen readers skip it, one is about
// at a time, none turns up while the tab is hidden or Barnstorm is being played, and Decor.tsx
// doesn't put this on the page at all for anyone who has asked for less motion.
//
// How it moves is CSS (styles/visitors.css): a visit is five stages, and the page only says which
// one it's in and how long that one lasts.

import { useEffect, useState, type CSSProperties } from "react";
import { cx } from "../utils/format.ts";
import { PX } from "./moves.ts";
import { STAGES, lasts, planVisit, type Cast, type Job, type Paint, type Part, type Stage, type Visit } from "./visit.ts";

// The first one comes a little after the page opens, and then one every few minutes (ms, at the least and the most).
export const FIRST_MS = [20_000, 50_000] as const;
export const EVERY_MS = [90_000, 240_000] as const;
export const RETRY_MS = [20_000, 40_000] as const; // nobody was looking: it tries again
// How many of the lines said lately the next one keeps off (and it keeps off the last third of the jobs).
const LINES_KEPT = 24;

export function Visitors({ cast, rand = Math.random }: { cast: Cast; rand?: () => number }) {
  const [now, setNow] = useState<{ visit: Visit; stage: Stage } | null>(null);
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    let busy = false;
    const jobs: string[] = [], lines: string[] = []; // done, and said, a little while back
    const wait = (range: readonly [number, number]) => { timer = setTimeout(() => arrive(), range[0] + (range[1] - range[0]) * rand()); };
    const play = (visit: Visit, i: number) => {
      setNow({ visit, stage: STAGES[i] });
      timer = setTimeout(() => {
        if (i + 1 < STAGES.length) return play(visit, i + 1);
        busy = false; setNow(null); wait(EVERY_MS);
      }, lasts(visit, STAGES[i]));
    };
    const arrive = (asked = false, only?: Job) => {
      if (busy) return;
      clearTimeout(timer);
      // Not to an empty room, and not into the middle of a dogfight (unless it was asked for).
      if (!asked && (document.hidden || document.querySelector(".barnstorm:not(.paused)"))) return wait(RETRY_MS);
      const visit = planVisit(cast, window.innerWidth, rand, new Set([...jobs, ...lines]), only);
      jobs.push(visit.job.name); lines.push(visit.hello, visit.done);
      jobs.splice(0, jobs.length - Math.ceil(cast.jobs.length / 3)); lines.splice(0, lines.length - LINES_KEPT);
      busy = true;
      play(visit, 0);
    };
    // Asked for (the cast's window event): one comes now, to do the job named, or whichever is next.
    const asked = (ev: Event) => { const name = (ev as CustomEvent).detail; arrive(true, cast.jobs.find((job) => job.name === name)); };
    wait(FIRST_MS);
    window.addEventListener(cast.event, asked);
    return () => { clearTimeout(timer); window.removeEventListener(cast.event, asked); setNow(null); };
  }, [cast, rand]);
  return now && <Scene cast={cast} visit={now.visit} stage={now.stage} />;
}

// One moment of a visit.
export function Scene({ cast, visit: v, stage }: { cast: Cast; visit: Visit; stage: Stage }) {
  // What the job puts on the floor is there from when the work starts, and goes as the visitor does.
  const parts = stage === "work" || stage === "done" || stage === "out" ? v.job.parts?.(v) ?? [] : [];
  return (
    <div className="visitors" aria-hidden="true" data-cast={cast.id} data-job={v.job.name} data-stage={stage} data-side={v.side < 0 ? "left" : "right"} style={{ "--work": `${lasts(v, "work")}ms` } as CSSProperties}>
      {parts.length > 0 && (
        // Drawn as if the visitor faced right, and turned round with it.
        <div className="visitor-props" style={{ transform: `translateX(${v.x}px) scaleX(${-v.side})` }}>
          <div className={cx("visitor-set", stage === "out" && "going")}>{parts.map((part, i) => <Piece key={i} part={part} />)}</div>
        </div>
      )}
      <Figure cast={cast} v={v} stage={stage} />
    </div>
  );
}

function Figure({ cast, v, stage }: { cast: Cast; v: Visit; stage: Stage }) {
  const { job } = v;
  const [from, to] = job.pops ? [v.x, v.x] : stage === "in" ? [v.start, v.x] : stage === "hello" ? [v.x, v.x] : stage === "work" ? [v.x, v.to] : stage === "done" ? [v.to, v.to] : [v.to, v.start];
  const moving = from !== to;
  // It faces the way it's going; standing, it faces into the page (after work done on the move, it keeps facing the way it went).
  const facing = moving ? Math.sign(to - from) : job.travel && stage === "done" ? v.side : -v.side;
  const line = stage === "hello" ? v.hello : stage === "done" ? v.done : "";
  const held = (job.held?.(v) ?? []).filter((thing) => !thing.on || thing.on.includes(stage));
  const style = { "--from": `${from}px`, "--to": `${to}px`, "--lasts": `${lasts(v, stage)}ms` } as CSSProperties;
  return (
    // (Keyed by stage, so each stage's movement starts afresh.)
    <div key={stage} className={cx("visitor", `s-${stage}`, moving && "walking", job.pops && "pops", stage === "work" && job.pose && `pose-${job.pose}`)} style={style}>
      {line && <div className={cx("visitor-bubble", v.side < 0 ? "left" : "right")}>{line}</div>}
      <div className={cx("visitor-body", facing < 0 && "flip")}>
        <div className="visitor-sprite">
          <Pixels className="v-a" rows={cast.frames[0]} paint={cast.paint} />
          <Pixels className="v-b" rows={cast.frames[1]} paint={cast.paint} />
          {cast.glitter?.map((glint, i) => <Pixels key={i} className={cx("v-glit", i > 0 && "g1")} rows={glint.rows} paint={glint.paint} />)}
          {/* In its hands: placed from the figure's back foot, not from where it stands. */}
          {held.map((thing) => <Piece key={thing.k} part={thing} a={stage === "work" && thing.busy ? [thing.busy] : thing.a} />)}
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
// letters, a letter a colour, a dot nothing, three page pixels to one of theirs.
function Pixels({ rows, paint, className, style }: { rows: readonly string[]; paint: Paint; className?: string; style?: CSSProperties }) {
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
}
