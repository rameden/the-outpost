// The keyboard, for a panel whose view is still being fetched (lazyView) and will take it when it
// comes: the note editor after /note, the terminal. The panel's wait holds it until then, so what's
// typed meanwhile isn't put in the message box, and the cursor doesn't jump away mid-word when the
// view arrives. (What opens over the page holds it through LazyWait.)

import { useEffect, type RefObject } from "react";
import { youActed } from "../utils/format.ts";
import { refuseText } from "./useModal.ts";

// Where you moved the keyboard to while it was held, kept only while the view takes the wait's place.
let left: Element | null = null;

// The wait's own box takes the keyboard (give it tabIndex={-1} and data-keys-held). Not on a page
// that's only just opening: nobody asked for the panel then.
export function useKeysHeld(box: RefObject<HTMLElement | null>, hold = true) {
  useEffect(() => {
    const el = box.current;
    if (!el || !hold || !youActed()) return;
    refuseText(el);
    el.focus({ preventScroll: true });
    return () => {
      const now = document.activeElement;
      left = now && now !== document.body && !el.contains(now) ? now : null;
      setTimeout(() => { left = null; }, 0); // the view's own effects run before this does
    };
  }, [hold]); // eslint-disable-line react-hooks/exhaustive-deps
}

// Whether a view that takes the keyboard as it opens may: you've used the page, and you didn't go
// somewhere else on it while the view was on its way.
export const mayTakeKeys = () => youActed() && (!left || document.activeElement !== left);
