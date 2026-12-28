// The tree raising: where it can go, how it goes up and comes down, what goes on it and comes off in
// what order, and that it ends itself.
import { act, cleanup, render } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { BAUBLES, HAUL, LIGHTS, LIT, LOWER, OFF, TREE, TREE_MS, UP, dressed, half, hanger, keys, linesOf, place, pose, tilt, trunkAt } from "./tree.tsx";
import { lineAt } from "./mounds.tsx";
import { doingOf, flat, stageOf } from "./mounds.fixtures.ts";
import { iglooAt } from "./snow.fixtures.ts";

beforeEach(() => vi.useFakeTimers());
afterEach(() => { cleanup(); vi.useRealTimers(); });

test("it comes round on the 5 to 10 minute clock", () => {
  expect(TREE.every).toEqual([300_000, 600_000]);
});

test("it needs a clear, flat stretch with snow on it, keeps off the igloo, and its top lies towards the window's middle", () => {
  expect(TREE.can(stageOf(flat(4)))).toBe(true);
  expect(TREE.can(stageOf(flat(1)))).toBe(false);
  expect(TREE.can(stageOf(flat(4), () => true))).toBe(false);
  expect(TREE.can(stageOf((c) => (c % 10) * 2))).toBe(false);
  const stage = stageOf(flat(4));
  expect(TREE.can({ ...stage, build: iglooAt({ left: 150, right: 450 }) })).toBe(false);
  const side = place({ ...stage, build: iglooAt({ left: 0, right: 100 }) })!;
  expect(side.x0 - 135).toBeGreaterThan(112);
  expect(side.dir).toBe(-1);
  expect(place({ ...stage, build: iglooAt({ left: 500, right: 600 }) })!.dir).toBe(1);
});

test("the pine is three tiers, each wider at its foot than the one above", () => {
  expect(half(0)).toBe(0);
  expect(half(9)).toBeGreaterThan(half(7));   // the top tier at its widest, over the middle one's tip
  expect(half(19)).toBeGreaterThan(half(9));
  expect(half(29)).toBeGreaterThan(half(19));
  expect(half(29)).toBeLessThanOrEqual(9);    // inside its 19 columns
  // Every bauble and bulb is on the pine.
  for (const b of BAUBLES) for (const [dc, dr] of [[0, 0], [1, 1]]) expect(Math.abs(b.c + dc - 9)).toBeLessThanOrEqual(half(b.r + dr));
  for (const rows of LIGHTS) rows.forEach((row, r) => [...row].forEach((ch, c) => { if (ch !== ".") expect(Math.abs(c - 9)).toBeLessThan(half(r)); }));
});

test("it's hauled up a heave at a time, stands, and is let down slowly", () => {
  expect(tilt(0)).toBe(90);
  const up = Array.from({ length: 60 }, (_, i) => tilt(i * 100));
  expect(up.every((a, i) => i === 0 || a <= up[i - 1])).toBe(true); // never back down while it's hauled
  expect(tilt(UP)).toBe(0);
  expect(tilt(LOWER - 1)).toBe(0);
  expect(tilt(LOWER + 1800)).toBeCloseTo(45, 0);
  expect(tilt(OFF)).toBe(90);
});

test("the baubles, the lights and the star go on, the lights come on, and it all comes off before it's let down", () => {
  expect(dressed(UP)).toEqual({ baubles: 0, swags: 0, star: false, lit: false });
  const ready = dressed(LIT - 1);
  expect(ready).toEqual({ baubles: BAUBLES.length, swags: LIGHTS.length, star: true, lit: false });
  expect(dressed(LIT + 100).lit).toBe(true);
  // Coming off: the star first, then the lights, then the baubles; nothing on by the time it's lowered.
  const offs = Array.from({ length: 300 }, (_, i) => LIT + i * 100).map((t) => ({ t, ...dressed(t) }));
  const first = (f: (d: (typeof offs)[number]) => boolean) => offs.find(f)!.t;
  expect(first((d) => !d.lit)).toBeLessThanOrEqual(first((d) => !d.star));
  expect(first((d) => !d.star)).toBeLessThan(first((d) => d.swags < LIGHTS.length));
  expect(first((d) => d.swags === 0)).toBeLessThan(first((d) => d.baubles < BAUBLES.length));
  expect(dressed(LOWER)).toEqual({ baubles: 0, swags: 0, star: false, lit: false });
});

test("the elf on the ladder hangs the high baubles, the four on the snow the low ones", () => {
  BAUBLES.forEach((b, i) => expect(hanger(i) === 4).toBe(b.r < 16));
  expect(new Set(BAUBLES.map((_, i) => hanger(i)))).toEqual(new Set([0, 1, 2, 3, 4]));
});

test("each elf's keys run forward in time, and start and end off the window with the tree", () => {
  const go = { uEdge: -300, uExit: -440, lead: 3000, exit: 2500 };
  for (let e = 0; e < 5; e++) {
    const list = keys(e, go);
    expect(list.every((k, i) => i === 0 || k.t >= list[i - 1].t)).toBe(true);
    expect(pose(list, -3000).u).toBeLessThan(go.uEdge);
    expect(pose(list, TREE_MS).u).toBeLessThan(go.uEdge);
    expect(pose(list, TREE_MS).h).toBe(0);
  }
  expect(trunkAt(-3000, go).u).toBe(-440);
  expect(trunkAt(UP, go)).toEqual({ u: 0, h: 0, a: 0 });
  expect(trunkAt(TREE_MS, go).u).toBe(-440);
});

test("five elves carry it in, raise it, light it, and take it away, ending itself without timers left", () => {
  const doing = doingOf(), View = TREE.View;
  const { container, unmount } = render(<View stage={stageOf(flat(4))} doing={doing} rand={() => 0.4} />);
  expect(container.querySelectorAll(".scene-visitor")).toHaveLength(5);
  expect(container.querySelector("[aria-hidden], button, a")?.getAttribute("aria-hidden")).toBe("true");
  const { lead } = place(stageOf(flat(4)), () => 0.4)!;
  act(() => { vi.advanceTimersByTime(lead + 2000); });
  expect(container.querySelectorAll(".tree-ropes line")).toHaveLength(2);
  expect(doing.dig).toHaveBeenCalledTimes(1); // (the stretch levelled as they got there)
  act(() => { vi.advanceTimersByTime(LIT + 500 - 2000); });
  expect(container.querySelectorAll(".tree-bauble")).toHaveLength(BAUBLES.length);
  expect(container.querySelector(".tree-star")).not.toBeNull();
  expect(container.querySelectorAll(".tree-lit")).toHaveLength(LIGHTS.length);
  expect(container.querySelectorAll(".tree-stake")).toHaveLength(2);
  expect(document.body.textContent).toContain("Lights!");
  expect(doing.done).not.toHaveBeenCalled();
  act(() => { vi.advanceTimersByTime(TREE_MS); });
  expect(doing.done).toHaveBeenCalledTimes(1);
  expect(container.querySelector(".tree-bauble, .tree-star, .tree-lights, .tree-ropes")).toBeNull();
  unmount();
  expect(vi.getTimerCount()).toBe(0);
}, 30_000); // (a long stretch of fake time: it takes a while under load)

test("it shows nothing if the room's gone by the time it starts", () => {
  const View = TREE.View;
  const { container } = render(<View stage={stageOf(flat(0))} doing={doingOf()} rand={Math.random} />);
  expect(container.innerHTML).toBe("");
});

test("each line comes as its moment does, and is up long enough to read", () => {
  const lines = linesOf({ admire: "Look at it.", keep: "Can we keep it?" });
  expect(lines.map(([at]) => at)).toEqual(lines.map(([at]) => at).sort((a, b) => a - b));
  const up = new Map<string, number>();
  for (let t = -3000; t < OFF + 3000; t += 20) { const say = lineAt(lines, t); if (say) up.set(`${say[0]} ${say[2]}`, (up.get(`${say[0]} ${say[2]}`) ?? 0) + 20); }
  expect(up.size).toBe(lines.length);
  for (const [line, ms] of up) expect(ms, line).toBeGreaterThanOrEqual(900);
  const said = (t: number) => lineAt(lines, t)?.[2];
  expect(said(-500)).toBe("Mind the needles!");   // while it's carried in
  expect(said(HAUL + 100)).toBe("Heave!");
  expect(said(UP + 1700)).toBe("Straight-ish.");  // not waiting for the one before it
  expect(said(LIT + 300)).toBe("Lights!");
  expect(said(LOWER + 100)).toBe("Gently... gently...");
});

test("the one with the ladder stands clear of the others, on snow that's in the window", () => {
  const stage = stageOf(flat(4)), go = place(stage)!, all = [0, 1, 2, 3, 4].map((e) => keys(e, go));
  let least = 0, looked = 0;
  for (let t = 0; t < OFF; t += 80) {
    const [me, ...others] = [4, 0, 1, 2, 3].map((e) => pose(all[e], t));
    if (me.h > 0 || (me.act !== "stand" && me.act !== "cheer") || Math.abs(me.u) < 40) continue;   // (up, on its way to, or at the foot of the ladder)
    looked++;
    least = Math.min(least, me.u);
    for (const o of others) expect(Math.abs(me.u - o.u), `at ${t}`).toBeGreaterThanOrEqual(27);
  }
  expect(looked).toBeGreaterThan(100);
  for (const build of [null, iglooAt({ left: 0, right: 100 }), iglooAt({ left: 500, right: 600 })]) {
    const at = place({ ...stage, build });
    if (!at) continue;
    const x = at.x0 + at.dir * least;
    expect(x).toBeGreaterThan(13);
    expect(x).toBeLessThan(stage.width - 13);
  }
});
