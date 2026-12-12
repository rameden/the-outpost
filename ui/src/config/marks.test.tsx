import { expect, test } from "vitest";
import { PACKS, PACK_CREW } from "../../../src/shared/packs.ts";
import { markFor } from "../components/CrewPicture.tsx";
import { EMOJI_MARKS, PACK_MARKS } from "./marks.tsx";

test("every theme pack the camp comes with has a drawing for each of its six, and there are none for a pack that's gone", () => {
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
  // One of the six keeps the pack's drawing, whatever their emoji.
  expect(markFor("scout", "🎨", "starship")).toBe(PACK_MARKS.starship!.scout);
});
