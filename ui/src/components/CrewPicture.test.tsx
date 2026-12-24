// A crew member's picture: Velocity's crew member is drawn under every pack the camp comes with, as the
// seven are, and keeps their emoji under a pack of your own.
import { cleanup, render } from "@testing-library/react";
import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, expect, test } from "vitest";
import { PACKS } from "../../../src/shared/packs.ts";
import { PACK_MARKS } from "../config/marks.tsx";
import { Avatar, CrewMark, CrewStrip } from "../parts/parts.tsx";
import { wearPack } from "../stores/themes.store.ts";
import { CrewPicture, partCrew, ringOf } from "./CrewPicture.tsx";

afterEach(() => { cleanup(); wearPack(undefined); localStorage.clear(); });
const inner = (m: ReactNode) => renderToStaticMarkup(<svg>{m}</svg>).replace(/^<svg>|<\/svg>$/g, "");
const ours = PACKS.filter((p) => !p.custom);

test("under each pack the camp comes with, Velocity's crew member is that pack's drawing, not their emoji", () => {
  for (const p of ours) {
    wearPack(p.id, ours);
    const { container, unmount } = render(<span><CrewPicture id="outrider" emoji={p.outrider.emoji} /></span>);
    expect(container.querySelector("svg.avatar-mark")?.innerHTML, p.name).toBe(inner(PACK_MARKS[p.id]!.outrider));
    expect(container.textContent, p.name).not.toContain(p.outrider.emoji);
    unmount();
    // In a catalog Avatar, as the crew row, Settings → Crew and a drawer's head draw them.
    const ring = render(<Avatar crew={partCrew("outrider")} {...ringOf("outrider", p.outrider.emoji)} />);
    expect(ring.container.querySelector(".pc-avatar")!.getAttribute("data-crew")).toBe("outrider");
    expect(ring.container.querySelector(".pc-avatar__mark")?.innerHTML, p.name).toBe(inner(PACK_MARKS[p.id]!.outrider));
    expect(ring.container.querySelector(".pc-avatar__emoji"), p.name).toBeNull();
    ring.unmount();
  }
});

test("under a pack of your own they keep their emoji, and the part doesn't put the Guild's horse in its place", () => {
  wearPack("mine", [{ id: "mine" }]);
  const { container } = render(<span><CrewPicture id="outrider" emoji="🦄" /></span>);
  expect(container.querySelector("svg")).toBeNull();
  expect(container.textContent).toBe("🦄");
  const ring = render(<Avatar crew={partCrew("outrider")} {...ringOf("outrider", "🦄")} />);
  expect(ring.container.querySelector(".pc-avatar__mark")).toBeNull();
  expect(ring.container.querySelector(".pc-avatar__emoji")!.textContent).toBe("🦄");
});

test("the catalog's crew mark draws them by default as the Guild does, and takes a pack's drawing when given one", () => {
  const plain = render(<CrewMark crew="outrider" label="Outrider" size={24} state="working" />);
  expect(plain.container.querySelector(".pc-avatar__mark")?.innerHTML).toBe(inner(PACK_MARKS.guild!.outrider));
  expect(plain.container.querySelector(".pc-avatar__initial")).toBeNull(); // not an "O"
  plain.unmount();
  const lab = render(<CrewStrip members={[{ crew: "outrider", label: "Lab Assistant", mark: PACK_MARKS.lab!.outrider }]} />);
  expect(lab.container.querySelector(".pc-avatar__mark")?.innerHTML).toBe(inner(PACK_MARKS.lab!.outrider));
});

test("a member you added is drawn from the drawing made for them, wherever they're drawn by their handle", async () => {
  const { ownMarks } = await import("../stores/marks.store.ts");
  ownMarks([{ id: "clerk", mark: [{ circle: [12, 12, 7] }, { path: "M8 12 H16" }] }, { id: "plain", mark: null }]);
  const html = renderToStaticMarkup(<CrewPicture id="clerk" emoji="📜" />);
  expect(html).toContain('<circle cx="12" cy="12" r="7"');
  expect(html).toContain('<path d="M8 12 H16"');
  expect(renderToStaticMarkup(<CrewPicture id="plain" emoji="📜" />)).toBe("📜"); // no drawing: their emoji, as before
  expect("mark" in ringOf("clerk", "📜")).toBe(true);
  ownMarks([]);
  expect(renderToStaticMarkup(<CrewPicture id="clerk" emoji="📜" />)).toBe("📜");
});
