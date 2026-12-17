// What the browser shows with no page open: a sky of drifting stars (drift.ts) with the
// Outpost mark in the middle, its amber outpost circling it, then where to go from here. Under the
// words, a few places to go straight back to: the dev servers this outpost has up, the page you were
// last on in this project and your recent addresses (suggestions.ts), best first. With reduced
// motion the sky is drawn once and the mark stands still.

import { useEffect, useRef, useState } from "react";
import type { BrowserDevServer } from "../../../src/shared/browser.ts";
import { Button } from "../parts/parts.tsx";
import { devServers } from "../services/browser.service.ts";
import { drawDrift, driftStars } from "./drift.ts";
import { lastAddress, recentAddresses, suggestionsFor } from "./suggestions.ts";

const PLACES = 4;

export function BrowserEmpty({ project, onGo }: { project?: string; onGo: (url: string) => void }) {
  const [servers, setServers] = useState<BrowserDevServer[]>([]);
  useEffect(() => {
    let live = true;
    devServers().then((r) => { if (live) setServers(r.servers); }).catch(() => { /* none to offer, then */ });
    return () => { live = false; };
  }, []);
  const places = suggestionsFor({ servers, last: lastAddress(project), recent: recentAddresses() }).slice(0, PLACES);

  return (
    <div className="browser-empty">
      <DriftSky />
      <OrbitMark />
      <div className="browser-empty-words">
        <b>No page open</b>
        <p>Type an address above and press Enter: a local preview like <code>localhost:5173</code>, or any site.</p>
        {places.length > 0 && (
          <div className="browser-empty-places" role="group" aria-label="Go back to">
            {places.map((p) => (
              <Button key={p.url} small className="browser-empty-place" title={p.detail ? `${p.url} · ${p.detail}` : p.url} onClick={() => onGo(p.url)}>{p.label}</Button>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

// The canvas the stars drift on, sized to the screen behind it.
function DriftSky() {
  const canvas = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const cv = canvas.current;
    let cx: CanvasRenderingContext2D | null = null;
    try { cx = cv?.getContext("2d") ?? null; } catch { /* a page with no canvas */ }
    if (!cv || !cx) return;
    const ctx = cx;
    const stars = driftStars();
    const still = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false;
    let w = 0, h = 0, frame = 0, n = 0, ink = "", accent = "";
    // The theme's colours, read now and then rather than every frame: a change of theme shows within the second.
    const colours = () => { const cs = getComputedStyle(cv); ink = cs.getPropertyValue("--text").trim() || "#efe7da"; accent = cs.getPropertyValue("--accent").trim() || "#f0a640"; };
    const size = () => {
      const r = cv.getBoundingClientRect(), d = window.devicePixelRatio || 1;
      w = r.width; h = r.height;
      cv.width = Math.round(w * d); cv.height = Math.round(h * d);
      ctx.setTransform(d, 0, 0, d, 0, 0);
      if (still) { colours(); drawDrift(ctx, stars, 0, w, h, ink, accent); }
    };
    const tick = (t: number) => {
      if (n++ % 60 === 0) colours();
      drawDrift(ctx, stars, t, w, h, ink, accent);
      frame = requestAnimationFrame(tick);
    };
    const ro = typeof ResizeObserver === "function" ? new ResizeObserver(size) : null;
    ro?.observe(cv);
    size();
    if (!still) frame = requestAnimationFrame(tick);
    return () => { cancelAnimationFrame(frame); ro?.disconnect(); };
  }, []);
  return <canvas ref={canvas} className="browser-empty-sky" aria-hidden="true" />;
}

// The mark (OutpostLogo.tsx's, its solid half, inner arc and amber centre) inside a dotted orbit, with
// its outpost going round it trailing a short arc, and two specks on the orbit turning slowly the other way.
function OrbitMark() {
  return (
    <svg className="browser-empty-orbit" viewBox="0 0 200 200" aria-hidden="true">
      <circle className="orbit-ring" cx="100" cy="100" r="96" />
      <g className="orbit-specks"><circle cx="100" cy="4" r="2" /><circle cx="4" cy="100" r="1.4" /></g>
      <g transform="translate(30 30) scale(.7)">
        <path className="orbit-ink" d="M100 10 A90 90 0 0 0 100 190 L100 157 A57 57 0 0 1 100 43 Z M100 53 A47 47 0 0 0 100 147 L100 130 A30 30 0 0 1 100 70 Z" />
        <path className="orbit-arc" d="M100 48 A52 52 0 0 1 100 152" />
        <circle className="orbit-sun" cx="100" cy="100" r="20" />
      </g>
      <g className="orbit-moon">
        <path className="orbit-trail" d="M100 30 A70 70 0 0 1 149.5 50.5" />
        <circle className="orbit-sun" cx="149.5" cy="50.5" r="9" />
      </g>
    </svg>
  );
}
