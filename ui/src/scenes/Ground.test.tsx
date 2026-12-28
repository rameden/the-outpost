// A decoration's drift on the page, as Winter's snow (scenes/winter/pack.ts) and as a pack with
// less in it: it builds up, faster with the crew at work; only the visitors clear it, and the top
// bar's buttons ask for that; it's kept below the Composer's box and
// on top of a rail along the bottom, kept between reloads, and only for looks.
import { act, cleanup, render } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
import { Ground } from "./Ground.tsx";
import { PLAY_NOW, STAND } from "./useDrift.ts";
import { buildWait } from "./activities.ts";
import { WINTER } from "./winter/pack.ts";
import type { Pack, ViewProps } from "./scene.ts";
import { BUILD, BUILD_MS, IGLOO_ROWS } from "../utils/igloo.ts";
import { askGround, driftTop, ground } from "../stores/ground.store.ts";
import { DIG, Visitors, type Ask, type Dig } from "../visitors/Visitors.tsx";
import { ELVES } from "../visitors/elves.ts";
import { planVisit } from "../visitors/visit.ts";

afterEach(() => { cleanup(); vi.useRealTimers(); vi.restoreAllMocks(); vi.unstubAllGlobals(); document.body.innerHTML = ""; localStorage.clear(); });

const on = (y: number, m: number, d: number) => { vi.useFakeTimers({ toFake: ["Date"] }); vi.setSystemTime(new Date(y, m - 1, d, 12)); };
const drift = () => document.querySelector<SVGSVGElement>(".scene-ground")!;

test("it may get deeper as the season goes on", () => {
  on(2026, 12, 1);
  render(<Ground pack={WINTER} />);
  expect(drift().dataset.rows).toBe("10");
  cleanup();
  on(2027, 1, 6);
  render(<Ground pack={WINTER} />);
  expect(drift().dataset.rows).toBe("20");
  expect(drift().getAttribute("height")).toBe("60");
});

test("it takes no clicks and screen readers skip it, and the top bar gets a cap", () => {
  document.body.innerHTML = `<header class="pc-top"></header>`;
  on(2026, 12, 20);
  render(<Ground pack={WINTER} />);
  expect(drift().getAttribute("aria-hidden")).toBe("true");
  expect(document.querySelector("header.pc-top .scene-cap")).not.toBeNull();
});

test("over the Composer's box it comes no higher than the box's bottom", () => {
  on(2027, 1, 6);
  const box = document.createElement("form");
  box.className = "pc-composer";
  document.body.append(box);
  vi.spyOn(box, "getBoundingClientRect").mockReturnValue({ left: 300, right: 600, top: window.innerHeight - 120, bottom: window.innerHeight - 10, width: 300, height: 110 } as DOMRect);
  render(<Ground pack={WINTER} />);
  // Each column is "M{x} {y}h3v{tall}h-3z": find the tallest under the box.
  const columns = [...drift().querySelector(".scene-body")!.getAttribute("d")!.matchAll(/M(\d+) (\d+)h3v(\d+)/g)].map(([, x, , tall]) => ({ x: +x, tall: +tall }));
  const under = columns.filter((c) => c.x >= 300 && c.x < 600);
  expect(under.length).toBeGreaterThan(0);
  expect(Math.max(...under.map((c) => c.tall))).toBeLessThanOrEqual(9);
  expect(Math.max(...columns.map((c) => c.tall))).toBeGreaterThan(9);
});

test("over a rail along the bottom it settles on the rail, never over it", () => {
  on(2027, 1, 6);
  const rail = document.createElement("button");
  rail.className = "zone-rail";
  document.body.append(rail);
  const h = window.innerHeight;
  vi.spyOn(rail, "getBoundingClientRect").mockReturnValue({ left: 0, right: 600, top: h - 29, bottom: h, width: 600, height: 29 } as DOMRect);
  render(<Ground pack={WINTER} />);
  const tall = +drift().getAttribute("height")!;
  expect(tall).toBe(60 + 29);
  // Each column is "M{x} {y}h3v{tall}h-3z": over the rail, none reaches lower than its top.
  const columns = [...drift().querySelector(".scene-body")!.getAttribute("d")!.matchAll(/M(\d+) (\d+)h3v(\d+)/g)].map(([, x, y, t]) => ({ x: +x, foot: +y + +t }));
  expect(columns.filter((c) => c.x < 600).every((c) => c.foot === tall - 29)).toBe(true);
  expect(columns.filter((c) => c.x >= 600).every((c) => c.foot === tall)).toBe(true);
});

// The whole of it, and a while passing with the page's timers.
const columns = () => [...drift().querySelector(".scene-body")!.getAttribute("d")!.matchAll(/M(\d+) (\d+)h3v(\d+)/g)].map(([, x, , t]) => ({ x: +x, rows: +t / 3 }));
const pixels = () => columns().reduce((sum, c) => sum + c.rows, 0);
const pass = (ms: number) => act(() => { vi.advanceTimersByTime(ms); });
const ticking = (y: number, m: number, d: number) => { vi.useFakeTimers(); vi.setSystemTime(new Date(y, m - 1, d, 12)); };
// A drift kept from before, as deep as it goes everywhere.
const deep = () => localStorage.setItem("camp-snowpack", JSON.stringify({ h: Array(400).fill(30) }));
// The same rolls every run, for a test that looks at the scene at one moment: what the elves get up to
// (which window a head's at, when a snowball's thrown) is left to chance, and at any one moment it may
// be nothing (the one head at a window has just gone in).
const seeded = (seed: number) => { let n = (seed * 2654435761) % 2147483647 || 1; return () => (n = (n * 48271) % 2147483647) / 2147483647; };
const rolls = (seed: number) => vi.spyOn(Math, "random").mockImplementation(seeded(seed));

test("it builds up while the camp's idle, and faster with the crew at work", () => {
  ticking(2026, 12, 2);
  const { unmount } = render(<Ground pack={WINTER} />);
  const idle0 = pixels();
  pass(20_000);
  const idle = pixels() - idle0;
  unmount();
  localStorage.clear();
  render(<Ground pack={WINTER} busy={2} />);
  const busy0 = pixels();
  pass(20_000);
  const busy = pixels() - busy0;
  expect(idle).toBeGreaterThan(0);
  expect(busy).toBeGreaterThan(idle * 3);
});

test("it's kept between reloads", () => {
  ticking(2026, 12, 10);
  const { unmount } = render(<Ground pack={WINTER} busy={3} />);
  pass(60_000);
  const was = pixels();
  unmount();
  render(<Ground pack={WINTER} />);
  expect(pixels()).toBe(was);
});

test("Melt melts it all away, and the top bar sees it go", () => {
  ticking(2027, 1, 6);
  render(<Ground pack={WINTER} />);
  expect(ground.get()).toMatchObject({ words: WINTER.words, any: true, doing: null });
  act(() => askGround("away"));
  expect(ground.get().doing).toBe("away");
  pass(1_000);
  expect(pixels()).toBeGreaterThan(0); // a little at a time
  for (let i = 0; i < 40 && ground.get().doing; i++) pass(250);
  expect(pixels()).toBe(0);
  expect(ground.get()).toMatchObject({ any: false, doing: null });
  pass(20_000); // and then it starts to build up again
  expect(pixels()).toBeGreaterThan(0);
});

test("Clear calls the elves out, one for each half, and it's gone where they shovel", () => {
  ticking(2027, 1, 6);
  const asked: Ask[] = [];
  const heard = (ev: Event) => asked.push((ev as CustomEvent<Ask>).detail);
  window.addEventListener("camp:elf", heard);
  render(<Ground pack={WINTER} visitors />);
  const mid = Math.round(window.innerWidth / 2);
  act(() => askGround("clear"));
  expect(ground.get().doing).toBe("clear");
  const halves = [{ job: "shovel", x: mid, to: 10 }, { job: "shovel", x: mid, to: window.innerWidth - 10 }];
  expect(asked).toEqual(halves); // both at once
  pass(5_000); // nobody came yet: asked again
  expect(asked).toEqual([...halves, ...halves]);
  act(() => { window.dispatchEvent(new CustomEvent<Dig>(DIG, { detail: { job: "shovel", x: mid, to: 10, ms: 2_000 } })); });
  pass(2_200);
  expect(columns().filter((c) => c.x < mid - 15).every((c) => c.rows === 0)).toBe(true);
  expect(columns().some((c) => c.x > mid + 15 && c.rows > 0)).toBe(true);
  asked.length = 0;
  pass(4_500); // one's at work: only the other half is still asked for
  expect(asked).toEqual([halves[1]]);
  act(() => { window.dispatchEvent(new CustomEvent<Dig>(DIG, { detail: { job: "shovel", x: mid, to: window.innerWidth - 10, ms: 2_000 } })); });
  pass(2_200);
  window.removeEventListener("camp:elf", heard);
  expect(pixels()).toBe(0);
  expect(ground.get().doing).toBeNull();
});

test("Clear has two elves out at once with room for only one, and in a very wide window waits for them to finish", () => {
  vi.stubGlobal("innerWidth", 6_000);
  ticking(2027, 1, 6);
  localStorage.setItem("camp-snowpack", JSON.stringify({ h: Array(2_000).fill(20) }));
  render(<><Ground pack={WINTER} visitors /><Visitors cast={ELVES} many={1} /></>);
  act(() => askGround("clear"));
  const elves = () => [...document.querySelectorAll<HTMLElement>(".visitors")].map((el) => `${el.dataset.job} ${el.dataset.side} ${el.dataset.stage}`);
  expect(elves()).toEqual(["shovel left in", "shovel right in"]);
  pass((3_040 / 95) * 1_000 + 500); // in from either side, and straight to work
  expect(elves()).toEqual(["shovel left work", "shovel right work"]);
  pass(60_000); // past a minute and a half: still at it, and what they haven't got to yet is still there
  expect(elves()).toEqual(["shovel left work", "shovel right work"]);
  expect(ground.get().doing).toBe("clear");
  expect(columns().some((c) => c.x < 60 && c.rows > 0)).toBe(true);
  pass(5_000);
  expect(ground.get().doing).toBeNull();
});

test("without the elves (visitors off, or less motion), Clear clears it at once", () => {
  ticking(2027, 1, 6);
  render(<Ground pack={WINTER} />);
  act(() => askGround("clear"));
  expect(pixels()).toBe(0);
  expect(ground.get().doing).toBeNull();
});

test("an idle camp calls an elf out to shovel once the drift's deep, and a busy one doesn't", () => {
  ticking(2027, 1, 6);
  const asked: unknown[] = [];
  const heard = (ev: Event) => asked.push((ev as CustomEvent).detail);
  window.addEventListener("camp:elf", heard);
  const { unmount } = render(<Ground pack={WINTER} visitors busy={1} />);
  pass(300_000);
  expect(asked).toEqual([]);
  unmount();
  localStorage.clear();
  deep();
  render(<Ground pack={WINTER} visitors />);
  pass(300_000);
  window.removeEventListener("camp:elf", heard);
  expect(asked).toContain("shovel");
});

test("on a deep drift two snow forts stand, facing each other", () => {
  on(2027, 1, 6);
  render(<Ground pack={WINTER} />);
  expect(document.querySelectorAll(".scene-fort")).toHaveLength(0); // a fresh drift's too thin
  cleanup();
  deep();
  render(<Ground pack={WINTER} />);
  const faces = [...document.querySelectorAll<SVGGElement>(".scene-fort")].map((g) => g.dataset.faces);
  expect(faces).toEqual(["1", "-1"]);
});

test("what stands on the drift from outside the scene is told how high its top is, as it's drawn", () => {
  ticking(2027, 1, 6);
  deep();
  const { unmount } = render(<Ground pack={{ ...WINTER, forts: undefined, build: undefined }} />);
  // Column by column, what's drawn: each one's height in page px.
  const drawn = new Map([...drift().querySelector(".scene-body")!.getAttribute("d")!.matchAll(/M(\d+) (\d+)h3v(\d+)/g)].map(([, x, , tall]) => [+x, +tall]));
  const top = driftTop.get()!;
  for (const x of [0, 300, 601, 900]) expect(top(x)).toBe(drawn.get(Math.floor(x / 3) * 3));
  expect(top(300)).toBeGreaterThan(0);
  act(() => askGround("clear")); // (no visitors: cleared at once)
  expect(driftTop.get()!(300)).toBe(0);
  unmount();
  expect(driftTop.get()).toBeNull();
});

test("the forts stand on when Melt starts, and go when the snow under them has", () => {
  ticking(2027, 1, 6);
  deep();
  render(<Ground pack={WINTER} />);
  const forts = () => document.querySelectorAll(".scene-fort").length;
  expect(forts()).toBe(2);
  act(() => askGround("away"));
  expect(ground.get().doing).toBe("away");
  expect(forts()).toBe(2); // not gone the moment it's pressed
  pass(180);
  expect(forts()).toBe(2); // nor a pixel or two down
  for (let i = 0; i < 40 && ground.get().doing; i++) pass(250);
  expect(forts()).toBe(0);
});

test("an idle camp's elves get up to something only after a while, and a snowball fight is one", () => {
  ticking(2027, 1, 6);
  rolls(1);
  localStorage.setItem("camp-snowpack", JSON.stringify({ h: Array(400).fill(30), build: IGLOO_ROWS })); // (the igloo's built: they'd build it first)
  const { rerender } = render(<Ground pack={WINTER} visitors />);
  pass(STAND.cheerMs - 1_000);
  expect(document.querySelector(".scene-play")).toBeNull(); // not straight away: they cheer the igloo first
  pass(2_000);
  expect(document.querySelector(".scene-play")?.getAttribute("data-activity")).toBe("cocoa"); // then cocoa on it
  rerender(<Ground pack={WINTER} visitors busy={1} />);
  pass(500);
  pass(500); // (ended on the tick, then its moment going out)
  expect(document.querySelector(".scene-play")).toBeNull();
  rerender(<Ground pack={WINTER} visitors />);
  act(() => { window.dispatchEvent(new CustomEvent(PLAY_NOW, { detail: "fight" })); });
  expect(document.querySelectorAll(".snow-fight .fight-elf")).toHaveLength(2);
  pass(3_000);
  expect(document.querySelectorAll(".snow-fight .fight-ball").length).toBeGreaterThan(0);
  rerender(<Ground pack={WINTER} visitors busy={1} />);
  pass(500);
  pass(500);
  expect(document.querySelector(".snow-fight")).toBeNull();
});

// A pack with the one activity, which shows what it's handed.
function lingering() {
  const seen: { now: ViewProps | null } = { now: null };
  const View = (props: ViewProps) => { seen.now = props; return <i className="lingers" />; };
  const pack: Pack = { ...WINTER, id: "one", kept: "camp-one", build: undefined, forts: undefined, activities: [{ name: "lingers", ms: 30_000, can: () => true, View }] };
  localStorage.setItem("camp-one", JSON.stringify({ h: Array(400).fill(30) }));
  const play = () => act(() => { window.dispatchEvent(new CustomEvent(PLAY_NOW, { detail: "lingers" })); });
  return { pack, seen, play };
}

test("an activity that's ended stays a moment, going out, and can do nothing more to the drift", () => {
  ticking(2027, 1, 6);
  const { pack, seen, play } = lingering();
  render(<Ground pack={pack} visitors />);
  play();
  const layer = document.querySelector(".scene-play")!, live = seen.now!, before = pixels();
  expect(layer.classList.contains("leaving")).toBe(false);
  act(() => live.doing.done());
  // The same layer, not one drawn afresh, on its way out.
  expect(document.querySelector(".scene-play")).toBe(layer);
  expect(layer.classList.contains("leaving")).toBe(true);
  pass(100);
  expect(document.querySelector(".scene-play")).toBe(layer);
  // It keeps the stage it last saw; and what it's handed, the same as ever (a timer of its may still hold it), does nothing now.
  const late = seen.now!;
  expect(late.stage).toBe(live.stage);
  expect(late.doing).toBe(live.doing);
  act(() => { late.doing.dig(600, 300); late.doing.pile(600, 300, 5); late.doing.build(3); late.doing.done(); });
  expect(pixels()).toBe(before);
  pass(250);
  expect(document.querySelector(".scene-play")).toBeNull();
});

test("one that starts while the last is going out isn't held up, and for less motion nothing lingers", () => {
  ticking(2027, 1, 6);
  const { pack, seen, play } = lingering();
  const { unmount } = render(<Ground pack={pack} visitors />);
  play();
  const first = seen.now!.doing;
  act(() => first.done());
  pass(20);
  play();
  const layers = [...document.querySelectorAll(".scene-play")];
  expect(layers.map((l) => l.classList.contains("leaving"))).toEqual([false, true]);
  // The first one saying it's done again (a timer of its, late) doesn't end the one that's on now.
  act(() => first.done());
  expect(document.querySelectorAll(".scene-play:not(.leaving)")).toHaveLength(1);
  pass(350);
  expect([...document.querySelectorAll(".scene-play")]).toEqual([layers[0]]);
  unmount();
  render(<Ground pack={pack} visitors still />);
  play();
  expect(document.querySelector(".scene-play")).not.toBeNull();
  act(() => seen.now!.doing.done());
  expect(document.querySelector(".scene-play")).toBeNull();
});

const igloo = () => document.querySelector<SVGGElement>(".snow-igloo");
const builders = () => document.querySelectorAll(".snow-igloo-life .scene-visitor, .snow-igloo-life .fight-elf").length;

test("an idle camp's elves build an igloo camp a ring at a time, put a flag on it, and look out of it", () => {
  ticking(2027, 1, 6);
  rolls(1);
  deep();
  render(<Ground pack={WINTER} visitors />);
  pass(21_000);
  expect(builders()).toBeGreaterThanOrEqual(2); // a crew at work
  pass(5_000);
  const some = +igloo()!.dataset.built!;
  expect(some).toBeGreaterThan(2);
  expect(some).toBeLessThan(IGLOO_ROWS);
  expect(document.querySelector(".igloo-flag")).toBeNull();
  for (let i = 0; i < 2 * IGLOO_ROWS && igloo()!.dataset.built !== String(IGLOO_ROWS); i++) pass(BUILD.rowMs / 2);
  expect(igloo()!.dataset.built).toBe(String(IGLOO_ROWS));
  expect(document.querySelector(".igloo-flag")).not.toBeNull();
  // The first elf comes to a window at once. (Looked for here, not later: which window each next
  // one comes to is chance, and when it's the one that's taken, that elf leaves and for a moment
  // there's nobody at any of them.)
  pass(1_000);
  expect(document.querySelectorAll(".igloo-head")).toHaveLength(1);
  pass(9_000);
  expect(builders()).toBe(0); // done (and cheered): they've gone
});

test("the igloo's kept between reloads, the crew at work stop the building, and it melts from the top", () => {
  ticking(2027, 1, 6);
  deep();
  const { unmount, rerender } = render(<Ground pack={WINTER} visitors />);
  pass(31_000); // (a few rings up, so there's some to melt)
  rerender(<Ground pack={WINTER} visitors busy={1} />);
  pass(1_000);
  const was = +igloo()!.dataset.built!;
  pass(5_000);
  expect(+igloo()!.dataset.built!).toBe(was); // paused
  expect(builders()).toBe(0);
  pass(6_000); // (saved)
  unmount();
  render(<Ground pack={WINTER} />);
  expect(+igloo()!.dataset.built!).toBe(was);
  act(() => askGround("away"));
  pass(400);
  expect(+igloo()!.dataset.built!).toBeLessThan(was);
  for (let i = 0; i < 40 && ground.get().doing; i++) pass(250);
  expect(igloo()).toBeNull();
});

test("an elf out shovelling on its own goes round the igloo; Clear takes it all", () => {
  ticking(2027, 1, 6);
  // (A castle kept from before Winter built igloos: it comes back as a finished igloo.)
  localStorage.setItem("camp-snowpack", JSON.stringify({ h: Array(400).fill(30), castle: 60 }));
  render(<Ground pack={WINTER} visitors />);
  const g = igloo()!;
  const left = Math.min(...[...g.querySelector(".snow-fort")!.getAttribute("d")!.matchAll(/M(\d+) /g)].map(([, x]) => +x));
  act(() => { window.dispatchEvent(new CustomEvent<Dig>(DIG, { detail: { job: "shovel", x: left + 100, to: left - 60, ms: 1_000 } })); });
  pass(1_200);
  expect(igloo()!.dataset.built).toBe(String(IGLOO_ROWS));
  act(() => askGround("clear"));
  const mid = Math.round(window.innerWidth / 2);
  act(() => { window.dispatchEvent(new CustomEvent<Dig>(DIG, { detail: { job: "shovel", x: mid, to: 10, ms: 1_000 } })); });
  act(() => { window.dispatchEvent(new CustomEvent<Dig>(DIG, { detail: { job: "shovel", x: mid, to: window.innerWidth - 10, ms: 1_000 } })); });
  pass(1_500);
  expect(ground.get().doing).toBeNull();
  expect(igloo()).toBeNull();
  expect(pixels()).toBeLessThan(5); // (a flake or two since)
});

test("an activity asked for by name starts now, and stops when the crew get to work", () => {
  ticking(2027, 1, 6);
  localStorage.setItem("camp-snowpack", JSON.stringify({ h: Array(400).fill(30), build: IGLOO_ROWS }));
  const { rerender } = render(<Ground pack={WINTER} visitors />);
  act(() => { window.dispatchEvent(new CustomEvent(PLAY_NOW, { detail: "fight" })); });
  expect(document.querySelector(".scene-play")?.getAttribute("data-activity")).toBe("fight");
  rerender(<Ground pack={WINTER} visitors busy={1} />);
  pass(500);
  pass(500); // (ended on the tick, then its moment going out)
  expect(document.querySelector(".scene-play")).toBeNull();
});

test("an idle camp's elves get up to one thing after another, with a rest between", () => {
  ticking(2027, 1, 6);
  localStorage.setItem("camp-snowpack", JSON.stringify({ h: Array(400).fill(30), build: IGLOO_ROWS }));
  render(<Ground pack={WINTER} visitors />);
  const seen = new Set<string>();
  let gaps = 0, was = false;
  for (let i = 0; i < 600; i++) {
    pass(1_000);
    const now = document.querySelector(".scene-play")?.getAttribute("data-activity");
    if (now) seen.add(now);
    if (was && !now) gaps++;
    was = !!now;
  }
  expect(seen.size).toBeGreaterThan(0);
  expect(gaps).toBeGreaterThan(1);
}, 30_000); // (a long stretch of fake time: it takes a while under load)

test("the elves get up to nothing while the crew work, without the elves, or with less motion", () => {
  for (const props of [{ visitors: true, busy: 1 }, { visitors: false }, { visitors: true, still: true }]) {
    ticking(2027, 1, 6);
    deep();
    render(<Ground pack={WINTER} {...props} />);
    pass(120_000);
    expect(document.querySelector(".scene-play")).toBeNull();
    cleanup();
    localStorage.clear();
  }
});

test("the elves shovel it and build with it along the bottom of the window", () => {
  for (const name of ["shovel", "snowbank"]) {
    const job = ELVES.jobs.find((j) => j.name === name)!;
    expect(job).toBeDefined();
    for (let i = 0; i < 5; i++) expect(planVisit(ELVES, 1280, Math.random, new Set(), job).rise).toBe(0);
  }
});

test("a pack with no build, no forts and no cap: just the drift, its own visitors to clear it, and its own words", () => {
  const bare: Pack = { ...WINTER, id: "bare", kept: "camp-bare", clearJob: "sweep", cap: false, build: undefined, forts: undefined, activities: [],
    cast: { ...ELVES, event: "camp:bare" }, words: { ...WINTER.words, what: "confetti", clear: "Sweep" } };
  document.body.innerHTML = '<header class="pc-top"></header>';
  localStorage.setItem("camp-bare", JSON.stringify({ h: Array(400).fill(30) }));
  const asked: unknown[] = [];
  const heard = (ev: Event) => asked.push((ev as CustomEvent).detail);
  window.addEventListener("camp:bare", heard);
  render(<Ground pack={bare} visitors />);
  expect(drift().dataset.scene).toBe("bare");
  expect(document.querySelector(".scene-cap")).toBeNull();
  expect(document.querySelector(".snow-igloo, .scene-fort")).toBeNull();
  expect(ground.get().words?.clear).toBe("Sweep");
  act(() => askGround("clear"));
  window.removeEventListener("camp:bare", heard);
  expect(asked[0]).toMatchObject({ job: "sweep" });
  expect(localStorage.getItem("camp-snowpack")).toBeNull();
});

test("an activity on a clock comes round once in its 5 to 10 minutes, not sooner, and a pack with only those waits for them", () => {
  ticking(2027, 1, 6);
  const View = () => <g className="clocked" />;
  const timed: Pack = { ...WINTER, id: "timed", kept: "camp-timed", build: undefined, forts: undefined,
    activities: [{ name: "clocked", ms: 30_000, every: [300_000, 600_000], can: () => true, View }] };
  localStorage.setItem("camp-timed", JSON.stringify({ h: Array(400).fill(30) }));
  render(<Ground pack={timed} visitors />);
  const starts: number[] = [];
  let was = false;
  for (let s = 1; s <= 1_500; s++) {
    pass(1_000);
    const now = document.querySelector(".scene-play")?.getAttribute("data-activity") === "clocked";
    if (now && !was) starts.push(s);
    was = now;
  }
  expect(starts.length).toBeGreaterThanOrEqual(2);
  expect(starts[0]).toBeGreaterThanOrEqual(300);
  expect(starts[0]).toBeLessThanOrEqual(601);
  for (let i = 1; i < starts.length; i++) {
    expect(starts[i] - starts[i - 1]).toBeGreaterThanOrEqual(330); // (its 30 seconds, then 5 to 10 minutes)
    expect(starts[i] - starts[i - 1]).toBeLessThanOrEqual(632);
  }
}, 30_000);

test("the finished igloo stands 20 to 30 seconds, with cocoa on it, and then the housewarming takes it down", () => {
  ticking(2027, 1, 6);
  localStorage.setItem("camp-snowpack", JSON.stringify({ h: Array(400).fill(30), build: IGLOO_ROWS }));
  render(<Ground pack={WINTER} visitors />);
  const playing = () => document.querySelector(".scene-play")?.getAttribute("data-activity") ?? null;
  const seen: (string | null)[] = [];
  for (let s = 0; s < STAND.maxMs / 1000 + 2; s++) { pass(1_000); seen.push(playing()); }
  const endAt = seen.indexOf("housewarming");
  expect(seen.slice(0, 5).every((p) => p === null)).toBe(true); // the cheer
  expect(seen).toContain("cocoa");
  expect(endAt).toBeGreaterThanOrEqual(STAND.minMs / 1000 - 1);
  expect(endAt).toBeLessThanOrEqual(STAND.maxMs / 1000 + 1);
  expect(seen.filter((p) => p && p !== "cocoa" && p !== "housewarming")).toEqual([]); // nothing else while it stands
});

test("after the housewarming they play in the open snow, and build the igloo again 5 to 10 minutes after they last started it", () => {
  ticking(2027, 1, 6);
  // An igloo they've just finished, started a little while ago (kept with the drift, so a reload doesn't bring the next one early).
  const begun = Date.now() - BUILD_MS;
  localStorage.setItem("camp-snowpack", JSON.stringify({ h: Array(400).fill(30), build: IGLOO_ROWS, begun }));
  render(<Ground pack={WINTER} visitors />);
  const playing = () => document.querySelector(".scene-play")?.getAttribute("data-activity") ?? null;
  const building = () => (igloo()?.getAttribute("data-built") ?? "0") !== "0" && !playing();
  let downAt = -1, played = 0, was: string | null = null, rebuiltAt = -1;
  for (let s = 0; s < 800 && rebuiltAt < 0; s++) {
    pass(1_000);
    const now = playing();
    if (downAt < 0 && was === "housewarming" && now !== "housewarming") downAt = s;
    if (downAt >= 0 && now && now !== was) played++;
    if (downAt >= 0 && building()) rebuiltAt = Date.now();
    was = now;
  }
  const wait = buildWait(BUILD.everyMs, begun);
  const longest = Math.max(...WINTER.activities.map((a) => a.ms));
  expect(wait).toBeGreaterThanOrEqual(300_000);
  expect(wait).toBeLessThanOrEqual(600_000);
  expect(downAt).toBeGreaterThan(0);
  expect(rebuiltAt).toBeGreaterThan(0);
  expect(rebuiltAt - begun).toBeGreaterThanOrEqual(wait);
  expect(rebuiltAt - begun).toBeLessThan(wait + longest + 5_000); // once it's due, only what's under way holds it up
  expect(played).toBeGreaterThanOrEqual(1);
  pass(6_000); // (saved)
  expect(JSON.parse(localStorage.getItem("camp-snowpack")!).begun).toBeGreaterThanOrEqual(begun + wait);
}, 30_000); // (a long stretch of fake time: it takes a while under load)

test("a build on a clock (everyMs a pair) comes round on that alone, nothing else played first", () => {
  ticking(2027, 1, 6);
  const every = [300_000, 600_000] as const;
  const clocked: Pack = { ...WINTER, build: { ...WINTER.build!, everyMs: every }, activities: WINTER.activities.filter((a) => a.ending) };
  const begun = Date.now() - BUILD_MS;
  localStorage.setItem("camp-snowpack", JSON.stringify({ h: Array(400).fill(30), build: IGLOO_ROWS, begun }));
  render(<Ground pack={clocked} visitors />);
  const playing = () => document.querySelector(".scene-play")?.getAttribute("data-activity") ?? null;
  let downAt = -1, others = 0, was: string | null = null, rebuiltAt = -1;
  for (let s = 0; s < 700 && rebuiltAt < 0; s++) {
    pass(1_000);
    const now = playing();
    if (downAt < 0 && was && !now) downAt = s;
    if (downAt >= 0 && now) others++;
    if (downAt >= 0 && (igloo()?.getAttribute("data-built") ?? "0") !== "0" && !now) rebuiltAt = Date.now();
    was = now;
  }
  const wait = buildWait(every, begun);
  expect(downAt).toBeGreaterThan(0);
  expect(others).toBe(0);
  expect(rebuiltAt - begun).toBeGreaterThanOrEqual(wait);
  expect(rebuiltAt - begun).toBeLessThan(wait + 60_000);
}, 30_000);

test("a drift kept more than a few days ago is gone when the page comes back; one kept with no day is read as it was", () => {
  ticking(2026, 12, 10);
  localStorage.setItem("camp-snowpack", JSON.stringify({ h: Array(400).fill(30), build: IGLOO_ROWS, day: "2026-12-06" }));
  render(<Ground pack={WINTER} />);
  expect(pixels()).toBeLessThan(400 * 5);
  expect(igloo()).toBeNull();
  cleanup();
  localStorage.setItem("camp-snowpack", JSON.stringify({ h: Array(400).fill(30), day: "2026-12-07" }));
  render(<Ground pack={WINTER} />);
  const kept = pixels();
  expect(kept).toBeGreaterThan(400 * 5);
  cleanup();
  deep();
  render(<Ground pack={WINTER} />);
  expect(pixels()).toBe(kept);
  cleanup();
  // What's kept now says which day it is.
  localStorage.clear();
  render(<Ground pack={WINTER} busy={3} />);
  pass(6_000);
  expect(JSON.parse(localStorage.getItem("camp-snowpack")!)).toMatchObject({ day: "2026-12-10" });
});

test("in a hidden tab nothing lands and nothing's drawn; what fell meanwhile lands when it's looked at again", () => {
  ticking(2026, 12, 10);
  render(<Ground pack={WINTER} busy={3} />);
  const before = pixels(), redraws = vi.spyOn(Math, "random");
  const hidden = vi.spyOn(document, "hidden", "get").mockReturnValue(true);
  pass(120_000);
  expect(pixels()).toBe(before);
  expect(redraws).not.toHaveBeenCalled(); // (no snow was rolled for, so none was drawn)
  hidden.mockRestore();
  pass(400);
  expect(pixels()).toBeGreaterThan(before);
});

test("an activity ends when the window changes size, as it was laid out for the old one", () => {
  ticking(2027, 1, 6);
  localStorage.setItem("camp-snowpack", JSON.stringify({ h: Array(400).fill(30), build: IGLOO_ROWS }));
  render(<Ground pack={WINTER} visitors />);
  act(() => { window.dispatchEvent(new CustomEvent(PLAY_NOW, { detail: "fight" })); });
  expect(document.querySelector(".scene-play")?.getAttribute("data-activity")).toBe("fight");
  const width = window.innerWidth;
  try {
    Object.defineProperty(window, "innerWidth", { value: width - 120, configurable: true });
    act(() => { window.dispatchEvent(new Event("resize")); });
    pass(50);
    expect(document.querySelector(".scene-play")).toBeNull();
  } finally { Object.defineProperty(window, "innerWidth", { value: width, configurable: true }); }
});

test("another pack is another scene, drawn afresh", () => {
  ticking(2026, 12, 10);
  deep();
  const { rerender } = render(<Ground pack={WINTER} />);
  expect(pixels()).toBeGreaterThan(400 * 5);
  const bare: Pack = { ...WINTER, id: "bare", kept: "camp-bare", cap: false, build: undefined, forts: undefined, activities: [] };
  rerender(<Ground pack={bare} />);
  expect(drift().dataset.scene).toBe("bare");
  expect(pixels()).toBeLessThan(400 * 5);
});
