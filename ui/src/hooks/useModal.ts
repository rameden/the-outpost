// The page's one stack of overlays, and what each needs from the keyboard. Dialog.tsx uses it, and so
// does an overlay that draws its own box (Settings, Orbit, a question), on its own element. The
// Parts Catalog's Dialog, Overlay and Sheet use it too (parts.tsx's useModal hands off to this one),
// so a part opened over one of the app's overlays is the top one, and Escape closes only it.

import { useEffect, useRef, useState, type RefObject } from "react";

// On a box that has the keyboard only until what it stands in for is here (LazyWait, useKeysHeld):
// what's typed there goes nowhere, and isn't a shortcut either (typingIn).
export const KEYS_HELD = "[data-keys-held]";
// Text that comes without a key pressed (dictation, the emoji panel, a text expander) goes in at the
// caret, which stays in the message box when a box that isn't a field takes the keyboard: the box
// that holds the keys is told first, and refuses it.
const refuse = (ev: Event) => ev.preventDefault();
export const refuseText = (box: HTMLElement) => box.addEventListener("beforeinput", refuse);

const FOCUSABLE = 'a[href], button, input:not([type="hidden"]), select, textarea, [tabindex]:not([tabindex="-1"])';
const FIELDS = 'input:not([type="hidden"]):not([disabled]), textarea:not([disabled]), select:not([disabled])';

// Open overlays, bottom first: only the last one answers Escape and Tab.
const open: HTMLElement[] = [];
// Each open overlay's way to learn where it now sits, told whenever one opens or closes.
const watchers = new Set<() => void>();
const moved = () => watchers.forEach((w) => w());
// What covers the page without being an overlay with the keyboard in it: a game's haze (useCovers).
const covers = new Set<object>();

// Whether `el` is in front, as far as the app knows: in the top overlay, or on the page with none open,
// and with no game over it. A view under another stays drawn and laid out, so where it is on the screen
// doesn't say this. `onFront` tells when the answer may have changed.
export const inFront = (el: Element) => !covers.size && (!open.length || open[open.length - 1].contains(el));
export function onFront(tell: () => void): () => void {
  watchers.add(tell);
  return () => { watchers.delete(tell); };
}
export function useCovers(active: boolean) {
  useEffect(() => {
    if (!active) return;
    const me = {};
    covers.add(me);
    moved();
    return () => { covers.delete(me); moved(); };
  }, [active]);
}

// What Tab can land on: not disabled, not hidden, and (where the browser can say) drawn at all,
// so a button that CSS hides in this layout isn't taken for the last one.
const shown = (el: HTMLElement) => typeof el.checkVisibility !== "function" || el.checkVisibility({ visibilityProperty: true });
const focusables = (box: HTMLElement) =>
  [...box.querySelectorAll<HTMLElement>(FOCUSABLE)].filter((el) => !(el as HTMLButtonElement).disabled && !el.closest("[hidden], [inert]") && shown(el));
const usable = (el: HTMLElement | null) => (el && !(el as HTMLButtonElement).disabled ? el : null);
const focused = () => (typeof document !== "undefined" && document.activeElement instanceof HTMLElement ? document.activeElement : null);
// A wait shown while a view is fetched (LazyWait) → where the keyboard was before it. The view it
// stands in for is drawn while the wait still has the keyboard, and gives it back to that, not to the wait.
const standsFor = new WeakMap<Element, HTMLElement | null>();
const cameFrom = () => {
  const now = focused(), wait = now?.closest(KEYS_HELD);
  return wait && standsFor.has(wait) ? standsFor.get(wait)! : now;
};

export type ModalOptions = {
  onClose?: () => void;   // Escape closes it; leave it out when the overlay answers Escape itself
  focus?: "inside" | "box"; // on open: the [data-autofocus] control, else the first field, else the box (default); or the box itself
  standIn?: boolean;      // it only holds the place of a view that's on its way (LazyWait)
  active?: boolean;       // false: on the page but not an overlay just now (a Sheet beside the page); default true
};

// Tab and Shift-Tab wrap inside `box`, focus goes in on open and back to the opener on close, and
// (with onClose) Escape closes it when it's the top one. Keys the overlay handles itself still reach it.
// Returns how many overlays are under it (0 for the first).
export function useModal(box: RefObject<HTMLElement | null>, { onClose, focus = "inside", standIn = false, active = true }: ModalOptions = {}): number {
  // Where the keyboard was before anything inside could take it (an autoFocus field does, before effects run).
  const [opener] = useState(cameFrom);
  const [depth, setDepth] = useState(0);
  const close = useRef(onClose);
  close.current = onClose;
  const before = useRef(false); // been an overlay before: then the opener is wherever the keyboard is when it becomes one again

  useEffect(() => {
    const el = box.current;
    if (!el || !active) return;
    const back = before.current ? cameFrom() : opener;
    before.current = true;
    if (standIn) { standsFor.set(el, back); refuseText(el); }
    // Under any overlay it holds (one drawn inside it mounts first); else on top.
    const under = open.findIndex((o) => el.contains(o));
    if (under >= 0) open.splice(under, 0, el); else open.push(el);
    const where = () => setDepth(Math.max(0, open.indexOf(el)));
    watchers.add(where);
    moved();
    if (!el.contains(document.activeElement)) {
      const to = focus === "box" ? el : usable(el.querySelector<HTMLElement>("[data-autofocus]")) ?? el.querySelector<HTMLElement>(FIELDS) ?? el;
      to.focus({ preventScroll: true });
    }

    const onKey = (ev: KeyboardEvent) => {
      if (open[open.length - 1] !== el || ev.defaultPrevented) return;
      // A menu, or a question that isn't one of these, answers first (a crew member's model picker is one:
      // open over their page, Escape shuts it and leaves the page).
      if ([...document.querySelectorAll<HTMLElement>('[role="alertdialog"], .pc-pop, .model-picker')].some((n) => !open.includes(n))) return;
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
      watchers.delete(where);
      moved();
      const now = document.activeElement;
      if (back && back.isConnected && !el.contains(back) && (!now || now === document.body || el.contains(now))) back.focus({ preventScroll: true });
    };
  }, [active]); // eslint-disable-line react-hooks/exhaustive-deps
  return depth;
}
