import { expect, test } from "vitest";
import { PACKS, PACK_CREW } from "../../../src/shared/packs.ts";
import { PACK_MARKS } from "./marks.tsx";

test("every theme pack the camp comes with has a drawing for each of its six, and there are none for a pack that's gone", () => {
  const packs = PACKS.filter((p) => !p.custom);
  for (const p of packs) for (const id of PACK_CREW) expect(PACK_MARKS[p.id]?.[id], `${p.name}: ${id}`).toBeTruthy();
  expect(Object.keys(PACK_MARKS).sort()).toEqual(packs.map((p) => p.id).sort());
});
