// The in-app browser's page: the newest picture of the front tab, and your hands on it.
//
// The picture is a JPEG the server sends (useBrowser.ts), drawn fitted into the drawing area. The
// tab is kept the drawing area's size: a ResizeObserver tells the server (after a moment's pause,
// so dragging a zone's edge doesn't send a size per pixel). A press, a move, the wheel and keys
// are sent back as input on the tab, in the tab's own CSS pixels (input.ts). While the view has
// focus its keys are the page's, not Outpost's: the page's own shortcuts stay quiet (matches() in
// config/shortcuts.ts), and Escape lets go of the keyboard. Paste sends what's on the clipboard as text.
// While a crew member drives the tab (locked), you watch: nothing you do is sent until you take over.
// A tab at a fixed size (fixed: a phone's or a tablet's, from ViewportMenu.tsx) is drawn centred,
// at its own size or scaled down to fit, never up; the panel's size is still sent, for its scale.

import { useEffect, useMemo, useRef, type KeyboardEvent, type PointerEvent } from "react";
import type { BrowserFrame } from "../../../src/shared/browser.ts";
import { resizeTab, sendInput } from "../services/browser.service.ts";
import { cx } from "../utils/format.ts";
import { buttonOf, InputQueue, keyInput, modifiersOf, toViewport } from "./input.ts";

const RESIZE_PAUSE_MS = 150;
const MAX_SCALE = 2;
const DOUBLE_CLICK_MS = 500;

// tab: the tab shown. onError: an input or resize the server turned down (the tab may have closed).
// locked: a crew member is using it, so your input isn't sent. fixed: it's at a fixed size, drawn centred.
export function BrowserView({ tab, frame, onError, locked = false, fixed = false }: { tab: string; frame: BrowserFrame | null; onError?: (e: unknown) => void; locked?: boolean; fixed?: boolean }) {
  const area = useRef<HTMLDivElement>(null);
  const latest = useRef({ frame, onError, locked, fixed });
  latest.current = { frame, onError, locked, fixed };
  const queue = useMemo(() => {
    const q = new InputQueue((input) => sendInput(tab, input), (e) => latest.current.onError?.(e));
    const push = q.push.bind(q);
    q.push = (input) => { if (!latest.current.locked) push(input); };
    return q;
  }, [tab]);

  // Keep the tab the drawing area's size.
  useEffect(() => {
    const el = area.current;
    if (!el) return;
    let sent = "", timer: ReturnType<typeof setTimeout> | undefined;
    const send = () => {
      const r = el.getBoundingClientRect();
      const width = Math.round(r.width), height = Math.round(r.height);
      const scale = Math.min(MAX_SCALE, Math.max(1, globalThis.devicePixelRatio || 1));
      const key = `${width}x${height}@${scale}`;
      if (width < 20 || height < 20 || key === sent) return;
      sent = key;
      resizeTab(tab, width, height, scale).catch((e) => latest.current.onError?.(e));
    };
    send();
    if (typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(() => { clearTimeout(timer); timer = setTimeout(send, RESIZE_PAUSE_MS); });
    ro.observe(el);
    return () => { ro.disconnect(); clearTimeout(timer); };
  }, [tab]);

  // Where the pointer is on the tab, or null when it's off the picture (or there's no picture yet).
  const at = (ev: { clientX: number; clientY: number }) => {
    const f = latest.current.frame, el = area.current;
    if (!f || !el) return null;
    const r = el.getBoundingClientRect();
    return toViewport(r, f, ev.clientX - r.left, ev.clientY - r.top, latest.current.fixed);
  };

  // A second press close by, soon after the first, is a double click (and a third a triple).
  const presses = useRef({ at: 0, x: 0, y: 0, count: 0 });
  const down = (ev: PointerEvent<HTMLDivElement>) => {
    area.current?.focus();
    const p = at(ev);
    if (!p) return;
    ev.preventDefault();
    try { area.current?.setPointerCapture(ev.pointerId); } catch { /* the pointer has gone already */ }
    const now = Date.now(), last = presses.current;
    const again = now - last.at < DOUBLE_CLICK_MS && Math.abs(p.x - last.x) < 5 && Math.abs(p.y - last.y) < 5;
    presses.current = { at: now, x: p.x, y: p.y, count: again ? last.count + 1 : 1 };
    queue.push({ kind: "mouse", type: "down", ...p, button: buttonOf(ev.button), clicks: presses.current.count, modifiers: modifiersOf(ev) });
  };
  const up = (ev: PointerEvent<HTMLDivElement>) => {
    const p = at(ev);
    if (!p) return;
    queue.push({ kind: "mouse", type: "up", ...p, button: buttonOf(ev.button), clicks: presses.current.count || 1, modifiers: modifiersOf(ev) });
  };
  // Moves go one per animation frame: the newest one.
  const move = useRef<{ x: number; y: number; buttons: number; modifiers: number } | null>(null);
  const frameAsked = useRef(0);
  useEffect(() => () => cancelAnimationFrame(frameAsked.current), []);
  const moved = (ev: PointerEvent<HTMLDivElement>) => {
    const p = at(ev);
    if (!p) return;
    move.current = { ...p, buttons: ev.buttons, modifiers: modifiersOf(ev) };
    if (frameAsked.current) return;
    frameAsked.current = requestAnimationFrame(() => {
      frameAsked.current = 0;
      const m = move.current;
      move.current = null;
      if (!m) return;
      const button = m.buttons & 1 ? "left" : m.buttons & 4 ? "middle" : m.buttons & 2 ? "right" : "none";
      queue.push({ kind: "mouse", type: "move", x: m.x, y: m.y, button, modifiers: m.modifiers });
    });
  };

  // The wheel scrolls the tab, not the page around it (so it's listened for without passive).
  useEffect(() => {
    const el = area.current;
    if (!el) return;
    const wheel = (ev: WheelEvent) => {
      const p = at(ev);
      if (!p) return;
      ev.preventDefault();
      const unit = ev.deltaMode === 1 ? 40 : ev.deltaMode === 2 ? el.clientHeight : 1; // lines, pages → pixels
      queue.push({ kind: "wheel", ...p, dx: ev.deltaX * unit, dy: ev.deltaY * unit, modifiers: modifiersOf(ev) });
    };
    el.addEventListener("wheel", wheel, { passive: false });
    return () => el.removeEventListener("wheel", wheel);
  }, [queue]); // eslint-disable-line react-hooks/exhaustive-deps

  // ⌘V / Ctrl+V is left to the browser, which pastes (below); ⌘C and ⌘X too, so they don't go astray.
  const clipboardKey = (ev: KeyboardEvent) => (ev.metaKey || ev.ctrlKey) && !ev.altKey && ["c", "v", "x"].includes(ev.key.toLowerCase());
  const key = (type: "down" | "up") => (ev: KeyboardEvent<HTMLDivElement>) => {
    if (ev.key === "Escape") { if (type === "down") area.current?.blur(); return; }
    ev.stopPropagation();
    if (clipboardKey(ev)) return;
    ev.preventDefault();
    queue.push(keyInput(ev, type));
  };

  return (
    <div className={cx("browser-view", locked && "locked", fixed && "fixed")} ref={area} tabIndex={0} role="application" aria-roledescription="browser page"
      aria-label={locked ? "The page, in use by someone else. Take over to use it yourself." : "The page. Click to use it; Escape gives the keyboard back."}
      aria-disabled={locked || undefined}
      onPointerDown={down} onPointerUp={up} onPointerMove={moved} onContextMenu={(e) => e.preventDefault()}
      onKeyDown={key("down")} onKeyUp={key("up")}
      onPaste={(e) => { const text = e.clipboardData.getData("text/plain"); e.preventDefault(); if (text) queue.push({ kind: "text", text }); }}>
      {frame
        ? <img className="browser-frame" src={`data:image/jpeg;base64,${frame.data}`} alt="" draggable={false}
          style={fixed ? { width: frame.width / (frame.scale || 1), height: frame.height / (frame.scale || 1) } : undefined} />
        : <div className="browser-wait" role="status">Waiting for the page…</div>}
    </div>
  );
}
