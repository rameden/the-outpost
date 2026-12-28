// A decoration's visitors on the page: one turns up a while after the page opens, goes through
// its five stages and is gone; none comes to a hidden tab or a game of Barnstorm; one can be
// asked for; and it keeps off what was done and said a little while back.
import { act, cleanup, render } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { BUNNIES } from "./bunnies.ts";
import { DWARVES } from "./dwarves.ts";
import { ELVES } from "./elves.ts";
import { SPOOKS } from "./spooks.ts";
import { DIG, EVERY_MS, FIRST_MS, RETRY_MS, Visitors, type Ask, type Dig } from "./Visitors.tsx";
import { keepOff, placeVisit, turnBack } from "./reroute.ts";
import { STAGES, VISIT_PACES, lasts, planVisit, type Cast, type Visit } from "./visit.ts";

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
      expect([job.name, document.querySelectorAll(".visitor-jump > .vp").length]).toEqual([job.name, held.length]);
      expect([job.name, figure.classList.contains(`pose-${job.pose}`)]).toEqual([job.name, !!job.pose]);
      expect([job.name, figure.classList.contains("pops"), figure.classList.contains("walking")]).toEqual([job.name, !!job.pops, !!job.travel]);
      expect(scene()!.style.getPropertyValue("--work")).toBe(`${lasts(v, "work")}ms`);
      expect(document.querySelectorAll(".visitor-jump > .v-glit").length).toBe(v.look.glitter ? 2 : 0);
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
}, 20_000); // hours of visits for three casts: past vitest's five seconds on a slow runner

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
  pass(lasts(placeVisit(planVisit(ELVES, 1280, () => 0), 640, 10), "in")); // in, and straight to work
  expect(at()).toBe("work");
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

const click = () => act(() => { document.querySelector<HTMLElement>(".visitor-body")!.click(); });
const walk = () => { const { style } = document.querySelector<HTMLElement>(".visitor")!; return [style.getPropertyValue("--from"), style.getPropertyValue("--to")]; };
const until = (stage: string) => { for (let t = 0; t < 60_000 && at() !== stage; t += 100) pass(100); expect(at()).toBe(stage); };

test("clicked at its work it jumps and says something, and what it was doing goes on under that", () => {
  render(<Visitors cast={ELVES} rand={seeded(4)} pace={0} called />);
  ask(ELVES, "star");
  until("work");
  const sprite = document.querySelector(".visitor-sprite")!, jump = document.querySelector(".visitor-jump")!;
  click();
  expect(document.querySelector(".visitor-bubble.poked")).not.toBeNull();
  expect([...jump.classList]).toEqual(["visitor-jump", "poked"]);
  click();
  // The same figure on the page, not a new one that starts its climb over; its jump starts again.
  expect(document.querySelector(".visitor-sprite")).toBe(sprite);
  expect([...jump.classList]).toEqual(["visitor-jump", "poked-again"]);
  expect(at()).toBe("work");
  click();
  expect(at()).toBe("out");
});

test("sent off before its work starts, it turns back from where it stopped and leaves nothing it never made", () => {
  for (const [cast, job] of [[ELVES, "sled"], [ELVES, "tree"], [BUNNIES, "pick"]] as const) {
    const { unmount } = render(<Visitors cast={cast} rand={seeded(4)} pace={0} called />);
    ask(cast, job);
    until("hello");
    const [stood] = walk();
    click(); click(); click();
    expect([job, at(), walk()[0]]).toEqual([job, "out", stood]);
    expect([job, document.querySelectorAll(".visitor-set .vp, .held-bouquet").length]).toEqual([job, 0]);
    unmount();
  }
  const v = planVisit(ELVES, 1280, seeded(4), new Set(), ELVES.jobs.find((one) => one.name === "sled"));
  expect(lasts(turnBack(v), "out")).toBe(Math.max(1600, Math.round((Math.abs(v.x - v.start) / 95) * 1000)));
});

test("a click counts for nothing while it's working on the move", () => {
  render(<Visitors cast={ELVES} rand={seeded(4)} pace={0} called />);
  ask(ELVES, "sled");
  until("work");
  click(); click(); click();
  expect([at(), document.querySelector(".visitor-bubble")]).toEqual(["work", null]);
  until("done");
  click(); // the first that counts
  expect(at()).toBe("done");
});

test("one walking the bottom edge stops clear of the Composer when there's room, and stays put when there's none", () => {
  const over = (v: Visit, [left, right]: readonly [number, number]) => Math.max(v.x, v.to) + 14 > left && Math.min(v.x, v.to) - 14 < right;
  const box = [320, 960] as const;
  let moved = 0;
  for (let seed = 1; seed < 200; seed++) for (const name of ["shovel", "snowbank", "tree"]) {
    const v = planVisit(ELVES, 1280, seeded(seed), new Set(), ELVES.jobs.find((one) => one.name === name));
    const off = keepOff(v, [box], seeded(seed + 1));
    if (v.rise > 0 || !over(v, box)) { expect(off).toBe(v); continue; }
    moved++;
    expect([name, over(off, box)]).toEqual([name, false]);
    // Still in the window, and in from the edge it leaves by.
    expect([off.x > 0 && off.x < 1280, off.to > 0 && off.to < 1280, off.start]).toEqual([true, true, off.side < 0 ? -40 : 1320]);
    expect(keepOff(v, [[0, 1280]], () => 0)).toBe(v);
  }
  expect(moved).toBeGreaterThan(50);
});

test("the Composer on the page is what it keeps off, unless it's sent to a stretch there", () => {
  const box = document.createElement("div");
  box.className = "pc-composer";
  box.getBoundingClientRect = () => ({ left: 320, right: 960, width: 640, height: 120 }) as DOMRect;
  document.body.append(box);
  for (let seed = 1; seed < 30; seed++) {
    const { unmount } = render(<Visitors cast={ELVES} rand={seeded(seed)} pace={0} called />);
    ask(ELVES, "snowbank");
    const to = parseFloat(walk()[1]);
    expect(to + 14 <= 320 || to - 14 >= 960).toBe(true);
    unmount();
  }
  render(<Visitors cast={ELVES} rand={seeded(3)} pace={0} called />);
  act(() => { window.dispatchEvent(new CustomEvent<Ask>(ELVES.event, { detail: { job: "shovel", x: 640, to: 10 } })); });
  expect(walk()[1]).toBe("640px");
});

test("two stretches asked for at once are both worked, however few may be about, and each only once", () => {
  render(<Visitors cast={ELVES} rand={seeded(3)} many={1} />);
  const about = () => [...document.querySelectorAll<HTMLElement>(".visitors")].map((el) => el.dataset.job);
  const send = (to: number) => act(() => { window.dispatchEvent(new CustomEvent<Ask>(ELVES.event, { detail: { job: "shovel", x: 640, to } })); });
  ask(ELVES, "tree");
  send(10); send(1270);
  expect(about()).toEqual(["tree", "shovel", "shovel"]);
  // Asked again while they're on their way: they're the answer.
  pass(3_000);
  send(10); send(1270);
  expect(about()).toEqual(["tree", "shovel", "shovel"]);
  // Nobody new comes on the strength of it: the places they took go with them.
  ask(ELVES, "tree");
  expect(about()).toHaveLength(3);
  let most = 0;
  pass(60_000);
  for (let t = 0; t < 600_000; t += 1_000) { pass(1_000); most = Math.max(most, about().length); }
  expect(most).toBe(1);
});
