// A bank of what falls on the Composer's box, and what the pointer does with it: it lies along the
// box's top edge, builds up and is kept. Winter's snow a pointer going along through it rolls into a
// ball that leaves the edge bare, and sinks back when it's left or goes off the end; Autumn's leaves,
// Spring's petals and New Year's confetti it kicks up, to come down a little way on. It keeps out of
// the way of everything that takes a click, and React draws none of it.
import { Profiler } from "react";
import { act, cleanup, render } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { AUTUMN } from "./autumn/pack.ts";
import { Bank, REST_MS, SLUMP_MS, flecked } from "./Bank.tsx";
import { HALLOWEEN } from "./halloween/pack.ts";
import { NEW_YEAR } from "./newyear/pack.ts";
import { SPRING } from "./spring/pack.ts";
import { bankCaps } from "./touch.ts";
import { WINTER } from "./winter/pack.ts";
import type { Pack } from "./scene.ts";

const SNOW = "camp-snowbank", LEAVES = "camp-leafbank";
let KEPT = SNOW; // (which bank a test is about: where it's kept)
const TOP = 600, LEFT = 200, RIGHT = 800, COLUMNS = 200;
const rect = (left: number, top: number, right: number, bottom: number) => ({ left, top, right, bottom, width: right - left, height: bottom - top, x: left, y: top }) as DOMRect;
let fills: ReturnType<typeof vi.fn>;
// The page: a thread, and the dock with the message box in it. full: a bank kept from before, as deep as it goes.
function page(full = true) {
  document.body.innerHTML = `<main><p id="words">hello</p><button id="jump">Latest</button></main><div class="pc-dock"><div class="pc-dock__box"><form class="pc-composer"><textarea id="type"></textarea></form></div></div>`;
  vi.spyOn(document.querySelector(".pc-composer")!, "getBoundingClientRect").mockReturnValue(rect(LEFT, TOP, RIGHT, 700));
  if (full) localStorage.setItem(KEPT, JSON.stringify({ h: Array(COLUMNS).fill(9) }));
}
beforeEach(() => {
  fills = vi.fn();
  KEPT = SNOW;
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue({ setTransform: vi.fn(), clearRect: vi.fn(), fillRect: fills, fillStyle: "", globalAlpha: 1 } as unknown as CanvasRenderingContext2D);
  clock = 0;
  vi.useFakeTimers();
  vi.setSystemTime(new Date(2027, 0, 6, 12)); // the last day of Winter: as deep as it gets
});
afterEach(() => { cleanup(); vi.useRealTimers(); vi.restoreAllMocks(); document.body.innerHTML = ""; localStorage.clear(); });

const caps = bankCaps(COLUMNS, 8), whole = caps.reduce((a, b) => a + b, 0);
const canvas = () => document.querySelector<HTMLCanvasElement>("canvas.scene-bank");
let clock = 0; // ms since the test began (the bank's drawn at its start, and kept every five seconds from then)
const pass = (ms: number) => { clock += ms; act(() => { vi.advanceTimersByTime(ms); }); };
// To just before it's next kept, so what's done now is kept as it stands (a ball still out) by a `pass(400)` after.
const nearKeeping = () => pass(5_000 - (clock % 5_000) - 300);
// The pointer stays with the ball at x, shifting a little now and then so it isn't left to sink, until just before the bank's next kept.
const stay = (x: number, y = 5) => { for (let i = 0; 5_000 - (clock % 5_000) > 2_300; i++) { pass(2_000); point(x + (i % 2 ? 0 : 3), y); } nearKeeping(); };
const listening = (spy: { mock: { calls: unknown[][] } }) => spy.mock.calls.filter(([type]) => type === "pointermove").length;
// The bank as it's kept (every five seconds, a ball that's out not counted): each column's depth.
const keptNow = () => (JSON.parse(localStorage.getItem(KEPT)!) as { h: number[] }).h;
const total = () => keptNow().reduce((a, b) => a + b, 0);
// Whether a stretch of it is as good as bare (a pixel here and there may have fallen on it since: it was four deep at least).
const bare = (from: number, to: number) => keptNow().slice(from, to).reduce((a, b) => a + b, 0) <= to - from;
// The pointer at x on the page, y px over the box's top edge, over `over` (the page itself unless said).
function point(x: number, y: number, o: { buttons?: number; type?: string; over?: EventTarget } = {}) {
  const ev = new MouseEvent("pointermove", { clientX: x, clientY: TOP - y, buttons: o.buttons ?? 0, bubbles: true });
  Object.defineProperty(ev, "pointerType", { value: o.type ?? "mouse" });
  act(() => { (o.over ?? document.body).dispatchEvent(ev); });
}
const sweep = (from: number, to: number, y = 5, o?: Parameters<typeof point>[2]) => { for (let x = from; from <= to ? x <= to : x >= to; x += from <= to ? 6 : -6) point(x, y, o); };

test("it lies along the top edge of the message box, takes no part in the page, and only a pack that has one draws it", () => {
  page();
  const { unmount } = render(<Bank pack={{ ...WINTER, id: "plain", bank: undefined } as Pack} />);
  expect(canvas()).toBeNull();
  unmount();
  render(<Bank pack={WINTER} />);
  const c = canvas()!;
  expect([c.getAttribute("aria-hidden"), c.dataset.scene]).toEqual(["true", "winter"]);
  // Over the edge by a ball's height, with room at each end for one going off it.
  expect([c.style.display, c.style.left, c.style.top, c.style.width]).toEqual(["block", "140px", "555px", "720px"]);
  expect(fills).toHaveBeenCalled();
});

// Out: faded away in steps (scenes.css: .out), not taken off the page.
const out = () => canvas()!.classList.contains("out");

test("with no message box on the page, or something else of the dock standing on it, it goes out; it comes back when the box is clear", () => {
  page();
  render(<Bank pack={WINTER} />);
  expect([canvas()!.style.display, out()]).toEqual(["block", false]);
  const row = document.createElement("div");
  vi.spyOn(row, "getBoundingClientRect").mockReturnValue(rect(LEFT, 566, RIGHT, 596));
  document.querySelector(".pc-dock__box")!.before(row);
  pass(1_100);
  expect([canvas()!.style.display, out()]).toEqual(["block", true]); // (still there to fade, not popped off)
  row.remove();
  pass(1_100);
  expect([canvas()!.style.display, out()]).toEqual(["block", false]);
  document.querySelector(".pc-dock")!.remove();
  pass(1_100);
  expect(out()).toBe(true);
});

test("out, a ball that was rolling has gone back first, and the pointer moves none of it", () => {
  page();
  render(<Bank pack={WINTER} />);
  sweep(300, 500);
  const row = document.createElement("div");
  vi.spyOn(row, "getBoundingClientRect").mockReturnValue(rect(LEFT, 566, RIGHT, 596));
  document.querySelector(".pc-dock__box")!.before(row);
  pass(1_100);
  expect(out()).toBe(true);
  nearKeeping();
  pass(400);
  expect(total()).toBe(whole); // (all of it back in the bank)
  // Along the edge again while it's out: nothing's taken up, and nothing's drawn.
  fills.mockClear();
  sweep(300, 500);
  pass(300);
  expect(fills).not.toHaveBeenCalled();
  nearKeeping();
  pass(400);
  expect(total()).toBe(whole);
});

test("for less motion it goes out and comes back at once", () => {
  page();
  render(<Bank pack={WINTER} still />);
  expect(canvas()!.style.transition).toContain("none");
});

test("snow lands on it a pixel at a time, faster with the crew at work, never over what the day allows, and it's kept", () => {
  page(false);
  const { unmount } = render(<Bank pack={WINTER} />);
  pass(5_100);
  const first = total();
  expect(first).toBeGreaterThan(whole / 2 - 10); // it starts half full
  expect(first).toBeLessThan(whole);
  pass(30_000);
  const idle = total() - first;
  expect(idle).toBeGreaterThan(0);
  unmount();
  localStorage.clear();
  render(<Bank pack={WINTER} busy={2} />);
  pass(5_100);
  const busy0 = total();
  pass(30_000);
  expect(total() - busy0).toBeGreaterThan(idle * 3);
  pass(600_000);
  expect(keptNow()).toEqual(caps);
});

test("the pointer going along through the snow rolls it into a ball and leaves the edge bare; left alone, the ball sinks back", () => {
  page();
  render(<Bank pack={WINTER} />);
  nearKeeping();
  // Over the page but well above the bank: nothing.
  sweep(300, 500, 80);
  fills.mockClear();
  sweep(300, 500);
  pass(400); // (kept at five seconds, with the ball out)
  expect(bare(36, 98)).toBe(true);
  expect(keptNow().slice(0, 28)).toEqual(caps.slice(0, 28));
  expect(keptNow().slice(110)).toEqual(caps.slice(110));
  expect(total()).toBeLessThan(whole - 150);
  expect(fills).toHaveBeenCalled();
  // It stands a while where it was left, then sinks back, and the bank is whole again.
  pass(REST_MS + SLUMP_MS + 2_000);
  expect(total()).toBe(whole);
});

test("a pointer only crossing the snow on its way to the box starts no ball", () => {
  page();
  render(<Bank pack={WINTER} />);
  for (const y of [40, 22, 11, 6, 2, -3]) point(400 + (40 - y) / 20, y);
  point(400, -20, { over: document.getElementById("type")! });
  pass(6_000);
  expect(JSON.parse(localStorage.getItem(KEPT)!).h).toEqual(Array(COLUMNS).fill(9)); // (nothing changed, so nothing kept anew)
});

test("it keeps the ball while the pointer stays by the edge, and takes one left standing up again", () => {
  page();
  render(<Bank pack={WINTER} />);
  nearKeeping();
  sweep(300, 400);
  // Away up the page it's let go, and stands where it was left.
  point(400, 200);
  pass(400);
  expect(bare(36, 64)).toBe(true);
  expect(keptNow().slice(72, 110)).toEqual(caps.slice(72, 110));
  // Come back to, short of sinking, it rolls on.
  pass(REST_MS - 1_000);
  sweep(400, 520, 4);
  nearKeeping();
  point(526, 4);
  pass(400);
  expect(bare(36, 106)).toBe(true);
});

test("there's the one ball: let go and gone along the edge somewhere else, it rolls over to the pointer and puts nothing back", () => {
  page();
  render(<Bank pack={WINTER} />);
  nearKeeping();
  sweep(300, 400);
  // Off the edge (a wobble of the hand does it) and back along it a little way on: it's there at once.
  point(410, -30);
  sweep(416, 440, 4);
  pass(400);
  expect(bare(36, 78)).toBe(true);
  // Away, and into the snow far along: the one left standing rolls over, taking what's between, and none of it goes back.
  stay(440, 4);
  pass(260);
  point(600, 200);
  sweep(660, 700);
  pass(60); // (kept on its way there)
  expect(keptNow().slice(150)).toEqual(caps.slice(150));
  pass(340);
  stay(700);
  pass(400);
  expect(bare(36, 164)).toBe(true);
  expect(keptNow().slice(180)).toEqual(caps.slice(180));
  // It's the pointer's again once there.
  sweep(700, 640);
  stay(640);
  pass(400);
  expect(bare(36, 164)).toBe(true);
  // Left alone at last, the one ball sinks back and the bank is whole.
  pass(REST_MS + SLUMP_MS + 5_000);
  expect(total()).toBe(whole);
});

test("over a control on its way along, the ball waits where it is, and carries on when the pointer's clear of it", () => {
  page();
  render(<Bank pack={WINTER} />);
  nearKeeping();
  sweep(300, 400);
  sweep(406, 460, 5, { over: document.getElementById("jump")! });
  pass(400);
  expect(bare(36, 64)).toBe(true);
  expect(keptNow().slice(76)).toEqual(caps.slice(76)); // (it hasn't followed)
  sweep(466, 500);
  pass(400);
  stay(500);
  pass(400);
  expect(bare(36, 98)).toBe(true); // (nothing went back where it had been)
  expect(keptNow().slice(112)).toEqual(caps.slice(112));
});

test("rolled to the end of the box the ball goes on off it, and its snow with it", () => {
  page();
  render(<Bank pack={WINTER} />);
  sweep(620, 818);
  pass(4_000);
  fills.mockClear();
  pass(6_000);
  const left = keptNow();
  expect(left.slice(144, 196).reduce((a, b) => a + b, 0)).toBeLessThan(caps.slice(144, 196).reduce((a, b) => a + b, 0) / 2); // (a little has fallen there since)
  expect(total()).toBeLessThan(whole - 150);
});

test("nothing moves for a touch, with a button held, or over a control, a menu, a dialog or a layer over the page", () => {
  page();
  document.body.insertAdjacentHTML("beforeend", `<div role="dialog"><p id="d">Sure?</p></div><div role="menu"><span id="m">Copy</span></div><div style="position: fixed; z-index: 40"><p id="v">Settings</p></div>`);
  render(<Bank pack={WINTER} />);
  sweep(300, 500, 5, { type: "touch" });
  sweep(300, 500, 5, { buttons: 1 });
  for (const id of ["jump", "type", "d", "m", "v"]) sweep(300, 500, 5, { over: document.getElementById(id)! });
  pass(6_000);
  expect(JSON.parse(localStorage.getItem(KEPT)!).h).toEqual(Array(COLUMNS).fill(9));
  // Over the page's own words it does; a pen counts as a mouse does.
  nearKeeping();
  sweep(300, 500, 5, { over: document.getElementById("words")!, type: "pen" });
  pass(400);
  expect(total()).toBeLessThan(whole - 150);
});

test("for less motion it gathers in a lump now and then, and the pointer moves none of it", () => {
  page(false);
  const added = vi.spyOn(window, "addEventListener");
  const { unmount } = render(<Bank pack={WINTER} still />);
  expect(listening(added)).toBe(0);
  pass(20_000);
  expect(localStorage.getItem(KEPT)).toBeNull();
  pass(11_000);
  expect(total()).toBeGreaterThan(0);
  unmount();
  const removed = vi.spyOn(window, "removeEventListener");
  const moving = render(<Bank pack={WINTER} />);
  expect(listening(added)).toBe(1);
  expect(added.mock.calls.find(([type]) => type === "pointermove")![2]).toEqual({ passive: true });
  moving.unmount();
  expect(listening(removed)).toBe(1);
});

test("taken away with a ball out, its snow goes back and is kept", () => {
  page();
  const { unmount } = render(<Bank pack={WINTER} />);
  sweep(300, 500);
  pass(300);
  unmount();
  expect(total()).toBe(whole);
});

test("none of it is drawn by React: a ball on the move commits nothing", () => {
  page();
  let commits = 0;
  render(<Profiler id="bank" onRender={() => { commits++; }}><Bank pack={WINTER} /></Profiler>);
  commits = 0;
  for (let x = 300; x < 560; x += 6) { point(x, 5); pass(16); }
  pass(REST_MS + SLUMP_MS + 500);
  expect(commits).toBe(0);
});

// ---------- Kicked up: the packs whose bank isn't snow ----------

// Autumn on its last day: its leaves as deep on the box as they get.
const LAST_DAY: Pack = { ...AUTUMN, depth: () => 1 };
const leafCaps = bankCaps(COLUMNS, 6), leaves = leafCaps.reduce((a, b) => a + b, 0);

test("Winter's bank is rolled into a ball; Autumn's, Spring's, New Year's and Halloween's are kicked up, and only Halloween's sweets bounce; each is kept apart from its drift", () => {
  expect("ball" in WINTER.bank!).toBe(true);
  const kicked = [AUTUMN, SPRING, NEW_YEAR, HALLOWEEN].map((p) => ("kick" in p.bank! ? p.bank.kick : null));
  expect(kicked.every((k) => !!k)).toBe(true);
  expect(kicked.map((k) => !!k?.bounce)).toEqual([false, false, false, true]);
  const keys = [WINTER, AUTUMN, SPRING, NEW_YEAR, HALLOWEEN].flatMap((p) => [p.kept, p.bank!.kept]);
  expect(new Set(keys).size).toBe(10);
});

test("Halloween's sweets are knocked up, bounce where they come down and stay: none is left in the air, and none is lost", () => {
  KEPT = "camp-candybank";
  page();
  render(<Bank pack={{ ...HALLOWEEN, depth: () => 1 }} />);
  nearKeeping();
  sweep(300, 500, 2);
  pass(400); // (kept at five seconds, with them in the air)
  expect(total()).toBeLessThan(leaves - 40);
  expect(Math.min(...keptNow())).toBeGreaterThan(0);
  pass(5_000);
  expect(total()).toBe(leaves); // (as deep as Autumn's on its last day)
  fills.mockClear();
  pass(2_000);
  expect(fills).not.toHaveBeenCalled(); // (nothing still moving)
});

test("the pointer going along through the leaves kicks the top of them up and never bares the edge; they come down a little way on, and none is lost", () => {
  KEPT = LEAVES;
  page();
  render(<Bank pack={LAST_DAY} />);
  nearKeeping();
  sweep(300, 500, 2);
  pass(400); // (kept at five seconds, with them in the air)
  const up = keptNow();
  expect(total()).toBeLessThan(leaves - 40);
  up.forEach((h, i) => {
    expect(leafCaps[i] - h).toBeLessThanOrEqual(2);
    expect(h).toBeGreaterThan(0);
  });
  expect(up.slice(0, 30)).toEqual(leafCaps.slice(0, 30));
  expect(up.slice(108)).toEqual(leafCaps.slice(108));
  // Down again: the bank is whole.
  pass(5_000);
  expect(total()).toBe(leaves);
  // No ball comes of it, however long the pointer's at it.
  fills.mockClear();
  pass(REST_MS + SLUMP_MS + 5_000);
  expect(total()).toBe(leaves);
});

test("kicked past the end of the box they're gone", () => {
  KEPT = LEAVES;
  page();
  render(<Bank pack={LAST_DAY} />);
  pass(3_800);
  sweep(600, 800, 2);
  pass(1_300); // (kept at five seconds: what was coming down is down, and little has fallen since)
  expect(total()).toBeLessThan(leaves - 8);
});

test("they're kicked for a mouse going along the edge only: not across it, by touch, with a button held or over a control, and not at all for less motion", () => {
  KEPT = LEAVES;
  page();
  const { unmount } = render(<Bank pack={LAST_DAY} />);
  for (const y of [40, 22, 11, 6, 2, -3]) point(400 + (40 - y) / 20, y);
  sweep(300, 500, 2, { type: "touch" });
  sweep(300, 500, 2, { buttons: 1 });
  sweep(300, 500, 2, { over: document.getElementById("jump")! });
  pass(6_000);
  expect(JSON.parse(localStorage.getItem(KEPT)!).h).toEqual(Array(COLUMNS).fill(9)); // (nothing changed, so nothing kept anew)
  unmount();
  const added = vi.spyOn(window, "addEventListener");
  render(<Bank pack={LAST_DAY} still />);
  expect(listening(added)).toBe(0);
});

test("taken away with leaves in the air, they come down and are kept", () => {
  KEPT = LEAVES;
  page();
  const { unmount } = render(<Bank pack={LAST_DAY} />);
  sweep(300, 500, 2);
  unmount();
  expect(total()).toBe(leaves);
});

test("a pack's flecks lie through its bank in the pattern its drift has: the same every time, and only its own colours", () => {
  const at = flecked(AUTUMN.flecks, AUTUMN.fleckCount), again = flecked(AUTUMN.flecks, AUTUMN.fleckCount);
  const tile = Array.from({ length: 144 }, (_, i) => at(i % 12, Math.floor(i / 12)));
  expect(tile.map((_, i) => again(i % 12, Math.floor(i / 12)))).toEqual(tile);
  const lying = tile.filter((c): c is string => c !== null);
  expect(lying.length).toBeGreaterThan(30);
  expect(lying.length).toBeLessThanOrEqual(AUTUMN.fleckCount!);
  expect(lying.every((c) => AUTUMN.flecks!.includes(c))).toBe(true);
  expect(at(5, 7)).toBe(at(5 + 12, 7 + 24));
  expect(flecked(undefined)(3, 3)).toBeNull(); // (snow has none)
});
