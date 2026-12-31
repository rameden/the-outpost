// Shooting stars over the crew's constellation on Today (Home.tsx hands them to HomeCrew.tsx): each pull
// request of yours that merged since you last looked crosses the sky once, one at a time, and pressing it
// opens it. They're the brief's own "merged since last time", so nothing is asked of GitHub for them.
//
// Which ones you've seen is kept in this browser, by address: one counts as seen when it has crossed, or
// when you press it. A page you can't see sends none, and one cut short by leaving Today comes back.
// At most MOST cross in one stay on Today, and the rest come the next time.
//
// It's a decoration: the same pull requests are on the shelf's brief, under Finished, which is where a
// keyboard or a screen reader finds them. So the sky is hidden from both, and for anyone who has asked
// their system for less motion nothing crosses at all.
import { useEffect, useRef, useState, type CSSProperties } from "react";
import { storeGet, storeSet } from "../services/api.service.ts";
import { motionOK } from "../utils/motion.ts";
import "../styles/shooting-stars.css";

export type MergedPull = { title: string; url: string };

const KEPT = "camp-stars-seen";
export const MOST = 12;     // how many cross in one stay on Today
export const KEEP = 300;    // how many addresses are remembered: the newest
export const GAP_MS = 1400; // the quiet before each one

function seen(): string[] {
  try { const kept: unknown = JSON.parse(storeGet(KEPT) ?? "[]"); return Array.isArray(kept) ? kept.filter((u): u is string => typeof u === "string") : []; }
  catch { return []; }
}
function remember(url: string) {
  const kept = seen();
  if (!kept.includes(url)) storeSet(KEPT, JSON.stringify([...kept, url].slice(-KEEP)));
}

/** The merged pull requests still to cross: the ones not seen, each once, and only those with a web address to open. */
export function unseen(merged: readonly MergedPull[], kept: readonly string[]): MergedPull[] {
  const had = new Set(kept);
  return merged.filter((m) => {
    if (!/^https:\/\//.test(m.url) || had.has(m.url)) return false;
    had.add(m.url);
    return true;
  });
}

/** Where one crosses: how far down it starts (hundredths of the sky), how steeply it falls and how long it takes. Its own each time, by its address. */
export function pathOf(url: string) {
  let h = 0;
  for (let i = 0; i < url.length; i++) h = (h * 31 + url.charCodeAt(i)) >>> 0;
  return { top: 4 + (h % 31), tilt: 3 + ((h >>> 5) % 6), secs: 3.2 + ((h >>> 9) % 5) * 0.2 };
}

export function ShootingStars({ merged }: { merged: readonly MergedPull[] }) {
  const [moving] = useState(motionOK);
  const [star, setStar] = useState<MergedPull | null>(null);
  const [looking, setLooking] = useState(() => !document.hidden);
  const crossed = useRef(0);
  useEffect(() => {
    const onChange = () => { setLooking(!document.hidden); if (document.hidden) setStar(null); };
    document.addEventListener("visibilitychange", onChange);
    return () => document.removeEventListener("visibilitychange", onChange);
  }, []);
  // The next one sets off a moment after the last has gone (read again each time: another tab may have shown some).
  const list = merged.map((m) => m.url).join("\n");
  useEffect(() => {
    if (!moving || !looking || star || crossed.current >= MOST) return;
    const next = unseen(merged, seen())[0];
    if (!next) return;
    const t = setTimeout(() => setStar(next), GAP_MS);
    return () => clearTimeout(t);
  }, [moving, looking, star, list]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!star) return null;
  const gone = () => { remember(star.url); crossed.current++; setStar(null); };
  const { top, tilt, secs } = pathOf(star.url);
  return (
    <div className="sky-shoot" aria-hidden="true">
      <div className="sky-shoot-path" style={{ "--top": `${top}%`, "--tilt": `${tilt}deg`, "--secs": `${secs}s` } as CSSProperties}>
        <a key={star.url} className="shooting-star" href={star.url} target="_blank" rel="noopener noreferrer" tabIndex={-1}
          onClick={gone} onAnimationEnd={(e) => { if (e.target === e.currentTarget) gone(); }}>
          <span className="shooting-star-tail" /><span className="shooting-star-head" /><span className="shooting-star-name">Merged: {star.title}</span>
        </a>
      </div>
    </div>
  );
}
