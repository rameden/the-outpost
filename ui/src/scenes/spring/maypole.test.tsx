// The maypole: where it can go, the order it goes up and comes down in, the dance that plaits the
// ribbons and undoes them, and that it ends itself.
import { act, cleanup, render } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { DANCE, GARLAND_OFF, cells, LOWER, LOWER_MS, MAYPOLE, MAYPOLE_MS, OFF, RETURN, WOUND, dancer, keys, liftU, place, pole, poleRows, pose, wound } from "./maypole.tsx";
import { SPRING } from "./pack.ts";
import { xOf } from "../bits.fixtures.ts";
import { doingOf, flat, stageOf } from "../winter/mounds.fixtures.ts";

beforeEach(() => vi.useFakeTimers());
afterEach(() => { cleanup(); vi.useRealTimers(); });

test("it's one of Spring's, and comes round every 5 to 10 minutes", () => {
  expect(SPRING.activities).toContain(MAYPOLE);
  expect(MAYPOLE.every).toEqual([300_000, 600_000]);
});

test("it needs a clear, even stretch with petals on it", () => {
  expect(MAYPOLE.can(stageOf(flat(4)))).toBe(true);
  expect(MAYPOLE.can(stageOf(flat(1)))).toBe(false);
  expect(MAYPOLE.can(stageOf(flat(4), () => true))).toBe(false);
  expect(MAYPOLE.can(stageOf((c) => (c % 10) * 2))).toBe(false);
});

test("they come from the nearer edge, and dance towards the window's middle", () => {
  const left = place(stageOf(flat(4), (c) => c > 120))!;
  expect(left.dir).toBe(1);
  expect(left.uEdge).toBeLessThan(0);
  const right = place(stageOf(flat(4), (c) => c < 80))!;
  expect(right.dir).toBe(-1);
  expect(right.x0 + right.dir * right.uEdge).toBeGreaterThan(600);
});

test("the pole's carried in lying down, walked up, garlanded, and taken down in the reverse order", () => {
  expect(pole(-1000)).toMatchObject({ tilt: 90, garland: false, rows: 0 });
  expect(pole(-1000).lift).toBeGreaterThan(0);
  expect(pole(1500).tilt).toBeGreaterThan(0);
  expect(pole(1500).tilt).toBeLessThan(90);
  expect(pole(3000)).toMatchObject({ tilt: 0, lift: 0, garland: false });
  expect(pole(4000)).toMatchObject({ tilt: 0, garland: true });
  expect(pole(GARLAND_OFF + 100)).toMatchObject({ tilt: 0, garland: false }); // the garland's off before it's lowered
  expect(pole(LOWER + LOWER_MS)).toMatchObject({ tilt: 90, lift: 0 });
  expect(pole(OFF + 1000)).toMatchObject({ tilt: 90, lift: 27 });
  // Tipped in steps, never past lying flat.
  for (let t = 0; t < OFF; t += 100) expect(pole(t).tilt % 7.5).toBe(0);
});

test("the bunny walking it up stays under it, from its tip to near its foot", () => {
  expect(liftU(90)).toBeCloseTo(-92);
  expect(liftU(0)).toBe(-12);
  const path = [90, 60, 30, 0].map(liftU);
  expect(path.every((u, i) => i === 0 || u > path[i - 1])).toBe(true);
});

test("the dance plaits the ribbons down the pole, two each way, and unplaits them back to where it began", () => {
  expect(wound(DANCE)).toBe(0);
  expect(wound(WOUND)).toBe(1);
  expect(wound(RETURN)).toBe(0);
  expect(pole(DANCE + 7000).rows).toBeGreaterThan(0);
  expect(pole(WOUND).rows).toBe(18);
  const rows = poleRows(pole(WOUND).rows).slice(7, 25).join("");
  expect(new Set(rows.replace(/\./g, ""))).toEqual(new Set(["a", "b", "d", "e"]));
  expect(poleRows(0).slice(7, 25).every((r) => r === ".Cc.")).toBe(true);
  // Nearer the pole as it's wound; back where they started when it's undone.
  for (let e = 0; e < 4; e++) {
    expect(Math.abs(dancer(e, 1).u)).toBeLessThan(Math.abs(dancer(e, 0).u));
    expect(dancer(e, 1).u).toBeCloseTo(dancer(e, 0).u * 36 / 66);
  }
  // Two go one way round and two the other.
  const going = [0, 1, 2, 3].map((e) => Math.sign(dancer(e, 0.1).going));
  expect(going[0]).not.toBe(going[1]);
  expect(going[2]).not.toBe(going[3]);
});

test("each one's keys run forward in time, from off the window and back off it, holding a ribbon only while it stands", () => {
  const go = { uEdge: -300, lead: 3000, exit: 2500 };
  for (let e = 0; e < 4; e++) {
    const list = keys(e, go);
    expect(list.every((k, i) => i === 0 || k.t >= list[i - 1].t)).toBe(true);
    expect(pose(e, list, -3000).u).toBeLessThanOrEqual(-300);
    expect(pose(e, list, MAYPOLE_MS).u).toBeLessThanOrEqual(-300);
    expect(pose(e, list, -3000).holding).toBe(false);
    expect(pose(e, list, DANCE + 1000).holding).toBe(true);
    expect(pose(e, list, LOWER).holding).toBe(false);
  }
});

test("four march in with the pole, raise it, dance round it with their ribbons, and it ends itself without timers left", () => {
  const doing = doingOf(), View = MAYPOLE.View, stage = stageOf(flat(4));
  const { container, unmount } = render(<View stage={stage} doing={doing} rand={() => 0.4} />);
  expect(container.querySelectorAll(".scene-visitor")).toHaveLength(4);
  expect(container.querySelector(".mp-pole")).not.toBeNull();
  expect(container.querySelector(".mp-ribbons")).toBeNull(); // (tied on, not out yet)
  expect(container.firstElementChild?.getAttribute("aria-hidden")).toBe("true");
  expect(container.querySelector("button, a")).toBeNull();
  const { lead } = place(stage)!;
  act(() => { vi.advanceTimersByTime(lead + DANCE + 3000); });
  expect(doing.dig).toHaveBeenCalledTimes(1); // (the stretch levelled as they got there)
  const colours = [...container.querySelectorAll(".mp-ribbons path")].map((r) => (r as SVGElement).style.fill);
  expect(new Set(colours).size).toBe(4);
  expect(container.querySelector(".mp-garland")).not.toBeNull();
  act(() => { vi.advanceTimersByTime(WOUND - DANCE - 3000 + 400); });
  expect(document.body.textContent).toMatch(/Look at that!|Perfect plait!|Prettiest pole yet\./);
  expect(doing.done).not.toHaveBeenCalled();
  act(() => { vi.advanceTimersByTime(MAYPOLE_MS); });
  expect(doing.done).toHaveBeenCalledTimes(1);
  unmount();
  expect(vi.getTimerCount()).toBe(0);
});

test("a ribbon's squares are each drawn once, so the plaiting draws without React's duplicate-key warning", () => {
  const steep = cells(444, 100, 397, 36); // (one that rounded to the same square twice)
  expect(new Set(steep.map(([x, y]) => `${x},${y}`)).size).toBe(steep.length);
  const errors = vi.spyOn(console, "error").mockImplementation(() => {});
  const View = MAYPOLE.View, stage = stageOf(flat(4));
  const { container } = render(<View stage={stage} doing={doingOf()} rand={() => 0.4} />);
  const { lead } = place(stage)!;
  for (let t = 0; t < lead + RETURN + 1000; t += 400) act(() => { vi.advanceTimersByTime(400); });
  expect(container.querySelectorAll(".mp-ribbons path").length).toBeGreaterThan(0);
  expect(errors.mock.calls.filter(([m]) => String(m).includes("same key"))).toEqual([]);
  errors.mockRestore();
});

test("they level the stretch a row at a time, and as they go spread back as many rows as that cut off the highest, one at a time; on flat petals none", () => {
  const bumpy = stageOf((c) => 6 + (c % 4)), go = place(bumpy)!; // (petals 6 to 9 deep: levelled to 6)
  expect(go.level).toBe(6);
  expect(go.fill).toBe(3);
  const doing = doingOf(), View = MAYPOLE.View;
  render(<View stage={bumpy} doing={doing} rand={() => 0.4} />);
  act(() => { vi.advanceTimersByTime(go.lead + OFF - 200); });
  expect(doing.dig.mock.calls.map(([, , keep]) => keep)).toEqual([8, 7, 6]);
  const [x, reach] = doing.dig.mock.calls[0];
  expect(doing.pile).not.toHaveBeenCalled();
  act(() => { vi.advanceTimersByTime(350); });
  expect(doing.pile).toHaveBeenCalledTimes(1);
  act(() => { vi.advanceTimersByTime(600); });
  expect(doing.pile.mock.calls).toEqual([[x, reach, 1], [x, reach, 1], [x, reach, 1]]); // (over the same stretch)
  cleanup();
  const even = doingOf(), flatStage = stageOf(flat(4));
  render(<View stage={flatStage} doing={even} rand={() => 0.4} />);
  act(() => { vi.advanceTimersByTime(MAYPOLE_MS); });
  expect(place(flatStage)!.fill).toBe(0);
  expect(even.pile).not.toHaveBeenCalled();
});

test("it shows nothing if the room's gone by the time it starts, and ends itself at once", () => {
  const View = MAYPOLE.View, doing = doingOf(), stage = stageOf(flat(0));
  const { container, rerender } = render(<View stage={stage} doing={doing} rand={Math.random} />);
  expect(container.innerHTML).toBe("");
  rerender(<View stage={{ ...stage }} doing={doing} rand={Math.random} />);
  expect(doing.done).toHaveBeenCalledTimes(1);
});

test("before the dance and once it's over, the four stand at four places across, none behind another", () => {
  const View = MAYPOLE.View, stage = stageOf(flat(4)), { lead } = place(stage)!;
  const { container } = render(<View stage={stage} doing={doingOf()} rand={() => 0.4} />);
  const apart = () => {
    const xs = [...container.querySelectorAll(".scene-visitor")].map(xOf).sort((a, b) => a - b);
    return Math.min(...xs.slice(1).map((x, k) => x - xs[k]));
  };
  act(() => { vi.advanceTimersByTime(lead + DANCE - 100); });
  expect(apart()).toBeGreaterThan(20);
  act(() => { vi.advanceTimersByTime(WOUND - DANCE + 600); });
  expect(apart()).toBeGreaterThan(20);
});

test("a ribbon is one shape, kept from step to step", () => {
  const View = MAYPOLE.View, stage = stageOf(flat(4)), { lead } = place(stage)!;
  const { container } = render(<View stage={stage} doing={doingOf()} rand={() => 0.4} />);
  act(() => { vi.advanceTimersByTime(lead + DANCE + 3000); });
  const ribbons = () => [...container.querySelectorAll(".mp-ribbons > *")];
  const was = new Set(ribbons()), drawn = ribbons().map((r) => r.getAttribute("d"));
  act(() => { vi.advanceTimersByTime(80); });
  expect(ribbons().map((r) => r.getAttribute("d"))).not.toEqual(drawn);
  expect(ribbons().every((r) => was.has(r))).toBe(true);
});
