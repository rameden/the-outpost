// Grey shapes where something is on its way (the week's events, Jira's tickets, a ticket in full),
// so the page keeps its layout while it's asked for: the catalog's Skeleton, Bone and Lines. A
// screen reader hears the label, once.
import type { ReactNode } from "react";
import { Bone as PartBone, Skeleton as PartSkeleton } from "../parts/parts.tsx";

export { Lines } from "../parts/parts.tsx";

// className: the shape the bones take where it sits (a grid of cards, a menu's padding).
export function Skeleton({ label, className, children }: { label: string; className?: string; children: ReactNode }) {
  return <PartSkeleton label={label}>{className ? <div className={className}>{children}</div> : children}</PartSkeleton>;
}

// One bar to come: w is its width (a CSS length), h its height. Unless given, the height is the
// place's --bone-h (styles/skeleton.css), else a line of text. className: a bone the place sizes itself.
export function Bone({ w = "100%", h, className }: { w?: string; h?: string; className?: string }) {
  const bone = <PartBone w={className ? "100%" : w} h={h ?? "var(--bone-h, 0.8em)"} />;
  return className ? <span className={className} style={{ width: w }}>{bone}</span> : bone;
}
