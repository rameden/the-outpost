// Decorations on the page: nothing when off, nothing that moves for anyone who asked for less
// motion, and when it does run, one canvas that takes no clicks, few shapes, and a rest while the
// tab is hidden.
import { act, cleanup, render } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { MOMENT, RUN_DONE } from "../services/bus.service.ts";
import { CHASE, Decor, hangOf, MAX_PARTICLES, MIDNIGHT_WAVES_MS, startFall, twinkleTiming, workingLine } from "./Decor.tsx";
import { MIDNIGHT } from "../visitors/midnight.ts";
import { DWARVES } from "../visitors/dwarves.ts";
import { ELVES } from "../visitors/elves.ts";
import { SPOOKS } from "../visitors/spooks.ts";
import { CRITTERS } from "../visitors/critters.ts";
import { BUNNIES } from "../visitors/bunnies.ts";
import { decorAmbient, decorBank, decorPiles, garland, visitorPace, visitorsAtOnce } from "../stores/prefs.store.ts";
import { GARLANDS } from "../utils/garlands.ts";
import { LOOKS, scatter } from "./Garlands.tsx";
import { loadPack } from "../scenes/packs.ts";
import { TopBar } from "../parts/parts.tsx";

// A canvas that counts what's drawn on it (jsdom has none of its own).
const drawn = { arc: 0, fill: 0, fillRect: 0 };
const ctx = {
  setTransform() {}, clearRect() {}, beginPath() {}, closePath() {}, moveTo() {}, lineTo() {}, save() {}, restore() {}, translate() {}, rotate() {},
  arc() { drawn.arc++; }, fill() { drawn.fill++; }, fillRect() { drawn.fillRect++; },
  globalAlpha: 1, fillStyle: "",
};
let frames: FrameRequestCallback[] = [];
let raf: ReturnType<typeof vi.fn>;
let cancel: ReturnType<typeof vi.fn>;
let hidden = false;
const motion = (reduce: boolean) => vi.stubGlobal("matchMedia", (q: string) => ({ matches: reduce && q.includes("reduce") }));
// Run the frame that's waiting, as if `ms` had passed since the page opened.
const frame = (ms: number) => { const next = frames; frames = []; next.forEach((f) => f(ms)); };

beforeEach(() => {
  drawn.arc = drawn.fill = drawn.fillRect = 0;
  frames = []; hidden = false;
  raf = vi.fn((f: FrameRequestCallback) => { frames.push(f); return frames.length; });
  cancel = vi.fn(() => { frames = []; });
  vi.stubGlobal("requestAnimationFrame", raf);
  vi.stubGlobal("cancelAnimationFrame", cancel);
  vi.spyOn(performance, "now").mockReturnValue(0);
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(ctx as unknown as CanvasRenderingContext2D);
  Object.defineProperty(document, "hidden", { configurable: true, get: () => hidden });
  document.body.innerHTML = '<header class="pc-top"><button>Mae</button></header>';
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.restoreAllMocks(); document.body.innerHTML = ""; });

test("off, or a decoration nobody knows: nothing is on the page and nothing runs", () => {
  motion(false);
  const off = render(<Decor season={null} />);
  const unknown = render(<Decor season="easter" />);
  expect(off.container.innerHTML + unknown.container.innerHTML).toBe("");
  expect(document.querySelector("canvas, .decor-lights")).toBeNull();
  expect(raf).not.toHaveBeenCalled();
});

test("with less motion asked for, nothing falls and no animation starts; the lights hang still", () => {
  motion(true);
  render(<Decor season="winter" />);
  expect(document.querySelector("canvas")).toBeNull();
  expect(raf).not.toHaveBeenCalled();
  expect(HTMLCanvasElement.prototype.getContext).not.toHaveBeenCalled();
  expect(document.querySelector("header.pc-top > .decor-lights")).not.toBeNull(); // (their twinkle is CSS, off under the same setting)
});

// (Every other test here hangs things from a bar it wrote itself. This one is the bar the page really has.)
test("the lights hang from the top bar the page draws", () => {
  motion(true);
  document.body.innerHTML = "";
  render(<><TopBar place="Mae" /><Decor season="winter" /></>);
  expect(document.querySelector("header > .decor-lights")).not.toBeNull();
});

test("while something hangs the page knows how far down it reaches, and forgets when it's taken down", () => {
  motion(true);
  const drop = () => document.documentElement.style.getPropertyValue("--rail-drop");
  const r = render(<Decor season="winter" />);
  expect(drop()).toBe("17px"); // Winter's lights, with their glow
  act(() => garland.set("winter", "icicles"));
  expect(drop()).toBe(`${LOOKS.icicles.height}px`);
  r.rerender(<Decor season="arcade" />);
  expect(drop()).toBe("14px"); // the marquee
  r.rerender(<Decor season={null} />);
  expect(drop()).toBe("");
  garland.set("winter", "lights"); // (as the other tests expect to find it)
  expect([hangOf("halloween", "lights"), hangOf("newyear", "disco"), hangOf(null, null)]).toEqual([12, LOOKS.disco.height, 0]);
});

test("a page that can't say whether motion is wanted counts as less motion", () => {
  render(<Decor season="halloween" />); // no matchMedia here at all
  expect(document.querySelector("canvas")).toBeNull();
  expect(raf).not.toHaveBeenCalled();
});

test("Winter: one canvas over the window that screen readers and clicks skip, and lights hung from the top bar", () => {
  motion(false);
  const { unmount } = render(<Decor season="winter" />);
  const all = document.querySelectorAll("canvas");
  expect(all).toHaveLength(1);
  expect([all[0].className, all[0].getAttribute("aria-hidden"), all[0].dataset.effect]).toEqual(["decor-fall", "true", "snow"]);
  expect(raf).toHaveBeenCalledTimes(1);
  // The lights are inside the top bar, hidden from screen readers, in the crew's six colours.
  const lights = document.querySelector("header.pc-top > .decor-lights")!;
  expect(lights.getAttribute("aria-hidden")).toBe("true");
  expect(lights.querySelectorAll(".decor-wire")).toHaveLength(1);
  expect(new Set(Array.from(lights.querySelectorAll(".decor-bulb")).map((b) => b.getAttribute("class"))).size).toBe(6);
  expect(document.querySelector("header.pc-top button")?.textContent).toBe("Mae"); // the bar's own things are untouched
  // Turned off: it stops and leaves nothing behind.
  unmount();
  expect(cancel).toHaveBeenCalled();
  expect(document.querySelector("canvas, .decor-lights")).toBeNull();
});

test("snow is plain circles, never more than the cap, drawn at most about thirty times a second", () => {
  motion(false);
  vi.stubGlobal("innerWidth", 6000); // a very wide window, with the whole crew busy, still gets no more than the cap
  const stop = startFall(document.createElement("canvas"), "snow", () => 10);
  frame(10); // too soon after the start: nothing is drawn
  expect(drawn.arc).toBe(0);
  frame(40);
  expect(drawn.arc).toBe(MAX_PARTICLES);
  frame(50); // a 100 Hz screen's next frame: skipped
  expect(drawn.arc).toBe(MAX_PARTICLES);
  frame(80);
  expect(drawn.arc).toBe(MAX_PARTICLES * 2);
  expect(MAX_PARTICLES).toBeLessThanOrEqual(60);
  stop();
  frame(120);
  expect(drawn.arc).toBe(MAX_PARTICLES * 2);
  expect(frames).toHaveLength(0);
});

test("it rests while the tab is hidden and picks up again when you come back", () => {
  motion(false);
  hidden = true;
  const stop = startFall(document.createElement("canvas"), "bats");
  expect(raf).not.toHaveBeenCalled();
  hidden = false;
  document.dispatchEvent(new Event("visibilitychange"));
  expect(raf).toHaveBeenCalledTimes(1);
  frame(40);
  expect(drawn.fill).toBeGreaterThan(0); // a few flat bats
  expect(drawn.fill).toBeLessThanOrEqual(8);
  hidden = true;
  document.dispatchEvent(new Event("visibilitychange"));
  expect(cancel).toHaveBeenCalled();
  expect(frames).toHaveLength(0);
  stop();
});

test("snow comes down heavier while several of the crew are busy, and settles back once they're idle", () => {
  motion(false);
  vi.stubGlobal("innerWidth", 6000);
  let busy = 0;
  const stop = startFall(document.createElement("canvas"), "snow", () => busy);
  const count = (t: number) => { drawn.arc = 0; frame(t); return drawn.arc; };
  let t = 40;
  const resting = count(t);
  expect(resting).toBeLessThan(MAX_PARTICLES);
  busy = 4;
  for (; t < 30_000; t += 40) frame(t);
  expect(count(t += 40)).toBe(MAX_PARTICLES);
  busy = 0;
  expect(count(t += 40)).toBe(MAX_PARTICLES); // it doesn't stop at once
  for (; t < 120_000; t += 40) frame(t);
  expect(count(t += 40)).toBe(resting);
  stop();
});

test("Halloween: a run setting out startles a flock of bats, which fly off and are gone", () => {
  motion(false);
  const stop = startFall(document.createElement("canvas"), "bats");
  frame(40);
  const resting = drawn.fill;
  // A run that finished, or failed, startles nobody.
  act(() => { window.dispatchEvent(new CustomEvent(MOMENT, { detail: "done" })); });
  drawn.fill = 0; frame(80);
  expect(drawn.fill).toBe(resting);
  act(() => { window.dispatchEvent(new CustomEvent(MOMENT, { detail: "start" })); });
  drawn.fill = 0; frame(120);
  expect(drawn.fill).toBeGreaterThan(resting + 8);
  expect(drawn.fill).toBeLessThanOrEqual(MAX_PARTICLES);
  // A second before the first has gone takes its place.
  const flock = drawn.fill;
  act(() => { window.dispatchEvent(new CustomEvent(MOMENT, { detail: "start" })); });
  drawn.fill = 0; frame(160);
  expect(drawn.fill).toBe(flock);
  for (let t = 200; t < 10_000; t += 40) frame(t);
  drawn.fill = 0; frame(10_040);
  expect(drawn.fill).toBe(resting);
  stop();
});

test("New Year's confetti falls from the start, like the snow, and an expedition's end throws a burst that falls away", () => {
  motion(false);
  render(<Decor season="newyear" />);
  expect(raf).toHaveBeenCalledTimes(1); // it's falling already
  frame(40);
  const standing = drawn.fillRect;
  expect(standing).toBeGreaterThanOrEqual(14);
  expect(standing).toBeLessThanOrEqual(MAX_PARTICLES);
  frame(80);
  expect(drawn.fillRect).toBe(standing * 2); // a piece that reaches the bottom is replaced, so there are always as many
  act(() => { window.dispatchEvent(new Event(RUN_DONE)); });
  drawn.fillRect = 0;
  frame(120);
  expect(drawn.fillRect).toBe(standing + MAX_PARTICLES); // the burst, on top
  // A second one before the first has fallen takes its place, so they never pile up.
  act(() => { window.dispatchEvent(new Event(RUN_DONE)); });
  drawn.fillRect = 0;
  frame(160);
  expect(drawn.fillRect).toBe(standing + MAX_PARTICLES);
  // Long enough for the burst to fall past the bottom: what's left is what falls all the time.
  for (let t = 200; t < 60_000; t += 40) frame(t);
  drawn.fillRect = 0;
  frame(60_040);
  expect(drawn.fillRect).toBe(standing);
  expect(frames).toHaveLength(1); // and it goes on falling
});

test("at New Year's midnight the confetti comes down in waves for a few seconds, then falls away", () => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
  vi.setSystemTime(new Date(2026, 11, 1, 12, 0, 0)); // (not New Year's Eve: no dwarves turn up of themselves)
  motion(false);
  render(<Decor season="newyear" />);
  frame(40);
  const standing = drawn.fillRect;
  act(() => { window.dispatchEvent(new Event(MIDNIGHT)); });
  act(() => { vi.advanceTimersByTime(MIDNIGHT_WAVES_MS[MIDNIGHT_WAVES_MS.length - 1]); });
  drawn.fillRect = 0;
  frame(80);
  expect(drawn.fillRect).toBe(standing + MIDNIGHT_WAVES_MS.length * MAX_PARTICLES); // every wave, none taking another's place
  for (let t = 120; t < 60_000; t += 40) frame(t);
  drawn.fillRect = 0;
  frame(60_040);
  expect(drawn.fillRect).toBe(standing);
  vi.useRealTimers();
});

test("Winter has elves, Halloween spooks and New Year dwarves, and none comes for anyone who asked for less motion", () => {
  const asked = (season: string, reduce: boolean) => {
    motion(reduce);
    const { unmount } = render(<Decor season={season} />);
    // (Ask for one now, rather than wait for it.)
    act(() => { for (const cast of [ELVES, SPOOKS, DWARVES]) window.dispatchEvent(new CustomEvent(cast.event, { detail: "present" })); });
    const came = document.querySelector<HTMLElement>(".visitors")?.dataset.cast ?? null;
    unmount();
    expect(document.querySelector(".visitors")).toBeNull();
    return came;
  };
  expect([asked("winter", false), asked("winter", true), asked("halloween", false), asked("halloween", true), asked("newyear", false), asked("newyear", true)]).toEqual(["elves", null, "spooks", null, "dwarves", null]);
});

test("visitors set to never (Settings → Appearance) don't come, and the snow still falls; set back, they come again, as many as are allowed", () => {
  motion(false);
  const call = () => act(() => { window.dispatchEvent(new CustomEvent(ELVES.event, { detail: "present" })); });
  visitorPace.set(0);
  const { unmount } = render(<Decor season="winter" />);
  call();
  expect([document.querySelector(".visitors"), !!document.querySelector("canvas.decor-fall")]).toEqual([null, true]);
  act(() => { visitorPace.set(3); visitorsAtOnce.set(2); });
  call(); call();
  expect(document.querySelectorAll(".visitors")).toHaveLength(2);
  unmount();
  localStorage.removeItem("camp-visitor-pace"); localStorage.removeItem("camp-visitors-at-once");
});

test("ambient (Settings → Appearance) keeps the falling, the lights and the scene's piles, and takes away the visitors, the pumpkins and the midnight show", async () => {
  motion(false);
  const call = () => act(() => { for (const cast of [ELVES, SPOOKS, DWARVES, CRITTERS, BUNNIES]) window.dispatchEvent(new CustomEvent(cast.event, { detail: "present" })); });
  const shown = () => ({
    fall: !!document.querySelector("canvas.decor-fall"), lights: !!document.querySelector(".decor-lights"),
    ground: !!document.querySelector(".scene-ground"), visitors: !!document.querySelector(".visitors"), pumpkins: !!document.querySelector(".decor-pumpkins"),
  });
  await act(async () => { await Promise.all([loadPack("winter"), loadPack("newyear"), loadPack("autumn"), loadPack("spring"), loadPack("halloween")]); }); // (the scenes' packs, loaded the first time they're wanted)
  decorAmbient.set(true);
  // Every one with a scene keeps it: Halloween's sweets too, without its pumpkins. And each keeps what hangs under the top bar.
  for (const season of ["winter", "halloween", "newyear", "autumn", "spring"]) {
    const { unmount } = render(<Decor season={season} finished={["x"]} />);
    call();
    expect([season, shown()]).toEqual([season, { fall: true, lights: true, ground: true, visitors: false, pumpkins: false }]);
    unmount();
  }
  // Back to everything: the visitors come again, and the scene stays.
  const { unmount } = render(<Decor season="winter" />);
  act(() => { decorAmbient.set(false); });
  call();
  expect(shown()).toMatchObject({ fall: true, ground: true, visitors: true });
  unmount();
  localStorage.removeItem("camp-decor-ambient");
});

test("with the piles off (Settings → Appearance) nothing builds up along the bottom, the arcade's stack too; what falls, the lights and the visitors stay", async () => {
  motion(false);
  const call = () => act(() => { window.dispatchEvent(new CustomEvent(ELVES.event, { detail: "present" })); });
  await act(async () => { await Promise.all([loadPack("winter"), loadPack("autumn"), import("../scenes/arcade/Stack.tsx")]); });
  decorPiles.set(false);
  for (const season of ["winter", "autumn"]) {
    const { unmount } = render(<Decor season={season} />);
    expect([season, !!document.querySelector("canvas.decor-fall"), !!document.querySelector(".scene-ground")]).toEqual([season, true, false]);
    unmount();
  }
  const arcade = render(<Decor season="arcade" />);
  expect(document.querySelector("canvas.arcade-stack")).toBeNull();
  arcade.unmount();
  const winter = render(<Decor season="winter" />);
  call();
  expect([!!document.querySelector(".decor-lights"), !!document.querySelector(".visitors")]).toEqual([true, true]);
  // On again: the drift comes back.
  act(() => { decorPiles.set(true); });
  expect(document.querySelector(".scene-ground")).toBeTruthy();
  winter.unmount();
  localStorage.removeItem("camp-decor-piles");
});

test("Winter has a bank of snow for the message box, apart from the piles and for ambient too, until it's turned off (Settings → Appearance); Autumn has one of leaves, and a decoration without one has none", async () => {
  motion(false);
  await act(async () => { await Promise.all([loadPack("winter"), loadPack("autumn"), loadPack("halloween")]); });
  const bank = () => !!document.querySelector("canvas.scene-bank");
  const halloween = render(<Decor season="halloween" />);
  expect(bank()).toBe(false);
  halloween.unmount();
  const autumn = render(<Decor season="autumn" />);
  expect(document.querySelector<HTMLCanvasElement>("canvas.scene-bank")?.dataset.scene).toBe("autumn");
  autumn.unmount();
  const winter = render(<Decor season="winter" />);
  expect(bank()).toBe(true);
  act(() => { decorPiles.set(false); decorAmbient.set(true); });
  expect([bank(), !!document.querySelector(".scene-ground")]).toEqual([true, false]);
  act(() => { decorBank.set(false); });
  expect(bank()).toBe(false);
  act(() => { decorBank.set(true); });
  expect(bank()).toBe(true);
  winter.unmount();
  for (const key of ["camp-decor-piles", "camp-decor-ambient", "camp-decor-bank"]) localStorage.removeItem(key);
});

test("the lights show who's working: every third bulb in their colours, with a title, and the season's again when all are idle", () => {
  motion(false);
  const { rerender } = render(<Decor season="winter" working={["Scout", "Artificer"]} />);
  const busy = [...document.querySelectorAll(".decor-bulb.busy")];
  const all = document.querySelectorAll(".decor-bulb");
  expect(busy.length).toBe(Math.ceil(all.length / 3));
  expect(busy[0].classList.contains("c-scout")).toBe(true);
  expect(busy[1].classList.contains("c-artificer")).toBe(true);
  expect(busy[0].querySelector("title")?.textContent).toBe("Scout and Artificer are working");
  expect(document.querySelector(".decor-lights")?.getAttribute("aria-hidden")).toBe("true");
  rerender(<Decor season="winter" working={[]} />);
  expect(document.querySelector(".decor-bulb.busy, .decor-bulb title")).toBeNull();
});

test("Winter's garland: holly with the string's bulbs among it, hung from the top bar in place of the plain lights; the bulbs show who's working", () => {
  motion(false);
  garland.set("winter", "garland");
  const { rerender } = render(<Decor season="winter" working={["Scout"]} />);
  const strip = document.querySelector("header.pc-top > .decor-garland")!;
  expect(strip.getAttribute("aria-hidden")).toBe("true");
  expect(document.querySelectorAll(".decor-lights").length).toBe(1);
  const sprigs = strip.querySelectorAll(".decor-sprig"), bulbs = strip.querySelectorAll(".decor-bulb"), busy = strip.querySelectorAll(".decor-bulb.busy");
  expect(bulbs.length).toBe(sprigs.length - 1); // one between each two sprigs
  expect(new Set(Array.from(bulbs).map((b) => [...b.classList].find((c) => /^b\d$/.test(c)))).size).toBe(6); // Winter's six colours
  expect(busy.length).toBe(Math.ceil(bulbs.length / 3));
  expect(busy[0].classList.contains("c-scout")).toBe(true);
  expect(busy[0].querySelector("title")?.textContent).toBe("Scout is working");
  // The plain lights again: no holly. (Other decorations keep their own, whatever Winter's choice.)
  act(() => { garland.set("winter", "lights"); });
  expect([!!document.querySelector(".decor-garland, .decor-sprig"), !!document.querySelector(".decor-bulb")]).toEqual([false, true]);
  act(() => { garland.set("winter", "garland"); });
  rerender(<Decor season="halloween" />);
  expect([!!document.querySelector(".decor-garland, .decor-sprig"), !!document.querySelector(".decor-bulb")]).toEqual([false, true]);
  localStorage.removeItem("camp-garland-winter");
});

test("every decoration hangs what you chose for it, or its own until you choose: one strip, from the top bar, hidden from screen readers", () => {
  motion(false);
  for (const [season, { options, fallback }] of Object.entries(GARLANDS)) {
    localStorage.removeItem(`camp-garland-${season}`);
    const { unmount } = render(<Decor season={season} />);
    const hung = () => [...document.querySelectorAll("header.pc-top > .decor-lights")];
    expect([season, hung().length]).toEqual([season, 1]);
    if (fallback in LOOKS) expect(hung()[0].getAttribute("data-kind")).toBe(fallback);
    for (const o of options) {
      act(() => { garland.set(season, o.id); });
      const strip = hung();
      expect([season, o.id, strip.length, strip[0].getAttribute("aria-hidden")]).toEqual([season, o.id, 1, "true"]);
      if (o.id in LOOKS) expect(strip[0].getAttribute("data-kind")).toBe(o.id);
    }
    unmount();
    localStorage.removeItem(`camp-garland-${season}`);
  }
});

test("each strip shows who's working: some of its pieces in their colours, with a title, and none once all are idle", () => {
  motion(false);
  for (const kind of Object.keys(LOOKS)) {
    const season = Object.entries(GARLANDS).find(([, g]) => g.options.some((o) => o.id === kind))![0];
    garland.set(season, kind as keyof typeof LOOKS);
    const { rerender, unmount } = render(<Decor season={season} working={["Scout", "Warden"]} />);
    const strip = document.querySelector(`.decor-strip[data-kind="${kind}"]`)!;
    const busy = strip.querySelectorAll(".decor-piece.busy");
    expect([kind, busy.length > 0, busy.length < strip.querySelectorAll(".decor-piece").length]).toEqual([kind, true, true]);
    expect([kind, busy[0].classList.contains("c-scout"), busy[1].classList.contains("c-warden")]).toEqual([kind, true, true]);
    expect(busy[0].querySelector("title")?.textContent).toBe("Scout and Warden are working");
    expect([kind, !!busy[0].querySelector(".dp, .dps")]).toEqual([kind, true]); // the part that wears their colour
    rerender(<Decor season={season} working={[]} />);
    expect([kind, document.querySelector(".decor-piece.busy, .decor-piece title")]).toEqual([kind, null]);
    unmount();
    localStorage.removeItem(`camp-garland-${season}`);
  }
});

test("icicles and hanging things come in scattered lengths, not a row that steps down or up", () => {
  const lens = Array.from({ length: 60 }, (_, i) => 3 + scatter(i * 3 + 1, 9));
  expect([Math.min(...lens), Math.max(...lens)]).toEqual([3, 11]);
  let run = 1, longest = 1; // the longest run of neighbours each one shorter (or longer) than the last by one
  for (let i = 2; i < lens.length; i++) { run = lens[i] - lens[i - 1] === lens[i - 1] - lens[i - 2] && Math.abs(lens[i] - lens[i - 1]) === 1 ? run + 1 : 1; longest = Math.max(longest, run); }
  expect(longest).toBeLessThan(3);
  for (let i = 0; i < 200; i++) expect(scatter(i, 12)).toBeGreaterThanOrEqual(0);
});

test("who's working, said plainly", () => {
  expect(workingLine(["Scout"])).toBe("Scout is working");
  expect(workingLine(["Scout", "Scribe", "Warden"])).toBe("Scout, Scribe and Warden are working");
});

test("each bulb twinkles on its own clock: 2.4s to 4.2s long, started somewhere in it, and no two neighbours alike", () => {
  const all = Array.from({ length: 60 }, (_, i) => twinkleTiming(i));
  for (const { len, at } of all) {
    expect(len).toBeGreaterThanOrEqual(2.4);
    expect(len).toBeLessThanOrEqual(4.2);
    expect(at).toBeLessThanOrEqual(0);
    expect(-at).toBeLessThan(len);
  }
  for (let i = 1; i < all.length; i++) expect(all[i]).not.toEqual(all[i - 1]);
  expect(twinkleTiming(7)).toEqual(twinkleTiming(7));
});

test("the Retro Arcade stacks falling blocks along the bottom: one more canvas that takes no clicks; in ambient too, but not for less motion", async () => {
  motion(false);
  const stack = () => document.querySelector("canvas.arcade-stack");
  const first = render(<Decor season="arcade" />);
  await act(async () => { await import("../scenes/arcade/Stack.tsx"); }); // (it's loaded the first time it's wanted)
  expect(stack()?.getAttribute("aria-hidden")).toBe("true");
  first.unmount();
  expect(stack()).toBeNull();
  // Winter has its drift instead.
  const winter = render(<Decor season="winter" />);
  expect(stack()).toBeNull();
  winter.unmount();
  decorAmbient.set(true);
  const ambient = render(<Decor season="arcade" />);
  expect(stack()?.getAttribute("aria-hidden")).toBe("true");
  ambient.unmount();
  decorAmbient.set(false);
  localStorage.removeItem("camp-decor-ambient");
  motion(true);
  render(<Decor season="arcade" />);
  expect(stack()).toBeNull();
});

test("Autumn's leaves pile up along the bottom; for less motion nothing falls, but the pile is still there", async () => {
  await act(async () => { await loadPack("autumn"); });
  motion(false);
  const moving = render(<Decor season="autumn" />);
  expect(document.querySelector<HTMLCanvasElement>("canvas.decor-fall")?.dataset.effect).toBe("leaves");
  expect(document.querySelector<SVGElement>(".scene-ground")?.dataset.scene).toBe("autumn");
  moving.unmount();
  motion(true);
  render(<Decor season="autumn" />);
  expect(document.querySelector("canvas.decor-fall")).toBeNull(); // (the bank on the message box is a canvas too, and stays: it lies still)
  expect(document.querySelector<SVGElement>(".scene-ground")?.dataset.scene).toBe("autumn");
  expect(document.querySelector(".visitors")).toBeNull();
});

test("the Retro Arcade's lights are a marquee: square neon LEDs in sockets, still until an expedition sets out or ends, then one pass along them", () => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  motion(false);
  render(<Decor season="arcade" working={["Scout"]} />);
  const lights = () => document.querySelector<HTMLElement>("header.pc-top > .decor-lights")!;
  const leds = () => [...lights().querySelectorAll<SVGGElement>(".decor-led")];
  expect(lights().classList.contains("decor-marquee")).toBe(true);
  expect(lights().getAttribute("aria-hidden")).toBe("true");
  expect(lights().querySelector("ellipse")).toBeNull(); // no round bulbs
  expect(leds()[0].querySelectorAll("rect.decor-socket, rect.decor-lamp")).toHaveLength(2);
  expect(new Set(leds().map((g) => [...g.classList].find((c) => /^b\d$/.test(c)))).size).toBe(4); // the four neon colours
  // Still the status bar: every third in the worker's colour, with a title.
  expect(leds()[0].classList.contains("busy") && leds()[0].classList.contains("c-scout")).toBe(true);
  expect(leds()[0].querySelector("title")?.textContent).toBe("Scout is working");
  expect(lights().dataset.chase).toBeUndefined();
  // Setting out: a pass from the left. The first LED is where it starts.
  act(() => { window.dispatchEvent(new CustomEvent(MOMENT, { detail: "start" })); });
  expect(lights().dataset.chase).toBe("in");
  expect(leds()[0].style.getPropertyValue("--at")).toBe("0.000");
  act(() => { vi.advanceTimersByTime(CHASE.sweepMs + CHASE.ledMs); });
  expect(lights().dataset.chase).toBeUndefined();
  // Coming home: from the right.
  act(() => { window.dispatchEvent(new CustomEvent(MOMENT, { detail: "done" })); });
  expect(lights().dataset.chase).toBe("out");
  expect(leds().at(-1)!.style.getPropertyValue("--at")).toBe("0.000");
  vi.useRealTimers();
});

test("for less motion the marquee never chases; the other decorations keep their round bulbs", () => {
  motion(true);
  const arcade = render(<Decor season="arcade" />);
  act(() => { window.dispatchEvent(new CustomEvent(MOMENT, { detail: "start" })); });
  expect(document.querySelector<HTMLElement>(".decor-marquee")!.dataset.chase).toBeUndefined();
  arcade.unmount();
  render(<Decor season="newyear" />);
  expect(document.querySelector(".decor-marquee, .decor-led")).toBeNull();
  expect(document.querySelectorAll(".decor-lights ellipse").length).toBeGreaterThan(0);
});
