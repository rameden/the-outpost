import { useLayoutEffect, useRef, type RefObject } from "react";
import { motionOK } from "../../utils/motion.ts";
import { glideFrom } from "../glide.ts";

// In a replay, when a plan joins a list or goes from it, the ones already there glide to where they
// now sit instead of jumping. list: its rows, each marked with its plan (data-exp). zoom: how big
// the list is drawn. Places are read from the layout, not from the screen, so a row that's still
// gliding is read as where it will end up.
// foot: the list stands on its last row (the tree, which grows upward), so a row has moved when it's
// a different height above that, not when rows joining overhead have pushed the list's top up.
export function useSettle(list: RefObject<HTMLElement | null>, zoom = 1, foot = false) {
  const tops = useRef(new Map<string, number>());
  useLayoutEffect(() => {
    const now = new Map<string, number>(), was = tops.current;
    if (list.current && motionOK()) {
      const rows = (Array.from(list.current.children) as HTMLElement[]).filter((row) => row.dataset.exp && row.offsetHeight);
      const last = rows.at(-1), ground = foot && last ? last.offsetTop + last.offsetHeight : 0;
      for (const row of rows) {
        const id = row.dataset.exp!;
        // (Browsers differ on whether offsetTop counts the zoom: the row's own two heights say which.)
        const top = ((row.offsetTop - ground) * row.getBoundingClientRect().height) / row.offsetHeight / zoom, from = was.get(id);
        now.set(id, top);
        if (from !== undefined && Math.abs(from - top) > 1) glideFrom(row, 0, from - top);
      }
    }
    tops.current = now;
  });
}
