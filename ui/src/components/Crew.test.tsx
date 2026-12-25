// The crew bar: a slim strip by default, which opens up into the full cards and remembers which
// you chose. Either way a crew member opens their page, and shows what they're doing.
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { PACK_MARKS } from "../config/marks.tsx";
import { createFeedStore } from "../feed/store.ts";
import type { CampEvent, CampState } from "../types/camp.ts";
import { Crew } from "./Crew.tsx";
import { wearPack } from "../stores/themes.store.ts";
import { forgetModelLists } from "../hooks/useModelList.ts";

const S = {
  xp: { Scout: 120 },
  characters: [
    { id: "quartermaster", name: "Quartermaster", emoji: "🧭", role: "Plans and dispatches", model: "claude-sonnet-5-5", effort: "high", maxTurns: 30, defaultMaxTurns: 30 },
    { id: "scout", name: "Scout", emoji: "🏹", role: "Finds things out", model: "claude-sonnet-5-5", effort: "medium", maxTurns: 20, defaultMaxTurns: 20 },
  ],
} as unknown as CampState;

beforeEach(() => { localStorage.clear(); vi.useFakeTimers(); });
afterEach(() => { cleanup(); vi.useRealTimers(); });

function show(store = createFeedStore()) {
  const onOpenAgent = vi.fn(), onOpenPicker = vi.fn(), onAdd = vi.fn();
  const r = render(<Crew S={S} store={store} pickerFor={null} onOpenAgent={onOpenAgent} onOpenPicker={onOpenPicker} onAdd={onAdd} />);
  return { ...r, store, onOpenAgent, onOpenPicker, onAdd, bar: () => r.container.querySelector(".pc-crewbar__list")! };
}

test("it starts as a slim strip, and the Crew rail opens it up into cards", () => {
  const { bar } = show();
  expect(bar().classList.contains("pc-crewbar__list--slim")).toBe(true);
  const more = screen.getByRole("button", { name: "Show more about the crew" });
  expect(more.getAttribute("aria-expanded")).toBe("false");
  fireEvent.click(more);
  expect(bar().classList.contains("pc-crewbar__list--slim")).toBe(false);
  const less = screen.getByRole("button", { name: "Show less about the crew" });
  expect(less.getAttribute("aria-expanded")).toBe("true");
  fireEvent.click(less);
  expect(bar().classList.contains("pc-crewbar__list--slim")).toBe(true);
});

test("which one you chose is remembered", () => {
  const first = show();
  fireEvent.click(screen.getByRole("button", { name: "Show more about the crew" }));
  expect(localStorage.getItem("camp-crew")).toBe("cards");
  first.unmount();
  const again = show();
  expect(again.bar().classList.contains("pc-crewbar__list--slim")).toBe(false);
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

test("a card names the model by its title, whoever makes it: from its id at first, then as its provider lists it", async () => {
  forgetModelLists();
  let answer = (_: Response) => {};
  const fetched = vi.fn((_: string) => new Promise<Response>((r) => { answer = r; }));
  vi.stubGlobal("fetch", fetched);
  try {
    const on = (id: string, name: string, model: string) => ({ ...S.characters[1], id, name, model });
    const mine = { ...S, runtime: "claude-code", characters: [S.characters[0], on("wizard", "Wizard", "gemini:gemini-4-neon"), on("illuminator", "Illuminator", "openai:gpt-6.3-astra")] } as unknown as CampState;
    const r = render(<Crew S={mine} store={createFeedStore()} pickerFor={null} onOpenAgent={vi.fn()} onOpenPicker={vi.fn()} />);
    const models = () => [...r.container.querySelectorAll(".pc-crewbar__model > span")].map((el) => el.textContent);
    expect(models()).toEqual(["Sonnet 5.5 · high", "Gemini 4 Neon · medium", "GPT-6.3 Astra · medium"]);
    expect(fetched.mock.calls.map(([path]) => path)).toEqual(["/api/models"]);
    await act(async () => {
      answer(new Response(JSON.stringify({ live: true, models: [{ id: "gemini:gemini-4-neon", name: "Gemini 4 Neon Preview", efforts: [], provider: "Gemini" }, { id: "openai:gpt-6.3-astra", name: "GPT-6.3-astra", efforts: [], provider: "OpenAI" }] })));
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(models()).toEqual(["Sonnet 5.5 · high", "Gemini 4 Neon Preview · medium", "GPT-6.3 Astra · medium"]);
  } finally { vi.unstubAllGlobals(); forgetModelLists(); }
});

test("a crew all on Claude asks for no model list: their titles are in their ids", () => {
  const fetched = vi.fn(() => new Promise<Response>(() => {}));
  vi.stubGlobal("fetch", fetched);
  try { show(); expect(fetched).not.toHaveBeenCalled(); } finally { vi.unstubAllGlobals(); }
});

test("the slim strip still says what each is doing: on hover always, and in the open while they work", () => {
  const { store } = show();
  const scout = screen.getByRole("button", { name: "Open Scout's page" });
  expect(scout.title).toContain("Scout: At camp");
  expect(scout.title).toContain("Sonnet 5.5 · medium · Lv 3");
  expect(scout.closest(".pc-crewbar__member")!.getAttribute("data-status")).toBe("idle");
  act(() => {
    store.apply({ type: "expedition_start", id: "e1", task: "Look into it", source: "user", thread: "e1", expeditionId: "e1", seq: 1, time: "2026-11-10T09:00:00Z" } as CampEvent);
    vi.advanceTimersByTime(50);
  });
  const qm = screen.getByRole("button", { name: "Open Quartermaster's page" });
  const qmRow = qm.closest(".pc-crewbar__member")!;
  expect(qmRow.getAttribute("data-status")).toBe("active");
  expect(qmRow.querySelector(".pc-crewbar__status")?.textContent).toBe("Planning the expedition");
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
  const btn = () => screen.getByRole("button", { name: "Open Scout's page" });
  const card = () => btn().closest(".pc-crewbar__member")!;
  expect(card().querySelector(".pc-count")).toBeNull(); // one quest out reads as it always has
  send({ type: "dispatch", ...scout, questId: "q2", expeditionId: "A", brief: "Studio UI: Share in the menu" },
    { type: "tool", ...scout, tool: "grep", input: "{}", questId: "q1", expeditionId: "A" });
  expect(card().querySelector(".pc-count")!.textContent).toBe("×2");
  expect(card().querySelector(".pc-crewbar__status")!.textContent).toBe("2 quests out");
  expect(card().querySelector("[aria-label=\"2 quests out\"]")).not.toBeNull();
  expect(btn().title).toContain("• Backend: thread links: Using grep\n• Studio UI: Share in the menu: Setting out");
  send({ type: "ask", id: "k", kind: "shell", title: "Run?", body: "", questId: "q2", expeditionId: "A" });
  expect(card().querySelector(".pc-crewbar__status")!.textContent).toBe("2 quests out · one needs your OK");
  send({ type: "return", ...scout, status: "done", questId: "q1", expeditionId: "A" });
  expect(card().querySelector(".pc-count")).toBeNull();
  expect(screen.queryByRole("group", { name: "Quests out now" })).toBeNull();
  expect(screen.queryByRole("separator")).toBeNull();
});

test("with a decoration on, each crew member wears its costume over their icon, and nothing they announce changes", () => {
  document.documentElement.dataset.season = "winter";
  try {
    const { container } = show();
    const avatars = container.querySelectorAll(".pc-crewbar__member .pc-avatar");
    expect(avatars.length).toBe(2);
    for (const a of avatars) {
      expect(a.closest("[aria-hidden=\"true\"]")).not.toBeNull(); // the tag's mark hides it from screen readers
      expect(a.querySelector("svg.costume .costume-santa")).not.toBeNull();
    }
    expect(screen.getByRole("button", { name: "Open Scout's page" })).toBeTruthy();
  } finally { delete document.documentElement.dataset.season; }
});

test("with no decoration on, nobody wears a costume", () => {
  const { container } = show();
  expect(container.querySelector(".costume")).toBeNull();
});

test("the slim row is opened up by the rail under the roster", () => {
  const { container, bar } = show();
  expect(container.querySelector(".pc-crewbar__head, .pc-crewbar__addcard")).toBeNull();
  expect(container.querySelector(".pc-crewbar__half")!.firstElementChild).toBe(bar()); // nothing beside the row before the crew
  const add = screen.getByRole("button", { name: "Add a crew member" });
  expect(add.classList.contains("pc-crewbar__add")).toBe(true);
  expect(add.parentElement).toBe(container.querySelector(".pc-crewbar__half"));
  const more = screen.getByRole("button", { name: "Show more about the crew" });
  expect(more.classList.contains("pc-crewbar__rail")).toBe(true);
  expect(more.getAttribute("aria-expanded")).toBe("false");
  expect(more.parentElement!.className).toBe("pc-crewbar"); // under the roster, not in the row
  fireEvent.click(more);
  expect(bar().classList.contains("pc-crewbar__list--slim")).toBe(false);
  expect(localStorage.getItem("camp-crew")).toBe("cards");
});

test("the cards have a line over them with the tally, the + as a card after the last one, and the rail under them", () => {
  localStorage.setItem("camp-crew", "cards");
  const { container, bar, store, onAdd } = show();
  expect(container.querySelector(".pc-crewbar__half")!.className).toBe("pc-crewbar__half pc-crewbar__half--opened");
  const head = container.querySelector(".pc-crewbar__head")!;
  expect([...head.children].map((c) => c.textContent)).toEqual(["Crew", "2"]);
  expect(head.nextElementSibling).toBe(bar());
  act(() => {
    store.apply({ type: "expedition_start", id: "e1", task: "Look into it", source: "user", thread: "e1", expeditionId: "e1", seq: 1, time: "2026-11-10T09:00:00Z" } as CampEvent);
    vi.advanceTimersByTime(50);
  });
  expect(head.querySelector(".pc-crewbar__tally")!.textContent).toBe("2 · 1 out");
  // The + is the last thing in the row of cards, and the only one.
  const add = screen.getByRole("button", { name: "Add a crew member" });
  expect(add.classList.contains("pc-crewbar__addcard")).toBe(true);
  expect(bar().lastElementChild).toBe(add);
  fireEvent.click(add);
  expect(onAdd).toHaveBeenCalledTimes(1);
  // A card is the crew member's picture, then name, level, model and what they're doing, then the button that opens their page.
  const scout = screen.getByRole("button", { name: "Open Scout's page" });
  const card = scout.closest(".pc-crewbar__member")!;
  expect([...card.children].map((c) => c.className)).toEqual(["pc-avatar pc-avatar--22 c-scout", "pc-crewbar__main", "pc-crewbar__open"]);
  expect(card.lastElementChild).toBe(scout);
  expect([...card.querySelector(".pc-crewbar__main")!.children].map((c) => c.className)).toEqual(["pc-crewbar__name", "pc-crewbar__model", "pc-crewbar__status"]);
  expect(card.querySelector(".pc-crewbar__name")!.textContent).toBe("ScoutLv 3");
  fireEvent.click(screen.getByRole("button", { name: "Show less about the crew" }));
  expect(bar().classList.contains("pc-crewbar__list--slim")).toBe(true);
  expect(container.querySelector(".pc-crewbar__head, .pc-crewbar__addcard")).toBeNull();
  expect(screen.getByRole("button", { name: "Show more about the crew" }).classList.contains("pc-crewbar__rail")).toBe(true);
});

test("a crew member's picture is the mark drawn for them", () => {
  const { container } = show();
  const picture = (name: string) => screen.getByRole("button", { name: `Open ${name}'s page` }).closest(".pc-crewbar__member")!.querySelector(".pc-avatar")!;
  // The Scout's is the bow Orbit draws on their planet: three strokes, no emoji. The Quartermaster's is a compass.
  expect(picture("Scout").textContent).toBe("");
  expect(picture("Scout").querySelectorAll("svg.pc-avatar__mark > path").length).toBe(3);
  expect(picture("Quartermaster").textContent).toBe("");
  expect(picture("Quartermaster").querySelector("svg.pc-avatar__mark > circle")).not.toBeNull();
  expect(container.querySelector(".avatar-sun")).toBeNull();
});

test("the marks are the theme pack's own, and a pack of yours keeps its emoji", () => {
  const picture = () => screen.getByRole("button", { name: "Open Scout's page" }).closest(".pc-crewbar__member")!.querySelector(".pc-avatar")!;
  act(() => wearPack("starship", [{ id: "starship" }]));
  show();
  // The Navigator's telescope: a tube on its legs, where the Guild's bow is three strokes.
  expect(picture().querySelector("svg.pc-avatar__mark > g")).not.toBeNull();
  expect(picture().querySelectorAll("svg.pc-avatar__mark > path").length).toBe(1);
  cleanup();
  act(() => wearPack("kitchen", [{ id: "kitchen" }]));
  show();
  expect(picture().textContent).toBe("🏹");
  expect(picture().querySelector(".pc-avatar__emoji")).not.toBeNull();
  expect(picture().querySelector(".pc-avatar__mark")).toBeNull();
  act(() => wearPack(undefined));
});

test("a crew member with no drawing keeps their emoji", () => {
  const mine = { ...S, characters: [...S.characters, { id: "cartographer", name: "Cartographer", emoji: "🗺️", role: "Draws maps", model: "claude-sonnet-5-5", effort: "medium", maxTurns: 20, defaultMaxTurns: 20, custom: true }] } as unknown as CampState;
  render(<Crew S={mine} store={createFeedStore()} pickerFor={null} onOpenAgent={() => {}} onOpenPicker={() => {}} />);
  const picture = screen.getByRole("button", { name: "Open Cartographer's page" }).closest(".pc-crewbar__member")!.querySelector(".pc-avatar")!;
  expect(picture.textContent).toBe("🗺️");
  expect(picture.querySelector(".pc-avatar__emoji")).not.toBeNull();
  expect(picture.querySelector(".pc-avatar__mark")).toBeNull();
});

test("someone you added whose emoji has a drawing is drawn like the rest", () => {
  const mine = { ...S, characters: [...S.characters, { id: "designer", name: "Design Officer", emoji: "🎨", role: "Art for the apps", model: "claude-sonnet-5-5", effort: "medium", maxTurns: 20, defaultMaxTurns: 20, custom: true }] } as unknown as CampState;
  render(<Crew S={mine} store={createFeedStore()} pickerFor={null} onOpenAgent={() => {}} onOpenPicker={() => {}} />);
  const picture = screen.getByRole("button", { name: "Open Design Officer's page" }).closest(".pc-crewbar__member")!.querySelector(".pc-avatar")!;
  // A pair of compasses (the hinge, the legs and the arc), and no emoji.
  expect(picture.textContent).toBe("");
  expect(picture.querySelectorAll("svg.pc-avatar__mark > circle, svg.pc-avatar__mark > path").length).toBe(3);
});

// ---------- Sliding transition between slim and cards ----------
const setMotion = (reduce: boolean) => vi.stubGlobal("matchMedia", (q: string) => ({ matches: reduce && q.includes("reduce") }));

test("toggling between slim and cards slides crew members and the rail, and respects reduced motion", () => {
  setMotion(false);
  try {
    const { container, bar } = show();
    const el = bar() as HTMLElement;
    const area = container.querySelector<HTMLElement>(".pc-crewbar__area")!;
    const rail = container.querySelector<HTMLElement>(".pc-crewbar__rail")!;
    const members = [...el.querySelectorAll<HTMLElement>(":scope > .pc-crewbar__member")];

    // No conditional JS centering styles or motion flags in either state.
    expect(el.style.getPropertyValue("--crew-center")).toBe("");
    expect(el.hasAttribute("data-center-motion")).toBe(false);

    // Stub rects that move when the list goes slim or not so glide() and area clip-path fire.
    const spy = (node: HTMLElement, rect: () => Partial<DOMRect>) => {
      node.getBoundingClientRect = () => ({ left: 0, top: 0, width: 0, height: 0, right: 0, bottom: 0, ...rect() }) as DOMRect;
      const fn = vi.fn();
      node.animate = fn as unknown as typeof node.animate;
      return fn;
    };
    const isSlim = () => el.classList.contains("pc-crewbar__list--slim");
    const mAnims = members.map((m, i) => spy(m, () => ({ left: isSlim() ? 100 + i * 202 : 90 + i * 192, top: isSlim() ? 6 : 36 })));
    const railAnim = spy(rail, () => ({ top: isSlim() ? 48 : 130 }));
    const areaAnim = spy(area, () => ({ height: isSlim() ? 48 : 130 }));

    fireEvent.click(rail);
    expect(el.classList.contains("pc-crewbar__list--slim")).toBe(false);
    expect(el.style.getPropertyValue("--crew-center")).toBe("");
    expect(mAnims[0]).toHaveBeenCalledWith([{ transform: "translate(10px, -30px)" }, { transform: "translate(0, 0)" }], expect.objectContaining({ duration: 240 }));
    expect(mAnims[1]).toHaveBeenCalledWith([{ transform: "translate(20px, -30px)" }, { transform: "translate(0, 0)" }], expect.objectContaining({ duration: 240 }));
    expect(railAnim).toHaveBeenCalledWith([{ transform: "translate(0px, -82px)" }, { transform: "translate(0, 0)" }], expect.objectContaining({ duration: 240 }));
    expect(areaAnim).toHaveBeenCalledWith([{ clipPath: "inset(0 0 82px 0)" }, { clipPath: "inset(0 0 0px 0)" }], expect.objectContaining({ duration: 240 }));

    // Folding back down slides cards and rail back up without clipping the collapsing area.
    mAnims.forEach((f) => f.mockClear());
    railAnim.mockClear();
    areaAnim.mockClear();
    fireEvent.click(rail);
    expect(el.classList.contains("pc-crewbar__list--slim")).toBe(true);
    expect(mAnims[0]).toHaveBeenCalledWith([{ transform: "translate(-10px, 30px)" }, { transform: "translate(0, 0)" }], expect.objectContaining({ duration: 240 }));
    expect(railAnim).toHaveBeenCalledWith([{ transform: "translate(0px, 82px)" }, { transform: "translate(0, 0)" }], expect.objectContaining({ duration: 240 }));
    expect(areaAnim).not.toHaveBeenCalled();

    // Reduced motion disables all JS animations.
    setMotion(true);
    mAnims.forEach((f) => f.mockClear());
    railAnim.mockClear();
    areaAnim.mockClear();
    fireEvent.click(rail);
    expect(el.classList.contains("pc-crewbar__list--slim")).toBe(false);
    expect(mAnims[0]).not.toHaveBeenCalled();
    expect(railAnim).not.toHaveBeenCalled();
    expect(areaAnim).not.toHaveBeenCalled();
  } finally {
    vi.unstubAllGlobals();
  }
});

// Velocity's crew member is drawn as the seven are: the pack's mark, in a colour of their own.
test("while Velocity is on its crew member is in the row, shown by the pack's drawing of them in their own colour", () => {
  const outrider = { id: "outrider", name: "Outrider", emoji: "🐎", role: "Works the app for you", model: "claude-haiku-5-5", effort: "", maxTurns: 4, defaultMaxTurns: 4, velocity: true };
  const on = { ...S, characters: [...S.characters, outrider] } as unknown as CampState;
  const r = render(<Crew S={on} store={createFeedStore()} pickerFor={null} onOpenAgent={() => {}} onOpenPicker={() => {}} />);
  const member = screen.getByRole("button", { name: "Open Outrider's page" }).closest(".pc-crewbar__member")!;
  const picture = member.querySelector(".pc-avatar")!;
  expect(picture.textContent).not.toContain("🐎");
  expect(picture.querySelector(".pc-avatar__mark")?.innerHTML).toBe(renderToStaticMarkup(<svg>{PACK_MARKS.guild!.outrider}</svg>).replace(/^<svg>|<\/svg>$/g, ""));
  expect(member.closest("[data-crew]")?.getAttribute("data-crew") ?? member.querySelector("[data-crew]")?.getAttribute("data-crew")).toBe("outrider");
  // Off, the server leaves them out of the crew and the row has nobody of that name.
  r.rerender(<Crew S={S} store={createFeedStore()} pickerFor={null} onOpenAgent={() => {}} onOpenPicker={() => {}} />);
  expect(screen.queryByRole("button", { name: "Open Outrider's page" })).toBeNull();
});

// Crew badges (Settings → Appearance says where they show; the camp says who has what).
const WITH_BADGES = { ...S, badges: { shown: "on", members: {
  scout: { earned: [{ badge: "first", step: 1 }, { badge: "roll", step: 2 }], newest: "roll", streak: 7, best: 12, fresh: true },
  quartermaster: { earned: [], streak: 2, best: 2 },
} } } as unknown as CampState;

test("an opened card counts a crew member's badges beside the level, and says which on hover", () => {
  localStorage.setItem("camp-crew", "cards");
  const { container } = render(<Crew S={WITH_BADGES} store={createFeedStore()} pickerFor={null} onOpenAgent={() => {}} onOpenPicker={() => {}} />);
  const [lead, scout] = [...container.querySelectorAll(".pc-crewbar__member")];
  const badges = scout.querySelector(".pc-crewbar__badges")!;
  expect(badges.textContent).toBe("2");
  expect(badges.getAttribute("title")).toBe("2 badges: First Steps, On a Roll II");
  expect(badges.querySelector("svg path")).toBeTruthy();
  expect(scout.querySelector(".pc-crewbar__level")!.nextElementSibling).toBe(badges);
  expect(lead.querySelector(".pc-crewbar__badges")).toBeNull(); // a streak and no badge yet: nothing to count
});

test("the slim strip draws nothing new: the hover gains a line, and the ring a dot while a badge is new to you", () => {
  const { container } = render(<Crew S={WITH_BADGES} store={createFeedStore()} pickerFor={null} onOpenAgent={() => {}} onOpenPicker={() => {}} />);
  const [lead, scout] = [...container.querySelectorAll<HTMLElement>(".pc-crewbar__member")];
  expect(scout.hasAttribute("data-fresh")).toBe(true);
  expect(lead.hasAttribute("data-fresh")).toBe(false);
  const titleOf = (el: HTMLElement) => el.querySelector("button[aria-label$=\"page\"]")!.getAttribute("title")!;
  expect(titleOf(scout)).toContain("Lv 3\n2 badges, 7 in a row, best 12\n");
  expect(titleOf(lead)).toContain("Lv 1\n2 in a row\n");
});

test("with badges off, or from a camp that says nothing of them, a card is as it was", () => {
  localStorage.setItem("camp-crew", "cards");
  for (const state of [S, { ...S, badges: { shown: "off", members: {} } } as unknown as CampState]) {
    const { container, unmount } = render(<Crew S={state} store={createFeedStore()} pickerFor={null} onOpenAgent={() => {}} onOpenPicker={() => {}} />);
    expect(container.querySelector(".pc-crewbar__badges, [data-fresh]")).toBeNull();
    unmount();
  }
});
