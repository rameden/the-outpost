// The browser's stage: where the browser is while it's open. It isn't a zone in the layout: it
// stands beside the layout, on the right, and takes a share of the page's width (60% to start
// with), so a page gets room to be laid out as on a desk and not as on a phone. The layout keeps
// the rest: the conversation, with the Workspace closed to its tab, and Files and Notes not drawn
// until the browser is closed again (usePanels.ts: drawnAs).
//
// The line on its left edge is dragged (or moved with the arrow keys) to resize it; a double click
// sets it back. The width is a share of the page, kept in this browser (camp-browser-width). The
// layout is never squeezed to less than what's drawn in it can work in (least), and on a narrow
// page the stage fills the page instead (styles/browser.css).
//
// Escape closes it, from anywhere on the page that has no use of its own for the key: not from the
// page being browsed (Escape there gives the keyboard back to the address bar), not from a field
// outside the stage, and not while something is open over the page.
//
// Kept apart from BrowserPanel.tsx, which is what's on the stage and loads only when it's opened.

import { useEffect, useRef, useState, type CSSProperties, type KeyboardEvent, type PointerEvent as ReactPointerEvent, type ReactNode } from "react";
import { storeGet, storeSet } from "../services/api.service.ts";
import { inBrowser, typingIn } from "../config/shortcuts.ts";

export const STAGE_WIDTH_KEY = "camp-browser-width";
export const STAGE_WIDTH = 60; // percent of the page's width
export const STAGE_MIN = 320; // the least the stage is drawn at, in pixels: what the browser can work in
const LOW = 20, HIGH = 90; // the shares that can be kept

export function parseStageWidth(kept: string | null): number {
  const n = Number(kept);
  return kept && Number.isFinite(n) && n >= LOW && n <= HIGH ? n : STAGE_WIDTH;
}
// The share a drag ends at: the stage no narrower than it can work in, the layout no narrower than
// `least`. total: the width the two share, in pixels. (Too little room for both: the layout wins.)
export function clampStage(percent: number, total: number, least: number): number {
  if (!(total > 0)) return Math.min(HIGH, Math.max(LOW, percent));
  const most = Math.min(HIGH, ((total - least) / total) * 100), fewest = Math.max(LOW, (STAGE_MIN / total) * 100);
  return +Math.max(Math.min(percent, most), Math.min(fewest, most)).toFixed(2);
}

// least: the least width the layout beside it can be drawn in, in pixels.
export function BrowserStage({ onClose, least, children }: { onClose: () => void; least: number; children: ReactNode }) {
  const [width, setWidth] = useState(() => parseStageWidth(storeGet(STAGE_WIDTH_KEY)));
  const keep = (next: number) => { setWidth(next); storeSet(STAGE_WIDTH_KEY, String(next)); };
  const stage = useRef<HTMLElement>(null);
  const total = () => stage.current?.parentElement?.getBoundingClientRect().width ?? 0;

  const close = useRef(onClose);
  close.current = onClose;
  useEffect(() => {
    const onKey = (ev: globalThis.KeyboardEvent) => {
      if (ev.key !== "Escape" || ev.defaultPrevented || ev.isComposing || inBrowser(ev.target)) return;
      const inside = ev.target instanceof Node && !!stage.current?.contains(ev.target);
      if (!inside && typingIn(ev.target)) return;
      // Something open over the page, or a menu, answers Escape first.
      if (document.querySelector('.dialog, .drawer, .popover, [role="dialog"], [role="menu"]')) return;
      close.current();
    };
    addEventListener("keydown", onKey);
    return () => removeEventListener("keydown", onKey);
  }, []);

  // A drag under way: stopped if the stage goes away mid-drag.
  const stop = useRef<(() => void) | null>(null);
  useEffect(() => () => stop.current?.(), []);
  // Drawn straight onto the stage, once a frame; letting go keeps it (as the zones' lines do, Zones.tsx).
  function startDrag(ev: ReactPointerEvent<HTMLElement>) {
    if (ev.button > 0 || !stage.current) return;
    ev.preventDefault();
    stop.current?.();
    const el = stage.current, line = ev.currentTarget, row = el.parentElement!.getBoundingClientRect();
    let at = ev.clientX, next = width, frame = 0;
    const paint = () => {
      frame = 0;
      next = clampStage(((row.right - at) / row.width) * 100, row.width, least);
      el.style.width = `${next}%`;
    };
    const move = (e: PointerEvent) => { at = e.clientX; frame ||= requestAnimationFrame(paint); };
    const end = () => {
      stop.current = null;
      removeEventListener("pointermove", move); removeEventListener("pointerup", end); removeEventListener("pointercancel", end);
      if (frame) { cancelAnimationFrame(frame); paint(); }
      document.documentElement.classList.remove("resizing", "resizing-row");
      line.classList.remove("dragging");
      if (next !== width) keep(next);
    };
    stop.current = end;
    addEventListener("pointermove", move); addEventListener("pointerup", end); addEventListener("pointercancel", end);
    document.documentElement.classList.add("resizing", "resizing-row");
    line.classList.add("dragging");
  }
  const onKey = (ev: KeyboardEvent<HTMLElement>) => {
    const step = ev.key === "ArrowLeft" ? 2 : ev.key === "ArrowRight" ? -2 : 0; // left makes it wider: the line is on its left edge
    if (!step) return;
    ev.preventDefault();
    keep(clampStage(width + step * (ev.shiftKey ? 5 : 1), total(), least));
  };

  const style = { width: `${width}%`, "--stage-least": `${Math.round(least) + 1}px` } as CSSProperties;
  return (
    <>
      <div className="stage-line" role="separator" tabIndex={0} aria-orientation="vertical" aria-label="Resize the browser" aria-valuenow={Math.round(width)} aria-valuemin={LOW} aria-valuemax={HIGH}
        title="Drag to resize. Double-click to set it back." onPointerDown={startDrag} onKeyDown={onKey} onDoubleClick={() => keep(clampStage(STAGE_WIDTH, total(), least))} />
      <aside ref={stage} className="browser-stage" aria-label="The browser's stage" style={style}>{children}</aside>
    </>
  );
}
