// @vitest-environment jsdom
// Avalanche's ground: what the rider ploughs through, crashes into and jumps off on the real page,
// that the game's own overlay is never part of it, and that the builders (and Reset) put it back.
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { GONE, HIGHLIGHT as BARNSTORM } from "../egg/targets.ts";
import { stepGremlin, newGremlin, type Gremlin } from "../egg/gremlins.ts";
import { CARD_LEAST, HIGHLIGHT, MARK_STEP, PRESS_MOST, Piste, SNOW, SOLID_MOST, type Box, type Under } from "./ground.ts";

// jsdom lays nothing out: each element is given the box the test says (a big one otherwise), and
// the test says what's under the rider.
const sizes = new Map<Element, { w: number; h: number }>();
const places = new Map<Element, { left: number; top: number }>(); // where it is, if not at (100, 100)
const rect = (left: number, top: number, w: number, h: number) =>
  ({ left, top, right: left + w, bottom: top + h, width: w, height: h, x: left, y: top, toJSON: () => ({}) }) as DOMRect;
let under: Element[] = [];
const doc = document as unknown as Record<string, unknown>;
const range = Range.prototype as unknown as Record<string, unknown>;
beforeEach(() => {
  vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (this: Element) {
    const s = sizes.get(this) ?? { w: 1200, h: 800 }, at = places.get(this) ?? { left: 100, top: 100 };
    return rect(at.left, at.top, s.w, s.h);
  });
  const real = window.getComputedStyle.bind(window);
  vi.spyOn(window, "getComputedStyle").mockImplementation((el) => real(el)); // (jsdom has no ::before to ask about)
  doc.elementsFromPoint = () => under;
  doc.elementFromPoint = () => under[0] ?? null;
});
afterEach(() => {
  document.body.innerHTML = "";
  sizes.clear();
  places.clear();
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

// A box of the size given, with what's said of it in style and attributes, in the panel (or the
// one inside it marked data-it).
const box = (html: string, w: number, h: number) => {
  const { panel } = page();
  panel.insertAdjacentHTML("beforeend", html);
  const el = panel.querySelector("[data-it]") ?? panel.lastElementChild!;
  sizes.set(el, { w, h });
  return el;
};
const what = (el: Element) => ride(new Piste(() => null), el).map((u) => u.what);

test("buttons, chips, badges, links and menu items are ploughed, whatever their border or background", () => {
  const solidLooking = "border: 2px solid rgb(0, 0, 0); background-color: rgb(240, 240, 240); box-shadow: 0 1px 2px rgb(0, 0, 0)";
  for (const [html, w, h] of [
    [`<button style="${solidLooking}">Run now</button>`, 120, 36], // a button, even card-wide
    [`<span style="${solidLooking}">deploy</span>`, 70, 22], // a chip, a tag, a badge: a small box
    [`<div role="button" style="${solidLooking}">Open</div>`, 240, PRESS_MOST], // as tall as a button gets
    [`<a href="#" style="${solidLooking}">Docs</a>`, 160, 40],
    [`<summary style="${solidLooking}">More</summary>`, 200, 50],
    [`<label style="${solidLooking}">Pick</label>`, 200, 50],
    [`<div style="cursor: pointer; ${solidLooking}">A menu item</div>`, 300, 56], // a pointing hand: it acts as a button
    [`<div style="${solidLooking}">A little box</div>`, CARD_LEAST.w - 1, 100], // narrower than a card
    [`<div style="${solidLooking}">A strip</div>`, 300, CARD_LEAST.h - 1], // shorter than a card
  ] as const) {
    const el = box(html, w, h);
    expect([html, what(el)]).toEqual([html, ["plough"]]);
    expect(el.hasAttribute(GONE)).toBe(true); // a spray, and gone
  }
});

test("cards, pictures and text boxes are solid; a clickable card taller than a button is a card", () => {
  for (const [html, w, h] of [
    [`<div style="border: 2px solid rgb(0, 0, 0)">A crew member</div>`, 212, 52],
    [`<div style="background-color: rgb(250, 250, 250)">A note</div>`, CARD_LEAST.w, CARD_LEAST.h],
    [`<div style="box-shadow: 0 2px 4px rgb(0, 0, 0)">A ticket</div>`, 300, 200],
    [`<div style="cursor: pointer; border: 1px solid rgb(0, 0, 0)">A clickable note</div>`, 300, PRESS_MOST + 1],
    [`<img alt="">`, 120, 80],
    [`<div style="background-image: url(face.png)"></div>`, 40, 40], // an avatar drawn as a background
    [`<div style="background-color: rgb(200, 200, 255); border-radius: 50%">🦊</div>`, 44, 44], // …or as a round box
    [`<span role="button"><div data-it style="background-color: rgb(200, 200, 255); border-radius: 22px"></div></span>`, 44, 44], // even on a button
    [`<input>`, 200, 28],
    [`<textarea></textarea>`, 300, 90],
    [`<select></select>`, 120, 30],
  ] as const) {
    const el = box(html, w, h);
    expect([html, what(el)]).toEqual([html, ["solid"]]);
    expect(el.hasAttribute(GONE)).toBe(false); // a crash flattens nothing
  }
});

test("a solid thing keeps its id; small pictures are ploughed, and anything bigger than SOLID_MOST is ground", () => {
  const { pic, panel } = page();
  const card = box(`<div style="border: 1px solid rgb(0, 0, 0)"></div>`, 200, 100);
  const p = new Piste(() => null);
  const [crash] = ride(p, card);
  expect(crash).toMatchObject({ what: "solid", x: rider.x - rider.w / 2 + 1, y: rider.y + rider.h / 2 - 1 });
  expect(ride(p, card)).toEqual([crash]); // once a touch, however many points are on it, and the same id
  const [picture] = ride(p, pic);
  expect(picture).toMatchObject({ what: "solid" });
  expect(picture.what === "solid" && crash.what === "solid" && picture.id !== crash.id).toBe(true);

  expect(ride(p, panel)).toEqual([]);
  sizes.set(card, { w: SOLID_MOST.w + 1, h: 100 }); // a card wider than the limit is ground too
  expect(ride(p, card)).toEqual([]);
  sizes.set(pic, { w: 30, h: 30 }); // an icon-sized picture goes flying
  expect(ride(p, pic)).toMatchObject([{ what: "plough" }]);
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

// ---------- The marks ----------
// The page laid out for real (well, by hand): each element at its place, and the point asked about
// answered with the last (innermost, topmost) thing whose box holds it, as a browser would.
const laidOut = () => {
  const all = [...document.body.querySelectorAll("*")];
  const at = (x: number, y: number) => all.filter((el) => {
    const r = el.getBoundingClientRect();
    return x >= r.left && x < r.right && y >= r.top && y < r.bottom;
  }).reverse();
  doc.elementsFromPoint = (x: number, y: number) => at(x, y);
  doc.elementFromPoint = (x: number, y: number) => at(x, y)[0] ?? null;
};
const lay = (el: Element, left: number, top: number, w: number, h: number) => { places.set(el, { left, top }); sizes.set(el, { w, h }); };
const area = { width: 1200, height: 800 };

test("marks() lists every solid thing and heading in the window, and a touch on each agrees", () => {
  const { panel, title, go, pic, icon, dot, rule, words } = page();
  lay(panel, 0, 0, 1200, 800);
  for (const el of [go, icon, dot, rule, words]) lay(el, 0, 0, 0, 0); // (out of the way)
  lay(title, 40, 20, 600, 28);
  lay(pic, 40, 300, 120, 80);
  panel.insertAdjacentHTML("beforeend", `<div id="card" style="border: 1px solid rgb(0, 0, 0)"></div><span id="chip" style="background-color: rgb(0, 0, 0)">tag</span><input id="search">`);
  const card = document.getElementById("card")!, chip = document.getElementById("chip")!, search = document.getElementById("search")!;
  lay(card, 400, 300, 260, 120);
  lay(chip, 700, 300, 60, 22);
  lay(search, 800, 500, 200, 28);
  laidOut();

  const p = new Piste(() => null);
  p.tick();
  const marks = p.marks(area);
  const boxes = (ms: Box[]) => ms.map(({ x, y, w, h }) => ({ x, y, w, h }));
  expect(boxes(marks.solids)).toEqual([
    { x: 100, y: 340, w: 120, h: 80 }, // the picture
    { x: 530, y: 360, w: 260, h: 120 }, // the card
    { x: 900, y: 514, w: 200, h: 28 }, // the text box
  ]);
  expect(boxes(marks.ramps)).toEqual([{ x: 340, y: 34, w: 600, h: 28 }]); // the heading (the chip isn't marked: it's ploughed)

  // A touch in the middle of each says what its mark says, with the same id.
  for (const [what, ms] of [["solid", marks.solids], ["ramp", marks.ramps]] as const) for (const m of ms) {
    p.tick();
    expect(p.touch({ x: m.x, y: m.y, w: 14, h: 14 })).toEqual([{ what, id: m.id, x: expect.any(Number), y: expect.any(Number) }]);
  }
  // …and anything a touch anywhere crashes into or jumps off is marked.
  const ids = new Set([...marks.solids, ...marks.ramps].map((m) => m.id));
  for (let y = 7; y < area.height; y += 40) for (let x = 7; x < area.width; x += 40) {
    p.tick();
    for (const u of p.touch({ x, y, w: 14, h: 22 })) if (u.what !== "plough") expect(ids.has(u.id)).toBe(true);
  }
});

test("a mark goes while what holds it is ploughed away, and comes back when it's mended", () => {
  const { panel } = page();
  lay(panel, 0, 0, 1200, 800);
  panel.insertAdjacentHTML("beforeend", `<div id="bar" style="background-color: rgb(0, 0, 0)"><input id="find"></div>`);
  const bar = document.getElementById("bar")!, find = document.getElementById("find")!;
  lay(bar, 100, 100, 110, 40); // smaller than a card: it goes flying, and the text box with it
  lay(find, 104, 104, 80, 30);
  laidOut();
  const p = new Piste(() => null);
  p.tick();
  const [mark] = p.marks(area).solids;
  expect(mark).toMatchObject({ x: 144, y: 119 });
  expect(p.shows(mark)).toBe(true);
  p.tick();
  expect(p.touch({ x: 200, y: 130, w: 10, h: 10 })).toMatchObject([{ what: "plough" }]); // the bar's own corner
  expect(p.shows(mark)).toBe(false);
  p.restore();
  expect(p.shows(mark)).toBe(true);
});

test("marks() samples every MARK_STEP px", () => {
  page();
  const asked: number[][] = [];
  doc.elementFromPoint = (x: number, y: number) => { asked.push([x, y]); return null; };
  new Piste(() => null).marks({ width: MARK_STEP * 3, height: MARK_STEP * 2 });
  const half = MARK_STEP / 2;
  expect(asked).toEqual([[half, half], [half + MARK_STEP, half], [half + 2 * MARK_STEP, half], [half, half + MARK_STEP], [half + MARK_STEP, half + MARK_STEP], [half + 2 * MARK_STEP, half + MARK_STEP]]);
});
