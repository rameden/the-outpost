// A menu or small panel that opens under a button: shut by a click anywhere else, or Escape.

import { useEffect, useRef, useState, type RefObject } from "react";

// For a panel whose open state lives elsewhere: while `open`, a click outside `box` (or on
// something matching `ignore`, like the button that opens it) or Escape calls `dismiss`.
export function useDismiss(open: boolean, dismiss: () => void, box: RefObject<HTMLElement | null>, ignore?: string) {
  const last = useRef(dismiss);
  last.current = dismiss;
  useEffect(() => {
    if (!open) return;
    const away = (ev: MouseEvent) => {
      const t = ev.target as Element;
      if (!box.current?.contains(t) && !(ignore && t.closest?.(ignore))) last.current();
    };
    const esc = (ev: KeyboardEvent) => { if (ev.key === "Escape") last.current(); };
    document.addEventListener("mousedown", away);
    document.addEventListener("keydown", esc);
    return () => { document.removeEventListener("mousedown", away); document.removeEventListener("keydown", esc); };
  }, [open, box, ignore]);
}

// The usual case: it holds its own open state. Put `box` on the element around the button and the panel.
export function usePopover() {
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLSpanElement>(null);
  useDismiss(open, () => setOpen(false), box);
  return { open, setOpen, box };
}

// A ref for a panel that opens from its button's left edge: where the window is too narrow for
// that (a phone), it's slid back until its right edge is inside, and never past the left edge.
const EDGE = 12;
export function inWindow(el: HTMLElement | null) {
  const wide = el ? document.documentElement.clientWidth : 0;
  if (!el || !wide) return; // (nothing is laid out: a test)
  el.style.left = "";
  // Where it sits, from what it's anchored to: its own box is still growing as it opens.
  const left = (el.offsetParent?.getBoundingClientRect().left ?? 0) + el.offsetLeft, right = left + el.offsetWidth;
  const over = Math.min(right - (wide - EDGE), left - EDGE);
  if (over > 0) el.style.left = `${Math.round((parseFloat(getComputedStyle(el).left) || 0) - over)}px`;
}
