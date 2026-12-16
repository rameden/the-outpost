// Grey shapes where something is on its way (the week's events, Jira's tickets, a ticket in full),
// so the page keeps its layout while it's asked for. A screen reader hears the label, once.
import type { ReactNode } from "react";
import { cx } from "../utils/format.ts";

export function Skeleton({ label, className, children }: { label: string; className?: string; children: ReactNode }) {
  return <div className={cx("skeleton", className)} role="status" aria-busy="true" aria-label={label}>{children}</div>;
}

// One bar of text to come: w is its width (a CSS length), h its height (a line of text unless given).
export function Bone({ w = "100%", h, className }: { w?: string; h?: string; className?: string }) {
  return <span className={cx("bone", className)} style={{ width: w, height: h }} aria-hidden="true" />;
}

// A few lines of text to come, each a little shorter, as a paragraph's are.
export function Lines({ n = 3 }: { n?: number }) {
  return <>{Array.from({ length: n }, (_, i) => <Bone key={i} w={i === n - 1 ? "60%" : `${96 - i * 7}%`} />)}</>;
}
