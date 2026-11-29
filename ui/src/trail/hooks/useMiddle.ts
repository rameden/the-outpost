import { useLayoutEffect, useRef, type RefObject } from "react";
import { motionOK } from "../../utils/motion.ts";
import { glideFrom } from "../glide.ts";

// What useSettle does for a list, for the one thing a box holds in its middle, as the ring map is: it grows as rings join,
// and once it's bigger than its box its middle moves, and every ring with it.
export function useMiddle(el: RefObject<HTMLElement | null>, zoom: number) {
  const at = useRef<{ x: number; y: number; zoom: number; w: number; h: number } | null>(null);
  useLayoutEffect(() => {
    const it = el.current, box = it?.parentElement, was = at.current;
    at.current = null;
    if (!it || !box || !it.offsetHeight || !motionOK()) return;
    const k = it.getBoundingClientRect().height / it.offsetHeight / zoom; // (as above)
    const now = at.current = { x: (it.offsetLeft + it.offsetWidth / 2) * k, y: (it.offsetTop + it.offsetHeight / 2) * k, zoom, w: box.clientWidth, h: box.clientHeight };
    // Not when the zoom or the box itself has changed: then it hasn't moved, the room has.
    if (was && was.zoom === zoom && was.w === now.w && was.h === now.h && Math.hypot(was.x - now.x, was.y - now.y) > 1) glideFrom(it, was.x - now.x, was.y - now.y);
  });
}
