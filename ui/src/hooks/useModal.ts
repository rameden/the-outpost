// What every overlay needs from the keyboard: Dialog.tsx uses it, and so does an overlay that draws
// its own box (Settings, Orbit, a question), on its own element.

import { useEffect, useRef, useState, type RefObject } from "react";

const FOCUSABLE = 'a[href], button, input:not([type="hidden"]), select, textarea, [tabindex]:not([tabindex="-1"])';
const FIELDS = 'input:not([type="hidden"]):not([disabled]), textarea:not([disabled]), select:not([disabled])';

// Open overlays, bottom first: only the last one answers Escape and Tab.
const open: HTMLElement[] = [];

// What Tab can land on: not disabled, not hidden, and (where the browser can say) drawn at all,
// so a button that CSS hides in this layout isn't taken for the last one.
const shown = (el: HTMLElement) => typeof el.checkVisibility !== "function" || el.checkVisibility({ visibilityProperty: true });
const focusables = (box: HTMLElement) =>
  [...box.querySelectorAll<HTMLElement>(FOCUSABLE)].filter((el) => !(el as HTMLButtonElement).disabled && !el.closest("[hidden], [inert]") && shown(el));
const usable = (el: HTMLElement | null) => (el && !(el as HTMLButtonElement).disabled ? el : null);

export type ModalOptions = {
  onClose?: () => void;   // Escape closes it; leave it out when the overlay answers Escape itself
  focus?: "inside" | "box"; // on open: the [data-autofocus] control, else the first field, else the box (default); or the box itself
};

// Tab and Shift-Tab wrap inside `box`, focus goes in on open and back to the opener on close, and
// (with onClose) Escape closes it when it's the top one. Keys the overlay handles itself still reach it.
export function useModal(box: RefObject<HTMLElement | null>, { onClose, focus = "inside" }: ModalOptions = {}) {
  // Where the keyboard was before anything inside could take it (an autoFocus field does, before effects run).
  const [opener] = useState(() => (typeof document !== "undefined" && document.activeElement instanceof HTMLElement ? document.activeElement : null));
  const close = useRef(onClose);
  close.current = onClose;

  useEffect(() => {
    const el = box.current;
    if (!el) return;
    // Under any overlay it holds (one drawn inside it mounts first); else on top.
    const under = open.findIndex((o) => el.contains(o));
    if (under >= 0) open.splice(under, 0, el); else open.push(el);
    if (!el.contains(document.activeElement)) {
      const to = focus === "box" ? el : usable(el.querySelector<HTMLElement>("[data-autofocus]")) ?? el.querySelector<HTMLElement>(FIELDS) ?? el;
      to.focus({ preventScroll: true });
    }

    const onKey = (ev: KeyboardEvent) => {
      if (open[open.length - 1] !== el || ev.defaultPrevented) return;
      // A menu, or a question that isn't one of these, answers first.
      if ([...document.querySelectorAll<HTMLElement>('[role="alertdialog"], .popover')].some((n) => !open.includes(n))) return;
      if (ev.key === "Escape") { if (close.current) { ev.preventDefault(); close.current(); } return; }
      if (ev.key !== "Tab") return;
      const list = focusables(el);
      if (!list.length) { ev.preventDefault(); el.focus(); return; }
      const first = list[0], last = list[list.length - 1], now = document.activeElement;
      if (!el.contains(now)) { ev.preventDefault(); (ev.shiftKey ? last : first).focus(); }
      else if (ev.shiftKey && (now === first || now === el)) { ev.preventDefault(); last.focus(); }
      else if (!ev.shiftKey && now === last) { ev.preventDefault(); first.focus(); }
    };
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("keydown", onKey);
      const at = open.indexOf(el);
      if (at >= 0) open.splice(at, 1);
      const now = document.activeElement;
      if (opener && opener.isConnected && !el.contains(opener) && (!now || now === document.body || el.contains(now))) opener.focus({ preventScroll: true });
    };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
}
