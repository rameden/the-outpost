// The sculpture: where it can stand, how a rough block is cut to a shape, and each design's ending.
import { act, cleanup, render } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { SCULPTURE, SCULPTURE_MS, block, blob, site } from "./sculpture.tsx";
import { doingOf, flat, mound, stageOf } from "./mounds.fixtures.ts";

beforeEach(() => vi.useFakeTimers());
afterEach(() => { cleanup(); vi.useRealTimers(); });

test("it stands on the top of a mound with room for an elf beside it, not under the Composer", () => {
  const at = site(stageOf(mound));
  expect(at).not.toBeNull();
  expect(Math.abs(at!.x - 60 * 3)).toBeLessThan(15);
  expect(SCULPTURE.can(stageOf(flat(3)))).toBe(false);
  expect(SCULPTURE.can(stageOf(mound, () => true))).toBe(false);
});

test("the cut gets closer to the shape as it comes down", () => {
  const art = ["..W..", ".WWW.", "..W.."];
  const dots = (rows: string[]) => rows.join("").replaceAll(".", "").length;
  expect(blob(art, 0)).toEqual(["..W..", ".WWW.", "..W.."]);
  expect(dots(blob(art, 2))).toBeGreaterThan(dots(blob(art, 1)));
  expect(block(5)).toHaveLength(5);
});

// The designs by the roll of `rand`: reindeer, snowflake, bust.
const designs = [[0, "ACHOO!", "I'll call it Rubble."], [0.5, "Tweet.", "Nature's critic."], [0.99, null, "He had a neck. I swear."]] as const;

test.each(designs)("with a roll of %s it piles snow, carves, reveals and ends itself", (roll, early, late) => {
  const doing = doingOf(), View = SCULPTURE.View;
  const { container, unmount } = render(<View stage={stageOf(mound)} doing={doing} rand={() => roll} />);
  act(() => { vi.advanceTimersByTime(1000); });
  expect(doing.pile).toHaveBeenCalledTimes(1);
  act(() => { vi.advanceTimersByTime(4300); });
  expect(container.querySelector(".sculpt-chisel")).not.toBeNull();
  expect(container.querySelector(".sculpt-chip")).not.toBeNull();
  const seen = new Set<string>();
  for (let t = 0; t < SCULPTURE_MS; t += 100) {
    act(() => { vi.advanceTimersByTime(100); });
    container.querySelectorAll(".visitor-bubble").forEach((b) => seen.add(b.textContent ?? ""));
  }
  if (early) expect(seen).toContain(early);
  expect(seen).toContain(late);
  expect(doing.done).toHaveBeenCalledTimes(1);
  unmount();
  expect(vi.getTimerCount()).toBe(0);
});
