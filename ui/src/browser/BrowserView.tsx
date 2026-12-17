// The in-app browser's page: the newest picture of the front tab, and your hands on it.
//
// The picture is a JPEG the server sends (useBrowser.ts), drawn fitted into the drawing area. It
// comes from the panel's frame store (useFrame), so only this draws again for each one. The
// tab is kept the drawing area's size: a ResizeObserver tells the server (after a moment's pause,
// so dragging a zone's edge doesn't send a size per pixel). A press, a move, the wheel and keys
// are sent back as input on the tab, in the tab's own CSS pixels (input.ts).
//
// A press on the picture holds the pointer until it's let go, so a drag that ends off the picture
// (in the margin round a phone, or outside the panel) still lets go of the button on the page, at
// the picture's edge; so does the pointer being taken away.
//
// The keyboard: a hidden text box inside the view holds the focus, so a keyboard that composes
// (Chinese, Japanese, Korean, the emoji picker) has somewhere to compose; what it composes is sent
// once, as text, and the keys pressed while composing aren't. While the view has focus its keys
// are the page's, not Outpost's: the page's own shortcuts stay quiet (matches() in
// config/shortcuts.ts), and Escape gives the keyboard back (to the address bar: onEscape). Keys
// still down when the focus goes are let go of on the page. Paste sends what's on the clipboard as text.
//
// While a crew member drives the tab (locked), you watch: nothing you do is sent until you take
// over, and the wheel and keys are left alone for the rest of Outpost.
// A tab at a fixed size (fixed: a phone's or a tablet's, from ViewportMenu.tsx) is drawn centred,
// at its own size or scaled down to fit, never up; the panel's size is still sent, for its scale.
// dropped: the stream is down, so the picture isn't live: it says it's reconnecting.

import { useEffect, useMemo, useRef, type FocusEvent, type FormEvent, type KeyboardEvent, type PointerEvent } from "react";
import type { BrowserInput } from "../../../src/shared/browser.ts";
import { resizeTab, sendInput } from "../services/browser.service.ts";
import { modKey, onMac } from "../config/shortcuts.ts";
import { Banner } from "../parts/parts.tsx";
import { cx } from "../utils/format.ts";
import { buttonOf, InputQueue, keyInput, modifiersOf, toViewport } from "./input.ts";
import { useFrame, type FrameStore } from "./useBrowser.ts";

const RESIZE_PAUSE_MS = 150;
const MAX_SCALE = 2;
const DOUBLE_CLICK_MS = 500;

type Point = { x: number; y: number };
type Button = ReturnType<typeof buttonOf>;
const BIT: Record<Button, number> = { left: 1, right: 2, middle: 4, none: 0 }; // each button in a pointer event's `buttons`

// tab: the tab shown. frames: where its pictures come. onError: an input or resize the server turned
// down (the tab may have closed). locked: a crew member is using it, so your input isn't sent.
// stopped: the page takes nothing just now (it's showing a dialog, or it crashed), said in words:
// your input isn't sent then either. fixed: it's at a fixed size, drawn centred. onEscape: Escape,
// giving the keyboard back. onCopy: ⌘C (the selection) or ⇧⌘C (the page's text), to copy.
export function BrowserView({ tab, frames, dropped = false, onError, onEscape, onCopy, locked: driven = false, stopped, fixed = false }: {
  tab: string; frames: FrameStore; dropped?: boolean; onError?: (e: unknown) => void; onEscape?: () => void; onCopy?: (what: "page" | "selection") => void; locked?: boolean; stopped?: string; fixed?: boolean;
}) {
  const locked = driven || !!stopped;
  // (Right after the front tab changes the store may still hold the last tab's picture, for a
  // moment: it isn't this tab's, so it isn't drawn or clicked on.)
  const stored = useFrame(frames);
  const frame = stored?.tab === tab ? stored : null;
  const area = useRef<HTMLDivElement>(null);
  const keys = useRef<HTMLTextAreaElement>(null);
  const latest = useRef({ onError, onEscape, onCopy, locked, fixed });
  latest.current = { onError, onEscape, onCopy, locked, fixed };
  const queue = useMemo(() => {
    const q = new InputQueue((input) => sendInput(tab, input), (e) => latest.current.onError?.(e));
    const push = q.push.bind(q);
    q.push = (input: BrowserInput) => { if (!latest.current.locked) push(input); };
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
  // clamp: a held press, which goes to the nearest point on the picture's edge instead.
  const at = (ev: { clientX: number; clientY: number }, clamp = false): Point | null => {
    const f = frames.get(), el = area.current;
    if (!f || f.tab !== tab || !el) return null;
    const r = el.getBoundingClientRect();
    return toViewport(r, f, ev.clientX - r.left, ev.clientY - r.top, latest.current.fixed, clamp);
  };

  // A second press close by, soon after the first, is a double click (and a third a triple).
  const presses = useRef({ at: 0, x: 0, y: 0, count: 0 });
  // The buttons pressed (sent down and not yet let go of), and where the pointer last was. A second
  // button pressed or let go while one is held comes as a move, not a press (pointer events chord them).
  const held = useRef<{ buttons: Set<Button>; last: Point } | null>(null);
  const press = (type: "down" | "up", button: Button, p: Point, ev: PointerEvent<HTMLDivElement>) =>
    queue.push({ kind: "mouse", type, ...p, button, clicks: presses.current.count || 1, modifiers: modifiersOf(ev) });
  const down = (ev: PointerEvent<HTMLDivElement>) => {
    keys.current?.focus({ preventScroll: true });
    if (latest.current.locked) return;
    const p = at(ev);
    if (!p) return;
    ev.preventDefault();
    try { area.current?.setPointerCapture(ev.pointerId); } catch { /* the pointer has gone already */ }
    const now = Date.now(), last = presses.current;
    const again = now - last.at < DOUBLE_CLICK_MS && Math.abs(p.x - last.x) < 5 && Math.abs(p.y - last.y) < 5;
    presses.current = { at: now, x: p.x, y: p.y, count: again ? last.count + 1 : 1 };
    const button = buttonOf(ev.button);
    held.current = { buttons: new Set([button]), last: p };
    press("down", button, p, ev);
  };
  // Let go (on the picture's edge if it's off it): of the button the event is for, or of them all
  // when the pointer was taken away (a cancel, a lost capture).
  const up = (ev: PointerEvent<HTMLDivElement>) => {
    const h = held.current;
    if (!h) return;
    const p = at(ev, true) ?? h.last;
    const one = ev.type === "pointerup" ? buttonOf(ev.button) : null;
    for (const b of [...h.buttons]) if (!one || b === one || ev.buttons === 0) { h.buttons.delete(b); press("up", b, p, ev); }
    if (!h.buttons.size || ev.type !== "pointerup") held.current = null;
  };
  // A button pressed or let go while another is held: ev.button says which, ev.buttons whether it's down now.
  const chord = (ev: PointerEvent<HTMLDivElement>, p: Point) => {
    const h = held.current, b = buttonOf(ev.button);
    if (!h || ev.button < 0 || b === "none") return;
    const isDown = (ev.buttons & BIT[b]) !== 0;
    if (isDown && !h.buttons.has(b)) { h.buttons.add(b); press("down", b, p, ev); }
    else if (!isDown && h.buttons.has(b)) { h.buttons.delete(b); press("up", b, p, ev); }
  };
  // Moves go one per animation frame: the newest one.
  const move = useRef<{ x: number; y: number; buttons: number; modifiers: number } | null>(null);
  const frameAsked = useRef(0);
  useEffect(() => () => cancelAnimationFrame(frameAsked.current), []);
  const moved = (ev: PointerEvent<HTMLDivElement>) => {
    if (latest.current.locked) return;
    const p = at(ev, !!held.current);
    if (!p) return;
    if (held.current) { held.current.last = p; chord(ev, p); }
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
      if (latest.current.locked) return;
      const p = at(ev);
      if (!p) return;
      ev.preventDefault();
      const unit = ev.deltaMode === 1 ? 40 : ev.deltaMode === 2 ? el.clientHeight : 1; // lines, pages → pixels
      queue.push({ kind: "wheel", ...p, dx: ev.deltaX * unit, dy: ev.deltaY * unit, modifiers: modifiersOf(ev) });
    };
    el.addEventListener("wheel", wheel, { passive: false });
    return () => el.removeEventListener("wheel", wheel);
  }, [queue]); // eslint-disable-line react-hooks/exhaustive-deps

  // Keys sent down and not yet up, by code: let go of when the focus leaves.
  const keysDown = useRef(new Map<string, { key: string; code: string }>());
  const letGoOfKeys = () => {
    for (const k of keysDown.current.values()) queue.push({ kind: "key", type: "up", key: k.key, code: k.code, modifiers: 0 });
    keysDown.current.clear();
  };
  const blurred = (ev: FocusEvent<HTMLDivElement>) => {
    if (ev.relatedTarget instanceof Node && area.current?.contains(ev.relatedTarget)) return;
    letGoOfKeys();
  };

  // A keyboard composing (an IME, the emoji picker): its keys aren't the page's; what it makes is.
  const composing = useRef(false);
  const composed = (text: string) => { if (keys.current) keys.current.value = ""; if (text) queue.push({ kind: "text", text }); };
  // Text that came into the box without a key press or a composition (the emoji picker, dictation).
  const typed = (ev: FormEvent<HTMLTextAreaElement>) => {
    if (composing.current || (ev.nativeEvent as InputEvent).isComposing) return;
    composed(ev.currentTarget.value);
  };

  // ⌘C copies what's selected in the page, and ⇧⌘C all its text (Ctrl elsewhere): it's a picture
  // here, so the browser's own copy would find nothing. Read-only, so a page a crew member is using too.
  const copyKey = (ev: KeyboardEvent): "page" | "selection" | undefined =>
    modKey(ev, onMac()) && !ev.altKey && ev.key.toLowerCase() === "c" ? (ev.shiftKey ? "page" : "selection") : undefined;
  // ⌘V / Ctrl+V is left to the browser, which pastes (below); ⌘C and ⌘X too, so they don't go astray.
  const clipboardKey = (ev: KeyboardEvent) => (ev.metaKey || ev.ctrlKey) && !ev.altKey && ["c", "v", "x"].includes(ev.key.toLowerCase());
  const key = (type: "down" | "up") => (ev: KeyboardEvent<HTMLDivElement>) => {
    if (composing.current || ev.nativeEvent.isComposing || ev.key === "Process" || ev.keyCode === 229) return;
    if (ev.key === "Escape") {
      if (type === "down") { if (latest.current.onEscape) latest.current.onEscape(); else keys.current?.blur(); }
      return;
    }
    const copying = latest.current.onCopy && copyKey(ev);
    if (copying) {
      ev.stopPropagation(); ev.preventDefault();
      if (type === "down" && !ev.repeat) latest.current.onCopy!(copying);
      return;
    }
    if (latest.current.locked) return; // not sent, so not kept from Outpost either
    ev.stopPropagation();
    if (clipboardKey(ev)) return;
    ev.preventDefault();
    const id = ev.code || ev.key;
    if (type === "down") keysDown.current.set(id, { key: ev.key, code: ev.code });
    else keysDown.current.delete(id);
    queue.push(keyInput(ev, type));
  };

  return (
    <div className={cx("browser-view", locked && "locked", stopped && "stopped", fixed && "fixed")} ref={area} role="application" aria-roledescription="browser page"
      aria-label={stopped ? `The page. ${stopped}` : locked ? "The page, in use by someone else. Take over to use it yourself." : "The page. Click to use it; Escape gives the keyboard back."}
      aria-disabled={locked || undefined}
      onPointerDown={down} onPointerUp={up} onPointerCancel={up} onLostPointerCapture={up} onPointerMove={moved}
      onMouseDown={(e) => e.preventDefault()} onContextMenu={(e) => e.preventDefault()}
      onKeyDown={key("down")} onKeyUp={key("up")} onBlur={blurred}
      onPaste={(e) => { const text = e.clipboardData.getData("text/plain"); e.preventDefault(); if (text) queue.push({ kind: "text", text }); }}>
      <textarea ref={keys} className="browser-keys" aria-label="Type into the page" tabIndex={0} rows={1}
        spellCheck={false} autoCapitalize="off" autoCorrect="off" autoComplete="off"
        onCompositionStart={() => { composing.current = true; }}
        onCompositionEnd={(e) => { composing.current = false; composed(e.data); }}
        onInput={typed} />
      {frame
        ? <img className="browser-frame" src={`data:image/jpeg;base64,${frame.data}`} alt="" draggable={false}
          style={fixed ? { width: frame.width / (frame.scale || 1), height: frame.height / (frame.scale || 1) } : undefined} />
        : <div className="browser-wait" role="status">Waiting for the page…</div>}
      {dropped && <div className="browser-dropped"><Banner title="Reconnecting…" /></div>}
    </div>
  );
}
