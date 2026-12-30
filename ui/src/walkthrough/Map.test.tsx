// The Walkthrough page's map (Map.tsx): which stars and lines are lit at a stop and round a picked
// star, pointing done by class with nothing drawn again, and the lights that run on arrival.
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
import { skyOf } from "./layout.ts";
import { SkyMap } from "./Map.tsx";
import { LARGE, LARGE_FACTS } from "./walkthrough.fixtures.ts";

afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.useRealTimers(); });

const C = "ui/scenes/catapult.tsx", G = "ui/scenes/ghosttrain.tsx", W = "ui/scenes/tower.tsx";
const SKY = skyOf(LARGE.stops, LARGE_FACTS), TITLES = LARGE.stops.map((s) => s.title);
const onStop = vi.fn(), onPick = vi.fn();
const show = (o: { stop?: number; pick?: string | null; arrived?: number } = {}) => render(<SkyMap sky={SKY} titles={TITLES} stop={o.stop ?? 0} pick={o.pick ?? null} arrived={o.arrived ?? 0} onStop={onStop} onPick={onPick} />);
const sky = () => screen.getByRole("group", { name: /^The map of the change/ });
const star = (id: string) => sky().querySelector<SVGGElement>(`[data-id="${id}"]`)!;
const ids = (sel: string) => [...sky().querySelectorAll<SVGElement>(sel)].map((el) => el.dataset.id ?? `${el.dataset.a} > ${el.dataset.b}`);

test("a column for each stop, every star a button named for what it is, and the marks said under the map", () => {
  show();
  expect(sky().getAttribute("aria-label")).toBe("The map of the change: 11 changed pieces in 2 stops, and 11 lines between what uses what");
  expect([...sky().querySelectorAll(".walk-col")].map((g) => g.textContent)).toEqual(["1Rigs stand on levelled ground", "2Over at once when there's no room"]);
  expect(sky().querySelector(".walk-col.is-current")!.getAttribute("data-stop")).toBe("0");
  expect(sky().querySelectorAll(".walk-here")).toHaveLength(1);
  expect(sky().querySelectorAll(".walk-node")).toHaveLength(15);
  expect(star(`0:${C}#arm`).getAttribute("aria-label")).toBe("arm(), ui/scenes/catapult.tsx:90. New, +14 −0");
  expect(star(`0:${C}#arm`).getAttribute("role")).toBe("button");
  // The marks: three small stars for a fold, a hollow one for unchanged code that uses it, a ring with a dot for a hub.
  expect(star("0:tests").querySelectorAll("circle.walk-star")).toHaveLength(3);
  expect(star("0:uses:ui/scenes/halloween.ts#HALLOWEEN").querySelector("circle.walk-caller")).toBeTruthy();
  expect(star("0:hub:ui/scenes/scene.ts#depthAt").querySelector("circle.walk-hub-dot")).toBeTruthy();
  // The first star of a file says which file; a function in two stops has the other stop's number beside it.
  expect([...sky().querySelectorAll(".walk-cap")].map((t) => t.lastChild!.textContent)).toEqual(["shared", "catapult.tsx", "ghosttrain.tsx", "tower.tsx", "unchanged", "catapult.tsx", "ghosttrain.tsx", "tower.tsx"]);
  expect(star(`0:${C}#CatapultScene`).querySelector(".walk-also")!.textContent).toBe("2");
  expect(star(`1:${C}#CatapultScene`).querySelector(".walk-also")!.textContent).toBe("1");
  expect(star(`0:${C}#arm`).querySelector(".walk-also")).toBeNull();
  expect(within("What the marks mean")).toEqual(["New", "Changed", "Removed", "Folded", "Uses it, unchanged", "Shared, unchanged"]);
  // Tab goes through the stop you're at, not through every star of the change.
  expect(ids('.walk-node[tabindex="0"]').every((id) => id.startsWith("0:"))).toBe(true);
  expect(ids('.walk-node[tabindex="-1"]').every((id) => id.startsWith("1:"))).toBe(true);
});
const within = (label: string) => [...screen.getByLabelText(label).querySelectorAll("li")].map((li) => li.textContent);

test("at a stop its stars are lit and its lines bright; a line that leaves it is quiet, with the far end half lit", () => {
  const { rerender } = show({ stop: 1 });
  expect(ids(".walk-node.is-lit")).toEqual([`1:${C}#CatapultScene`, `1:${G}#GhostTrainScene`, `1:${W}#TowerScene`, "1:tests"]);
  // TowerScene() uses LEVEL, which stop 1 owns: the line is lit and quiet, and LEVEL is half lit over there.
  expect(ids(".walk-edge.is-lit")).toEqual([`1:${W}#TowerScene > 0:${C}#LEVEL`]);
  expect(ids(".walk-edge.is-bright")).toEqual([]);
  expect(ids(".walk-node.is-far")).toEqual([`0:${C}#LEVEL`]);
  // The edit pasted into three scenes joins them at its stop; a function in two stops is tied to its other star.
  expect(ids(".walk-tie--repeat.is-lit")).toHaveLength(2);
  expect(ids(".walk-tie.is-lit:not(.walk-tie--repeat)")).toEqual([`0:${C}#CatapultScene > 1:${C}#CatapultScene`, `0:${G}#GhostTrainScene > 1:${G}#GhostTrainScene`]);
  rerender(<SkyMap sky={SKY} titles={TITLES} stop={0} pick={null} arrived={1} onStop={onStop} onPick={onPick} />);
  expect(ids(".walk-node.is-lit").every((id) => id.startsWith("0:"))).toBe(true);
  expect(ids(".walk-edge.is-bright")).toHaveLength(10); // every line inside stop 1
  expect(ids(".walk-edge.is-lit:not(.is-bright)")).toEqual([`1:${W}#TowerScene > 0:${C}#LEVEL`]);
  expect(ids(".walk-node.is-far")).toEqual([`1:${W}#TowerScene`]);
  expect(ids(".walk-tie--repeat.is-lit")).toEqual([]);
});

test("a picked star has a solid ring, and it and what its lines reach are lit in place of the stop", () => {
  show({ pick: `0:${C}#LEVEL` });
  expect(star(`0:${C}#LEVEL`).querySelector("circle.walk-ring")).toBeTruthy();
  expect(star(`0:${C}#LEVEL`).getAttribute("aria-pressed")).toBe("true");
  expect(sky().querySelectorAll("circle.walk-ring")).toHaveLength(1);
  expect(ids(".walk-node.is-lit")).toEqual([`0:${C}#CatapultScene`, `0:${C}#LEVEL`, `1:${W}#TowerScene`]);
  expect(ids(".walk-edge.is-lit")).toEqual([`0:${C}#CatapultScene > 0:${C}#LEVEL`, `1:${W}#TowerScene > 0:${C}#LEVEL`]);
  expect(ids(".walk-edge.is-lit.is-bright")).toHaveLength(2); // both ends of a picked star's lines, wherever they go
  // Pressing a star picks it, pressing the picked one lets it go; Enter and Space do the same; a column's head goes to its stop.
  fireEvent.click(star(`0:${C}#arm`));
  fireEvent.click(star(`0:${C}#LEVEL`));
  fireEvent.keyDown(star(`0:${C}#arm`), { key: "Enter" });
  fireEvent.keyDown(star(`0:${C}#arm`), { key: " " });
  expect(onPick.mock.calls.map((c) => c[0])).toEqual([`0:${C}#arm`, null, `0:${C}#arm`, `0:${C}#arm`]);
  fireEvent.click(sky().querySelector('.walk-col[data-stop="1"]')!);
  expect(onStop).toHaveBeenLastCalledWith(1);
});

test("pointing at a star, or tabbing to it, leaves only its lines and what they reach: by class, with nothing drawn again", () => {
  show();
  const before = [...sky().querySelectorAll("*")];
  const readout = document.querySelector(".walk-readout")!;
  expect(readout.textContent).toBe("Point at a star to see only its lines. Press one to read it.");
  fireEvent.pointerOver(star(`0:${C}#arm`).querySelector("circle")!);
  expect(sky().classList.contains("is-pointing")).toBe(true);
  expect(ids(".walk-edge.is-on")).toEqual([`0:${C}#CatapultScene > 0:${C}#arm`, `0:${C}#arm > 0:hub:ui/scenes/scene.ts#depthAt`]);
  expect(ids(".walk-node.is-on")).toEqual([`0:hub:ui/scenes/scene.ts#depthAt`, `0:${C}#CatapultScene`, `0:${C}#arm`]);
  expect(readout.textContent).toBe("arm() · ui/scenes/catapult.tsx:90 · New, +14 −0"); // its name in full, where the one under the star may be cut
  expect([...sky().querySelectorAll("*")]).toEqual(before); // the very same elements
  // One function in two stops: its other star is reached, by their tie.
  fireEvent.pointerOver(star(`0:${G}#GhostTrainScene`));
  expect(ids(".walk-tie.is-on")).toEqual([`0:${G}#GhostTrainScene > 1:${G}#GhostTrainScene`]);
  expect(ids(".walk-node.is-on")).toContain(`1:${G}#GhostTrainScene`);
  // One edit made in three places is lit whole, from any of them.
  fireEvent.pointerOver(star(`1:${W}#TowerScene`));
  expect(ids(".walk-tie--repeat.is-on")).toHaveLength(2);
  expect(ids(".walk-node.is-on")).toEqual([`0:${C}#LEVEL`, `1:${C}#CatapultScene`, `1:${G}#GhostTrainScene`, `1:${W}#TowerScene`]);
  // Off the stars, it's the stop again.
  fireEvent.pointerOver(sky());
  expect(sky().classList.contains("is-pointing")).toBe(false);
  expect(sky().querySelectorAll(".is-on")).toHaveLength(0);
  expect(readout.textContent).toMatch(/^Point at a star/);
  // The keyboard's focus points too, and leaving the map lets go.
  fireEvent.focus(star(`0:${C}#LEVEL`));
  expect(ids(".walk-edge.is-on")).toHaveLength(2);
  fireEvent.blur(star(`0:${C}#LEVEL`));
  expect(sky().classList.contains("is-pointing")).toBe(false);
  fireEvent.pointerOver(star(`0:${C}#arm`));
  fireEvent.pointerLeave(sky());
  expect(sky().querySelectorAll(".is-on")).toHaveLength(0);
});

test("what's pointed at stays pointed at when the page draws again under the pointer", () => {
  const { rerender } = show();
  fireEvent.pointerOver(star(`0:${C}#LEVEL`));
  rerender(<SkyMap sky={SKY} titles={TITLES} stop={1} pick={null} arrived={1} onStop={onStop} onPick={onPick} />);
  expect(sky().classList.contains("is-pointing")).toBe(true);
  expect(ids(".walk-node.is-on")).toEqual([`0:${C}#CatapultScene`, `0:${C}#LEVEL`, `1:${W}#TowerScene`]);
});

// A browser that can measure a path, and moves: lights run. One asked for less motion: none.
function moving(ok: boolean) {
  vi.stubGlobal("matchMedia", (q: string) => ({ matches: !ok && /reduce/.test(q), addEventListener() {}, removeEventListener() {} }));
  const frames: FrameRequestCallback[] = [];
  vi.stubGlobal("requestAnimationFrame", (f: FrameRequestCallback) => frames.push(f));
  vi.stubGlobal("cancelAnimationFrame", () => {});
  const proto = SVGElement.prototype as unknown as Record<string, unknown>;
  proto.getTotalLength = () => 100;
  proto.getPointAtLength = (at: number) => ({ x: at, y: 7 });
  return { frames, undo: () => { delete proto.getTotalLength; delete proto.getPointAtLength; } };
}

test("arriving at a stop sends a light along each lit line, from what's used to what uses it, and then they're gone", () => {
  const { frames, undo } = moving(true);
  try {
    vi.spyOn(performance, "now").mockReturnValue(1000);
    const { rerender } = show();
    const lights = () => [...sky().querySelectorAll("circle.walk-light")];
    expect(lights()).toHaveLength(11); // one for each lit line of stop 1
    frames.shift()!(1000);
    expect(lights()[0].getAttribute("cx")).toBe("100"); // it starts at the far end: what's used
    frames.shift()!(1600);
    expect(lights()[0].getAttribute("cx")).toBe("50");
    // A move to another stop takes them off and sends that stop's.
    rerender(<SkyMap sky={SKY} titles={TITLES} stop={1} pick={null} arrived={1} onStop={onStop} onPick={onPick} />);
    expect(lights()).toHaveLength(1);
    frames.at(-1)!(1000 + 1200);
    expect(lights()).toHaveLength(0);
  } finally { undo(); vi.restoreAllMocks(); }
});

test("with less motion asked for, no lights run", () => {
  const { undo } = moving(false);
  try {
    const { rerender } = show();
    rerender(<SkyMap sky={SKY} titles={TITLES} stop={1} pick={null} arrived={1} onStop={onStop} onPick={onPick} />);
    expect(sky().querySelectorAll("circle.walk-light")).toHaveLength(0);
    expect(sky().querySelector("animate, animateTransform, animateMotion")).toBeNull();
  } finally { undo(); }
});

test("a star the keyboard was left on doesn't keep the map to its lines once the arrows have moved to another stop", () => {
  const { rerender } = show();
  fireEvent.focus(star(`0:${C}#LEVEL`));
  expect(sky().classList.contains("is-pointing")).toBe(true);
  rerender(<SkyMap sky={SKY} titles={TITLES} stop={1} pick={null} arrived={1} onStop={onStop} onPick={onPick} />);
  expect(sky().classList.contains("is-pointing")).toBe(false);
  expect(sky().querySelectorAll(".is-on")).toHaveLength(0);
  expect(document.querySelector(".walk-readout")!.textContent).toMatch(/^Point at a star/);
});
