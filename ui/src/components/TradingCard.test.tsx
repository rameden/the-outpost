// A crew member's trading card: what it says, how rich its foil is, its front drawn as a picture, and
// the card itself on their page: opened from About, flipped, and saved.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
import { tradingCards } from "../stores/prefs.store.ts";
import type { AgentDetail } from "../types/camp.ts";
import { took } from "../utils/format.ts";
import { FOIL_AT, GROUND, PICTURE, SPARKS, cardOf, deepened, drawCard, foilLine, foilOf, pictureName, shortRole } from "../utils/tradingcard.ts";
import { setWords } from "../utils/words.ts";
import { About } from "./About.tsx";
import { TradingCard } from "./TradingCard.tsx";

afterEach(() => { cleanup(); setWords(undefined); vi.restoreAllMocks(); localStorage.clear(); });

const css = readFileSync(join(__dirname, "..", "styles", "trading-card.css"), "utf8");
const counts = { finished: 32, best: 12, second: 0, long: 0, jobs: 0, projects: 2, skilled: 0, company: 0, ups: 0 };
const at = "2026-11-02T10:00:00.000Z";
const THREE = [{ badge: "first", step: 1, at, seen: true }, { badge: "veteran", step: 1, at, seen: true }, { badge: "roll", step: 1, at, seen: true }, { badge: "roll", step: 2, at, seen: true }];
const SEVEN = [...THREE, ...["secondwind", "longmarch", "nightwatch", "travelled"].map((badge) => ({ badge, step: 1, at, seen: true }))];
const scout = (earned: unknown[] | null = THREE, more: Record<string, unknown> = {}) => ({
  id: "scout", name: "Scout", emoji: "🔭", role: "Research: searches the web and reads files", personality: "Curious and skeptical.", handles: "Research", notFor: "Writing",
  model: "claude-sonnet-5", effort: "medium", defaultModel: "claude-sonnet-5", defaultEffort: "medium", xp: 320, overridden: false, aliases: [], tools: [], skills: [],
  stats: { runs: 40, done: 32, successRate: 80, cost: 0, guessed: 0, avgSeconds: 60, lastActive: null }, sessions: [], runs: [],
  badges: earned && { shown: "on", streak: 7, counts, earned }, ...more,
}) as unknown as AgentDetail;

test("the foil comes with badges: none, then a sheen, then the full foil, and the line under the card says what's next", () => {
  expect([0, FOIL_AT[0] - 1, FOIL_AT[0], FOIL_AT[1] - 1, FOIL_AT[1], 10].map(foilOf)).toEqual([0, 0, 1, 1, 2, 2]);
  expect(foilLine(1)).toBe("A matte card. The foil comes with 3 badges.");
  expect(foilLine(3)).toBe("A rainbow sheen. Sparkles and a gold edge come with 7 badges.");
  expect(foilLine(9)).toBe("Full foil: a rainbow sheen, sparkles and a gold edge.");
});

test("a card is read from what their page has: the front's few words and the back's figures and badges", () => {
  expect(shortRole("Research: searches the web and reads files")).toBe("Research");
  expect(shortRole("Finds things out")).toBe("Finds things out");
  expect(cardOf(scout())).toEqual({
    name: "Scout", role: "Research", level: "Lv 7", count: 3, badges: "3 badges", foil: 1, streak: "7 in a row", runs: "40 runs",
    stats: [["Runs", "40"], ["Finished", "80%"], ["Average run", took(60)], ["Streak", "7, best 12"]],
    earned: ["First Steps", "Veteran I", "On a Roll II"], line: "Curious and skeptical.",
  });
  const fresh = cardOf(scout([], { xp: 0, stats: { runs: 1, done: 0, successRate: null, cost: 0, guessed: 0, avgSeconds: null, lastActive: null } }));
  expect(fresh).toMatchObject({ level: "Lv 1", count: 0, badges: "0 badges", foil: 0, runs: "1 run", earned: [] });
  expect(fresh.stats.slice(1, 3)).toEqual([["Finished", "–"], ["Average run", "–"]]);
});

// A canvas that only writes down what it's asked to draw. Like a real one, it keeps a colour it doesn't know as it was.
function pen() {
  const calls: unknown[][] = [];
  const stops: unknown[][] = [];
  const kept: Record<string, unknown> = { fillStyle: "#000000" };
  const g = new Proxy(kept, {
    get(_, key: string) {
      if (key in kept) return kept[key];
      if (key === "measureText") return (text: string) => ({ width: text.length * 10 });
      if (key === "createLinearGradient") return () => ({ addColorStop: (...stop: unknown[]) => { stops.push(stop); } });
      return (...args: unknown[]) => { calls.push([key, ...args]); };
    },
    set(_, key: string, value) {
      if (key === "fillStyle" && typeof value === "string" && !/^(#[0-9a-f]{6}|rgba\(.*\))$/i.test(value)) return true;
      kept[key] = value;
      return true;
    },
  });
  const words = () => calls.filter((c) => c[0] === "fillText").map((c) => c[1]);
  return { g: g as unknown as CanvasRenderingContext2D, calls, stops, words };
}

test("the picture is the front: their colour deepening, their mark, the chips and the foot, with the foil they've earned", () => {
  expect(PICTURE.w / PICTURE.h).toBeCloseTo(5 / 7);
  expect(pictureName("Scout")).toBe("scout-trading-card.png");
  expect(pictureName("Chief Engineer!")).toBe("chief-engineer-trading-card.png");
  expect(pictureName("🔭")).toBe("crew-trading-card.png");
  expect(deepened("#3f7d3a", 1)).toBe("#3f7d3a");
  expect(deepened("#3f7d3a", 0)).toBe("#1b1308");

  const sheen = pen();
  const mark = {} as CanvasImageSource;
  drawCard(sheen.g, cardOf(scout()), { colour: "#3f7d3a", mark });
  expect(sheen.stops.slice(0, 3)).toEqual(GROUND.map(([where, share]) => [where, deepened("#3f7d3a", share)]));
  expect(sheen.calls.find((c) => c[0] === "drawImage")?.[1]).toBe(mark);
  expect(sheen.words()).toEqual(["3 BADGES", "LV 7", "RESEARCH", "Scout", "7 IN A ROW", "40 RUNS"]);
  expect(sheen.stops.length).toBeGreaterThan(3); // the sheen's own band
  expect(sheen.calls.some((c) => c[0] === "arc" || c[0] === "stroke")).toBe(false); // no sparkles or gold edge yet

  const full = pen();
  drawCard(full.g, cardOf(scout(SEVEN)), { colour: "#3f7d3a", mark });
  expect(full.calls.filter((c) => c[0] === "arc")).toHaveLength(SPARKS.length);
  expect(full.calls.filter((c) => c[0] === "stroke")).toHaveLength(1);

  // A matte card has neither, and someone with no drawing has their emoji; a colour the canvas can't read is the camp's amber.
  const matte = pen();
  drawCard(matte.g, cardOf(scout([])), { colour: "not a colour", emoji: "🔭" });
  expect(matte.stops).toEqual(GROUND.map(([where, share]) => [where, deepened("#9e5c0c", share)]));
  expect(matte.calls.some((c) => c[0] === "drawImage")).toBe(false);
  expect(matte.words()[0]).toBe("🔭");
});

test("the card shows its front, and Flip or a press on it turns it over to the figures", () => {
  const onClose = vi.fn();
  render(<TradingCard a={scout()} onClose={onClose} />);
  const dialog = screen.getByRole("dialog", { name: "Trading card" });
  const card = dialog.querySelector<HTMLElement>(".tcard")!;
  const [front, back] = [card.querySelector(".tcard-front")!, card.querySelector(".tcard-back")!];
  expect(card.className).toBe("tcard tcard--foil1");
  expect(card.style.getPropertyValue("--tc")).toBe("var(--c-scout)");
  expect(front.textContent).toBe("3 badgesLv 7ResearchScout7 in a row40 runs");
  expect(front.querySelector("svg.tcard-mark")).toBeTruthy();
  expect([front.getAttribute("aria-hidden"), back.getAttribute("aria-hidden")]).toEqual(["false", "true"]);
  expect(dialog.querySelector(".tcard-note")!.textContent).toBe(foilLine(3));

  fireEvent.click(screen.getByRole("button", { name: "Flip for stats" }));
  expect(card.className).toBe("tcard tcard--foil1 is-flipped");
  expect([front.getAttribute("aria-hidden"), back.getAttribute("aria-hidden")]).toEqual(["true", "false"]);
  expect(back.textContent).toContain("First Steps · Veteran I · On a Roll II");
  expect(back.textContent).toContain("Curious and skeptical.");
  expect(screen.getByRole("button", { name: "Show the front" }).getAttribute("aria-pressed")).toBe("true");

  fireEvent.click(card);
  expect(card.className).toBe("tcard tcard--foil1");
  fireEvent.click(screen.getByRole("button", { name: "Close" }));
  expect(onClose).toHaveBeenCalled();
});

test("someone with no drawing has their emoji on the card, and a full foil is said under it", () => {
  render(<TradingCard a={scout(SEVEN, { id: "ada", name: "Ada" })} onClose={() => {}} />);
  const card = document.querySelector<HTMLElement>(".tcard")!;
  expect(card.className).toBe("tcard tcard--foil2");
  expect(card.style.getPropertyValue("--tc")).toBe("var(--c-other)");
  expect(card.querySelector(".tcard-emoji")!.textContent).toBe("🔭");
  expect(card.querySelector(".tcard-mark")).toBeNull();
  expect(document.querySelector(".tcard-note")!.textContent).toBe(foilLine(7));
});

test("where a picture can't be made, Save as a picture says so under the card", async () => {
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(null);
  render(<TradingCard a={scout()} onClose={() => {}} />);
  fireEvent.click(screen.getByRole("button", { name: "Save as a picture" }));
  const note = await screen.findByText("No 2D canvas here");
  expect(note.getAttribute("data-tone")).toBe("bad");
});

test("About has the way to the card under their badges, and none with badges off", async () => {
  const off = render(<About a={scout(null)} />);
  expect(screen.queryByRole("button", { name: "Show their card" })).toBeNull();
  off.unmount();
  render(<About a={scout()} />);
  expect(screen.queryByRole("dialog")).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Show their card" }));
  const dialog = await screen.findByRole("dialog", { name: "Trading card" });
  expect(dialog.querySelector(".tcard-name")!.textContent).toBe("Scout");
});

test("with trading cards switched off in Appearance, About has no way to one, and switching them on brings it back", () => {
  tradingCards.set(false);
  render(<About a={scout()} />);
  expect(screen.getByRole("list", { name: "The Scout's badges" })).toBeTruthy(); // their badges are still there
  expect(screen.queryByRole("button", { name: "Show their card" })).toBeNull();
  expect(screen.queryByText("Trading card")).toBeNull();
  act(() => tradingCards.set(true));
  expect(screen.getByRole("button", { name: "Show their card" })).toBeTruthy();
});

test("the card's words follow the theme pack that's on", () => {
  setWords("starship", [{ id: "starship", words: { crew: "bridge crew", quest: "mission", quests: "missions", camp: "ship", expedition: "voyage" }, badges: { badge: "commendation", streak: "run" } }]);
  const card = cardOf(scout());
  expect(card.badges).toBe("3 commendations");
  expect(card.stats[3][0]).toBe("Run");
  expect(foilLine(1)).toBe("A matte card. The foil comes with 3 commendations.");
});

test("with less motion asked for, the foil rests and the card turns over at once", () => {
  const less = css.slice(css.indexOf("@media (prefers-reduced-motion: reduce)"));
  expect(less).toContain(".tcard-in { transition: none; }");
  expect(less).toContain(".tcard .tcard-foil, .tcard .tcard-spark { animation: none; }");
});
