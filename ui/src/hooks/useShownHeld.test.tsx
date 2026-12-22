// What the page tells the server it has shown you: a held change's line, on the screen, in a window
// you can see, for a second. The browser's part (what's in view) is a stand-in the test speaks for.
import { act, cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import type { Brief, CampState } from "../types/camp.ts";
import { AutoChanges } from "../settings/AutoChanges.tsx";
import { BriefMemory } from "../components/BriefMemory.tsx";

type Tell = (seen: { intersectionRatio: number }[]) => void;
const watched = new Map<Element, Tell>();
const posts: { path: string; body: any }[] = [];
let answers: number[] = [], shownWindow: DocumentVisibilityState = "visible";
beforeEach(() => {
  vi.useFakeTimers();
  posts.length = 0; answers = []; shownWindow = "visible"; watched.clear();
  vi.spyOn(document, "visibilityState", "get").mockImplementation(() => shownWindow);
  vi.stubGlobal("fetch", vi.fn(async (path: string, init?: RequestInit) => { posts.push({ path, body: JSON.parse(String(init?.body ?? "{}")) }); return new Response(JSON.stringify({ ok: true }), { status: answers.shift() ?? 200 }); }));
  vi.stubGlobal("IntersectionObserver", class {
    mine: Element[] = [];
    constructor(readonly tell: Tell) {}
    observe(el: Element) { this.mine.push(el); watched.set(el, this.tell); }
    disconnect() { for (const el of this.mine) watched.delete(el); }
  });
});
afterEach(async () => { await vi.runOnlyPendingTimersAsync(); cleanup(); vi.unstubAllGlobals(); vi.restoreAllMocks(); vi.useRealTimers(); });

const go = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));
const view = (ratio: number) => { for (const tell of [...watched.values()]) tell([{ intersectionRatio: ratio }]); };
const window_ = (v: DocumentVisibilityState) => { shownWindow = v; document.dispatchEvent(new Event("visibilitychange")); };
const change = (id: string, until?: string) => ({ id, where: "about", name: "Camp-wide rules", says: `Added a rule: "${id}"`, why: "strong evidence", ...(until ? { until } : {}) });
const auto = (...held: ReturnType<typeof change>[]) => ({ setting: "notes+rules", changes: [], held, breakers: [], trust: [] }) as unknown as NonNullable<CampState["memoryAuto"]>;
const show = (...held: ReturnType<typeof change>[]) => render(<AutoChanges auto={auto(...held)} refresh={() => {}} />);

test("held changes in view for a second are said to be shown, together, and once", async () => {
  show(change("p1"), change("p2"), change("p3", new Date(Date.now() + 3_600_000).toISOString()));
  expect(screen.getAllByText(/applies 24 hours after you're first shown it, unless you say no$/)).toHaveLength(2);
  expect(watched.size).toBe(2); // one whose day is running isn't watched
  view(1);
  await go(900);
  expect(posts).toEqual([]);
  await go(400);
  expect(posts).toEqual([{ path: "/api/memory/shown", body: { ids: ["p1", "p2"] } }]);
  await go(60_000);
  expect(posts).toHaveLength(1);
});

test("off the screen, scrolled past, or behind another tab, it isn't", async () => {
  show(change("p1"));
  view(0);
  await go(5000);
  view(1); await go(500); view(0.2); // scrolled past
  await go(5000);
  window_("hidden"); view(1);
  await go(5000);
  expect(posts).toEqual([]);
  window_("visible");
  await go(1300);
  expect(posts.map((p) => p.body)).toEqual([{ ids: ["p1"] }]);
});

test("a page closed before the second is up says nothing", async () => {
  const page = show(change("p1"));
  view(1);
  await go(500);
  page.unmount();
  await go(5000);
  expect(posts).toEqual([]);
});

test("one the server didn't take is said again", async () => {
  answers = [500];
  show(change("p1"));
  view(1);
  await go(1300);
  expect(posts).toHaveLength(1);
  await go(31_000);
  expect(posts.map((p) => p.body)).toEqual([{ ids: ["p1"] }, { ids: ["p1"] }]);
});

test("a browser that can't tell what's in view never starts a day", async () => {
  vi.stubGlobal("IntersectionObserver", undefined);
  show(change("p1"));
  await go(5000);
  expect(posts).toEqual([]);
});

test("the morning brief: a change still held is watched and says when it applies; one answered since isn't", async () => {
  const memory = { changed: [], held: [change("p1"), change("p2")], asks: 0 } as unknown as Brief["memory"];
  render(<BriefMemory memory={memory} S={{ memoryAuto: auto(change("p1")) } as CampState} onOpenMemory={() => {}} />);
  expect(screen.getByText(/applies on its own/).textContent).toBe("Camp-wide rules · applies on its own 24 hours after you're first shown it, unless you say no");
  expect(screen.getByText("Answered")).toBeTruthy();
  expect([...watched.keys()].map((el) => el.textContent)).toEqual([expect.stringMatching(/^Added a rule: "p1" .*unless you say no$/)]); // its words, not only when it applies
  view(1);
  await go(1300);
  expect(posts.map((p) => p.body)).toEqual([{ ids: ["p1"] }]);
});
