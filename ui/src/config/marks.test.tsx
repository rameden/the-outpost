import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, test } from "vitest";
import { PACKS, PACK_CREW } from "../../../src/shared/packs.ts";
import { markFor } from "../components/CrewPicture.tsx";
import { CREW_MARKS } from "../parts/parts.tsx";
import { OUTRIDER } from "../utils/format.ts";
import { EMOJI_MARKS, PACK_MARKS } from "./marks.tsx";

test("every theme pack the camp comes with has a drawing for each of its seven, and there are none for a pack that's gone", () => {
  const packs = PACKS.filter((p) => !p.custom);
  for (const p of packs) for (const id of PACK_CREW) expect(PACK_MARKS[p.id]?.[id], `${p.name}: ${id}`).toBeTruthy();
  expect(Object.keys(PACK_MARKS).sort()).toEqual(packs.map((p) => p.id).sort());
});

test("an emoji's drawing is found however the emoji was written, and only when its owner has no mark of their own", () => {
  // Keys carry no variation selector, since the lookup takes it off.
  for (const emoji of Object.keys(EMOJI_MARKS)) expect(emoji).not.toContain("\uFE0F");
  expect(markFor("designer", "🎨", "starship")).toBe(EMOJI_MARKS["🎨"]);
  expect(markFor("designer", "🎨\uFE0F", "starship")).toBe(EMOJI_MARKS["🎨"]);
  expect(markFor("designer", "🗺️", "starship")).toBeNull();
  // The brush and the crayon are written with a selector wherever the camp keeps them.
  for (const [emoji, code] of [["🖌\uFE0F", "\u{1F58C}"], ["🖍\uFE0F", "\u{1F58D}"], ["🪵", "\u{1FAB5}"]] as const) {
    expect(EMOJI_MARKS[code]).toBeTruthy();
    expect(markFor("designer", emoji, "guild")).toBe(EMOJI_MARKS[code]);
  }
  expect(markFor(undefined, undefined)).toBeNull();
  // One of the seven keeps the pack's drawing, whatever their emoji.
  expect(markFor("scout", "🎨", "starship")).toBe(PACK_MARKS.starship!.scout);
});

test("every theme pack the camp comes with has a drawing for Velocity's crew member too, unlike any of its seven", () => {
  const drawn = (m: unknown) => renderToStaticMarkup(<svg>{m as ReactNode}</svg>);
  for (const p of PACKS.filter((x) => !x.custom)) {
    const outrider = PACK_MARKS[p.id]?.outrider;
    expect(outrider, `${p.name}: ${p.outrider.name}`).toBeTruthy();
    for (const id of PACK_CREW) expect(drawn(outrider), `${p.name}: ${p.outrider.name} and the ${id}`).not.toBe(drawn(PACK_MARKS[p.id]![id]));
    expect(markFor(OUTRIDER, p.outrider.emoji, p.id)).toBe(outrider);
  }
  // A pack of your own has none, so they keep their emoji, as the seven do.
  expect(markFor(OUTRIDER, "🐎", "mine")).toBeNull();
});

test("under every theme pack the camp comes with, the Surveyor's drawing is unlike any other member's", () => {
  const drawn = (m: unknown) => renderToStaticMarkup(<svg>{m as ReactNode}</svg>);
  for (const p of PACKS.filter((x) => !x.custom)) {
    for (const id of PACK_CREW.filter((x) => x !== "surveyor")) expect(drawn(PACK_MARKS[p.id]!.surveyor), `${p.name}: ${p.crew.surveyor.name} and the ${id}`).not.toBe(drawn(PACK_MARKS[p.id]![id]));
  }
});

test("the catalog's own drawing of the Surveyor is the Guild's", () => {
  const drawn = (m: unknown) => renderToStaticMarkup(<svg>{m as ReactNode}</svg>);
  expect(drawn(CREW_MARKS.surveyor)).toBe(drawn(PACK_MARKS.guild!.surveyor));
});

test("the catalog's own drawing of Velocity's crew member is the Guild's", () => {
  // CREW_MARKS is the parts' default when no pack's mark is passed (an app patch in scripts/parts-sync.ts).
  const drawn = (m: unknown) => renderToStaticMarkup(<svg>{m as ReactNode}</svg>);
  expect(drawn(CREW_MARKS.outrider)).toBe(drawn(PACK_MARKS.guild!.outrider));
});
