// The Walkthrough's page (Walkthrough.tsx): what it shows of a kept walkthrough and says of its state,
// the keys, the trail, Play to the last stop, and the one place that says when a stop is finished.
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import type { WalkStatus } from "../../../src/shared/walkthrough.ts";
import { WALK_CHANGED } from "../services/bus.service.ts";
import { Button, Input } from "../parts/parts.tsx";
import { byTheClock, STOP_MS, type Saying } from "./play.ts";
import { Walkthrough } from "./Walkthrough.tsx";
import { LARGE, SMALL, status } from "./walkthrough.fixtures.ts";
import { forgetWalksForTests } from "./walks.ts";

const AT = { link: "web", path: "/r/web-tally" };
const C = "ui/scenes/catapult.tsx", W = "ui/scenes/tower.tsx";
const calls: { url: string; body?: any }[] = [];
let now: WalkStatus | { refuse: number; error: string };
let after: WalkStatus | null = null;
beforeEach(() => {
  calls.length = 0; after = null;
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
    const body = init?.body ? JSON.parse(String(init.body)) : undefined;
    calls.push({ url, body });
    if (body && after) now = after;
    if ("refuse" in now) return new Response(JSON.stringify({ error: now.error }), { status: now.refuse });
    return new Response(JSON.stringify(body ? { ok: true, ...now } : now));
  }));
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.useRealTimers(); forgetWalksForTests(); });

// A stop is finished when the test says so: what Play is told, and what it was told to drop.
const said: { stop: number; done: () => void; dropped: boolean }[] = [];
const saying: Saying = (stop, done) => { const one = { stop, done, dropped: false }; said.push(one); return () => { one.dropped = true; }; };
const finish = () => act(() => said.at(-1)!.done());
const onClose = vi.fn();
beforeEach(() => { said.length = 0; onClose.mockClear(); });

const show = async (s: typeof now = status(LARGE), step?: React.ReactNode) => {
  now = s;
  render(<Walkthrough at={AT} branch="by-step" step={step} saying={saying} onClose={onClose} />);
  await act(async () => {});
};
const page = () => screen.getByRole("dialog");
const key = (k: string, on: Element = document.activeElement ?? document.body, more: KeyboardEventInit = {}) => fireEvent.keyDown(on, { key: k, ...more });
const at = () => within(screen.getByRole("list", { name: "The stops, in order" })).getAllByRole("button").find((b) => b.getAttribute("aria-current") === "step")!.textContent;
const play = () => screen.getByRole("button", { name: /^(Play|Pause)$/ });
const star = (id: string) => page().querySelector<SVGGElement>(`.walk-node[data-id="${id}"]`)!;
const stars = () => page().querySelectorAll(".walk-node").length;

test("it opens over the page on the first stop: the title, the branch and the counts, the map, the stop's words and the trail", async () => {
  await show();
  expect(page().getAttribute("aria-label")).toBe("Walkthrough of steady-rigs: the change as a map, stop by stop");
  expect(page().parentElement).toBe(document.body); // over everything, wherever its card is in the conversation
  expect(screen.getByRole("heading", { level: 2 }).textContent).toBe(LARGE.title);
  expect(page().querySelector(".walk-top-meta")!.textContent).toMatch(/^steady-rigs at bbbbbbb · \d+ files, \+\d+ −\d+ · 11 stars · 4 unchanged · 11 lines$/);
  expect(screen.getByRole("group", { name: /^The map of the change: 11 changed pieces in 2 stops/ })).toBeTruthy();
  expect(screen.getByRole("complementary", { name: "Stop 1 of 2" }).textContent).toContain("Rigs stand on levelled ground");
  expect(within(screen.getByRole("list", { name: "The stops, in order" })).getAllByRole("button").map((b) => b.textContent)).toEqual(["1Rigs stand on levelled ground", "2Over at once when there's no room"]);
  expect(at()).toBe("1Rigs stand on levelled ground");
  // Checked, and nothing it has no cause to say; always whose words these are.
  expect(screen.getByText("Checked against the diff")).toBeTruthy();
  expect(page().querySelector(".walk-says")).toBeNull();
  expect(screen.getByText("A model's reading of the diff. The names are checked against the change; the sentences aren't.")).toBeTruthy();
  // The keyboard starts on Play, so Enter walks it.
  expect(document.activeElement).toBe(play());
  expect(calls.map((c) => c.url)).toEqual(["/api/walkthrough?link=web&path=%2Fr%2Fweb-tally"]);
});

test("left and right move between stops and stop at the ends, wherever the keyboard is: after a click on a button, and on nothing at all", async () => {
  await show();
  key("ArrowRight");
  expect(at()).toBe("2Over at once when there's no room");
  expect(screen.getByRole("complementary", { name: "Stop 2 of 2" })).toBeTruthy();
  key("ArrowRight");
  expect(at()).toMatch(/^2/); // the last stop: no further
  key("ArrowLeft"); key("ArrowLeft");
  expect(at()).toMatch(/^1/);
  // Straight after a click on a stop's button, with the keyboard on that button.
  const second = within(screen.getByRole("list", { name: "The stops, in order" })).getAllByRole("button")[1];
  second.focus(); fireEvent.click(second);
  expect(at()).toMatch(/^2/);
  key("ArrowLeft", second);
  expect(at()).toMatch(/^1/);
  // On the tick box, which has no use for an arrow.
  const fold = screen.getByRole("checkbox", { name: "Fold tests, types and imports" });
  fold.focus(); key("ArrowRight", fold);
  expect(at()).toMatch(/^2/);
  // With the keyboard on nothing: the button it was on went as it was pressed.
  (document.activeElement as HTMLElement).blur();
  expect(document.activeElement).toBe(document.body);
  key("ArrowLeft", document.body);
  expect(at()).toMatch(/^1/);
  // A shortcut of the browser's or the system's isn't one of these.
  key("ArrowRight", document.body, { metaKey: true }); key("ArrowRight", document.body, { altKey: true }); key("ArrowRight", document.body, { ctrlKey: true });
  expect(at()).toMatch(/^1/);
});

test("only somewhere you type keeps the keys to itself", async () => {
  await show(status(LARGE), <Input aria-label="A note" />);
  const box = screen.getByRole("textbox", { name: "A note" });
  box.focus();
  key("ArrowRight", box); key("p", box); key(" ", box);
  expect(at()).toMatch(/^1/);
  expect(play().getAttribute("aria-pressed")).toBe("false");
  expect(said).toHaveLength(0);
});

test("Next stop at the last stop goes dead under the keyboard, and the keyboard stays in the page", async () => {
  await show();
  const next = screen.getByRole("button", { name: "Next stop" });
  next.focus(); fireEvent.click(next);
  expect(at()).toMatch(/^2/);
  expect((next as HTMLButtonElement).disabled).toBe(true);
  expect(document.activeElement).toBe(page());
  key("ArrowLeft");
  expect(at()).toMatch(/^1/);
});

test("picking a star shows its piece and goes to its stop; Escape steps back from it, and then closes the page", async () => {
  await show();
  fireEvent.click(star(`1:${W}#TowerScene`));
  expect(at()).toMatch(/^2/); // its stop
  const piece = screen.getByRole("complementary", { name: "The piece you picked" });
  expect(within(piece).getByRole("heading", { name: "TowerScene()" })).toBeTruthy();
  expect(star(`1:${W}#TowerScene`).getAttribute("aria-pressed")).toBe("true");
  // A row of the panel goes to that star, in its own stop.
  fireEvent.click(within(piece).getByRole("button", { name: /^LEVEL/ }));
  expect(at()).toMatch(/^1/);
  expect(within(screen.getByRole("complementary")).getByRole("heading", { name: "LEVEL" })).toBeTruthy();
  key("Escape");
  expect(onClose).not.toHaveBeenCalled();
  expect(screen.getByRole("complementary", { name: "Stop 1 of 2" })).toBeTruthy();
  expect(page().querySelector(".walk-ring")).toBeNull();
  key("Escape");
  expect(onClose).toHaveBeenCalledTimes(1);
  // Moving to another stop lets the star go; the close button closes.
  fireEvent.click(star(`0:${C}#arm`));
  key("ArrowRight");
  expect(screen.getByRole("complementary", { name: "Stop 2 of 2" })).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Close the walkthrough" }));
  expect(onClose).toHaveBeenCalledTimes(2);
});

test("Play walks the stops in order, moving on when each is said to be finished, and stops at the last", async () => {
  await show();
  key("p");
  expect(play().getAttribute("aria-pressed")).toBe("true");
  expect(play().textContent).toBe("Pause");
  expect(said.map((s) => s.stop)).toEqual([0]);
  await finish();
  expect(at()).toMatch(/^2/);
  expect(said.map((s) => s.stop)).toEqual([0, 1]);
  await finish();
  expect(at()).toMatch(/^2/); // it stays on the last stop
  expect(play().getAttribute("aria-pressed")).toBe("false");
  expect(play().textContent).toBe("Play");
  expect(said).toHaveLength(2);
  // Play at the last stop starts from the first again; the button does what P does.
  fireEvent.click(play());
  expect(at()).toMatch(/^1/);
  expect(said.at(-1)).toMatchObject({ stop: 0, dropped: false });
  // Pausing drops what was being said: a stop that finishes after that moves nothing.
  key("P");
  expect(play().getAttribute("aria-pressed")).toBe("false");
  expect(said.at(-1)!.dropped).toBe(true);
});

test("moving by hand, or picking a star, ends Play; Space plays too, except on a button, where it presses", async () => {
  await show();
  (document.activeElement as HTMLElement).blur();
  key(" ", document.body);
  expect(play().getAttribute("aria-pressed")).toBe("true");
  key("ArrowRight", document.body);
  expect(at()).toMatch(/^2/);
  expect(play().getAttribute("aria-pressed")).toBe("false");
  expect(said.at(-1)!.dropped).toBe(true);
  key("p", document.body);
  expect(at()).toMatch(/^1/); // from the last stop: the first again
  fireEvent.click(star(`0:${C}#arm`));
  expect(play().getAttribute("aria-pressed")).toBe("false");
  // Playing lets a picked star go, so the stop's words are what's read.
  key("p", document.body);
  expect(screen.getByRole("complementary", { name: "Stop 1 of 2" })).toBeTruthy();
  key("p", document.body);
  const before = said.length;
  key(" ", screen.getByRole("button", { name: "Next stop" })); // the browser presses the button; the page doesn't also play
  key(" ", star(`0:${C}#arm`));
  expect(said).toHaveLength(before);
  expect(play().getAttribute("aria-pressed")).toBe("false");
});

test("by the clock, a stop is finished after its time, and not at all once it's dropped", () => {
  vi.useFakeTimers();
  const done = vi.fn();
  byTheClock(0, done);
  vi.advanceTimersByTime(STOP_MS - 1);
  expect(done).not.toHaveBeenCalled();
  vi.advanceTimersByTime(1);
  expect(done).toHaveBeenCalledTimes(1);
  const drop = byTheClock(1, done);
  drop();
  vi.advanceTimersByTime(STOP_MS * 2);
  expect(done).toHaveBeenCalledTimes(1);
});

test("one toggle unfolds everything: each test and type a star of its own, and a star that folds away is let go", async () => {
  await show();
  expect(stars()).toBe(15);
  const fold = screen.getByRole("checkbox", { name: "Fold tests, types and imports" }) as HTMLInputElement;
  expect(fold.checked).toBe(true);
  fireEvent.click(fold);
  expect(stars()).toBeGreaterThan(15);
  expect(star("0:tests")).toBeNull();
  const one = [...page().querySelectorAll<SVGGElement>(".walk-node")].find((g) => /the rig holds its level/.test(g.getAttribute("aria-label") ?? ""))!;
  fireEvent.click(one);
  expect(screen.getByRole("complementary", { name: "The piece you picked" })).toBeTruthy();
  fireEvent.click(fold);
  expect(stars()).toBe(15);
  expect(screen.getByRole("complementary", { name: "Stop 1 of 2" })).toBeTruthy(); // that test is in the fold again
  key("Escape");
  expect(onClose).toHaveBeenCalledTimes(1); // with nothing picked, Escape closes
});

test("the next step the card sits beside is on the page too", async () => {
  const push = vi.fn();
  await show(status(LARGE), <Button variant="primary" onClick={push}>Push</Button>);
  fireEvent.click(within(page()).getByRole("button", { name: "Push" }));
  expect(push).toHaveBeenCalledTimes(1);
});

test("it says what's true of what it shows: not checked, behind the branch with Build it again, and uncommitted edits left out", async () => {
  await show(status({ ...LARGE, checked: false, failed: ["Stop 1 names shout, which the facts don't have as a piece, a hub or a caller."] }, { behind: true, head: "c".repeat(40), uncommitted: 2 }));
  const says = page().querySelector<HTMLElement>(".walk-says")!;
  expect(screen.getByText("Not checked")).toBeTruthy(); // in the top bar, where Checked against the diff would be
  expect(within(says).getByText("Not checked.")).toBeTruthy();
  expect(within(says).getByText("Behind the branch.").closest(".pc-banner")!.textContent).toContain("This explains bbbbbbb. steady-rigs is at ccccccc now");
  expect(within(says).getByText("2 uncommitted files aren't in it: a walkthrough explains what's committed.")).toBeTruthy();
  after = status(LARGE, { state: "building", behind: true, head: "c".repeat(40) });
  fireEvent.click(within(within(says).getByText("Behind the branch.").closest(".pc-banner") as HTMLElement).getByRole("button", { name: "Build it again" }));
  await act(async () => {});
  expect(calls.filter((c) => c.body).map((c) => c.body)).toEqual([AT]);
  expect(within(page().querySelector<HTMLElement>(".walk-says")!).getByRole("status").textContent).toContain("Building it again for ccccccc");
  expect(screen.getByRole("group", { name: /^The map of the change/ })).toBeTruthy(); // the earlier one stays to read
});

test("a change of one stop is a page of one column, with nowhere to move to", async () => {
  await show(status(SMALL));
  expect(page().querySelectorAll(".walk-col")).toHaveLength(1);
  key("ArrowRight"); key("ArrowLeft");
  expect(at()).toBe(`1${SMALL.stops[0].title}`);
  key("p");
  await finish();
  expect(play().getAttribute("aria-pressed")).toBe("false");
});

test("with no walkthrough kept, or a folder the camp can't answer for, it says so and can be closed", async () => {
  await show(status(undefined));
  expect(screen.getByText("There's no walkthrough to show")).toBeTruthy();
  expect(screen.getByText("None is kept for by-step now. Its card in the conversation can build one.")).toBeTruthy();
  key("ArrowRight"); key("p"); // nothing to move in, and nothing breaks
  fireEvent.click(screen.getByRole("button", { name: "Close" }));
  expect(onClose).toHaveBeenCalledTimes(1);
  cleanup(); forgetWalksForTests();
  await show({ refuse: 404, error: "/r/web-tally isn't a worktree of links/web." });
  expect(screen.getByText("/r/web-tally isn't a worktree of links/web.")).toBeTruthy();
  key("Escape");
  expect(onClose).toHaveBeenCalledTimes(2);
});

test("Space on a star presses the star and nothing else: at the last stop it doesn't also start the walk again", async () => {
  await show();
  key("ArrowRight");
  const tower = star(`1:${W}#TowerScene`);
  tower.focus();
  key(" ", tower);
  expect(at()).toMatch(/^2/);
  expect(play().getAttribute("aria-pressed")).toBe("false");
  expect(said).toHaveLength(0);
  const piece = screen.getByRole("complementary", { name: "The piece you picked" });
  expect(within(piece).getByRole("heading", { name: "TowerScene()" })).toBeTruthy();
  expect(within(piece).getByRole("button", { name: "Stop 2: Over at once when there's no room" })).toBeTruthy();
  expect(piece.textContent).toContain("+ TowerScene 1.3"); // its diff is this stop's
});

test("a key held down plays once", async () => {
  await show();
  key("p", document.body);
  key("p", document.body, { repeat: true }); key(" ", document.body, { repeat: true });
  expect(play().getAttribute("aria-pressed")).toBe("true");
  expect(said).toHaveLength(1);
});

test("closing the page drops what Play was saying", async () => {
  await show();
  key("p");
  expect(said.at(-1)!.dropped).toBe(false);
  cleanup();
  expect(said.at(-1)!.dropped).toBe(true);
});

test("under a question or a menu open over it, the keys aren't the page's", async () => {
  await show();
  for (const over of [{ role: "alertdialog" }, { className: "pc-pop" }]) {
    const el = Object.assign(document.createElement("div"), over.className ? { className: over.className } : {});
    if (over.role) el.setAttribute("role", over.role);
    document.body.append(el);
    key("ArrowRight", document.body); key("p", document.body); key("Escape", document.body);
    expect(at()).toMatch(/^1/);
    expect(said).toHaveLength(0);
    expect(onClose).not.toHaveBeenCalled();
    el.remove();
  }
  key("ArrowRight", document.body);
  expect(at()).toMatch(/^2/);
});

test("built again with fewer stops while it's open: Play ends, and the page is on a stop there is", async () => {
  await show();
  key("ArrowRight");
  fireEvent.click(star(`1:${W}#TowerScene`));
  key("Escape"); key("p");
  expect(play().getAttribute("aria-pressed")).toBe("true");
  now = status({ ...SMALL, id: "w2", branch: "steady-rigs" }); // (a build has an id of its own)
  await act(async () => { window.dispatchEvent(new Event(WALK_CHANGED)); });
  expect(at()).toBe(`1${SMALL.stops[0].title}`);
  expect(play().getAttribute("aria-pressed")).toBe("false");
  expect(said.at(-1)!.dropped).toBe(true);
  expect(screen.getByRole("complementary", { name: "Stop 1 of 1" })).toBeTruthy();
});

test("a star that unfolding took away isn't picked again when it's folded back", async () => {
  await show();
  fireEvent.click(star("0:tests"));
  expect(screen.getByRole("complementary", { name: "The piece you picked" })).toBeTruthy();
  const fold = screen.getByRole("checkbox", { name: "Fold tests, types and imports" });
  fireEvent.click(fold);
  expect(screen.getByRole("complementary", { name: "Stop 1 of 2" })).toBeTruthy();
  fireEvent.click(fold);
  expect(star("0:tests")).toBeTruthy();
  expect(screen.getByRole("complementary", { name: "Stop 1 of 2" })).toBeTruthy();
});
