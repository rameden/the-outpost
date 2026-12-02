// A decoration's visitors on the page: one turns up a while after the page opens, goes through
// its five stages and is gone; none comes to a hidden tab or a game of Barnstorm; one can be
// asked for; and it keeps off what was done and said a little while back.
import { act, cleanup, render } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { DWARVES } from "./dwarves.ts";
import { ELVES } from "./elves.ts";
import { EVERY_MS, FIRST_MS, RETRY_MS, Visitors } from "./Visitors.tsx";
import { STAGES, lasts, planVisit, type Cast } from "./visit.ts";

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

test("every job of both casts turns up, with its things on the floor or in its hands while it works", () => {
  for (const cast of [ELVES, DWARVES]) {
    for (const job of cast.jobs) {
      const { unmount } = render(<Visitors cast={cast} rand={seeded(11)} />);
      ask(cast, job.name);
      const v = planVisit(cast, 1280, seeded(11), new Set(), job);
      pass(lasts(v, "in") + lasts(v, "hello"));
      expect([job.name, at()]).toEqual([job.name, "work"]);
      const figure = document.querySelector(".visitor")!;
      expect([job.name, document.querySelectorAll(".visitor-set > .vp").length]).toEqual([job.name, job.parts?.(v).length ?? 0]);
      const held = (job.held?.(v) ?? []).filter((thing) => !thing.on || thing.on.includes("work"));
      expect([job.name, document.querySelectorAll(".visitor-sprite > .vp").length]).toEqual([job.name, held.length]);
      expect([job.name, figure.classList.contains(`pose-${job.pose}`)]).toEqual([job.name, !!job.pose]);
      expect([job.name, figure.classList.contains("pops"), figure.classList.contains("walking")]).toEqual([job.name, !!job.pops, !!job.travel]);
      expect(scene()!.style.getPropertyValue("--work")).toBe(`${lasts(v, "work")}ms`);
      expect(document.querySelectorAll(".visitor-sprite > .v-glit").length).toBe(cast.glitter ? 2 : 0);
      unmount();
    }
  }
});

test("left to itself it doesn't do a job again, or say a line again, for a good while", () => {
  for (const cast of [ELVES, DWARVES]) {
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
});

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
