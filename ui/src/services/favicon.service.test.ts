// @vitest-environment jsdom
// The tab's icon carries a badge while something waits on you, and loses it when nothing does.
import { expect, test } from "vitest";
import { badged, showWaitingOnIcon } from "./favicon.service.ts";

const icon = "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='8 8 184 184'%3E%3Ccircle cx='100' cy='100' r='20'/%3E%3C/svg%3E";

test("the badge is one more circle in the icon's top-right corner, drawn in the icon's own box", () => {
  const svg = decodeURIComponent(badged(icon)!.slice("data:image/svg+xml,".length));
  expect(svg).toMatch(/<circle cx='100' cy='100' r='20'\/><circle class='waiting-badge' cx='151\.52' cy='48\.48' r='40\.48'[^>]*\/><\/svg>$/);
  expect(badged("/favicon.png")).toBeNull(); // not an SVG: nothing to draw into
});

test("it's put on while something waits, and the plain icon comes back at nothing", () => {
  const link = document.createElement("link");
  link.rel = "icon"; link.setAttribute("href", icon);
  document.head.append(link);
  showWaitingOnIcon(3);
  expect(link.getAttribute("href")).toContain("waiting-badge");
  showWaitingOnIcon(5);
  expect(link.getAttribute("href")!.match(/waiting-badge/g)).toHaveLength(1); // drawn once, never on top of itself
  showWaitingOnIcon(0);
  expect(link.getAttribute("href")).toBe(icon);
  link.remove();
});
