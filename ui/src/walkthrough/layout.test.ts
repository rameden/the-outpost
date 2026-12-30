// The Walkthrough's map, worked out (layout.ts): which stars a change draws, by the map's rules,
// where the card's small map puts one stop's, and where the page's map puts every stop's.
import { expect, test } from "vitest";
import { PAGE, headLines, pageMap, skyOf, smallMap, starName, starRadius, starTitle, type PageMap, type Star } from "./layout.ts";
import { LIVE_952, LIVE_999, live } from "./live.fixtures.ts";
import { LARGE, LARGE_FACTS, SMALL, SMALL_FACTS, piece } from "./walkthrough.fixtures.ts";

const C = "ui/scenes/catapult.tsx", G = "ui/scenes/ghosttrain.tsx";
const named = (stars: readonly Star[]) => stars.map((s) => `${s.fold ? "fold " : ""}${s.mark} ${s.name}`);

test("a small change: a star for each function and constant, the tests folded, and the unchanged code that uses it hollow", () => {
  const sky = skyOf(SMALL.stops, SMALL_FACTS);
  expect(named(sky.stars)).toEqual(["new STEP", "changed tally()", "changed report()", "changed imports", "fold new 2 tests", "caller main()"]);
  // A file's import lines, alone, aren't a fold: one piece is drawn as itself, after the functions.
  expect(sky.stars[3]).toMatchObject({ id: "0:src/tally.ts#imports", pieces: ["src/tally.ts#imports"], count: 1 });
  expect(sky.stars[4]).toMatchObject({ id: "0:tests", file: "src/tally.test.ts", added: 11, removed: 0, count: 2 });
  // A line is a use: from what uses to what's used. A test that uses a function is its fold's line.
  expect(sky.edges).toEqual([
    { from: "0:src/tally.ts#tally", to: "0:src/tally.ts#STEP", soft: false, within: true },
    { from: "0:src/report.ts#report", to: "0:src/tally.ts#tally", soft: false, within: true },
    { from: "0:tests", to: "0:src/tally.ts#tally", soft: false, within: true },
    { from: "0:uses:src/main.ts#main()", to: "0:src/report.ts#report", soft: true, within: true },
  ]);
});

test("a stop owns edits: a function with an edit in each of two stops is a star in both, sized by that stop's lines", () => {
  const sky = skyOf(LARGE.stops, LARGE_FACTS);
  const scene = sky.stars.filter((s) => s.pieces.includes(`${C}#CatapultScene`));
  expect(scene.map((s) => [s.id, s.stop, s.added, s.removed])).toEqual([[`0:${C}#CatapultScene`, 0, 8, 3], [`1:${C}#CatapultScene`, 1, 3, 0]]);
  expect(starRadius(scene[0])).toBeGreaterThan(starRadius(scene[1]));
  // A use joins the two where they share a stop, and nowhere else.
  expect(sky.edges.filter((e) => e.to === `0:${C}#arm`)).toEqual([{ from: `0:${C}#CatapultScene`, to: `0:${C}#arm`, soft: false, within: true }]);
  expect(sky.edges.some((e) => e.from === `1:${C}#CatapultScene` && e.to.endsWith("#arm"))).toBe(false);
  // Where they share none, the line leaves its stop.
  expect(sky.edges).toContainEqual({ from: "1:ui/scenes/tower.tsx#TowerScene", to: `0:${C}#LEVEL`, soft: false, within: false });
});

test("folding is by kind, never by size: tests fold, and types with their imports, while a one-line constant is a star", () => {
  const sky = skyOf(LARGE.stops, LARGE_FACTS);
  expect(named(sky.stars.filter((s) => s.stop === 0))).toEqual([
    "changed CatapultScene()", "new arm()", "new LEVEL", "changed GhostTrainScene()", "removed oldLevel()",
    "fold changed 2 types and imports", "fold changed 2 tests", "caller HALLOWEEN", "caller Scenes()", "more +2 more", "hub depthAt()",
  ]);
  expect(sky.stars.find((s) => s.id === "0:tests")).toMatchObject({ mark: "changed", file: "ui/scenes/catapult.test.tsx", added: 13 }); // (a new test and a changed setup)
  expect(sky.stars.find((s) => s.id === "0:types")).toMatchObject({ file: C, added: 3, removed: 2, pieces: [`${C}#Rig`, `${C}#imports`] });
  // The second stop has one test, and it folds all the same: a test's name is a sentence, and cut to fit under a star it says nothing.
  expect(named(sky.stars.filter((s) => s.stop === 1))).toEqual(["changed CatapultScene()", "changed GhostTrainScene()", "changed TowerScene()", "fold new 1 test"]);
  expect(sky.stars.find((s) => s.id === "1:tests")).toMatchObject({ count: 1, added: 9, pieces: ["ui/scenes/catapult.test.tsx#it ends at once with no room"] });
  // One type alone isn't a fold: it has a name of its own to stand under.
  const alone = skyOf([{ edits: ["a.ts#Rig@1"] }], { pieces: [piece("a.ts", "Rig", "type", "changed", 3, [[1, 1]])], uses: [], callers: [], hubs: [] });
  expect(named(alone.stars)).toEqual(["changed Rig"]);
  // The generated lock file has no edits, so it's in no stop and draws no star.
  expect(sky.stars.some((s) => s.file === "package-lock.json")).toBe(false);
  // Unfolded: every piece is a star.
  expect(skyOf(LARGE.stops, LARGE_FACTS, { fold: false }).stars.filter((s) => s.fold)).toEqual([]);
});

test("callers stand in the first stop they reach into: code before tests, two drawn and the rest counted", () => {
  const sky = skyOf(LARGE.stops, LARGE_FACTS);
  const still = sky.stars.filter((s) => s.mark === "caller" || s.mark === "more");
  expect(still.map((s) => [s.stop, s.name, s.count])).toEqual([[0, "HALLOWEEN", 1], [0, "Scenes()", 1], [0, "+2 more", 2]]);
  expect(sky.edges.filter((e) => e.soft).map((e) => `${e.from} > ${e.to}`)).toEqual([
    `0:uses:ui/scenes/halloween.ts#HALLOWEEN > 0:${C}#CatapultScene`, `0:uses:ui/scenes/Scenes.tsx#Scenes() > 0:${G}#GhostTrainScene`,
    `0:more > 0:${C}#CatapultScene`, `0:more > 0:${G}#GhostTrainScene`,
  ]);
  expect(skyOf(LARGE.stops, LARGE_FACTS, { fold: false }).stars.filter((s) => s.mark === "caller").map((s) => s.name)).toEqual(["HALLOWEEN", "Scenes()", "pickScene()", "every scene is listed"]);
  // What's counted says what it counts, for the panel to list.
  expect(still[2].inside).toEqual([{ name: "pickScene()", file: "ui/scenes/pick.ts", line: 12, test: false }, { name: "every scene is listed", file: "ui/scenes/halloween.test.ts", line: 12, test: true }]);
});

test("a test that uses a changed piece is never named on a folded map: its name is a sentence, so it's counted", () => {
  const facts = {
    pieces: [piece("a.ts", "tally", "function", "changed", 3, [[2, 1]])], uses: [], hubs: [],
    callers: ["with a step, every nth item is looked at", "blank lines don't count"].map((name, i) => ({ name, file: "a.test.ts", line: 4 + i, kind: "test" as const, test: true, uses: ["a.ts#tally"], by: "imports" as const })),
  };
  const sky = skyOf([{ edits: ["a.ts#tally@1"] }], facts);
  expect(named(sky.stars)).toEqual(["changed tally()", "more 2 tests"]);
  expect(starTitle(sky.stars[1])).toBe("2 unchanged tests use what changed");
  expect(named(skyOf([{ edits: ["a.ts#tally@1"] }], { ...facts, callers: facts.callers.slice(0, 1) }).stars)).toEqual(["changed tally()", "more 1 test"]);
  // Unfolded, each is a star of its own.
  expect(named(skyOf([{ edits: ["a.ts#tally@1"] }], facts, { fold: false }).stars)).toEqual(["changed tally()", "caller with a step, every nth item is looked at", "caller blank lines don't count"]);
});

test("a function with edits for two stops knows its other star, and an edit made in several places joins the stars it's in", () => {
  const sky = skyOf(LARGE.stops, LARGE_FACTS);
  const also = Object.fromEntries(sky.stars.filter((s) => s.also).map((s) => [s.id, s.also]));
  expect(also).toEqual({
    [`0:${C}#CatapultScene`]: [`1:${C}#CatapultScene`], [`1:${C}#CatapultScene`]: [`0:${C}#CatapultScene`],
    [`0:${G}#GhostTrainScene`]: [`1:${G}#GhostTrainScene`], [`1:${G}#GhostTrainScene`]: [`0:${G}#GhostTrainScene`],
  });
  // The ending's three lines are in three scenes: each place is the star of the stop that owns that edit.
  expect(sky.repeats).toEqual([{ id: "repeat:1", lines: 3, stars: [`1:${C}#CatapultScene`, `1:${G}#GhostTrainScene`, "1:ui/scenes/tower.tsx#TowerScene"] }]);
  // A repeat whose places all fold into one star joins nothing.
  const tests = ["one", "two"].map((n) => piece("a.test.ts", n, "test", "new", 3, [[2, 0]], true));
  const folded = skyOf([{ edits: tests.map((t) => `${t.id}@1`) }], { pieces: tests, uses: [], callers: [], hubs: [], repeats: [{ id: "repeat:1", lines: ["x"], test: true, places: tests.map((t) => ({ file: t.file, piece: t.id, edit: `${t.id}@1`, line: 3, count: 1 })) }] });
  expect(folded.repeats).toEqual([]);
});

test("a hub is unchanged code three or more stars share, never a type on a folded map, and stands where most of its users are", () => {
  const sky = skyOf(LARGE.stops, LARGE_FACTS);
  expect(sky.stars.filter((s) => s.mark === "hub").map((s) => [s.id, s.stop, s.name, s.count])).toEqual([["0:hub:ui/scenes/scene.ts#depthAt", 0, "depthAt()", 3]]);
  expect(sky.edges.filter((e) => e.to === "0:hub:ui/scenes/scene.ts#depthAt").map((e) => e.from)).toEqual([`0:${C}#CatapultScene`, `0:${G}#GhostTrainScene`, `0:${C}#arm`]);
  expect(skyOf(LARGE.stops, LARGE_FACTS, { fold: false }).stars.filter((s) => s.mark === "hub").map((s) => s.name).sort()).toEqual(["PX", "Stage", "depthAt()"]);
});

test("the small map: one stop's stars in rows that share the card's width, what they share first and what only uses them last", () => {
  const map = smallMap(skyOf(SMALL.stops, SMALL_FACTS));
  expect(map.stars.map((s) => s.name)).toEqual(["STEP", "tally()", "report()", "imports", "2 tests", "main()"]);
  expect([map.width, map.height]).toEqual([560, 74]);
  expect(map.stars.map((s) => [s.x, s.y])).toEqual([[46.7, 40], [140, 40], [233.3, 40], [326.7, 40], [420, 40], [513.3, 40]]);
  // Neighbours are joined straight across; two further apart go over what's between them.
  const d = (from: string, to: string) => map.lines.find((l) => l.from.endsWith(from) && l.to.endsWith(to))!.d;
  expect(d("#tally", "#STEP")).toMatch(/^M[\d.]+ 40 L[\d.]+ 40$/);
  expect(d("tests", "#tally")).toMatch(/^M420 [\d.]+ C[\d.]+ ([\d.]+) [\d.]+ \1 140 [\d.]+$/);
  expect(map.lines.filter((l) => l.soft)).toHaveLength(1);
  // The same change always draws the same map.
  expect(smallMap(skyOf(SMALL.stops, SMALL_FACTS))).toEqual(map);
});

test("a busy stop wraps into even rows, nothing overlaps, and nothing is drawn outside the box", () => {
  for (const [w, stop] of [[SMALL, 0], [LARGE, 0], [LARGE, 1]] as const) {
    const map = smallMap(skyOf(w.stops, w.facts), stop);
    for (const s of map.stars) {
      expect(s.x - s.r).toBeGreaterThanOrEqual(0); expect(s.x + s.r).toBeLessThanOrEqual(map.width);
      expect(s.y - s.r).toBeGreaterThanOrEqual(0); expect(s.y + s.r + 14).toBeLessThanOrEqual(map.height);
      for (const o of map.stars) if (o !== s) expect(Math.hypot(o.x - s.x, o.y - s.y)).toBeGreaterThan(o.r + s.r);
    }
    for (const l of map.lines) for (const n of l.d.match(/-?[\d.]+/g)!.map(Number)) expect(n).toBeGreaterThanOrEqual(0);
  }
  const busy = smallMap(skyOf(LARGE.stops, LARGE_FACTS), 0);
  expect(busy.stars).toHaveLength(11);
  expect(new Set(busy.stars.map((s) => s.y)).size).toBe(2); // eleven stars: six and five
  expect(busy.stars[0].name).toBe("depthAt()");
  expect(busy.stars.at(-1)!.name).toBe("+2 more");
  expect(smallMap({ stars: [], edges: [], repeats: [] })).toEqual({ width: 560, height: 0, stars: [], lines: [] });
  // A long name is cut to its cell, and whole in the star's title.
  const long = smallMap(skyOf([{ edits: ["a.ts#aVeryLongFunctionNameThatGoesOnAndOn@1", "a.ts#b@1", "a.ts#c@1", "a.ts#d@1", "a.ts#e@1", "a.ts#f@1"] }],
    { pieces: ["aVeryLongFunctionNameThatGoesOnAndOn", "b", "c", "d", "e", "f"].map((n) => piece("a.ts", n, "function", "new", 1, [[1, 0]])), uses: [], callers: [], hubs: [] }));
  expect(long.stars[0].label).toBe("aVeryLongFun…");
  expect(starTitle(long.stars[0])).toBe("aVeryLongFunctionNameThatGoesOnAndOn()  a.ts:1\nNew, +1 −0");
});

test("a star's size is the lines changed, between a floor and a ceiling; a name is written as the words write it", () => {
  const star = (added: number, more: Partial<Star> = {}): Star => ({ id: "s", stop: 0, mark: "changed", name: "f()", file: "f.ts", line: 3, added, removed: 0, count: 1, pieces: ["f.ts#f"], ...more });
  expect([1, 9, 40, 400].map((n) => starRadius(star(n)))).toEqual([5, 7.1, 11.1, 15]);
  expect(starRadius(star(0, { mark: "hub", count: 3 }))).toBe(8);
  expect(starRadius(star(0, { mark: "hub", count: 30 }))).toBe(12);
  expect(starRadius(star(0, { mark: "caller" }))).toBe(5);
  expect(starName({ kind: "function", name: "tally" })).toBe("tally()");
  expect(starName({ kind: "method", name: "Store.read" })).toBe("Store.read()");
  expect(starName({ kind: "constant", name: "STEP" })).toBe("STEP");
  expect(starName({ kind: "test", name: "counts by the step" })).toBe("counts by the step");
  expect(starTitle(star(4, { mark: "hub", name: "depthAt()", count: 3 }))).toBe("depthAt()  f.ts:3\nUnchanged code that 3 changed pieces use");
  expect(starTitle(star(0, { mark: "caller", name: "main()" }))).toBe("main()  f.ts:3\nUses what changed, and didn't change itself");
  expect(starTitle(star(0, { mark: "more", name: "+2 more", count: 2, file: "", line: 0 }))).toBe("2 more things use what changed");
});

// ---------- The page's map ----------
const BOX = { width: 1050, height: 733 }; // the map's box in a 1440×900 window: beside the panel, between the bars
const overlaps = (map: PageMap) => {
  const found: string[] = [];
  map.stars.forEach((a, i) => map.stars.slice(i + 1).forEach((b) => {
    if (Math.hypot(a.x - b.x, a.y - b.y) <= a.r + b.r) found.push(`${a.id} on ${b.id}`);
    // A star's name is under it, as wide as its letters: no two names run into each other, or into another star.
    const wide = (s: typeof a) => s.label.length * 6.4 / 2;
    if (Math.abs(a.y + a.r - (b.y + b.r)) < 12 && Math.abs(a.x - b.x) < wide(a) + wide(b)) found.push(`${a.label} into ${b.label}`);
  }));
  return found;
};

test("the page's map: a column for each stop, left to right, and the same change in the same box always the same map", () => {
  const sky = skyOf(LARGE.stops, LARGE_FACTS), titles = LARGE.stops.map((s) => s.title);
  const map = pageMap(sky, titles, BOX);
  expect(map.columns.map((c) => [c.stop, c.x, c.width, c.per, c.rows])).toEqual([[0, 0, 735, 7, 2], [1, 735, 315, 3, 2]]); // eleven stars and four, in cells of 105
  expect(pageMap(skyOf(LARGE.stops, LARGE_FACTS), titles, { ...BOX })).toEqual(map);
  // Every star stands in its own stop's column, under the column's head.
  for (const s of map.stars) {
    const c = map.columns[s.stop];
    expect(s.x - s.r).toBeGreaterThanOrEqual(c.x); expect(s.x + s.r).toBeLessThanOrEqual(c.x + c.width);
    expect(s.y - s.r).toBeGreaterThan(PAGE.head);
    expect(s.y + s.r + 14).toBeLessThanOrEqual(map.height);
  }
  expect(overlaps(map)).toEqual([]);
  // In a column: what its stars share, the changed pieces file by file, the folds, then what only uses them.
  expect(map.stars.filter((s) => s.stop === 0).map((s) => s.name)).toEqual(["depthAt()", "CatapultScene()", "arm()", "LEVEL", "GhostTrainScene()", "oldLevel()", "2 types and imports", "2 tests", "HALLOWEEN", "Scenes()", "+2 more"]);
  // The first star of a run says what the run is: its file, or that it's shared or unchanged.
  expect(map.stars.filter((s) => s.cap).map((s) => [s.name, s.cap!.text, s.cap!.title])).toEqual([
    ["depthAt()", "shared", "Unchanged code that several of this stop's changed pieces use"],
    ["CatapultScene()", "catapult.tsx", "ui/scenes/catapult.tsx"], ["GhostTrainScene()", "ghosttrain.tsx", "ui/scenes/ghosttrain.tsx"], ["oldLevel()", "tower.tsx", "ui/scenes/tower.tsx"],
    ["HALLOWEEN", "unchanged", "Uses what this stop changed, and didn't change itself"],
    ["CatapultScene()", "catapult.tsx", "ui/scenes/catapult.tsx"], ["GhostTrainScene()", "ghosttrain.tsx", "ui/scenes/ghosttrain.tsx"], ["TowerScene()", "tower.tsx", "ui/scenes/tower.tsx"],
  ]);
  // A line for every use between two stars that are drawn; a tie for a function in two stops, and one along a repeated edit.
  expect(map.lines).toHaveLength(sky.edges.length);
  expect(map.ties.map((t) => [t.from, t.to, t.repeat ?? "same", t.within])).toEqual([
    ["0:ui/scenes/catapult.tsx#CatapultScene", "1:ui/scenes/catapult.tsx#CatapultScene", "same", false],
    ["0:ui/scenes/ghosttrain.tsx#GhostTrainScene", "1:ui/scenes/ghosttrain.tsx#GhostTrainScene", "same", false],
    ["1:ui/scenes/catapult.tsx#CatapultScene", "1:ui/scenes/ghosttrain.tsx#GhostTrainScene", "repeat:1", true],
    ["1:ui/scenes/ghosttrain.tsx#GhostTrainScene", "1:ui/scenes/tower.tsx#TowerScene", "repeat:1", true],
  ]);
  for (const l of [...map.lines, ...map.ties]) for (const n of l.d.match(/-?[\d.]+/g)!.map(Number)) expect(n).toBeGreaterThanOrEqual(0);
});

test("the tallest column is given cells until the map fits its box, and then only while a name still has room", () => {
  const titles = Array.from({ length: 3 }, (_, i) => `Stop ${i + 1}`);
  const stars = (counts: number[]) => skyOf(counts.map((n, i) => ({ edits: Array.from({ length: n }, (_, k) => `f${i}.ts#f${k}@1`) })),
    { pieces: counts.flatMap((n, i) => Array.from({ length: n }, (_, k) => piece(`f${i}.ts`, `f${k}`, "function", "new", k + 1, [[1, 0]]))), uses: [], callers: [], hubs: [] });
  // Room for four rows: the column of nine is widened until it's four rows or fewer, before any other.
  const tall = pageMap(stars([9, 2, 2]), titles, { width: 400, height: PAGE.head + PAGE.foot + 4 * PAGE.row });
  expect(tall.columns.map((c) => [c.per, c.rows])).toEqual([[3, 3], [1, 2], [1, 2]]);
  expect(tall.height).toBe(PAGE.head + 3 * PAGE.row + PAGE.foot);
  // With width to spare, columns go on widening while a cell stays wide enough to read a name in.
  const wide = pageMap(stars([4, 4, 4]), titles, { width: 1050, height: 700 });
  expect(wide.columns.map((c) => c.per)).toEqual([4, 3, 3]); // (an eleventh cell would be under 96 wide)
  expect(wide.cell).toBe(105);
  // A cell is never narrower than a name needs: with more stops than there's room for, the map is wider than its box.
  const many = pageMap(stars(Array.from({ length: 12 }, () => 1)), Array.from({ length: 12 }, (_, i) => `Stop ${i + 1}`), { width: 600, height: 500 });
  expect([many.cell, many.width]).toEqual([PAGE.minCell, 12 * PAGE.minCell]);
  // And with more stars than fit, taller: the page scrolls it.
  const deep = pageMap(stars([30]), ["One"], { width: 144, height: 300 });
  expect(deep.columns[0]).toMatchObject({ per: 2, rows: 15 });
  expect(deep.height).toBeGreaterThan(300);
  // A stop with no stars keeps its column; no stops at all is no map.
  expect(pageMap(stars([2, 0]), ["One", "Two"], BOX).columns.map((c) => c.rows)).toEqual([1, 0]);
  expect(pageMap({ stars: [], edges: [], repeats: [] }, [], BOX)).toEqual({ width: 0, height: 0, cell: 0, columns: [], stars: [], lines: [], ties: [] });
  // A few stars don't spread across the whole window: a cell has a widest, too.
  expect(pageMap(stars([1]), ["One"], BOX)).toMatchObject({ cell: PAGE.maxCell, width: PAGE.maxCell });
});

test("a column's title is broken between words onto two lines, and what doesn't fit is cut", () => {
  expect(headLines("Rigs stand on levelled ground", 24)).toEqual(["Rigs stand on levelled", "ground"]);
  expect(headLines("Catapult arm carries its parts", 10)).toEqual(["Catapult", "arm carri…"]);
  expect(headLines("Uninterruptible", 8)).toEqual(["Uninter…"]);
  expect(headLines("Uninterruptible scenes end", 8)).toEqual(["Uninter…", "scenes …"]);
  expect(headLines("", 8)).toEqual([]);
  expect(headLines("One two three", 40)).toEqual(["One two three"]);
});

test("both walkthroughs a live model built fit one screen at 1440×900 when folded, with nothing overlapping", () => {
  for (const [lean, stops, stars] of [[LIVE_952, 6, 58], [LIVE_999, 9, 78]] as const) {
    const w = live(lean);
    expect(w.stops).toHaveLength(stops);
    const sky = skyOf(w.stops, w.facts);
    expect(sky.stars).toHaveLength(stars);
    const map = pageMap(sky, w.stops.map((s) => s.title), BOX);
    expect(map.width).toBeLessThanOrEqual(BOX.width);
    expect(map.height).toBeLessThanOrEqual(BOX.height);
    expect(map.cell).toBeGreaterThanOrEqual(PAGE.minCell);
    expect(map.stars).toHaveLength(sky.stars.length);
    expect(overlaps(map)).toEqual([]);
    expect(pageMap(skyOf(w.stops, w.facts), w.stops.map((s) => s.title), BOX)).toEqual(map);
    // Unfolded, every piece is a star and the map is taller than the screen: it scrolls, and still nothing overlaps.
    const all = pageMap(skyOf(w.stops, w.facts, { fold: false }), w.stops.map((s) => s.title), BOX);
    expect(all.stars.length).toBeGreaterThan(map.stars.length);
    expect(overlaps(all)).toEqual([]);
  }
  // #999 is the one where a function serves two stops (its level, then its own stop's fix) and one edit is pasted into seven scenes.
  const w = live(LIVE_999), sky = skyOf(w.stops, w.facts);
  expect(sky.stars.filter((s) => s.also).map((s) => `${s.stop + 1} ${s.name}`)).toEqual(["1 CatapultScene()", "1 GhostTrainScene()", "1 TowerScene()", "7 CatapultScene()", "8 TowerScene()", "9 GhostTrainScene()"]);
  expect(sky.repeats.map((r) => [r.lines, r.stars.length])).toEqual([[2, 7]]);
});

test("a map that fits its box is never a fraction wider than it, at any width", () => {
  for (const lean of [LIVE_952, LIVE_999]) {
    const w = live(lean), sky = skyOf(w.stops, w.facts), titles = w.stops.map((s) => s.title);
    for (let width = 640; width <= 1700; width += 7) {
      const map = pageMap(sky, titles, { width, height: 733 });
      if (map.cell > PAGE.minCell) expect(map.width, `at ${width}`).toBeLessThanOrEqual(width);
    }
  }
});

test("two unchanged callers of one name in one file are one star, with both's lines", () => {
  const sky = skyOf(LARGE.stops, { ...LARGE_FACTS, callers: [
    { name: "render", kind: "method", file: "ui/a.ts", line: 4, test: false, uses: ["ui/scenes/catapult.tsx#arm"] },
    { name: "render", kind: "method", file: "ui/a.ts", line: 40, test: false, uses: ["ui/scenes/catapult.tsx#LEVEL"] },
  ] as typeof LARGE_FACTS.callers });
  const id = "0:uses:ui/a.ts#render()";
  expect(sky.stars.filter((s) => s.id === id)).toHaveLength(1);
  expect(sky.edges.filter((e) => e.from === id).map((e) => e.to).sort()).toEqual(["0:ui/scenes/catapult.tsx#LEVEL", "0:ui/scenes/catapult.tsx#arm"]);
});
