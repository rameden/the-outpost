// Your input on the in-app browser's view, as the server takes it (BrowserInput in
// src/shared/browser.ts): where a pointer is in the tab's own CSS pixels, which modifier keys are
// down, what a key press is, and a queue that sends it all in the order it happened.

import { BROWSER_MODIFIERS, type BrowserFrame, type BrowserInput } from "../../../src/shared/browser.ts";

type Mods = Pick<KeyboardEvent, "altKey" | "ctrlKey" | "metaKey" | "shiftKey">;
export function modifiersOf(ev: Mods): number {
  return (ev.altKey ? BROWSER_MODIFIERS.alt : 0) | (ev.ctrlKey ? BROWSER_MODIFIERS.ctrl : 0)
    | (ev.metaKey ? BROWSER_MODIFIERS.meta : 0) | (ev.shiftKey ? BROWSER_MODIFIERS.shift : 0);
}

// The frame is drawn fitted into the drawing area from its top left corner (styles/browser.css:
// object-fit: contain; object-position: left top); or, for a tab at a fixed size (centred), in the
// middle of it, at its own size or smaller, never larger. A point in the drawing area, as an offset
// from its corner, → the same point in the tab's viewport, in CSS pixels. Null when it's off the
// picture, unless `clamp` (a drag that has left it): then the nearest point on its edge.
export function toViewport(area: { width: number; height: number }, frame: Pick<BrowserFrame, "width" | "height" | "scale">, offsetX: number, offsetY: number, centred = false, clamp = false) {
  const w = frame.width / (frame.scale || 1), h = frame.height / (frame.scale || 1);
  if (!w || !h || !area.width || !area.height) return null;
  const fit = Math.min(area.width / w, area.height / h, centred ? 1 : Infinity);
  const left = centred ? (area.width - w * fit) / 2 : 0, top = centred ? (area.height - h * fit) / 2 : 0;
  let x = (offsetX - left) / fit, y = (offsetY - top) / fit;
  if (clamp) { x = Math.min(w, Math.max(0, x)); y = Math.min(h, Math.max(0, y)); }
  if (x < 0 || y < 0 || x > w || y > h) return null;
  return { x: Math.round(x * 100) / 100, y: Math.round(y * 100) / 100 };
}

const BUTTONS = ["left", "middle", "right"] as const;
export const buttonOf = (n: number): "left" | "middle" | "right" | "none" => BUTTONS[n] ?? "none";

// A key down or up. A key that types something carries its text (Enter types a return); one held
// with Ctrl or ⌘ is a shortcut on the page, not text.
export function keyInput(ev: Pick<KeyboardEvent, "key" | "code" | "altKey" | "ctrlKey" | "metaKey" | "shiftKey">, type: "down" | "up"): BrowserInput {
  const modifiers = modifiersOf(ev);
  const typed = type === "down" && !ev.ctrlKey && !ev.metaKey ? (ev.key === "Enter" ? "\r" : ev.key.length === 1 ? ev.key : undefined) : undefined;
  return { kind: "key", type, key: ev.key, code: ev.code, ...(typed ? { text: typed } : {}), modifiers };
}

// Sends input one at a time, in order (a click's up never overtakes its down). While one is on its
// way, moves wait as one: only the newest is sent, so a slow answer doesn't build up a backlog.
// The wheel too: Chrome answers a wheel only once the page has scrolled (two frames or so, ~30ms)
// and a trackpad sends one every 8ms, so one at a time the page went on scrolling for seconds
// after your fingers stopped. Waiting wheels go as one, the distances added up, at the newest point.
export class InputQueue {
  private busy = false;
  private waiting: BrowserInput[] = [];
  constructor(private send: (input: BrowserInput) => Promise<unknown>, private onError?: (e: unknown) => void) {}
  push(input: BrowserInput) {
    const last = this.waiting.at(-1);
    const isMove = (i?: BrowserInput) => i?.kind === "mouse" && i.type === "move";
    if (isMove(input) && isMove(last)) this.waiting[this.waiting.length - 1] = input;
    else if (input.kind === "wheel" && last?.kind === "wheel" && last.modifiers === input.modifiers)
      this.waiting[this.waiting.length - 1] = { ...input, dx: last.dx + input.dx, dy: last.dy + input.dy };
    else this.waiting.push(input);
    void this.next();
  }
  private async next() {
    if (this.busy) return;
    const input = this.waiting.shift();
    if (!input) return;
    this.busy = true;
    try { await this.send(input); } catch (e) { this.onError?.(e); }
    this.busy = false;
    void this.next();
  }
}
