// The trail map: the Quartermaster's plan drawn as a trail, over the whole page. Each step is a
// waypoint (its number, what it is, who was sent on it and how it stands), and a line runs from a
// step to each step that has to wait for it, so you can see at a glance what's done, what's out
// now, and what's held up behind what. It's the same plan the feed lists (feed/PlanList.tsx), read
// from the same feed, so it fills in as the crew works.
//
// Which plan: the newest one in the feed, unless you pick an earlier one. Replay plays the last
// day back through it, with Orbit's own reel and timeline (orbit/replay.ts, orbit/Timeline.tsx),
// into a feed of its own; nothing in a replay can be opened, because none of it is happening now.
//
// An ask with no plan (the Quartermaster sent one of the crew, or answered itself) is a step on its
// conversation's trail instead: the asks of one conversation are one trail, an ask a step, so a day
// of small asks draws a trail or two, not a plan each (Ground.tsx: trailsOf).
//
// A quest the Quartermaster sent without saying which step it's for belongs to no waypoint: those
// are listed under the map ("off the trail") rather than guessed onto a step.
//
// The whole map: every plan in the feed at once, drawn as a tree. The trunk up the left is the day
// (oldest at the foot, newest at the tip) and each plan is a bough growing off it, so you can see
// all of what was asked and how each went without picking through them. It can be drawn smaller,
// to get more of it on the screen.
//
// Or as rings, the way Orbit draws the crew (rings.ts): one centre, each plan a ring round it, the
// first asked innermost, its steps waypoints on the ring with the crew sent on each as moons. The
// runs of one conversation start on one bearing and are joined ring to ring, so a conversation
// reaches further out the longer it went. Tree or rings is yours to pick, and is remembered.
//
// The map moves as the plans do, live or in a replay (styles/trail.css, under reduced motion's "no
// preference"): a plan that joins grows in (a ring opens out from the one inside it and its
// waypoints land round it one by one; a bough grows from the trunk and its steps come out along
// it), the plans already there glide to make room, and one that goes (the day wound back) fades
// where it stood first. Changing how you look at the map (one plan or all, tree or rings, bigger or
// smaller, into or out of a replay) moves nothing: that view is simply there.

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type FocusEvent, type KeyboardEvent, type PointerEvent as ReactPointer, type RefObject } from "react";
import { api, errorText, storeGet, storeSet } from "../services/api.service.ts";
import { Icon } from "../components/bits.tsx";
import { Button, IconButton, Pill, Segmented, Select } from "../parts/parts.tsx";
import { Dialog } from "../components/Dialog.tsx";
import { CrewPicture } from "../components/CrewPicture.tsx";
import { STEP_MARK, STEP_SAYS, stepTone } from "../feed/steps.ts";
import { stepState, type PlanQuest } from "../feed/reducer.ts";
import { createFeedStore, useFeed, type FeedStore } from "../feed/store.ts";
import { cClass, clock, cx, leadName } from "../utils/format.ts";
import { reelOf, type Reel } from "../orbit/replay.ts";
import { STARS, wrap } from "../orbit/scene.ts";
import { Timeline, type Time } from "../orbit/Timeline.tsx";
import type { CampEvent, CampState } from "../types/camp.ts";
import { motionOK } from "../utils/motion.ts";
import { useLingering } from "../hooks/useLingering.ts";
import { glideFrom } from "./glide.ts";
import { useSettle } from "./hooks/useSettle.ts";
import { Loose, QUEST_SAYS, questState, runsOf, statesOf, stepSays, tally, TrailGround, trailsOf, type CrewId, type Open, type Trailhead } from "./Ground.tsx";
import { DISC, MOON, moonsOf, ringsOf } from "./rings.ts";

import { w } from "../utils/words.ts";
// The full-screen map's own rules, out of the page's first stylesheet (styles/index.css says why).
import "../styles/trail-view.css";
import { VelocitySpot } from "../velocity/spot.tsx";
export { plansOf, type Trailhead } from "./Ground.tsx";

const brief = (task: string) => task.replace(/\s+/g, " ").slice(0, 60);
// How small the whole map can be drawn.
const ZOOMS = [1, 0.8, 0.65, 0.5];
// How the whole map is drawn, and where that's remembered.
type Draw = "tree" | "rings";
type Show = "plan" | Draw; // what the switch along the top is set to
const DRAW_KEY = "camp-trail-whole";
// How long a plan that has gone stays on the whole map while it fades (styles/trail.css has the same).
const GO_MS = 260;

// One of the crew on a step, on the rings: a moon by its waypoint, in their own colour, and (where
// there's somewhere to go) a button to their quest. at: where it sits, from the waypoint's middle.
function Moon({ q, at, ended, expId, crewId, onOpen }: { q: PlanQuest; at: { dx: number; dy: number }; ended?: string; expId: string; crewId: CrewId; onOpen?: Open }) {
  const state = questState(q, ended), id = crewId(q.who);
  const cls = cx("trail-moon", cClass(id) || cClass(q.who), `q-${state}`), style = { left: `calc(50% + ${at.dx}px)`, top: `calc(50% + ${at.dy}px)` };
  const inner = <><CrewPicture id={id} emoji={q.emoji} /><i aria-hidden="true">{STEP_MARK[state]}</i></>;
  if (!onOpen) return <span className={cls} style={style} data-who={id} title={`${q.who}: ${QUEST_SAYS[state]}`}>{inner}<span className="sr-only">{q.who}, {QUEST_SAYS[state]}</span></span>;
  return (
    <button type="button" className={cls} style={style} data-who={id} title={`${q.who}: ${QUEST_SAYS[state]}. Go to this ${w("quest")}`} aria-label={`${q.who}, ${QUEST_SAYS[state]}: go to this ${w("quest")}`}
      onClick={() => onOpen(q.exp ?? expId, q.node)}>{inner}</button>
  );
}

// The whole map as rings. Down the side, every plan by name (newest first), with what a ring is too
// small to say: when it was asked, how it stands, the quests sent without a step, and the way back
// to that plan on its own. Beside it the rings themselves, and under them what the waypoint you're
// pointing at (or have tabbed to) says in full. sky: the drawing, for the map to be fitted to the window.
// going: the plans that have just gone, still drawn while they fade. The plans by name, and the
// map itself, glide to make room when one joins or goes.
// The rings are looked at the way Orbit is: scroll to zoom about the pointer, drag to move, the
// keyboard's + and - closer and further, 0 back to all of it in sight, and the arrows to move. Until
// you've moved it the camera keeps all of it in sight (fitted again as a plan joins); once you have,
// it stays where you put it. It's moved a frame at a time from here, not drawn again by React.
export type RingCam = { zoom: (by: number) => void; pan: (dx: number, dy: number) => void; fit: () => void };
const NEAR = 4, FAR = 0.1; // how close and how far the camera goes (1: drawn its own size)
type Cam = { x: number; y: number; k: number }; // the point of the map in the middle of the window, and how big it's drawn

function TrailRings({ plans, going, crewId, openIn, onOnly, cam: ctl, scale }: {
  plans: Trailhead[]; going: Set<string>; crewId: CrewId; openIn: (p: Trailhead) => Open | undefined; onOnly: (expId: string) => void;
  cam: RefObject<RingCam | null>; scale: RefObject<HTMLOutputElement | null>;
}) {
  const runs = useRef<HTMLOListElement>(null), stars = useRef<(HTMLDivElement | null)[]>([]);
  const box = useRef<HTMLDivElement>(null), sky = useRef<HTMLDivElement>(null);
  useSettle(runs);
  // Laid out again only when a plan's shape changes or one joins, not each time a quest moves.
  const shape = JSON.stringify(plans.map((p) => [p.expId, p.thread, p.plan.steps.map((s) => [s.n, s.after])]));
  const map = useMemo(() => ringsOf(plans.map((p) => ({ expId: p.expId, thread: p.thread, steps: p.plan.steps }))), [shape]); // eslint-disable-line react-hooks/exhaustive-deps
  const [hot, setHot] = useState<{ expId: string; n?: number } | null>(null); // the plan (and step) under the pointer or the keyboard
  const by = new Map(plans.map((p) => [p.expId, p])), ringNo = new Map(map.rings.map((x) => [x.expId, x.ring]));
  const over = (expId: string, n?: number) => ({ onMouseEnter: () => setHot({ expId, n }), onMouseLeave: () => setHot(null), onFocus: () => setHot({ expId, n }), onBlur: () => setHot(null) });
  const hotPlan = hot && by.get(hot.expId), hotStep = hotPlan?.plan.steps.find((s) => s.n === hot?.n);
  const hotState = hotPlan && hotStep ? stepState(hotStep, hotPlan.plan.ended) : undefined;
  const { c, size } = map, far = c - 14; // far: the rim
  // The camera. mine: where you've put it (null: all of it in sight). seen: the size it was last drawn
  // for, so a map that grows round its middle keeps what you were looking at where it was.
  const mine = useRef<Cam | null>(null), seen = useRef({ c, glide: false });
  const fitted = (): Cam => {
    const el = box.current;
    if (!el?.clientWidth) return { x: c, y: c, k: 1 };
    const pad = getComputedStyle(el), px = (v: string) => parseFloat(v) || 0;
    const wide = el.clientWidth - px(pad.paddingLeft) - px(pad.paddingRight), tall = el.clientHeight - px(pad.paddingTop) - px(pad.paddingBottom);
    return { x: c, y: c, k: Math.max(FAR, Math.min(1, wide / size, tall / size)) };
  };
  const view = () => mine.current ?? fitted();
  const show = () => {
    const el = box.current, it = sky.current;
    if (!el || !it) return;
    const v = view(), w = el.clientWidth, h = el.clientHeight;
    it.style.transition = seen.current.glide ? "transform 420ms var(--ease)" : "";
    seen.current.glide = false;
    it.style.transform = `translate(${(w / 2 - v.x * v.k).toFixed(2)}px, ${(h / 2 - v.y * v.k).toFixed(2)}px) scale(${v.k.toFixed(4)})`;
    // Orbit's three sheets of stars, shifted as the camera moves, the nearer the further.
    STARS.forEach(([tile, depth], j) => {
      const sheet = stars.current[j];
      if (sheet) sheet.style.transform = `translate3d(${wrap(-v.x * v.k * depth, tile).toFixed(1)}px, ${wrap(-v.y * v.k * depth, tile).toFixed(1)}px, 0)`;
    });
    const says = `${Math.round(v.k * 100)}%`;
    if (scale.current && scale.current.textContent !== says) scale.current.textContent = says;
  };
  const zoom = (by: number, px?: number, py?: number) => {
    const el = box.current, v = view(), k = Math.min(NEAR, Math.max(FAR, v.k * by));
    if (!el) return;
    const dx = (px ?? el.clientWidth / 2) - el.clientWidth / 2, dy = (py ?? el.clientHeight / 2) - el.clientHeight / 2;
    const wx = v.x + dx / v.k, wy = v.y + dy / v.k; // what's under the pointer stays under it
    mine.current = { k, x: wx - dx / k, y: wy - dy / k };
    show();
  };
  const pan = (dx: number, dy: number) => { const v = view(); mine.current = { ...v, x: v.x - dx / v.k, y: v.y - dy / v.k }; show(); };
  const fit = () => { mine.current = null; seen.current.glide = motionOK(); show(); };
  const act = useRef({ zoom, pan, fit, show });
  act.current = { zoom, pan, fit, show };
  useLayoutEffect(() => {
    ctl.current = { zoom: (by) => act.current.zoom(by), pan: (dx, dy) => act.current.pan(dx, dy), fit: () => act.current.fit() };
    return () => { ctl.current = null; };
  }, [ctl]);
  // The map grows round its middle as rings join: a camera you've put somewhere moves with it, and
  // one that's keeping it all in sight glides to the new fit.
  useLayoutEffect(() => {
    const was = seen.current.c;
    if (was !== c) {
      if (mine.current) mine.current = { ...mine.current, x: mine.current.x + c - was, y: mine.current.y + c - was };
      else seen.current.glide = motionOK();
      seen.current.c = c;
    }
    show();
  });
  // And when the window changes size.
  useEffect(() => {
    const el = box.current;
    if (!el || typeof ResizeObserver !== "function") return;
    const ro = new ResizeObserver(() => act.current.show());
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  // Scroll to zoom, about the pointer. (Set by hand: React's own wheel listener can't stop the page scrolling.)
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const onWheel = (ev: WheelEvent) => {
      ev.preventDefault();
      const r = el.getBoundingClientRect();
      act.current.zoom(Math.exp(-ev.deltaY * (ev.ctrlKey ? 0.012 : ev.deltaMode === 1 ? 0.05 : 0.0016)), ev.clientX - r.left, ev.clientY - r.top);
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
  }, []);
  // Drag to move. The pointer is only held once it has really moved, so a click on a waypoint or a moon stays a click.
  const drag = useRef<{ id: number; x: number; y: number; moving: boolean } | null>(null);
  const onDown = (ev: ReactPointer<HTMLDivElement>) => { if (ev.button === 0) drag.current = { id: ev.pointerId, x: ev.clientX, y: ev.clientY, moving: false }; };
  const onMove = (ev: ReactPointer<HTMLDivElement>) => {
    const d = drag.current;
    if (!d || d.id !== ev.pointerId) return;
    const dx = ev.clientX - d.x, dy = ev.clientY - d.y;
    if (!d.moving) {
      if (Math.hypot(dx, dy) < 5) return;
      d.moving = true;
      ev.currentTarget.setPointerCapture?.(ev.pointerId);
      ev.currentTarget.classList.add("dragging");
    }
    d.x = ev.clientX; d.y = ev.clientY;
    pan(dx, dy);
  };
  const onUp = (ev: ReactPointer<HTMLDivElement>) => {
    // (A drag that ends over a waypoint or a moon isn't a click on it.)
    if (drag.current?.moving) ev.currentTarget.addEventListener("click", (e) => { e.stopPropagation(); e.preventDefault(); }, { capture: true, once: true });
    drag.current = null;
    ev.currentTarget.classList.remove("dragging");
  };
  // A waypoint tabbed to that's out of sight is brought into the middle.
  const onFocus = (ev: FocusEvent<HTMLDivElement>) => {
    const el = box.current, at = ev.target.getBoundingClientRect(), r = el?.getBoundingClientRect();
    if (!el || !r || !r.width) return;
    const mx = at.left + at.width / 2, my = at.top + at.height / 2;
    if (mx < r.left + 24 || mx > r.right - 24 || my < r.top + 24 || my > r.bottom - 24) pan(r.left + r.width / 2 - mx, r.top + r.height / 2 - my);
  };
  return (
    <div className="trail-map whole rings">
      <ol className="trail-runs" ref={runs} aria-label="Every plan, newest first">
        {map.rings.toReversed().map((ring) => {
          const p = by.get(ring.expId);
          if (!p) return null;
          return (
            <li key={p.expId} className={cx("trail-run", p.running && "running", hot?.expId === p.expId && "hot", going.has(p.expId) && "leaving")} data-exp={p.expId} data-ring={ring.ring}
              inert={going.has(p.expId) || undefined} {...over(p.expId)}>
              <div className="trail-run-head">
                <span className="trail-ring-no"><span className="sr-only">Ring </span>{ring.ring}</span>
                <time dateTime={p.time}>{clock(p.time)}</time>
                <b title={p.task}>{p.task}</b>
              </div>
              <div className="trail-run-foot">
                <span className="trail-count">{tally(statesOf(p.plan))}</span>
                {ring.follows && <span className="trail-follows">Follows ring {ringNo.get(ring.follows)}</span>}
                <Button small variant="quiet" aria-label={`Just this plan: ${brief(p.task)}`} title="Look at this plan on its own" onClick={() => onOnly(p.expId)}>Just this one</Button>
              </div>
              <Loose at={p} crewId={crewId} onOpen={openIn(p)} />
            </li>
          );
        })}
      </ol>
      <div className="trail-sky-side">
        <div className="trail-sky-well">
          {/* Orbit's night sky behind the rings: its three sheets of stars, shifted as the camera moves, the nearer ones further. */}
          <div className="trail-stars" aria-hidden="true">
            {STARS.map((_, j) => <div key={j} className={`orb-stars s${j + 1}`} ref={(el) => { stars.current[j] = el; }} />)}
          </div>
          <div className="trail-sky-box" ref={box} onPointerDown={onDown} onPointerMove={onMove} onPointerUp={onUp} onPointerCancel={onUp} onFocus={onFocus}>
            <div className="trail-sky" ref={sky} style={{ width: size, height: size, "--disc": `${DISC}px`, "--moon": `${MOON}px` } as CSSProperties}>
              <svg className="trail-lines" width={size} height={size} viewBox={`0 0 ${size} ${size}`} aria-hidden="true">
                {/* The instrument behind it all, as in Orbit: bearings, and a rim with its ticks. */}
                {[0, 30, 60, 90, 120, 150].map((a) => <line key={a} className="trail-bearing" x1={c - far} y1={c} x2={c + far} y2={c} transform={`rotate(${a} ${c} ${c})`} />)}
                <circle className="trail-rim" cx={c} cy={c} r={far} />
                <circle className="trail-ticks" cx={c} cy={c} r={far - 3} pathLength={360} strokeDasharray="0.4 4.6" />
                <circle className="trail-ticks long" cx={c} cy={c} r={far - 5} pathLength={360} strokeDasharray="0.5 29.5" />
                {/* The sun: the Quartermaster, whose plans these are. */}
                <circle className="trail-sun-dial" cx={c} cy={c} r={31} strokeDasharray="14 5 2 5" />
                <circle className="trail-sun-dial inner" cx={c} cy={c} r={23} strokeDasharray="2 4.5" />
                <circle className="trail-sun" cx={c} cy={c} r={14} />
                {map.links.map((l) => <path key={l.to} className={cx("trail-link", hot && (hot.expId === l.from || hot.expId === l.to) && "hot", (going.has(l.from) || going.has(l.to)) && "leaving")} data-join={`${l.from}>${l.to}`} d={l.d} />)}
                {map.rings.map((ring) => {
                  const p = by.get(ring.expId);
                  if (!p) return null;
                  const state = new Map(p.plan.steps.map((s) => [s.n, stepState(s, p.plan.ended)]));
                  return (
                    <g key={ring.expId} className={cx("trail-ring", p.running && "running", hot?.expId === ring.expId && "hot", going.has(ring.expId) && "leaving")} data-exp={ring.expId}>
                      <circle className="trail-orbit" cx={c} cy={c} r={ring.r} />
                      {ring.edges.map((e) => (
                        <g key={`${e.from}-${e.to}`} data-line={`${e.from}-${e.to}`} data-lane={e.lane} className={cx("trail-edge", state.get(e.from) === "done" && "walked", state.get(e.from) === "done" && state.get(e.to) === "out" && "live")}>
                          <path d={e.d} /><path className="tip" d={e.tip} />
                        </g>
                      ))}
                    </g>
                  );
                })}
              </svg>
              <ol className="trail-ring-list" aria-label="Every plan as a ring, the first asked innermost">
                {map.rings.map((ring) => {
                  const p = by.get(ring.expId);
                  if (!p) return null;
                  const stepOf = new Map(p.plan.steps.map((s) => [s.n, s]));
                  return (
                    <li key={ring.expId} className={cx("trail-ring-run", p.running && "running", hot?.expId === ring.expId && "hot", going.has(ring.expId) && "leaving")} data-exp={ring.expId}
                      inert={going.has(ring.expId) || undefined}>
                      <span className="trail-ring-no" style={{ left: ring.gate.x, top: ring.gate.y }} aria-hidden="true">{ring.ring}</span>
                      {ring.ways.length === 0 ? <span className="sr-only">Ring {ring.ring}, no steps: {brief(p.task)}</span> : (
                        <ol className="trail-ways" aria-label={`Ring ${ring.ring}, the steps of: ${brief(p.task)}`}>
                          {ring.ways.map((w) => {
                            const step = stepOf.get(w.n)!, state = stepState(step, p.plan.ended), moons = moonsOf(w.a, step.quests.length);
                            return (
                              <li key={w.n} className={cx("trail-way", state)} data-n={w.n} data-slot={w.slot} data-state={state} tabIndex={0} style={{ left: w.x, top: w.y, "--slot": w.slot } as CSSProperties}
                                title={`${w.n}. ${step.text}`} aria-label={stepSays(w.n, state, step.text, w.after)} {...over(ring.expId, w.n)}>
                                <b>{w.n}</b>{state !== "todo" && <i aria-hidden="true">{STEP_MARK[state]}</i>}
                                {step.quests.map((q, i) => <Moon key={q.node} q={q} at={moons[i]} ended={step.ended ?? p.plan.ended} expId={ring.expId} crewId={crewId} onOpen={openIn(p)} />)}
                              </li>
                            );
                          })}
                        </ol>
                      )}
                    </li>
                  );
                })}
              </ol>
            </div>
          </div>
        </div>
        {/* What's under the pointer or the keyboard, in full. Not read out: the waypoint itself says all of it. */}
        <p className="trail-readout" aria-hidden="true">
          {hotPlan && hotStep && hotState ? (
            <><b>Ring {ringNo.get(hotPlan.expId)} · Step {hotStep.n}</b><Pill tone={stepTone(hotState)}><i>{STEP_MARK[hotState]}</i> {STEP_SAYS[hotState]}</Pill>
              <span className="trail-readout-text">{hotStep.text}</span>
              <span className="trail-readout-who">{hotStep.quests.length ? [...new Set(hotStep.quests.map((q) => q.who))].join(", ") : hotState === "todo" ? "Nobody sent yet" : `The ${leadName()}'s own`}</span></>
          ) : hotPlan ? (
            <><b>Ring {ringNo.get(hotPlan.expId)}</b><span className="trail-readout-text">{hotPlan.task}</span><span className="trail-readout-who">{tally(statesOf(hotPlan.plan))}</span></>
          ) : <span className="trail-readout-text hint">Each ring is a plan, the first asked innermost. Point at a waypoint, or Tab to one, to read its step. Scroll to zoom, drag to move, 0 for all of it.</span>}
        </p>
      </div>
    </div>
  );
}

// onOpenQuest: go to a quest's own block, on the page underneath (whoever shows this closes it as they go).
// pick: the run whose plan to open on (the plan card's "Full screen" names its own); none: the newest.
export function Trail({ S, store, onClose, onOpenQuest, pick }: {
  S: CampState | null; store: FeedStore; onClose: () => void; onOpenQuest?: (q: { expId: string; node: string }) => void; pick?: string;
}) {
  // A replay: the last day's events, played into a feed of its own (the Timeline plays them in).
  const [replay, setReplay] = useState<{ reel: Reel; store: FeedStore } | null>(null);
  const [told, setTold] = useState(""); // something to say along the top (there was nothing to replay)
  const time = useRef<Time>({ now: null, quiet: false }).current;
  const [picked, setPicked] = useState<string | null>(pick ?? null); // the run whose plan you chose to look at (none: the newest)
  const [whole, setWhole] = useState(false); // every plan at once, on one map
  const [zoom, setZoom] = useState(1); // how big the whole map is drawn (one of ZOOMS)
  const [draw, setDraw] = useState<Draw>(() => (storeGet(DRAW_KEY) === "tree" ? "tree" : "rings")); // how the whole map is drawn
  const root = useRef<HTMLDivElement>(null), all = useRef<HTMLOListElement>(null);
  const ringCam = useRef<RingCam | null>(null), ringScale = useRef<HTMLOutputElement>(null); // the rings' camera (TrailRings), and where its size is shown
  const byHand = useRef(false), fitted = useRef(""), grew = useRef(false); // the size: yours? fitted for which view? just refitted as a plan joined?
  // It's a dialog over the whole page: Dialog.tsx (useModal, as every overlay) keeps Tab inside it and gives the
  // keyboard back as it closes. Escape is answered below first; what's left of it closes the map.
  // The keyboard rests on the dialog's own box: the one the map is drawn in.
  const rest = () => root.current?.parentElement?.focus({ preventScroll: true });
  useEffect(rest, []);

  const feed = replay?.store ?? store;
  const items = useFeed(feed, (s) => s.items);
  // The page's own feed holds only the newest stretch of events, so on a busy day the morning's
  // plans have scrolled out of it. The day's are fetched as the map opens (the same day a replay
  // plays, read the same way) and stand before the page's own. Where both have a plan the page's
  // is drawn: it's the one still hearing what happens.
  const [day, setDay] = useState<Trailhead[]>([]);
  useEffect(() => {
    let gone = false;
    void (async () => {
      try {
        const earlier = createFeedStore();
        for (const e of reelOf((await api<{ events: CampEvent[] }>("/api/feed/day")).events).events) earlier.apply(e);
        if (!gone) setDay(runsOf(earlier.getState().items));
      } catch { /* the map shows what the page has */ }
    })();
    return () => { gone = true; };
  }, []);
  // A conversation you removed takes its plans off the map with it, live and in a replay. The runs
  // are joined into trails (Ground.tsx: trailsOf) once the day's and the page's are together, so a
  // conversation that began before the page's feed goes back is still one trail.
  const removedList = S?.history?.removed;
  const [plans, old] = useMemo(() => {
    const removed = new Set(removedList ?? []);
    const kept = (ps: Trailhead[]) => (removed.size ? ps.filter((p) => !p.thread || !removed.has(p.thread)) : ps);
    const here = kept(runsOf(items)), have = new Set(here.map((p) => p.expId));
    const before = replay ? [] : kept(day).filter((p) => !have.has(p.expId));
    return [trailsOf(before.length ? [...before, ...here] : here), new Set(before.map((p) => p.expId))] as const;
  }, [items, day, replay, removedList]);
  const shown = plans.find((p) => p.expId === picked) ?? plans.at(-1);
  // On the whole map, a plan that goes (the day wound back, in a replay) is drawn while it fades.
  // Not across the change from today to a replay or back: those are different days' plans.
  const lingering = useLingering(plans, (p) => p.expId, feed, GO_MS);
  const drawn = lingering.map((x) => x.item), going = new Set(lingering.filter((x) => x.leaving).map((x) => x.item.expId));
  useSettle(all, zoom, true);
  // The tree stands on the foot of the window and opens there, at the day's first plans. When a new
  // plan joins at its tip, the map climbs to it.
  const tip = plans.at(-1)?.expId, tipWas = useRef<{ feed: FeedStore; tip?: string } | null>(null);
  useEffect(() => {
    const was = tipWas.current;
    tipWas.current = { feed, tip };
    if (!whole || draw !== "tree" || !tip || !was || was.feed !== feed || was.tip === tip) return;
    const list = all.current, box = list?.parentElement, row = (Array.from(list?.children ?? []) as HTMLElement[]).find((r) => r.dataset.exp === tip);
    if (!list || !box || !row) return;
    // (Moved at once and then glided from where it was: the browser's own smooth scroll is dropped
    // when the map is redrawn under it, as it is all through a replay.)
    const x = box.scrollLeft, y = box.scrollTop;
    row.scrollIntoView?.({ block: "nearest", inline: "nearest" });
    const dx = box.scrollLeft - x, dy = box.scrollTop - y;
    if ((dx || dy) && motionOK()) glideFrom(list, dx / zoom, dy / zoom);
  }, [tip, feed, whole, draw, zoom]);
  // The map moves when the plans do, not when you change how you're looking at them: whatever a
  // new view would play as it's first drawn (this one included, as the map opens) is skipped to
  // its end. The map's own fade as it opens is left to play, and so is anything that never ends.
  useLayoutEffect(() => {
    const el = root.current;
    if (grew.current) { grew.current = false; return; } // (resized because a plan joined: that's the plans moving)
    if (typeof el?.getAnimations !== "function") return;
    for (const a of el.getAnimations({ subtree: true })) {
      const fx = a.effect;
      if (fx instanceof KeyframeEffect && fx.target !== el && Number.isFinite(fx.getComputedTiming().endTime as number)) a.finish();
    }
  }, [whole, draw, zoom, picked, feed]);

  const crew = S?.characters;
  const crewId = useCallback((who: string) => crew?.find((c) => c.name === who)?.id, [crew]);
  const live = !replay;
  // A quest opens on the page underneath, so only where the page has it: not in a replay, and not
  // in a plan from earlier in the day than the page's feed goes back.
  const opens = useMemo<Open | undefined>(() => (live && onOpenQuest ? (expId, node) => onOpenQuest({ expId, node }) : undefined), [live, onOpenQuest]);
  const openIn = (p: Trailhead) => ((p.runs ?? [p.expId]).some((id) => old.has(id)) ? undefined : opens);

  // The whole map is drawn as big as it can be with all of it in sight; failing that, with its width
  // in sight (it scrolls down); failing that, as small as it goes. It's fitted again whenever a plan
  // joins or goes, so a map that grew a plan at a time (a replay, or the day arriving) ends the size
  // it would have opened at. Once you've set the size yourself it's yours, until the map is opened
  // or redrawn afresh.
  const toggleWhole = () => { byHand.current = false; setZoom(1); setWhole((on) => !on); };
  useLayoutEffect(() => {
    const list = all.current, box = list?.parentElement;
    const view = `${whole} ${draw}`, same = fitted.current === view;
    fitted.current = view;
    if (!whole || draw !== "tree" || byHand.current || !list || !box?.clientWidth) return; // (the rings keep themselves in sight: TrailRings)
    const pad = getComputedStyle(box), px = (v: string) => parseFloat(v) || 0;
    const wide = box.clientWidth - px(pad.paddingLeft) - px(pad.paddingRight), tall = box.clientHeight - px(pad.paddingTop) - px(pad.paddingBottom);
    // (Measured at full size, whatever size it's drawn at now.)
    const drawnAt = list.style.zoom;
    list.style.zoom = "1";
    const w = list.scrollWidth, h = list.scrollHeight;
    list.style.zoom = drawnAt;
    const fits = (z: number, down: boolean) => w * z <= wide && (!down || h * z <= tall);
    const best = ZOOMS.find((z) => fits(z, true)) ?? ZOOMS.find((z) => fits(z, false)) ?? ZOOMS.at(-1)!;
    if (same && best !== zoom) grew.current = true;
    setZoom(best);
  }, [whole, draw, drawn.length]); // eslint-disable-line react-hooks/exhaustive-deps
  // Tree or rings: remembered for next time, and fitted to the window afresh.
  const drawAs = (d: Draw) => { if (d === draw) return; byHand.current = false; setZoom(1); setDraw(d); storeSet(DRAW_KEY, d); };
  // The one switch along the top: this plan on its own, or every plan as a tree or as rings.
  const showAs = (v: Show) => {
    if (v === "plan") { if (whole) toggleWhole(); return; }
    if (!whole) toggleWhole();
    drawAs(v);
  };
  const zoomBy = (d: 1 | -1) => {
    if (draw === "rings") return ringCam.current?.zoom(d > 0 ? 1.4 : 1 / 1.4);
    byHand.current = true; setZoom((z) => ZOOMS[Math.min(ZOOMS.length - 1, Math.max(0, ZOOMS.indexOf(z) - d))]); };
  const only = (expId: string) => { setPicked(expId === plans.at(-1)?.expId ? null : expId); setWhole(false); };

  const startReplay = useCallback(async () => {
    setTold("");
    try {
      const reel = reelOf((await api<{ events: CampEvent[] }>("/api/feed/day")).events);
      if (!reel.events.length) return setTold("Nothing has happened in the last day to replay.");
      setPicked(null);
      setReplay({ reel, store: createFeedStore() });
    } catch (e) { setTold(`The replay couldn't be fetched: ${errorText(e)}`); }
  }, []);
  const leaveReplay = useCallback(() => { setPicked(null); setReplay(null); }, []);
  const toggleReplay = () => { if (replay) leaveReplay(); else void startReplay(); };

  const onKey = (ev: KeyboardEvent<HTMLElement>) => {
    if (ev.metaKey || ev.ctrlKey || ev.altKey) return;
    // In a box (the plan picker, the timeline), a key is for the box (Esc steps out of it).
    if (ev.target instanceof HTMLElement && ev.target.closest("input, textarea, select")) {
      if (ev.key === "Escape") { rest(); ev.preventDefault(); ev.stopPropagation(); }
      return;
    }
    if (ev.key === "Escape") { ev.preventDefault(); if (replay) leaveReplay(); else onClose(); } // (answered here: the dialog's own Esc would close a replay with the map)
    else if (ev.key === "p" || ev.key === "P") toggleReplay();
    else if ((ev.key === "m" || ev.key === "M") && (whole || plans.length > 1)) toggleWhole();
    else if (whole && (ev.key === "-" || ev.key === "_")) zoomBy(-1);
    else if (whole && (ev.key === "+" || ev.key === "=")) zoomBy(1);
    else if (whole && (ev.key === "r" || ev.key === "R")) drawAs(draw === "rings" ? "tree" : "rings");
    else if (whole && draw === "rings" && ev.key === "0") ringCam.current?.fit();
    else if (whole && draw === "rings" && ev.key.startsWith("Arrow")) {
      ev.preventDefault();
      ringCam.current?.pan(ev.key === "ArrowLeft" ? 60 : ev.key === "ArrowRight" ? -60 : 0, ev.key === "ArrowUp" ? 60 : ev.key === "ArrowDown" ? -60 : 0);
    }
  };

  return (
    <Dialog className="whole-page" backdropClass="no-veil" label="Trail map: the plan, step by step" onClose={onClose} onKeyDown={onKey}>
    <div className={cx("trail", replay && "replaying")} ref={root}>
      <header className="trail-top">
        <div className="trail-title"><h2>Trail map</h2>
          {replay ? <span className="trail-note" role="status">Replay: the last day, played back. None of this is happening now.</span>
            : told ? <span className="trail-note" role="status">{told}</span>
            : <span>The {leadName()}'s plan, as the {w("crew")} walks it</span>}</div>
        <div className="trail-tools">
          <VelocitySpot compact />{/* Velocity's button, while it's on and this is over the top bar (velocity/spot.tsx) */}
          {whole && (
            <span className="trail-zoom" role="group" aria-label="How big the map is drawn">
              <Button small aria-label="Draw the map smaller" title={draw === "rings" ? "Further (-, or scroll)" : "Smaller (-)"} disabled={draw === "tree" && zoom === ZOOMS.at(-1)} onClick={() => zoomBy(-1)}>−</Button>
              {draw === "rings"
                ? <output key="rings" aria-label="Size" ref={ringScale} title="All of it in sight: 0" />
                : <output key="tree" aria-label="Size">{Math.round(zoom * 100)}%</output>}
              <Button small aria-label="Draw the map bigger" title={draw === "rings" ? "Closer (+, or scroll)" : "Bigger (+)"} disabled={draw === "tree" && zoom === ZOOMS[0]} onClick={() => zoomBy(1)}>+</Button>
            </span>
          )}
          {(whole || plans.length > 1) && (
            <Segmented<Show> label="How to show the plans" value={whole ? draw : "plan"} onChange={showAs} options={[
              { value: "plan", label: <span title="One plan at a time (M)">This plan</span> },
              { value: "tree", label: <span title="Every plan at once, as a tree: the day is the trunk, each plan a bough (M, then R)">Tree</span> },
              { value: "rings", label: <span title="Every plan at once, as rings: each plan a ring, the first asked innermost (M, then R)">Rings</span> },
            ]} />
          )}
          {plans.length > 1 && shown && !whole && (
            <Select className="trail-pick" aria-label="Which plan" title="Look at another plan" value={shown.expId}
              onChange={(ev) => setPicked(ev.target.value === plans.at(-1)!.expId ? null : ev.target.value)}>
              {plans.toReversed().map((p, i) => <option key={p.expId} value={p.expId}>{clock(p.time)} · {brief(p.task)}{i === 0 ? " (newest)" : ""}</option>)}
            </Select>
          )}
          <Button small variant="quiet" kbd="P" aria-label="Replay" aria-pressed={!!replay} title={replay ? "End the replay and show the plan as it is now (P)" : "Replay: watch the last day's plans fill in again, in about half a minute (P)"} onClick={toggleReplay}>Replay</Button>
          <IconButton icon="x" label="Leave the trail map" title="Back to the page (Esc)" onClick={onClose} />
        </div>
      </header>
      {whole && drawn.length ? (
        <>
          <div className="trail-ask">
            <b>{plans.length === 0 ? "Nothing asked at this point in the day" : plans.length === 1 ? "The one trail so far" : draw === "rings" ? `All ${plans.length} trails, a ring each: the first asked innermost` : `All ${plans.length} trails, newest first`}</b>
            <span className="trail-count" role="status">{tally(plans.flatMap((p) => statesOf(p.plan)), " steps")}</span>
          </div>
          {draw === "rings" ? <TrailRings plans={drawn} going={going} crewId={crewId} openIn={openIn} onOnly={only} cam={ringCam} scale={ringScale} /> : (
          <div className="trail-map whole">
            <ol className="trail-all" ref={all} style={{ zoom }} aria-label="Every plan, newest first">
              {drawn.toReversed().map((p) => (
                <li key={p.expId} className={cx("trail-branch", p.running && "running", going.has(p.expId) && "leaving")} data-exp={p.expId} inert={going.has(p.expId) || undefined}>
                  <div className="trail-branch-head">
                    <time dateTime={p.time}>{clock(p.time)}</time>
                    <b title={p.task}>{p.task}</b>
                    <span className="trail-count">{tally(statesOf(p.plan))}</span>
                    <Button small variant="quiet" aria-label={`Just this plan: ${brief(p.task)}`} title="Look at this plan on its own" onClick={() => only(p.expId)}>Just this one</Button>
                  </div>
                  <TrailGround plan={p.plan} expId={p.expId} crewId={crewId} onOpen={openIn(p)} label={`The steps of: ${brief(p.task)}`} tree />
                  <Loose at={p} crewId={crewId} onOpen={openIn(p)} />
                </li>
              ))}
            </ol>
          </div>
          )}
        </>
      ) : shown ? (
        <>
          <div className="trail-ask">
            <b title={shown.task}>{shown.task}</b>
            <span className="trail-count" role="status">{tally(statesOf(shown.plan))}</span>
          </div>
          <div className="trail-map">
            <TrailGround key={shown.expId} plan={shown.plan} expId={shown.expId} crewId={crewId} onOpen={openIn(shown)} label="The plan's steps" />
            <Loose at={shown} crewId={crewId} onOpen={openIn(shown)} />
          </div>
        </>
      ) : (
        <div className="trail-empty">
          <Icon name="trail" />
          <b>{replay ? "Nothing asked yet at this point in the day" : "Nothing asked yet today"}</b>
          <p>{replay ? "Trails appear here as the day plays on." : `When you ask the ${leadName()} something, it appears here as a trail (a plan's steps, or a conversation's asks), and fills in as the ${w("crew")} works.`}</p>
        </div>
      )}
      {replay && <Timeline reel={replay.reel} store={replay.store} time={time} onLeave={leaveReplay} quietLeave />}
    </div>
    </Dialog>
  );
}
