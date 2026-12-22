// What shows while a part of the page that's fetched when it's opened arrives (lazyView): a quiet
// word, in the middle of the page (or of its panel).

import { cx } from "../utils/format.ts";

export function LazyWait({ inline }: { inline?: boolean }) {
  return <div className={cx("lazy-wait", inline && "inline")} role="status">Loading…</div>;
}
