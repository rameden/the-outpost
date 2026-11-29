// The browser tab's icon, with a small badge drawn on it while something waits on you (the
// Inbox's count, the one the header shows), and the plain icon again when nothing does.
// The page's icon is an SVG (index.html), so the badge is one more circle drawn into it.

const BADGE = "#D9342B";
let plain: string | null = null; // the page's own icon, as it was before any badge

// The icon with a badge in its top-right corner, or null when it isn't an SVG we can draw into.
export function badged(href: string): string | null {
  const head = "data:image/svg+xml,";
  if (!href.startsWith(head)) return null;
  let svg: string;
  try { svg = decodeURIComponent(href.slice(head.length)); } catch { return null; }
  const end = svg.lastIndexOf("</svg>");
  if (end < 0) return null;
  const box = /viewBox=['"]([^'"]+)['"]/.exec(svg)?.[1]?.trim().split(/[\s,]+/).map(Number);
  const [x, y, wd, ht] = box && box.length === 4 && box.every(Number.isFinite) ? box : [0, 0, 100, 100];
  const r = Math.min(wd, ht) * 0.22;
  const dot = `<circle class='waiting-badge' cx='${x + wd - r}' cy='${y + r}' r='${r}' fill='${BADGE}' stroke='#fff' stroke-width='${r * 0.25}'/>`;
  return head + encodeURIComponent(svg.slice(0, end) + dot + svg.slice(end));
}

// waiting: how many things wait on you. Draws the badge, or takes it off at nothing.
export function showWaitingOnIcon(waiting: number) {
  if (typeof document === "undefined") return;
  const link = document.querySelector<HTMLLinkElement>('link[rel~="icon"]');
  if (!link) return;
  plain ??= link.getAttribute("href") ?? "";
  const next = waiting > 0 ? badged(plain) ?? plain : plain;
  if (link.getAttribute("href") !== next) link.setAttribute("href", next);
}
