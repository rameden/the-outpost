// @vitest-environment jsdom
// Avalanche's ground: what the rider ploughs through, crashes into and jumps off on the real page,
// that the game's own overlay is never part of it, and that the builders (and Reset) put it back.
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { GONE, HIGHLIGHT as BARNSTORM } from "../egg/targets.ts";
import { stepGremlin, newGremlin, type Gremlin } from "../egg/gremlins.ts";
import { HIGHLIGHT, Piste, SNOW, SOLID_MOST, type Under } from "./ground.ts";

// jsdom lays nothing out: each element is given the box the test says (a big one otherwise), and
// the test says what's under the rider.
const sizes = new Map<Element, { w: number; h: number }>();
const rect = (left: number, top: number, w: number, h: number) =>
  ({ left, top, right: left + w, bottom: top + h, width: w, height: h, x: left, y: top, toJSON: () => ({}) }) as DOMRect;
let under: Element[] = [];
const doc = document as unknown as Record<string, unknown>;
const range = Range.prototype as unknown as Record<string, unknown>;
beforeEach(() => {
  vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (this: Element) {
    const s = sizes.get(this) ?? { w: 1200, h: 800 };
    return rect(100, 100, s.w, s.h);
  });
  const real = window.getComputedStyle.bind(window);
  vi.spyOn(window, "getComputedStyle").mockImplementation((el) => real(el)); // (jsdom has no ::before to ask about)
  doc.elementsFromPoint = () => under;
  doc.elementFromPoint = () => under[0] ?? null;
});
afterEach(() => {
  document.body.innerHTML = "";
  sizes.clear();
  under = [];
  for (const k of ["elementsFromPoint", "elementFromPoint", "caretPositionFromPoint"]) delete doc[k];
  for (const k of ["getClientRects", "getBoundingClientRect"]) delete range[k];
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

// A panel (too big to be anything but ground) holding a bit of everything.
const page = () => {
  document.body.innerHTML = `<div id="root"><div id="panel" style="background-color: rgb(250, 250, 250); border: 1px solid rgb(200, 200, 200)">
    <h2 id="title">Jobs</h2>
    <p id="words" style="color: rgb(10, 20, 30)">Snow today</p>
    <button id="go" style="border: 1px solid rgb(0, 0, 0)">Go now</button>
    <button id="icon" style="background-color: rgb(0, 0, 255)"></button>
    <span id="dot" style="background-color: rgb(255, 0, 0)"></span>
    <hr id="rule">
    <img id="pic" alt="">
    <div id="haze"><canvas id="slope"></canvas></div>
  </div></div>`;
  const els = Object.fromEntries(["panel", "title", "words", "go", "icon", "dot", "rule", "pic", "haze", "slope"].map((id) => [id, document.getElementById(id)!]));
  sizes.set(els.panel, { w: 900, h: 700 });
  sizes.set(els.go, { w: 90, h: 32 });
  sizes.set(els.icon, { w: 28, h: 28 });
  sizes.set(els.dot, { w: 8, h: 8 });
  sizes.set(els.rule, { w: 600, h: 1 });
  sizes.set(els.pic, { w: 120, h: 80 });
  sizes.set(els.haze, { w: 1200, h: 800 });
  sizes.set(els.slope, { w: 1200, h: 800 });
  return els;
};
const rider = { x: 160, y: 120, w: 14, h: 22 };
const ride = (p: Piste, ...els: Element[]): Under[] => { under = els; p.tick(); return p.touch(rider); };

// Words need the browser's highlight registry: stubbed here, with the caret on `text` at `at()`.
const highlights = (text: () => Text, at: () => number) => {
  const painted = new Set<Range>();
  vi.stubGlobal("Highlight", class { add(r: Range) { painted.add(r); } delete(r: Range) { painted.delete(r); } clear() { painted.clear(); } });
  vi.stubGlobal("CSS", { highlights: new Map() });
  range.getClientRects = () => [rect(150, 110, 30, 20)];
  range.getBoundingClientRect = () => rect(150, 110, 30, 20);
  doc.caretPositionFromPoint = () => ({ offsetNode: text(), offset: at() });
  return painted;
};
const registry = () => (globalThis.CSS as unknown as { highlights: Map<string, unknown> }).highlights;

test("a word is ploughed once, hidden under Whiteout's own highlight, with points and its colour", () => {
  const { words } = page();
  const text = words.firstChild as Text; // "Snow today"
  let caret = 1;
  const painted = highlights(() => text, () => caret);
  const p = new Piste(() => null);
  expect(registry().has(HIGHLIGHT)).toBe(true);
  expect(registry().has(BARNSTORM)).toBe(false); // never Barnstorm's, so a paused Barnstorm keeps its own

  const first = ride(p, words);
  expect(first).toEqual([{ what: "plough", points: 10, x: 165, y: 120, color: "rgb(10, 20, 30)" }]);
  expect([...painted].map(String)).toEqual(["Snow"]);
  expect(text.data).toBe("Snow today"); // nothing cut out: React still owns the text
  expect(p.count).toBe(1);
  expect(ride(p, words)).toEqual([]); // gone already; the rest of the line is ground (the panel's too big to hit)
  caret = 6;
  expect(ride(p, words)).toMatchObject([{ what: "plough", points: 10 }]);
  expect(p.count).toBe(2);

  p.dispose();
  expect(painted.size).toBe(0);
  expect(registry().has(HIGHLIGHT)).toBe(false);
});

test("a word with no colour to see sprays snow", () => {
  const { words } = page();
  words.style.color = "transparent";
  highlights(() => words.firstChild as Text, () => 1);
  expect(ride(new Piste(() => null), words)).toMatchObject([{ what: "plough", color: SNOW }]);
});

test("icons, dots and dividing lines are ploughed and hidden, each once", () => {
  const { icon, dot, rule } = page();
  const p = new Piste(() => null);
  expect(ride(p, icon)).toEqual([{ what: "plough", points: 25, x: 114, y: 114, color: "rgb(0, 0, 255)" }]);
  expect(icon.hasAttribute(GONE)).toBe(true);
  expect(ride(p, icon)).toEqual([]); // (the browser wouldn't say it's there now; if it did, it's still only once)
  expect(ride(p, dot)).toMatchObject([{ what: "plough", color: "rgb(255, 0, 0)" }]);
  expect(ride(p, rule)).toMatchObject([{ what: "plough" }]);
  expect(p.count).toBe(3);
});

test("a small bordered button and a picture are solid, with ids that stay theirs; a big panel is ground", () => {
  const { go, pic, panel } = page();
  const p = new Piste(() => null);
  const [crash] = ride(p, go);
  expect(crash).toMatchObject({ what: "solid", x: rider.x - rider.w / 2 + 1, y: rider.y + rider.h / 2 - 1 });
  expect(ride(p, go)).toEqual([crash]); // once a touch, however many points are on it, and the same id
  expect(go.hasAttribute(GONE)).toBe(false); // a crash flattens nothing
  const [picture] = ride(p, pic);
  expect(picture).toMatchObject({ what: "solid" });
  expect(picture.what === "solid" && crash.what === "solid" && picture.id !== crash.id).toBe(true);

  expect(ride(p, panel)).toEqual([]);
  sizes.set(go, { w: SOLID_MOST.w + 1, h: 32 }); // a button wider than the limit is ground too
  expect(ride(p, go)).toEqual([]);
  expect(p.count).toBe(0);
});

test("a heading is a ramp, with an id that stays its own", () => {
  const { title } = page();
  const p = new Piste(() => null);
  const [ramp] = ride(p, title);
  expect(ramp).toMatchObject({ what: "ramp" });
  expect(ride(p, title)).toEqual([ramp]);
  expect(title.hasAttribute(GONE)).toBe(false);
});

test("the game's own overlay is never part of the slope", () => {
  const { haze, slope, dot } = page();
  sizes.set(slope, { w: 20, h: 20 }); // (small enough to plough, if it were the page's)
  const p = new Piste(() => haze);
  expect(ride(p, slope)).toEqual([]); // nothing beneath it at that point
  expect(ride(p, slope, haze, dot)).toMatchObject([{ what: "plough" }]); // what's beneath it is the page's
  expect(slope.hasAttribute(GONE)).toBe(false);
  expect(haze.hasAttribute(GONE)).toBe(false);
  expect(dot.hasAttribute(GONE)).toBe(true);
  expect(ride(p, document.body)).toEqual([]);
  expect(ride(p, document.getElementById("root")!)).toEqual([]);
});

test("a builder mends what was ploughed, and restore puts everything back", () => {
  const { icon, dot, rule, words } = page();
  const painted = highlights(() => words.firstChild as Text, () => 1);
  const p = new Piste(() => null);
  for (const el of [icon, dot, rule, words]) ride(p, el);
  expect(p.count).toBe(4);
  expect(painted.size).toBe(1);

  // A Piste is a gremlins.ts Site: one builder, walking to the nearest job and putting it right.
  const sky = { width: 1200, height: 800 };
  const g: Gremlin = { ...newGremlin(sky, () => 0), x: 114, y: 114, ladder: false };
  for (let i = 0; i < 400 && p.count === 4; i++) stepGremlin(g, 0.05, p, sky);
  expect(p.count).toBeLessThan(4);

  // Paused: the page is back for now; carrying on takes it apart again.
  p.suspend();
  expect(document.querySelectorAll(`[${GONE}]`).length).toBe(0);
  p.resume();
  expect(document.querySelectorAll(`[${GONE}]`).length).toBe(p.count - painted.size);

  p.restore();
  expect(p.count).toBe(0);
  expect(document.querySelectorAll(`[${GONE}]`).length).toBe(0);
  expect(painted.size).toBe(0);
});
