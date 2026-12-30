// The Walkthrough's map, worked out (layout.ts): which stars a change draws, by the map's rules,
// and where the card's small map puts one stop's.
import { expect, test } from "vitest";
import { skyOf, smallMap, starName, starRadius, starTitle, type Star } from "./layout.ts";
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
  // The second stop has one test: it's drawn as itself.
  expect(named(sky.stars.filter((s) => s.stop === 1))).toEqual(["changed CatapultScene()", "changed GhostTrainScene()", "changed TowerScene()", "new it ends at once with no room"]);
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
  expect(smallMap({ stars: [], edges: [] })).toEqual({ width: 560, height: 0, stars: [], lines: [] });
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
