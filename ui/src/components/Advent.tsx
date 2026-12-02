// Winter's advent calendar (utils/advent.ts has the list and the calendar): each day's small
// thing, drawn where the list says, on one layer over the page that takes no clicks and that
// screen readers skip. It sits under every menu and dialog, like the falling snow.
//
// The things follow the parts of the page they sit on: the layer measures them again when the
// window is resized or scrolled, or when the page changes (a panel folded or opened), a few
// times a second at most. A part that isn't there just now leaves its things out.
//
// The day's new thing gets a small sparkle the first time it's on the page that day ("camp-advent-seen",
// in this browser, keeps which day that was). If the page stays open past midnight, the next
// day's thing turns up then.

import { useEffect, useLayoutEffect, useState, type ReactElement } from "react";
import { storeGet, storeSet } from "../services/api.service.ts";
import { adventFor, adventToday, dayKey, placeOn } from "../utils/advent.ts";

export const SEEN_KEY = "camp-advent-seen";
const SPARKLE_MS = 6000;

type Spot = { left: number; top: number; centred: boolean };

export function Advent({ now: given }: { now?: Date }) {
  const [now, setNow] = useState(() => given ?? new Date());
  const items = adventFor(now);
  const today = adventToday(now);
  const [spots, setSpots] = useState<Record<string, Spot>>({});
  const [sparkle, setSparkle] = useState<string | null>(null);

  // The next day's thing turns up at midnight.
  useEffect(() => {
    if (given) return;
    const next = new Date(now); next.setHours(24, 0, 1, 0);
    const t = setTimeout(() => setNow(new Date()), next.getTime() - Date.now());
    return () => clearTimeout(t);
  }, [now, given]);

  useLayoutEffect(() => {
    let timer: ReturnType<typeof setTimeout> | null = null;
    let last = "";
    const measure = () => {
      timer = null;
      const found: Record<string, Spot> = {};
      for (const a of items) {
        const el = document.querySelector(a.place.at);
        if (!el) continue;
        const r = el.getBoundingClientRect();
        if (!r.width && !r.height) continue; // there, but not shown
        const p = placeOn(r, a.place);
        found[a.id] = { left: Math.round(p.left), top: Math.round(p.top), centred: p.centred };
      }
      const key = JSON.stringify(found);
      if (key !== last) { last = key; setSpots(found); }
    };
    // Soon, and once more a little later, for a panel that slides rather than jumps.
    const soon = () => { if (timer) return; timer = setTimeout(() => { measure(); setTimeout(measure, 350); }, 120); };
    measure();
    window.addEventListener("resize", soon);
    window.addEventListener("scroll", soon, true);
    const watch = typeof MutationObserver === "function" ? new MutationObserver(soon) : null;
    watch?.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ["class", "style"] });
    return () => {
      if (timer) clearTimeout(timer);
      window.removeEventListener("resize", soon);
      window.removeEventListener("scroll", soon, true);
      watch?.disconnect();
    };
  }, [items.length]); // eslint-disable-line react-hooks/exhaustive-deps

  // Today's thing, the first time it's on the page today: a sparkle for a few seconds.
  const todayShown = !!(today && spots[today.id]);
  useEffect(() => {
    if (!today || !todayShown) return;
    const k = dayKey(now);
    if (storeGet(SEEN_KEY) === k) return;
    storeSet(SEEN_KEY, k);
    setSparkle(today.id);
    const t = setTimeout(() => setSparkle(null), SPARKLE_MS);
    return () => clearTimeout(t);
  }, [today, todayShown, now]);

  if (!items.length) return null;
  return (
    <div className="advent" aria-hidden="true">
      {items.map((a) => {
        const s = spots[a.id];
        if (!s) return null;
        return (
          <span key={a.id} className={`advent-item a-${a.id}${s.centred ? " centred" : ""}`} data-day={a.day} style={{ left: s.left, top: s.top }}>
            {ART[a.id]?.()}
            {sparkle === a.id && <Sparkle />}
          </span>
        );
      })}
    </div>
  );
}

function Sparkle() {
  return (
    <svg className="advent-sparkle" width="12" height="12" viewBox="0 0 12 12" focusable="false">
      <path className="a-gold" d="M6 0 L7.2 4.8 L12 6 L7.2 7.2 L6 12 L4.8 7.2 L0 6 L4.8 4.8 Z" />
    </svg>
  );
}

// A five-pointed star's points, round (cx, cy).
const star = (cx: number, cy: number, R: number, r: number) =>
  Array.from({ length: 10 }, (_, i) => {
    const t = (-90 + i * 36) * Math.PI / 180, d = i % 2 ? r : R;
    return `${(cx + d * Math.cos(t)).toFixed(2)},${(cy + d * Math.sin(t)).toFixed(2)}`;
  }).join(" ");

const svg = (w: number, h: number, body: ReactElement) => (
  <svg width={w} height={h} viewBox={`0 0 ${w} ${h}`} focusable="false">{body}</svg>
);

// The drawings: small and flat, in the calendar's few colours (styles/advent.css). Exported for the tests.
export const ART: Record<string, () => ReactElement> = {
  wreath: () => svg(24, 24, <>
    <circle className="a-green-line" cx="12" cy="11" r="7.5" strokeWidth="4.5" fill="none" />
    <circle className="a-red" cx="7" cy="6.5" r="1.3" /><circle className="a-red" cx="17.5" cy="8" r="1.3" /><circle className="a-red" cx="16" cy="15.5" r="1.3" /><circle className="a-red" cx="6" cy="14" r="1.3" />
    <path className="a-red" d="M12 18 L7.5 15.5 L7.5 21 Z M12 18 L16.5 15.5 L16.5 21 Z" /><circle className="a-red" cx="12" cy="18" r="1.6" />
  </>),
  stocking: () => svg(16, 28, <>
    <line className="a-line" x1="8" y1="0" x2="8" y2="6" />
    <path className="a-red" d="M5 9 H13 V19 Q13 25 7 25 H4 Q1 25 1 22 Q1 19 4 19 H5 Z" />
    <rect className="a-snow" x="4" y="6" width="10" height="4" rx="1" />
  </>),
  holly: () => svg(22, 16, <>
    <path className="a-green" d="M11 9 Q6 2 1 5 Q3 6 2 8 Q4 8 4 10 Q7 9 11 9 Z" />
    <path className="a-green" d="M11 9 Q16 2 21 5 Q19 6 20 8 Q18 8 18 10 Q15 9 11 9 Z" />
    <circle className="a-red" cx="9.5" cy="10.5" r="2" /><circle className="a-red" cx="12.5" cy="10.5" r="2" /><circle className="a-red" cx="11" cy="13" r="2" />
  </>),
  candycane: () => svg(14, 22, <>
    <path className="a-snow-line" d="M4 21 V8 a4 4 0 0 1 8 0 V9" strokeWidth="3.2" fill="none" strokeLinecap="round" />
    <path className="a-red-line" d="M4 21 V8 a4 4 0 0 1 8 0 V9" strokeWidth="3.2" fill="none" strokeDasharray="2.2 2.6" />
  </>),
  mittens: () => svg(32, 18, <>
    <path className="a-line" d="M7 3 Q16 9 25 3" fill="none" />
    <path className="a-red" d="M3 4 H11 V13 Q11 17 7 17 Q3 17 3 13 Z" /><path className="a-red" d="M3 9 Q0 8 1 6 Q2 5 3 6 Z" />
    <path className="a-green" d="M21 4 H29 V13 Q29 17 25 17 Q21 17 21 13 Z" /><path className="a-green" d="M29 9 Q32 8 31 6 Q30 5 29 6 Z" />
    <rect className="a-snow" x="3" y="3" width="8" height="2.5" /><rect className="a-snow" x="21" y="3" width="8" height="2.5" />
  </>),
  pinecone: () => svg(16, 20, <>
    <path className="a-green-line" d="M8 4 L2 0 M8 4 L14 1" strokeWidth="1.4" fill="none" />
    <ellipse className="a-wood" cx="8" cy="12" rx="5" ry="7.5" />
    <path className="a-wood-line" d="M3.5 9 Q8 12 12.5 9 M3.2 13 Q8 16 12.8 13 M4.5 17 Q8 19.5 11.5 17 M8 5 V19" fill="none" />
  </>),
  bell: () => svg(18, 20, <>
    <path className="a-gold" d="M9 3 Q3.5 3 3.5 10 V14 L1.5 16 H16.5 L14.5 14 V10 Q14.5 3 9 3 Z" />
    <circle className="a-gold-dark" cx="9" cy="17.5" r="2" />
    <path className="a-red" d="M9 3 L5.5 0.5 V4 Z M9 3 L12.5 0.5 V4 Z" />
  </>),
  snowman: () => svg(18, 24, <>
    <circle className="a-snow" cx="9" cy="17" r="6" /><circle className="a-snow" cx="9" cy="8.5" r="4.2" />
    <rect className="a-ink" x="5.5" y="1" width="7" height="4" /><rect className="a-ink" x="4" y="4.5" width="10" height="1.3" />
    <circle className="a-ink" cx="7.6" cy="8" r=".7" /><circle className="a-ink" cx="10.4" cy="8" r=".7" />
    <path className="a-gold" d="M9 9.2 L12 10 L9 10.6 Z" />
    <path className="a-red" d="M5 12.2 H13 V13.8 H11 V17 H9.5 V13.8 H5 Z" />
  </>),
  gingerbread: () => svg(20, 24, <>
    <circle className="a-wood" cx="10" cy="5" r="4.5" />
    <path className="a-wood" d="M6 9 H14 L19 12 Q20 14 18 14 L14 13 L15.5 21 Q15.5 23.5 13 23 L10 18 L7 23 Q4.5 23.5 4.5 21 L6 13 L2 14 Q0 14 1 12 Z" />
    <circle className="a-snow" cx="8.4" cy="4.2" r=".8" /><circle className="a-snow" cx="11.6" cy="4.2" r=".8" />
    <circle className="a-red" cx="10" cy="12" r="1" /><circle className="a-red" cx="10" cy="15.5" r="1" />
  </>),
  cocoa: () => svg(20, 18, <>
    <path className="a-steam" d="M7 6 Q5 4 7 2.5 Q9 1 7 0 M11 6 Q9 4 11 2.5 Q13 1 11 0" fill="none" />
    <path className="a-red" d="M3 7 H15 V15 Q15 17 13 17 H5 Q3 17 3 15 Z" />
    <path className="a-red-line" d="M15 9 H17 Q19 9 19 11.5 Q19 14 17 14 H15" fill="none" strokeWidth="1.6" />
    <rect className="a-snow" x="5" y="5.5" width="3.5" height="3" rx=".8" /><rect className="a-snow" x="9.5" y="5" width="3.5" height="3" rx=".8" />
    <path className="a-snow" d="M5 11 H13 V12.2 H5 Z" />
  </>),
  snowflake: () => svg(18, 26, <>
    <line className="a-line" x1="9" y1="0" x2="9" y2="9" />
    <g className="a-frost-line" strokeWidth="1.5" strokeLinecap="round">
      <path d="M9 10 V24 M2.9 13.5 L15.1 20.5 M2.9 20.5 L15.1 13.5" />
      <path d="M7 11.5 L9 13 L11 11.5 M7 22.5 L9 21 L11 22.5" fill="none" />
    </g>
  </>),
  scarf: () => svg(32, 22, <>
    <path className="a-red" d="M1 3 Q16 9 31 3 L31 8 Q16 14 1 8 Z" />
    <path className="a-red" d="M22 8 L27 20 H22 L19 9 Z" />
    <path className="a-snow-line" d="M8 6 L8 11 M16 7.5 L16 12 M24 6 L24 11 M21 13 L25.5 13" strokeWidth="1.6" fill="none" />
    <path className="a-red-line" d="M22.5 20 V22 M24.5 20 V22 M26.5 20 V22" strokeWidth="1" fill="none" />
  </>),
  candle: () => svg(14, 22, <>
    <ellipse className="a-gold" cx="7" cy="4" rx="2" ry="3.4" />
    <rect className="a-red" x="4" y="8" width="6" height="11" rx="1" />
    <path className="a-green" d="M2 19 Q4 16 7 19 Q10 16 12 19 Q10 21 7 20 Q4 21 2 19 Z" />
  </>),
  gift: () => svg(22, 18, <>
    <rect className="a-red" x="2" y="6" width="18" height="12" rx="1" />
    <rect className="a-gold" x="9.5" y="6" width="3" height="12" /><rect className="a-gold" x="2" y="10" width="18" height="2.5" />
    <path className="a-gold-line" d="M11 6 Q6 0 5 4 Q5 6 11 6 Q16 6 17 4 Q16 0 11 6 Z" fill="none" strokeWidth="1.4" />
  </>),
  tree: () => svg(22, 28, <>
    <polygon className="a-gold" points={star(11, 3.5, 3.4, 1.4)} />
    <path className="a-green" d="M11 5 L17 12 H14 L19 18 H15.5 L21 24 H1 L6.5 18 H3 L8 12 H5 Z" />
    <rect className="a-wood" x="9" y="24" width="4" height="4" />
    <circle className="a-red" cx="9" cy="14" r="1" /><circle className="a-gold" cx="13.5" cy="19" r="1" /><circle className="a-red" cx="7" cy="21" r="1" />
  </>),
  mistletoe: () => svg(18, 24, <>
    <line className="a-line" x1="9" y1="0" x2="9" y2="10" />
    <path className="a-green" d="M9 11 Q3 9 1 15 Q6 16 9 11 Z M9 11 Q15 9 17 15 Q12 16 9 11 Z M9 11 Q6 16 8 21 Q11 16 9 11 Z" />
    <circle className="a-snow" cx="8" cy="11" r="1.6" /><circle className="a-snow" cx="10.5" cy="12" r="1.6" /><circle className="a-snow" cx="9" cy="13.6" r="1.6" />
    <path className="a-red" d="M9 10 L6 8 V11 Z M9 10 L12 8 V11 Z" />
  </>),
  bauble: () => svg(14, 26, <>
    <line className="a-line" x1="7" y1="0" x2="7" y2="9" />
    <rect className="a-gold" x="5" y="9" width="4" height="3" rx=".5" />
    <circle className="a-red" cx="7" cy="18" r="6.5" />
    <path className="a-gold-line" d="M1 18 Q7 21 13 18" fill="none" strokeWidth="1.2" />
    <circle className="a-glint" cx="4.8" cy="15.4" r="1.4" />
  </>),
  star: () => svg(20, 20, <polygon className="a-gold" points={star(10, 10.5, 9, 3.8)} />),
  sled: () => svg(32, 14, <>
    <rect className="a-wood" x="6" y="2" width="20" height="3.5" rx="1" />
    <path className="a-wood-line" d="M10 5.5 V10 M22 5.5 V10" strokeWidth="1.6" fill="none" />
    <path className="a-gold-line" d="M2 10.5 H26 Q31 10.5 30 6.5" strokeWidth="1.8" fill="none" strokeLinecap="round" />
    <rect className="a-red" x="9" y="0" width="7" height="2.5" rx=".6" />
  </>),
  lantern: () => svg(14, 22, <>
    <path className="a-ink-line" d="M4.5 4 Q7 0 9.5 4" fill="none" strokeWidth="1.2" />
    <rect className="a-ink" x="3" y="4" width="8" height="2" rx=".5" />
    <rect className="a-glow" x="3.5" y="6" width="7" height="11" />
    <path className="a-ink-line" d="M3.5 6 V17 M10.5 6 V17 M7 6 V17" strokeWidth="1" fill="none" />
    <ellipse className="a-gold" cx="7" cy="12.5" rx="1.6" ry="2.4" />
    <rect className="a-ink" x="2.5" y="17" width="9" height="2" rx=".5" />
  </>),
  icicles: () => svg(64, 11, <>
    <path className="a-frost" d="M0 0 H64 L62 4 L59 0 L55 9 L51 0 L47 5 L44 0 L40 11 L36 0 L32 6 L29 0 L25 8 L21 0 L18 4 L15 0 L11 10 L7 0 L4 5 L2 0 Z" />
  </>),
  drift: () => svg(48, 6, <path className="a-snow" d="M0 6 Q5 2.5 11 3 Q17 0 23 2 Q29 0.5 35 2.5 Q42 1 48 6 Z" />),
  bow: () => svg(20, 16, <>
    <path className="a-red" d="M10 6 Q3 -1 1.5 4 Q1 9 10 7 Z M10 6 Q17 -1 18.5 4 Q19 9 10 7 Z" />
    <path className="a-red" d="M9 7 L5 15 L7.5 14 L9.5 16 L10 8 Z M11 7 L15 15 L12.5 14 L10.5 16 L10 8 Z" />
    <circle className="a-red-dark" cx="10" cy="6.6" r="2" />
  </>),
  cabin: () => svg(28, 22, <>
    <rect className="a-wood" x="4" y="10" width="20" height="12" />
    <path className="a-wood-line" d="M4 13.5 H24 M4 17 H24 M4 20.5 H24" strokeWidth=".7" fill="none" />
    <rect className="a-ink" x="18.5" y="2" width="3" height="6" />
    <path className="a-red" d="M1 11 L14 2 L27 11 Z" />
    <path className="a-snow" d="M1 11 L14 2 L27 11 L25 11.5 Q20 9 14 5 Q8 9 3 11.5 Z" />
    <rect className="a-glow" x="7" y="13" width="4.5" height="4" /><rect className="a-glow" x="16.5" y="13" width="4.5" height="4" />
    <rect className="a-ink" x="12" y="15" width="4" height="7" />
  </>),
};
