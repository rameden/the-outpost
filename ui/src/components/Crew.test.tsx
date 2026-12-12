// The crew bar: a slim strip by default, which opens up into the full cards and remembers which
// you chose. Either way a crew member opens their page, and shows what they're doing.
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { createFeedStore } from "../feed/store.ts";
import type { CampEvent, CampState } from "../types/camp.ts";
import { Crew, crewCenterOffset } from "./Crew.tsx";
import { setLook, wearPack } from "../stores/themes.store.ts";

const S = {
  xp: { Scout: 120 },
  characters: [
    { id: "quartermaster", name: "Quartermaster", emoji: "🧭", role: "Plans and dispatches", model: "claude-sonnet-5-5", effort: "high", maxTurns: 30, defaultMaxTurns: 30 },
    { id: "scout", name: "Scout", emoji: "🏹", role: "Finds things out", model: "claude-sonnet-5-5", effort: "medium", maxTurns: 20, defaultMaxTurns: 20 },
  ],
} as unknown as CampState;

beforeEach(() => { localStorage.clear(); vi.useFakeTimers(); });
afterEach(() => { cleanup(); act(() => setLook("")); vi.useRealTimers(); });

function show(store = createFeedStore()) {
  const onOpenAgent = vi.fn(), onOpenPicker = vi.fn(), onAdd = vi.fn();
  const r = render(<Crew S={S} store={store} pickerFor={null} onOpenAgent={onOpenAgent} onOpenPicker={onOpenPicker} onAdd={onAdd} />);
  return { ...r, store, onOpenAgent, onOpenPicker, onAdd, bar: () => r.container.querySelector(".crew")! };
}

test("it starts as a slim strip, and the Crew rail opens it up into cards", () => {
  const { bar } = show();
  expect(bar().classList.contains("slim")).toBe(true);
  const more = screen.getByRole("button", { name: "Show more about the crew" });
  expect(more.getAttribute("aria-expanded")).toBe("false");
  fireEvent.click(more);
  expect(bar().classList.contains("slim")).toBe(false);
  const less = screen.getByRole("button", { name: "Show less about the crew" });
  expect(less.getAttribute("aria-expanded")).toBe("true");
  fireEvent.click(less);
  expect(bar().classList.contains("slim")).toBe(true);
});

test("which one you chose is remembered", () => {
  const first = show();
  fireEvent.click(screen.getByRole("button", { name: "Show more about the crew" }));
  expect(localStorage.getItem("camp-crew")).toBe("cards");
  first.unmount();
  const again = show();
  expect(again.bar().classList.contains("slim")).toBe(false);
});

test("slim or not, a crew member opens their page, and the + adds one", () => {
  const { onOpenAgent, onAdd } = show();
  fireEvent.click(screen.getByRole("button", { name: "Open Scout's page" }));
  expect(onOpenAgent).toHaveBeenCalledWith("scout");
  fireEvent.click(screen.getByRole("button", { name: "Add a crew member" }));
  expect(onAdd).toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "Show more about the crew" }));
  fireEvent.click(screen.getByRole("button", { name: "Open Quartermaster's page" }));
  expect(onOpenAgent).toHaveBeenLastCalledWith("quartermaster");
});

test("the slim strip still says what each is doing: on hover always, and in the open while they work", () => {
  const { store } = show();
  const scout = screen.getByRole("button", { name: "Open Scout's page" });
  expect(scout.title).toContain("Scout: At camp");
  expect(scout.title).toContain("sonnet-5-5 · medium · Lv 3");
  expect(scout.classList.contains("active")).toBe(false);
  act(() => {
    store.apply({ type: "expedition_start", id: "e1", task: "Look into it", source: "user", thread: "e1", expeditionId: "e1", seq: 1, time: "2026-11-10T09:00:00Z" } as CampEvent);
    vi.advanceTimersByTime(50);
  });
  const qm = screen.getByRole("button", { name: "Open Quartermaster's page" });
  expect(qm.classList.contains("active")).toBe(true);
  expect(qm.querySelector(".member-status")?.textContent).toBe("Planning the expedition");
  expect(qm.title).toContain("Quartermaster: Planning the expedition");
});

test("a crew member with two quests out says so: a count by their name, and each quest's own line", () => {
  const store = createFeedStore();
  let seq = 0;
  const send = (...bodies: object[]) => act(() => { for (const b of bodies) store.apply({ ...b, seq: ++seq, time: new Date().toISOString() } as CampEvent); vi.advanceTimersByTime(20); });
  show(store);
  const scout = { who: "Scout", emoji: "🏹", depth: 1 };
  send({ type: "expedition_start", id: "A", task: "Two things", source: "user" },
    { type: "dispatch", ...scout, questId: "q1", expeditionId: "A", brief: "Backend: thread links" });
  const card = () => screen.getByRole("button", { name: "Open Scout's page" });
  expect(card().querySelector(".member-count")).toBeNull(); // one quest out reads as it always has
  send({ type: "dispatch", ...scout, questId: "q2", expeditionId: "A", brief: "Studio UI: Share in the menu" },
    { type: "tool", ...scout, tool: "grep", input: "{}", questId: "q1", expeditionId: "A" });
  expect(card().querySelector(".member-count")!.textContent).toBe("×2");
  expect(card().querySelector(".member-status")!.textContent).toBe("2 quests out");
  expect(card().title).toContain("• Backend: thread links: Using grep\n• Studio UI: Share in the menu: Setting out");
  send({ type: "ask", id: "k", kind: "shell", title: "Run?", body: "", questId: "q2", expeditionId: "A" });
  expect(card().querySelector(".member-status")!.textContent).toBe("2 quests out · one needs your OK");
  send({ type: "return", ...scout, status: "done", questId: "q1", expeditionId: "A" });
  expect(card().querySelector(".member-count")).toBeNull();
  expect(screen.queryByRole("group", { name: "Quests out now" })).toBeNull();
  expect(screen.queryByRole("separator")).toBeNull();
});

test("with a decoration on, each crew member wears its costume over their icon, and nothing they announce changes", () => {
  document.documentElement.dataset.season = "winter";
  try {
    const { container } = show();
    const avatars = container.querySelectorAll(".member .avatar");
    expect(avatars.length).toBe(2);
    for (const a of avatars) {
      expect(a.getAttribute("aria-hidden")).toBe("true");
      expect(a.querySelector("svg.costume .costume-santa")).not.toBeNull();
    }
    expect(screen.getByRole("button", { name: "Open Scout's page" })).toBeTruthy();
  } finally { delete document.documentElement.dataset.season; }
});

test("with no decoration on, nobody wears a costume", () => {
  const { container } = show();
  expect(container.querySelector(".costume")).toBeNull();
});

// The bar is laid out the same in both looks: only its type follows the look (styles/ledger.css).
const ledger = () => act(() => setLook("ledger"));
const LOOKS: [string, () => void][] = [["the look everyone knows", () => {}], ["Ledger", ledger]];

test.each(LOOKS)("in %s the slim row is opened up by the rail under the roster", (_look, wear) => {
  wear();
  const { container, bar } = show();
  expect(container.querySelector(".crew-head, .crew-add-card")).toBeNull();
  expect(container.querySelector(".crew-half")!.firstElementChild).toBe(bar()); // nothing beside the row before the crew
  expect(screen.getByRole("button", { name: "Add a crew member" }).className).toBe("hist-icon crew-add");
  const more = screen.getByRole("button", { name: "Show more about the crew" });
  expect(more.className).toBe("zone-rail crew-rail");
  expect(more.getAttribute("aria-expanded")).toBe("false");
  expect(more.parentElement!.className).toBe("crew-zone"); // under the roster, not in the row
  fireEvent.click(more);
  expect(bar().classList.contains("slim")).toBe(false);
  expect(localStorage.getItem("camp-crew")).toBe("cards");
});

test.each(LOOKS)("in %s the cards have a line over them with the tally, the + as a card after the last one, and the rail under them", (_look, wear) => {
  wear();
  localStorage.setItem("camp-crew", "cards");
  const { container, bar, store, onAdd } = show();
  expect(container.querySelector(".crew-half")!.className).toBe("crew-half opened");
  const head = container.querySelector(".crew-head")!;
  expect([...head.children].map((c) => c.textContent)).toEqual(["Crew", "2"]);
  expect(head.nextElementSibling).toBe(bar());
  act(() => {
    store.apply({ type: "expedition_start", id: "e1", task: "Look into it", source: "user", thread: "e1", expeditionId: "e1", seq: 1, time: "2026-11-10T09:00:00Z" } as CampEvent);
    vi.advanceTimersByTime(50);
  });
  expect(head.querySelector(".crew-tally")!.textContent).toBe("2 · 1 out");
  // The + is the last thing in the row of cards, and the only one.
  const add = screen.getByRole("button", { name: "Add a crew member" });
  expect(add.className).toBe("crew-add-card");
  expect(bar().lastElementChild).toBe(add);
  fireEvent.click(add);
  expect(onAdd).toHaveBeenCalledTimes(1);
  // A card is the markup it always was.
  const scout = screen.getByRole("button", { name: "Open Scout's page" });
  expect([...scout.children].map((c) => c.className)).toEqual(["avatar", "member-main"]);
  fireEvent.click(screen.getByRole("button", { name: "Show less about the crew" }));
  expect(bar().classList.contains("slim")).toBe(true);
  expect(container.querySelector(".crew-head, .crew-add-card")).toBeNull();
  expect(screen.getByRole("button", { name: "Show more about the crew" }).className).toBe("zone-rail crew-rail");
});

test("a crew member's picture is the mark drawn for them, in either look", () => {
  const { container } = show();
  const picture = (name: string) => screen.getByRole("button", { name: `Open ${name}'s page` }).querySelector(".avatar")!;
  // The Scout's is the bow Orbit draws on their planet: three strokes, no emoji. The Quartermaster's is a compass.
  const drawn = () => {
    expect(picture("Scout").textContent).toBe("");
    expect(picture("Scout").querySelectorAll("svg.avatar-mark > path").length).toBe(3);
    expect(picture("Quartermaster").textContent).toBe("");
    expect(picture("Quartermaster").querySelector("svg.avatar-mark > circle")).not.toBeNull();
    expect(container.querySelector(".avatar-sun")).toBeNull();
  };
  drawn();
  ledger();
  drawn();
});

test("the marks are the theme pack's own, and a pack of yours keeps its emoji", () => {
  const picture = () => screen.getByRole("button", { name: "Open Scout's page" }).querySelector(".avatar")!;
  act(() => wearPack("starship", [{ id: "starship" }]));
  show();
  // The Navigator's telescope: a tube on its legs, where the Guild's bow is three strokes.
  expect(picture().querySelector("svg.avatar-mark > g")).not.toBeNull();
  expect(picture().querySelectorAll("svg.avatar-mark > path").length).toBe(1);
  cleanup();
  act(() => wearPack("kitchen", [{ id: "kitchen" }]));
  show();
  expect(picture().textContent).toBe("🏹");
  expect(picture().querySelector(".avatar-mark")).toBeNull();
  act(() => wearPack(undefined));
});

test("a crew member with no drawing keeps their emoji", () => {
  const mine = { ...S, characters: [...S.characters, { id: "cartographer", name: "Cartographer", emoji: "🗺️", role: "Draws maps", model: "claude-sonnet-5-5", effort: "medium", maxTurns: 20, defaultMaxTurns: 20, custom: true }] } as unknown as CampState;
  render(<Crew S={mine} store={createFeedStore()} pickerFor={null} onOpenAgent={() => {}} onOpenPicker={() => {}} />);
  const picture = screen.getByRole("button", { name: "Open Cartographer's page" }).querySelector(".avatar")!;
  expect(picture.textContent).toBe("🗺️");
  expect(picture.querySelector(".avatar-mark")).toBeNull();
});

test("someone you added whose emoji has a drawing is drawn like the rest", () => {
  const mine = { ...S, characters: [...S.characters, { id: "designer", name: "Design Officer", emoji: "🎨", role: "Art for the apps", model: "claude-sonnet-5-5", effort: "medium", maxTurns: 20, defaultMaxTurns: 20, custom: true }] } as unknown as CampState;
  render(<Crew S={mine} store={createFeedStore()} pickerFor={null} onOpenAgent={() => {}} onOpenPicker={() => {}} />);
  const picture = screen.getByRole("button", { name: "Open Design Officer's page" }).querySelector(".avatar")!;
  // A pair of compasses (the hinge, the legs and the arc), and no emoji.
  expect(picture.textContent).toBe("");
  expect(picture.querySelectorAll("svg.avatar-mark > circle, svg.avatar-mark > path").length).toBe(3);
});

// ---------- Centering the slim strip ----------
function stubBarLayout(el: HTMLElement, width: number, items: { left: number; width: number }[], padRight = 6) {
  Object.defineProperty(el, "clientWidth", { configurable: true, value: width });
  el.style.paddingRight = `${padRight}px`;
  const members = el.querySelectorAll<HTMLElement>(":scope > .member");
  items.forEach((b, i) => {
    const m = members[i];
    if (!m) return;
    Object.defineProperty(m, "offsetLeft", { configurable: true, value: b.left });
    Object.defineProperty(m, "offsetWidth", { configurable: true, value: b.width });
  });
}

test("crewCenterOffset centers the occupied chips inside .crew's available width", () => {
  const { bar } = show();
  const el = bar() as HTMLElement;
  // Two 200px chips (2px gap -> 402px total) starting at 20px padding inside a 1000px .crew strip:
  // target left = (1000 - 402) / 2 = 299 -> shift = 299 - 20 = 279px (299px left, 299px right).
  stubBarLayout(el, 1000, [{ left: 20, width: 200 }, { left: 222, width: 200 }]);
  expect(crewCenterOffset(el)).toBe(279);
  // Tight fit (430px strip, 402px content, 20px left pad, 6px right pad): stays at 0 without clipping.
  stubBarLayout(el, 430, [{ left: 20, width: 200 }, { left: 222, width: 200 }]);
  expect(crewCenterOffset(el)).toBe(0);
  // Overflowing horizontal strip (narrow screen): returns 0.
  stubBarLayout(el, 320, [{ left: 12, width: 200 }, { left: 214, width: 200 }]);
  expect(crewCenterOffset(el)).toBe(0);
});

test("minimized crew centers when slim and floats back left when opened into cards", () => {
  const { bar } = show();
  const el = bar() as HTMLElement;
  stubBarLayout(el, 1000, [{ left: 20, width: 200 }, { left: 222, width: 200 }]);

  // Open crew bar into cards: floats back left, and motion is armed for the transition.
  fireEvent.click(screen.getByRole("button", { name: "Show more about the crew" }));
  expect(el.style.getPropertyValue("--crew-center")).toBe("");
  expect(el.hasAttribute("data-center-motion")).toBe(true);

  // Minimize back to slim: centers again.
  fireEvent.click(screen.getByRole("button", { name: "Show less about the crew" }));
  expect(el.style.getPropertyValue("--crew-center")).toBe("279px");
});

test("mounting slim centers immediately without arming motion before first frame", () => {
  const { bar } = show();
  const el = bar() as HTMLElement;
  expect(el.hasAttribute("data-center-motion")).toBe(false);
  act(() => { vi.advanceTimersByTime(32); });
  expect(el.hasAttribute("data-center-motion")).toBe(true);
});

