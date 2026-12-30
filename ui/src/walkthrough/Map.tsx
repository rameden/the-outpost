// The Walkthrough page's map: every stop a column, left to right, on the night sky Orbit, the trail's
// rings and the memory map stand on, whatever the theme. layout.ts says where each star stands; this
// draws them and says which are lit.
//
// At a stop, its own stars are lit and its lines bright; a line that leaves the stop is quiet, and
// the star at its far end half lit, so you can read what it is. With a star picked, it and what its
// lines reach are lit in place of the stop. Pointing at a star (or tabbing to one) leaves only its
// lines and what they reach: that is done by class on what's already drawn, with nothing drawn
// again, so it keeps up with the pointer. Arriving at a stop sends a small light along each lit
// line, from what's used to what uses it, unless you've asked your system for less motion.
// Narration (voice.ts) lights the stars a voice is naming the same way, by class and with nothing
// drawn again: `naming` is the handle it's given.

import { useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type MutableRefObject } from "react";
import { cx } from "../utils/format.ts";
import { motionOK } from "../utils/motion.ts";
import { PAGE, pageMap, starTitle, type PageStar, type Sky } from "./layout.ts";
import { Mark, SAYS } from "./SmallMap.tsx";

const HINT = "Point at a star to see only its lines. Press one to read it.";
const LIGHTS = 48, FLIGHT_MS = 1200;
const SHEETS = [0, 1, 2];
const LEGEND = ["new", "changed", "removed", "fold", "caller", "hub"] as const;

/** The box the map is drawn for before the page has measured its own (and where it can't: tests). */
export const MAP_BOX = { width: 1050, height: 750 };

function useBox() {
  const el = useRef<HTMLDivElement>(null);
  const [box, setBox] = useState(MAP_BOX);
  useLayoutEffect(() => {
    const it = el.current;
    if (!it || typeof ResizeObserver !== "function") return;
    const read = () => {
      const width = it.clientWidth, height = it.clientHeight;
      if (width && height) setBox((was) => (was.width === width && was.height === height ? was : { width, height }));
    };
    read();
    const seen = new ResizeObserver(read);
    seen.observe(it);
    return () => seen.disconnect();
  }, []);
  return [el, box] as const;
}

/** What the readout says of a star: its name in full (the one under it may be cut), where it is, and what it is. */
const said = (s: PageStar) => starTitle(s).replace(/\s*\n\s*/g, " · ").replace(/ {2,}/g, " · ");

// sky: the stars and lines (layout.ts: skyOf). titles: the stops', in order. stop: the one you're
// at. pick: the star whose piece the panel shows. arrived: counts up each time a stop is arrived at.
// naming: filled with the map's own name(stars), which lights those stars (by id) as being named
// aloud in place of the last ones, and none for an empty list.
export function SkyMap({ sky, titles, stop, pick, arrived, naming, onStop, onPick }: {
  sky: Sky; titles: readonly string[]; stop: number; pick: string | null; arrived: number;
  naming?: MutableRefObject<((stars: readonly string[]) => void) | null>;
  onStop: (stop: number) => void; onPick: (star: string | null) => void;
}) {
  const [scroll, box] = useBox();
  const svg = useRef<SVGSVGElement>(null), readout = useRef<HTMLParagraphElement>(null);
  const map = useMemo(() => pageMap(sky, titles, box), [sky, titles, box]);
  const at = useMemo(() => new Map(map.stars.map((s) => [s.id, s])), [map]);
  const picked = pick ? at.get(pick) : undefined;

  // Which stars and lines are lit, at this stop or round the picked star.
  const { near, far } = useMemo(() => {
    const near = new Set<string>(), far = new Set<string>();
    if (picked) {
      near.add(picked.id);
      for (const e of map.lines) { if (e.from === picked.id) near.add(e.to); if (e.to === picked.id) near.add(e.from); }
      for (const t of map.ties) { if (t.from === picked.id) far.add(t.to); if (t.to === picked.id) far.add(t.from); }
    } else {
      for (const e of map.lines) {
        const a = at.get(e.from)!.stop === stop, b = at.get(e.to)!.stop === stop;
        if (a && !b) far.add(e.to);
        if (b && !a) far.add(e.from);
      }
    }
    return { near, far };
  }, [map, at, picked, stop]);
  const litStar = (s: PageStar) => (picked ? near.has(s.id) : s.stop === stop);
  const ends = (e: { from: string; to: string }) => (picked ? e.from === picked.id || e.to === picked.id : at.get(e.from)!.stop === stop || at.get(e.to)!.stop === stop);

  // What a voice is naming (below), and what the readout says of it while nothing is pointed at.
  const named = useRef<readonly string[]>([]);
  const namedNow = () => { const star = at.get(named.current.at(-1) ?? ""); return star ? said(star) : HINT; };
  // Pointing: only that star's lines and what they reach, by class. hot is what's pointed at, kept
  // so the classes can be put back when React has drawn over them (a move to another stop).
  // byKeys: it was the keyboard's focus that pointed, which stays on a star when the arrows move on.
  const hot = useRef<string | null>(null), byKeys = useRef(false);
  const point = (id: string | null, keys = false) => {
    hot.current = id; byKeys.current = !!id && keys;
    const root = svg.current;
    if (!root) return;
    root.classList.toggle("is-pointing", !!id);
    for (const el of root.querySelectorAll(".is-on")) el.classList.remove("is-on");
    const star = id ? at.get(id) : undefined;
    if (readout.current) readout.current.textContent = star ? said(star) : namedNow();
    if (!id) return;
    const keep = new Set([id]), repeats = new Set<string>();
    for (const el of root.querySelectorAll<SVGPathElement>("[data-a]")) {
      if (el.dataset.a !== id && el.dataset.b !== id) continue;
      if (el.dataset.repeat) repeats.add(el.dataset.repeat);
      el.classList.add("is-on"); keep.add(el.dataset.a!); keep.add(el.dataset.b!);
    }
    // One repeated edit is lit whole: every place it's in, not just the next one along.
    for (const el of root.querySelectorAll<SVGPathElement>("[data-repeat]")) {
      if (!repeats.has(el.dataset.repeat!)) continue;
      el.classList.add("is-on"); keep.add(el.dataset.a!); keep.add(el.dataset.b!);
    }
    for (const el of root.querySelectorAll<SVGGElement>("[data-id]")) if (keep.has(el.dataset.id!)) el.classList.add("is-on");
  };
  // Naming: the stars a voice is saying the names of, lit by class as pointing is. named is what's
  // lit, kept so the class can be put back when React has drawn over it. The readout says the
  // latest one named, unless you're pointing at a star yourself.
  const name = (ids: readonly string[]) => {
    named.current = ids;
    const root = svg.current;
    if (!root) return;
    for (const el of root.querySelectorAll<SVGGElement>("[data-id]")) el.classList.toggle("is-named", ids.includes(el.dataset.id!));
    if (readout.current && !hot.current) readout.current.textContent = namedNow();
  };
  useLayoutEffect(() => {
    if (!naming) return;
    naming.current = (ids) => name(ids);
    return () => { naming.current = null; };
  });
  useLayoutEffect(() => { if (named.current.length) name(named.current); });
  // At another stop it's that stop that's shown, not the star the keyboard was left on. (A pointer still over a star keeps it.)
  useLayoutEffect(() => { if (byKeys.current) point(null); }, [stop]); // eslint-disable-line react-hooks/exhaustive-deps
  useLayoutEffect(() => { if (hot.current) point(at.has(hot.current) ? hot.current : null, byKeys.current); });
  const starOf = (target: EventTarget | null) => (target instanceof Element ? target.closest<SVGGElement>("[data-id]")?.dataset.id ?? null : null);

  // The stop you're at is in sight: the map scrolls to its column when it's wider than its box.
  useEffect(() => {
    const head = svg.current?.querySelector<SVGGElement>(`[data-stop="${stop}"]`);
    if (typeof head?.scrollIntoView === "function") head.scrollIntoView({ block: "nearest", inline: "nearest", behavior: motionOK() ? "smooth" : "auto" });
  }, [stop, map.width]);

  // Arriving at a stop: a light along each lit line, from what's used to what uses it.
  useEffect(() => {
    const root = svg.current;
    if (!root || !motionOK() || typeof requestAnimationFrame !== "function") return;
    const paths = [...root.querySelectorAll<SVGPathElement>("path.walk-edge.is-lit")].filter((p) => typeof p.getTotalLength === "function").slice(0, LIGHTS);
    if (!paths.length) return;
    const lights = paths.map((path) => {
      const dot = document.createElementNS("http://www.w3.org/2000/svg", "circle");
      dot.setAttribute("class", "walk-light"); dot.setAttribute("r", "2.6");
      root.appendChild(dot);
      return { path, dot };
    });
    const began = performance.now();
    let frame = 0;
    const clear = () => { for (const l of lights) l.dot.remove(); };
    const tick = (now: number) => {
      const t = Math.min(1, (now - began) / FLIGHT_MS);
      for (const l of lights) { const p = l.path.getPointAtLength(l.path.getTotalLength() * (1 - t)); l.dot.setAttribute("cx", String(p.x)); l.dot.setAttribute("cy", String(p.y)); }
      if (t < 1) frame = requestAnimationFrame(tick); else clear();
    };
    frame = requestAnimationFrame(tick);
    return () => { cancelAnimationFrame(frame); clear(); };
  }, [arrived]);

  const press = (s: PageStar) => onPick(pick === s.id ? null : s.id);
  const onStarKey = (ev: KeyboardEvent, s: PageStar) => { if (ev.key === "Enter" || ev.key === " ") { ev.preventDefault(); ev.stopPropagation(); press(s); } };
  const changed = map.stars.filter((s) => s.mark === "new" || s.mark === "changed" || s.mark === "removed").length;
  const lines = [...map.lines].sort((a, b) => Number(ends(a)) - Number(ends(b))); // the lit ones last, over the rest

  return (
    <div className="walk-well">
      <div className="walk-night" aria-hidden="true">{SHEETS.map((j) => <div key={j} className={`orb-stars s${j + 1}`} />)}</div>
      <div className="walk-scroll" ref={scroll}>
        <svg ref={svg} className="walk-sky" width={map.width} height={Math.max(map.height, box.height - 4)} viewBox={`0 0 ${map.width} ${Math.max(map.height, box.height - 4)}`}
          role="group" aria-label={`The map of the change: ${changed} changed ${changed === 1 ? "piece" : "pieces"} in ${titles.length} ${titles.length === 1 ? "stop" : "stops"}, and ${map.lines.length} ${map.lines.length === 1 ? "line" : "lines"} between what uses what`}
          onPointerOver={(ev) => point(starOf(ev.target))} onPointerLeave={() => point(null)}
          onFocus={(ev) => point(starOf(ev.target), true)} onBlur={(ev) => { if (!starOf(ev.relatedTarget)) point(null); }}>
          {map.columns.map((c) => (
            <g key={c.stop} className={cx("walk-col", c.stop === stop && "is-current")} data-stop={c.stop} onClick={() => onStop(c.stop)}>
              {c.stop > 0 && <line className="walk-rule" x1={c.x} y1={PAGE.head - 8} x2={c.x} y2={Math.max(map.height, box.height - 4) - 8} />}
              <rect className="walk-col-hit" x={c.x} y={0} width={c.width} height={PAGE.head} />
              <text className="walk-col-no" x={c.x + 8} y={18}>{c.stop + 1}</text>
              {c.head.map((line, k) => <text key={k} className="walk-col-title" x={c.x + 8} y={33 + k * 13}>{line}</text>)}
              {c.stop === stop && <line className="walk-here" x1={c.x + 8} y1={PAGE.head - 5} x2={c.x + c.width - 8} y2={PAGE.head - 5} />}
            </g>
          ))}
          {lines.map((e) => (
            <path key={`${e.from}>${e.to}`} data-a={e.from} data-b={e.to} d={e.d}
              className={cx("walk-edge", e.soft && "is-soft", ends(e) && "is-lit", ends(e) && (picked || e.within) && "is-bright", (at.get(e.from)!.fold || at.get(e.to)!.fold) && "is-fold")} />
          ))}
          {map.ties.map((t) => (
            <path key={`${t.repeat ?? "same"}:${t.from}>${t.to}`} data-a={t.from} data-b={t.to} data-repeat={t.repeat} d={t.d}
              className={cx("walk-tie", t.repeat && "walk-tie--repeat", ends(t) && "is-lit")} />
          ))}
          {map.stars.map((s) => (
            <g key={s.id} data-id={s.id} role="button" tabIndex={s.stop === stop || s.id === pick ? 0 : -1} aria-pressed={s.id === pick}
              aria-label={starTitle(s).replace(/\s*\n\s*/g, ". ").replace(/ {2,}/g, ", ")}
              className={cx("walk-node", `walk-node--${s.mark}`, litStar(s) ? "is-lit" : far.has(s.id) && "is-far", s.id === pick && "is-picked")}
              onClick={() => press(s)} onKeyDown={(ev) => onStarKey(ev, s)}>
              {s.cap && <text className="walk-cap" x={s.cap.x} y={s.cap.y}><title>{s.cap.title}</title>{s.cap.text}</text>}
              <circle className="walk-hit" cx={s.x} cy={s.y} r={Math.max(s.r + 6, 13)} />
              <Mark s={s} x={s.x} y={s.y} r={s.r} />
              {s.id === pick && <circle className="walk-ring" cx={s.x} cy={s.y} r={s.r + 5} />}
              {/* One function with edits for two stops stands in both: the small number is the other stop. */}
              {s.also && <text className="walk-also" x={s.x + s.r + 3} y={s.y - s.r + 3}>{s.also.map((id) => at.get(id)!.stop + 1).join(" ")}</text>}
              <text className="walk-name" x={s.x} y={s.y + s.r + 14} textAnchor="middle">{s.label}</text>
            </g>
          ))}
        </svg>
      </div>
      <div className="walk-strip">
        <p className="walk-readout" ref={readout} aria-hidden="true">{HINT}</p>
        <ul className="walk-legend" aria-label="What the marks mean">
          {LEGEND.map((k) => (
            <li key={k} title={k === "fold" ? SAYS[k] : undefined}>
              <svg viewBox="0 0 20 20" width="14" height="14" aria-hidden="true"><Mark s={k === "fold" ? { mark: "changed", fold: "tests" } : { mark: k }} x={10} y={10} r={k === "fold" ? 9 : 6} /></svg>
              {k === "fold" ? "Folded" : SAYS[k]}
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}
