// Narration, worked out (narrate.ts): what's said at a stop, which words in it are names, and which
// stars are lit as the voice goes. Read on the scripts a live model wrote for #952 and #999.
import { describe, expect, it } from "vitest";
import { hasName, piecesOf } from "../../../src/shared/walkthrough.ts";
import { skyOf, type Star } from "./layout.ts";
import { LIVE_952, LIVE_999, live } from "./live.fixtures.ts";
import { SCRIPTS_952, SCRIPTS_999 } from "./live.scripts.fixtures.ts";
import { litAt, narration, spelledAsCode, wordsOf, type Narration } from "./narrate.ts";

const star = (name: string, stop = 0, more: Partial<Star> = {}): Star => ({ id: `${stop}:f.ts#${name}`, stop, mark: "new", name, file: "f.ts", line: 1, added: 1, removed: 0, count: 1, pieces: [`f.ts#${name}`], ...more });
/** The names a narration lights, as they're said. */
const lights = (n: Narration) => n.named.map((m) => n.text.slice(m.from, m.to));
const idsOf = (n: Narration) => [...new Set(n.named.flatMap((m) => m.stars))];

describe("a name from the code, said as words", () => {
  it("splits a name at its humps and its underscores", () => {
    expect(wordsOf("badgesShown")).toBe("badges shown");
    expect(wordsOf("AgentDrawer")).toBe("agent drawer");
    expect(wordsOf("BADGE_HOW")).toBe("badge how");
    expect(wordsOf("FADE")).toBe("fade");
    expect(wordsOf("Store.read")).toBe("store read");
    expect(wordsOf("useSceneBeat")).toBe("use scene beat");
  });
  it("says a run of capitals inside a name as it's written", () => {
    expect(wordsOf("parseURLParts")).toBe("parse URL parts");
    expect(wordsOf("toJSON")).toBe("to JSON");
  });
  it("knows which names no ordinary word is spelled like", () => {
    for (const n of ["badgesShown", "DanceOff", "STEP_MS", "FADE", "Store.read", "h2", "$el"]) expect(spelledAsCode(n), n).toBe(true);
    for (const n of ["count", "shelf", "Play", "About", "OK", "API", "a"]) expect(spelledAsCode(n), n).toBe(false);
  });
});

describe("which words are names", () => {
  const stars = [star("badgesShown()"), star("shelf()"), star("count()"), star("Play"), star("lines"), star("fullState()", 1), star("place", 1), star("Crew", 1)];

  it("says a name as words, drops its brackets and backticks, and remembers where it is", () => {
    const n = narration("The function `badgesShown()` builds it.  Then  badgesShown() returns nobody.", 0, stars);
    expect(n.text).toBe("The function badges shown builds it. Then badges shown returns nobody.");
    expect(lights(n)).toEqual(["badges shown", "badges shown"]);
    expect(n.named[0]).toEqual({ from: 13, to: 25, stars: ["0:f.ts#badgesShown()"] });
    expect(n.sentences).toEqual([{ from: 0, to: 36 }, { from: 37, to: 70 }]);
  });

  it("lights a name that can only be code wherever it's said, another stop's star when this stop has none", () => {
    expect(idsOf(narration("Then fullState adds it.", 0, stars))).toEqual(["1:f.ts#fullState()"]);
    expect(idsOf(narration("Then fullState adds it.", 1, stars))).toEqual(["1:f.ts#fullState()"]);
  });

  it("an ordinary word that is also a name doesn't light a star by accident", () => {
    // Lower case, with nothing pointing at it as code.
    expect(lights(narration("It gives a card its count, beside the shelf.", 0, stars))).toEqual([]);
    // Another stop's star is never lit by a plain word, even a capital one.
    expect(lights(narration("There's no place for the Crew here.", 0, stars))).toEqual([]);
  });

  it("lights a plain word where the script points at it as code", () => {
    expect(lights(narration("The function shelf lays them out.", 0, stars))).toEqual(["shelf"]);
    expect(lights(narration("So the shelf helper lays them out.", 0, stars))).toEqual(["shelf"]);
    expect(lights(narration("A helper called count adds them up.", 0, stars))).toEqual(["count"]);
    expect(lights(narration("It works. lines is now exported.", 0, stars))).toEqual(["lines"]);
    expect(lights(narration("Then `count` adds them, and shelf() draws.", 0, stars))).toEqual(["count", "shelf"]);
  });

  it("lights a capital name of this stop's own, where prose would have had none", () => {
    expect(lights(narration("Feasting and Play now read the beat.", 0, stars))).toEqual(["Play"]);
  });

  it("lights every star of a name the stop has two of, and a fold by a name folded into it", () => {
    const two = [star("keys", 0), { ...star("keys", 0), id: "0:g.ts#keys", file: "g.ts" }, star("3 types", 0, { id: "0:types", fold: "types", pieces: ["f.ts#Shown", "f.ts#BadgeStep"] })];
    const pieces = [{ id: "f.ts#Shown", name: "Shown", kind: "type" as const }, { id: "f.ts#BadgeStep", name: "BadgeStep", kind: "type" as const }];
    expect(idsOf(narration("The function keys times each walk, and BadgeStep says which.", 0, two, pieces))).toEqual(["0:f.ts#keys", "0:g.ts#keys", "0:types"]);
  });

  it("leaves alone what only looks like a name", () => {
    const n = narration("It reads index.html in 1.7 seconds, e.g. as JSON, on GitHub.", 0, stars);
    expect(n.text).toBe("It reads index.html in 1.7 seconds, e.g. as JSON, on GitHub.");
    expect(n.sentences.length).toBe(1); // (neither "1.7", "index.html" nor "e.g." ends a sentence)
    expect(narration("It costs $5 a day, i.e. nothing. It's the page's own.", 0, stars).text).toBe("It costs $5 a day, i.e. nothing. It's the page's own.");
  });

  it("a short star isn't lit by a piece of another word", () => {
    const short = [star("g"), star("s"), star("t"), star("md"), star("html")];
    for (const script of ["It reads it, e.g. as text.", "It isn't the page's own.", "It reads index.html and CLAUDE.md there."]) expect(lights(narration(script, 0, short)), script).toEqual([]);
  });

  it("lights a file's star by its whole name, said as it's written", () => {
    const files = [star("CLAUDE.md", 0, { file: "CLAUDE.md" }), star("index.html", 0, { file: "docs/index.html" })];
    const n = narration("It adds a line to CLAUDE.md and to index.html. The md and html are prose.", 0, files);
    expect(n.text).toBe("It adds a line to CLAUDE.md and to index.html. The md and html are prose.");
    expect(lights(n)).toEqual(["CLAUDE.md", "index.html"]);
  });

  it("lights a plain word set apart in quotes, and a call written with what it's handed", () => {
    expect(lights(narration("Then \u201clines\u201d is read, and 'count' after it.", 0, stars))).toEqual(["lines", "count"]);
    const n = narration("Then `shelf(badges, 3)` lays them out.", 0, stars);
    expect(n.text).toBe("Then shelf lays them out.");
    expect(lights(n)).toEqual(["shelf"]);
  });

  it("a kind word after a plain word points at it only where it can't be anything else", () => {
    expect(lights(narration("The lines called out above stay, and the count types the same.", 0, stars))).toEqual([]);
    expect(lights(narration("So the count function adds them.", 0, stars))).toEqual(["count"]);
  });

  it("has nothing to say for no script", () => {
    expect(narration("  ", 0, stars)).toEqual({ text: "", named: [], sentences: [] });
  });
});

describe("which stars are lit as the voice goes", () => {
  const stars = [star("CatapultScene()"), star("TowerScene()"), star("depthAt()"), star("saidAt()")];
  const n = narration("Now CatapultScene and TowerScene work it out from depthAt. A new saidAt gives the last line. The view renders nothing.", 0, stars);
  const at = (word: string) => n.text.indexOf(word);

  it("by word: a star lights at its name and stays lit to the end of its sentence", () => {
    expect(litAt(n, 0, true)).toEqual([]);
    expect(litAt(n, at("catapult scene"), true)).toEqual(["0:f.ts#CatapultScene()"]);
    expect(litAt(n, at("work"), true)).toEqual(["0:f.ts#CatapultScene()", "0:f.ts#TowerScene()"]);
    expect(litAt(n, at("depth at") + 3, true).length).toBe(3);
    expect(litAt(n, at("A new"), true)).toEqual([]);
    expect(litAt(n, at("gives"), true)).toEqual(["0:f.ts#saidAt()"]);
    expect(litAt(n, at("The view"), true)).toEqual([]);
  });

  it("by sentence: the stars a sentence names light as it starts", () => {
    expect(litAt(n, 0, false).length).toBe(3);
    expect(litAt(n, at("A new"), false)).toEqual(["0:f.ts#saidAt()"]);
    expect(litAt(n, n.text.length + 5, false)).toEqual([]);
  });

  it("a voice that reports a word from the space before it still lights it", () => {
    expect(litAt(n, at("catapult scene") - 1, true)).toEqual(["0:f.ts#CatapultScene()"]);
  });
});

describe.each([["#952", LIVE_952, SCRIPTS_952], ["#999", LIVE_999, SCRIPTS_999]] as const)("the live walkthrough of %s", (_name, lean, scripts) => {
  const w = live(lean);
  it("has a script for every stop", () => expect(scripts.length).toBe(w.stops.length));

  it.each([true, false])("every stop with a name to say lights one of its own stars (folded: %s)", (fold) => {
    const sky = skyOf(w.stops, w.facts, { fold });
    w.stops.forEach((_s, i) => {
      const n = narration(scripts[i], i, sky.stars, w.facts.pieces);
      const own = new Set(sky.stars.filter((x) => x.stop === i).map((x) => x.id));
      // (Phase 2's check: a stop's script names one of its own pieces, when it has any with a name.)
      const nameable = piecesOf(w.stops[i], w.facts).some(hasName);
      expect(idsOf(n).some((id) => own.has(id)), `stop ${i + 1}: ${scripts[i]}`).toBe(nameable);
      // Every star it lights is on the map, and every name is inside one sentence.
      for (const m of n.named) {
        expect(m.stars.every((id) => sky.stars.some((x) => x.id === id))).toBe(true);
        expect(n.sentences.some((x) => x.from <= m.from && m.to <= x.to)).toBe(true);
      }
      // Nothing of the code's spelling is left for the voice to trip on.
      expect(n.text).not.toMatch(/[`_]|\(\)|[a-z][A-Z]/);
      expect(n.sentences.length).toBeGreaterThan(1);
    });
  });
});

describe("the live scripts, name by name", () => {
  const read = (lean: typeof LIVE_952, scripts: readonly string[], stop: number) => { const w = live(lean), sky = skyOf(w.stops, w.facts); return narration(scripts[stop - 1], stop - 1, sky.stars, w.facts.pieces); };

  it("#952, stop 1: the three functions it's about", () => {
    const n = read(LIVE_952, SCRIPTS_952, 1);
    expect(n.text).toMatch(/^This is where the server decides what the page sees\. The function badges shown builds/);
    expect(lights(n)).toEqual(["badges shown", "full state", "member badges", "badges shown", "member badges"]);
  });
  it("#952, stop 4: \"its count\" is a count, not the function count", () => {
    expect(lights(read(LIVE_952, SCRIPTS_952, 4))).toEqual(["card badges", "badges line", "Crew", "Orbit", "Panel"]);
  });
  it("#952, stop 5: the function shelf is lit, \"shows the shelf\" isn't", () => {
    expect(lights(read(LIVE_952, SCRIPTS_952, 5))).toEqual(["shelf", "shelf items", "About", "agent drawer", "About"]);
  });
  it("#952, stop 6: \"the shelf\" and \"badge count\" light nothing of other stops", () => {
    expect(lights(read(LIVE_952, SCRIPTS_952, 6))).toEqual(["badge how", "badge how"]);
  });
  it("#999, stop 3: seven constants, and \"no place\" is no star", () => {
    expect(lights(read(LIVE_999, SCRIPTS_999, 3))).toEqual(["catapult", "ghost train", "confetti angels", "ball drop", "poppers", "sparklers", "champagne tower"]);
  });
  it("#999, stop 5: stylesheets and tests have no name to say, and it's still read", () => {
    const n = read(LIVE_999, SCRIPTS_999, 5);
    expect(n.named).toEqual([]);
    expect(n.text).toBe(SCRIPTS_999[4]);
  });
  it("#999, stop 8: a sentence that starts with a name in lower case", () => {
    expect(lights(read(LIVE_999, SCRIPTS_999, 8))).toEqual(["lines", "said at", "tower scene", "said at"]);
  });
});
