// A decoration's visitors on the page: one turns up a while after the page opens, goes through
// its five stages and is gone; none comes to a hidden tab or a game of Barnstorm; one can be
// asked for; and it keeps off what was done and said a little while back.
import { act, cleanup, render } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { DWARVES } from "./dwarves.ts";
import { ELVES } from "./elves.ts";
import { SPOOKS } from "./spooks.ts";
import { DIG, EVERY_MS, FIRST_MS, RETRY_MS, Visitors, type Ask, type Dig } from "./Visitors.tsx";
import { STAGES, VISIT_PACES, lasts, planVisit, type Cast } from "./visit.ts";

const seeded = (seed: number) => { let n = (seed * 2654435761) % 2147483647 || 1; return () => (n = (n * 48271) % 2147483647) / 2147483647; };
let hidden = false;
const scene = () => document.querySelector<HTMLElement>(".visitors");
const at = () => scene()?.dataset.stage ?? null;
const pass = (ms: number) => act(() => { vi.advanceTimersByTime(ms); });
const ask = (cast: Cast, job?: string) => act(() => { window.dispatchEvent(new CustomEvent(cast.event, { detail: job })); });

beforeEach(() => {
  vi.useFakeTimers();
  hidden = false;
  vi.stubGlobal("innerWidth", 1280);
  Object.defineProperty(document, "hidden", { configurable: true, get: () => hidden });
});
afterEach(() => { cleanup(); vi.useRealTimers(); vi.unstubAllGlobals(); document.body.innerHTML = ""; });

test("one comes a little after the page opens, goes through its five stages, and the next is a while off", () => {
  render(<Visitors cast={ELVES} rand={() => 0} />);
  pass(FIRST_MS[0] - 1);
  expect(scene()).toBeNull();
  pass(1);
  const v = planVisit(ELVES, 1280, () => 0);
  expect([scene()!.getAttribute("aria-hidden"), scene()!.dataset.cast, scene()!.dataset.job, scene()!.dataset.side]).toEqual(["true", "elves", v.job.name, "left"]);
  for (const stage of STAGES) {
    expect(at()).toBe(stage);
    const figure = document.querySelector<HTMLElement>(".visitor")!;
    expect(figure.style.getPropertyValue("--lasts")).toBe(`${lasts(v, stage)}ms`);
    // It says something on arriving and on finishing, and at no other time.
    const said = document.querySelector(".visitor-bubble")?.textContent ?? "";
    expect(said).toBe(stage === "hello" ? v.hello : stage === "done" ? v.done : "");
    // What the job makes is on the floor from when the work starts.
    expect(!!document.querySelector(".visitor-set .vp")).toBe(!!v.job.parts && (stage === "work" || stage === "done" || stage === "out"));
    pass(lasts(v, stage) - 1);
    expect(at()).toBe(stage);
    pass(1);
  }
  expect(scene()).toBeNull();
  pass(EVERY_MS[0] - 1);
  expect(scene()).toBeNull();
  pass(1);
  expect(at()).toBe("in");
});

test("it comes in from either side, faces the way it walks, and its bubble opens towards the middle", () => {
  for (const [roll, side, coming, going] of [[0.2, "left", false, true], [0.8, "right", true, false]] as const) {
    // (The first roll is how long till the first visit, the next the job, and the third the side.)
    let n = 0;
    const { unmount } = render(<Visitors cast={DWARVES} rand={() => (n++ === 2 ? roll : 0.3)} />);
    ask(DWARVES, "toast");
    expect([scene()!.dataset.side, document.querySelector(".visitor-body")!.classList.contains("flip"), document.querySelector(".visitor")!.classList.contains("walking")]).toEqual([side, coming, true]);
    pass(lasts(planVisit(DWARVES, 1280, (() => { let m = 0; return () => (m++ === 1 ? roll : 0.3); })(), new Set(), DWARVES.jobs.find((job) => job.name === "toast")), "in"));
    expect(at()).toBe("hello");
    expect(document.querySelector(".visitor-bubble")!.classList.contains(side)).toBe(true);
    expect(document.querySelector(".visitor")!.classList.contains("walking")).toBe(false);
    pass(2400 + 3600 + 2000);
    expect(at()).toBe("out");
    expect(document.querySelector(".visitor-body")!.classList.contains("flip")).toBe(going);
    expect(document.querySelector(".visitor-set")!.classList.contains("going")).toBe(true);
    unmount();
  }
});

test("none comes to a hidden tab or into a game of Barnstorm: it tries again a little later", () => {
  render(<Visitors cast={ELVES} rand={() => 0} />);
  hidden = true;
  pass(FIRST_MS[0]);
  expect(scene()).toBeNull();
  hidden = false;
  document.body.insertAdjacentHTML("beforeend", '<div class="barnstorm"></div>');
  pass(RETRY_MS[0]);
  expect(scene()).toBeNull();
  document.querySelector(".barnstorm")!.classList.add("paused"); // a paused game is nobody's dogfight
  pass(RETRY_MS[0]);
  expect(at()).toBe("in");
});

test("asked for by its window event, one comes at once: to do the job named, or whichever is next", () => {
  render(<Visitors cast={DWARVES} rand={seeded(3)} />);
  hidden = true; // even to a hidden tab: somebody asked
  ask(DWARVES, "rocket");
  expect([at(), scene()!.dataset.cast, scene()!.dataset.job]).toEqual(["in", "dwarves", "rocket"]);
  // One at a time: a second ask while it's here changes nothing.
  ask(DWARVES, "toast");
  expect(scene()!.dataset.job).toBe("rocket");
  pass(60_000);
  expect(scene()).toBeNull();
  ask(DWARVES, "no such job");
  expect(DWARVES.jobs.map((job) => job.name)).toContain(scene()!.dataset.job);
  expect(scene()!.dataset.job).not.toBe("rocket"); // it did that one a moment ago
  // The other cast's event is not this one's.
  pass(60_000);
  ask(ELVES, "tree");
  expect(scene()).toBeNull();
});

test("every job of every cast turns up, done by one who does it, with its things on the floor or in its hands while it works", () => {
  for (const cast of [ELVES, SPOOKS, DWARVES]) {
    for (const job of cast.jobs) {
      const { unmount } = render(<Visitors cast={cast} rand={seeded(11)} />);
      ask(cast, job.name);
      // (The page's first roll went on how long till the first visit.)
      const rolls = seeded(11); rolls();
      const v = planVisit(cast, 1280, rolls, new Set(), job);
      pass(lasts(v, "in") + lasts(v, "hello"));
      expect([job.name, at()]).toEqual([job.name, "work"]);
      const figure = document.querySelector(".visitor")!;
      expect([job.name, document.querySelectorAll(".visitor-set > .vp").length]).toEqual([job.name, job.parts?.(v).length ?? 0]);
      const held = (job.held?.(v) ?? []).filter((thing) => !thing.on || thing.on.includes("work"));
      expect([job.name, document.querySelectorAll(".visitor-sprite > .vp").length]).toEqual([job.name, held.length]);
      expect([job.name, figure.classList.contains(`pose-${job.pose}`)]).toEqual([job.name, !!job.pose]);
      expect([job.name, figure.classList.contains("pops"), figure.classList.contains("walking")]).toEqual([job.name, !!job.pops, !!job.travel]);
      expect(scene()!.style.getPropertyValue("--work")).toBe(`${lasts(v, "work")}ms`);
      expect(document.querySelectorAll(".visitor-sprite > .v-glit").length).toBe(v.look.glitter ? 2 : 0);
      // Which of the cast's figures came: one that does this job, hovering if it has no feet.
      const body = document.querySelector<HTMLElement>(".visitor-body")!;
      expect([job.name, body.dataset.look, body.classList.contains("floats")]).toEqual([job.name, v.look.name, !!v.look.floats]);
      if (job.by) expect(job.by).toContain(v.look.name);
      unmount();
    }
  }
});

test("left to itself it doesn't do a job again, or say a line again, for a good while", () => {
  for (const cast of [ELVES, SPOOKS, DWARVES]) {
    const { unmount } = render(<Visitors cast={cast} rand={seeded(5)} />);
    const jobs: string[] = [], said: string[] = [];
    let here = false;
    for (let t = 0; t < 40 * (EVERY_MS[1] + 30_000) && said.length < 80; t += 200) {
      pass(200);
      if (scene() && !here) jobs.push(scene()!.dataset.job!); // one has just come
      here = !!scene();
      const line = document.querySelector(".visitor-bubble")?.textContent;
      if (line && said[said.length - 1] !== line) said.push(line);
    }
    expect(jobs).toHaveLength(40);
    expect(said).toHaveLength(80);
    const keeps = Math.ceil(cast.jobs.length / 3);
    jobs.forEach((job, i) => expect([i, jobs.slice(Math.max(0, i - keeps), i).includes(job)]).toEqual([i, false]));
    said.forEach((line, i) => expect([i, said.slice(Math.max(0, i - 24), i).includes(line)]).toEqual([i, false]));
    expect(new Set(jobs).size).toBeGreaterThan(cast.jobs.length / 2);
    unmount();
  }
}, 20_000); // hours of visits for three casts: past vitest's five seconds on a slow runner (Windows CI)

test("taken off the page mid-visit, it goes at once and nothing is left waiting", () => {
  const { unmount } = render(<Visitors cast={ELVES} rand={() => 0} />);
  ask(ELVES, "snowman");
  expect(at()).toBe("in");
  unmount();
  expect(scene()).toBeNull();
  expect(vi.getTimerCount()).toBe(0);
  ask(ELVES, "snowman");
  expect(scene()).toBeNull();
});

test("set to never, none comes, not even when asked for", () => {
  render(<Visitors cast={ELVES} rand={() => 0} pace={0} />);
  pass(VISIT_PACES[VISIT_PACES.length - 1]!.first[1] + EVERY_MS[1] * 3);
  ask(ELVES, "tree");
  expect(scene()).toBeNull();
});

test("the pace sets when they come: all the time is sooner than rarely", () => {
  for (const pace of [1, 4]) {
    const { unmount } = render(<Visitors cast={ELVES} rand={() => 0} pace={pace} />);
    pass(VISIT_PACES[pace]!.first[0] - 1);
    expect(scene()).toBeNull();
    pass(1);
    expect(at()).toBe("in");
    unmount();
  }
});

test("with room for more than one, several are about at once, each away from the others, and asking fills a place that's free", () => {
  render(<Visitors cast={DWARVES} rand={seeded(5)} many={3} />);
  pass(FIRST_MS[1]);
  const here = () => [...document.querySelectorAll<HTMLElement>(".visitors")];
  expect(here()).toHaveLength(3);
  // Each visit has its own scene, and none stands right on top of another.
  const spots = here().map((el) => [Number(el.style.getPropertyValue("--rise")), el.querySelector<HTMLElement>(".visitor")!.style.getPropertyValue("--to")]);
  expect(new Set(spots.map((s) => s.join(" "))).size).toBe(3);
  // Full: asking brings nobody more.
  ask(DWARVES, "toast");
  expect(here()).toHaveLength(3);
});

test("with room for two, asking brings the second while the first is still about", () => {
  render(<Visitors cast={DWARVES} rand={seeded(9)} many={2} />);
  ask(DWARVES, "rocket");
  ask(DWARVES, "toast");
  expect([...document.querySelectorAll<HTMLElement>(".visitors")].map((el) => el.dataset.job)).toEqual(["rocket", "toast"]);
  ask(DWARVES, "sweep");
  expect(document.querySelectorAll(".visitors")).toHaveLength(2);
});

test("asked to shovel a stretch, an elf works it from there back to its edge, and says where it's digging", () => {
  render(<Visitors cast={ELVES} rand={seeded(3)} pace={0} called />);
  const digs: Dig[] = [];
  const heard = (ev: Event) => digs.push((ev as CustomEvent<Dig>).detail);
  window.addEventListener(DIG, heard);
  act(() => { window.dispatchEvent(new CustomEvent<Ask>(ELVES.event, { detail: { job: "shovel", x: 640, to: 10 } })); });
  expect(scene()!.dataset.job).toBe("shovel");
  expect(scene()!.dataset.side).toBe("left"); // in from the edge it works back towards
  expect(digs).toEqual([]);
  pass(30_000); // in, and hello: now at work
  window.removeEventListener(DIG, heard);
  expect(digs).toHaveLength(1);
  expect(digs[0]).toMatchObject({ job: "shovel", x: 640, to: 10 });
  expect(digs[0].ms).toBeGreaterThan(0);
});

test("a job up the window says nothing about digging", () => {
  render(<Visitors cast={ELVES} rand={seeded(3)} pace={0} called />);
  const digs: unknown[] = [];
  const heard = (ev: Event) => digs.push(ev);
  window.addEventListener(DIG, heard);
  ask(ELVES, "tree");
  pass(30_000);
  window.removeEventListener(DIG, heard);
  expect(digs).toEqual([]);
});
