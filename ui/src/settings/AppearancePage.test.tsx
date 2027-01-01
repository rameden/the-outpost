// Settings → Appearance: the theme pack, colours and decorations. Each is a line that says what's
// on, and Change opens a sheet of cards to choose from.
import { act, cleanup, fireEvent, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import type { CampState } from "../types/camp.ts";
import { camp, posts, show, stubPosts } from "./settings.fixtures.tsx";
import { tradingCards } from "../stores/prefs.store.ts";
import { wearPack } from "../stores/themes.store.ts";

beforeEach(stubPosts);
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

const rowOf = (label: string) => [...document.querySelectorAll(".pc-setrow")].find((r) => r.querySelector(".pc-setrow__label b")?.textContent === label)!;
const open = (what: string) => {
  fireEvent.click(screen.getByRole("button", { name: `Change ${what}` }));
  return screen.getByRole("dialog", { name: what[0].toUpperCase() + what.slice(1) });
};
const done = () => fireEvent.click(screen.getByRole("button", { name: "Done" }));
const cardName = (b: Element) => b.querySelector("b")?.textContent;

test("Appearance has a Decorations row right under the colours: only for looks, kept in this browser, and nothing is sent to the camp", () => {
  localStorage.clear();
  show("appearance");
  const row = rowOf("Decorations");
  expect(rowOf("Colours").nextElementSibling).toBe(row);
  expect(row.textContent).toMatch(/Only for looks/);
  expect(row.textContent).toMatch(/Nothing the crew reads or writes changes/);
  expect(row.textContent).toMatch(/kept in this browser/);
  expect(row.querySelector(".look-now")?.textContent).toBe("–OffNo decorations.Change");

  const group = within(open("decorations")).getByRole("group", { name: "Decorations" });
  const pressed = () => Array.from(group.querySelectorAll(".look-card")).map((b) => `${cardName(b)}:${b.getAttribute("aria-pressed")}`);
  expect(pressed()).toEqual(["Off:true", "Follow the calendar:false", "Spring:false", "Autumn:false", "Halloween:false", "Winter:false", "New Year:false", "Retro Arcade:false"]);
  // Each card has its falling thing and says when it's in season; the whole story is its title.
  const winter = within(group).getByRole("button", { name: /Winter/ });
  expect(winter.textContent).toMatch(/^Winter.+ to .+$/);
  expect(winter.title).toMatch(/Snow, a string of lights/);
  expect(within(group).getByRole("button", { name: /Retro Arcade/ }).textContent).toBe("Retro ArcadeAny time");
  expect(document.documentElement.dataset.season).toBeUndefined();
  fireEvent.click(winter);
  expect(pressed()).toEqual(["Off:false", "Follow the calendar:false", "Spring:false", "Autumn:false", "Halloween:false", "Winter:true", "New Year:false", "Retro Arcade:false"]);
  expect([document.documentElement.dataset.season, localStorage.getItem("camp-season")]).toEqual(["winter", "winter"]);
  // The sheet stays open while you try them; Done closes it, and the line says what's on.
  done();
  expect(screen.queryByRole("dialog", { name: "Decorations" })).toBeNull();
  expect(row.querySelector(".look-now")?.textContent).toMatch(/^WinterSnow, a string of lights/);
  // Following the calendar says what that means today.
  fireEvent.click(within(open("decorations")).getByRole("button", { name: /Follow the calendar/ }));
  done();
  expect(localStorage.getItem("camp-season")).toBe("auto");
  expect(row.querySelector(".look-now")?.textContent).toMatch(/Today that's (Winter|Halloween|New Year)\.|Nothing is in season today\./);
  fireEvent.click(within(open("decorations")).getByRole("button", { name: /^Off/ }));
  expect([document.documentElement.dataset.season, localStorage.getItem("camp-season")]).toEqual([undefined, ""]);
  expect(posts).toEqual([]); // the camp is never told: it's this browser's own
  localStorage.clear();
});

test("Appearance has a theme pack row above the colours: it says the crew is renamed for the crew too, and the camp keeps the choice", async () => {
  const { PACKS } = await import("../../../src/shared/packs.ts");
  const { refresh } = show("appearance", { ...camp(), pack: "guild", packs: PACKS } as CampState);
  const row = rowOf("Theme pack");
  expect(row.compareDocumentPosition(rowOf("Colours")) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  expect(row.textContent).toMatch(/and for the crew too/);
  // The seven are shown by the marks drawn for the pack, one each.
  expect(row.querySelectorAll(".look-now .look-crew svg.avatar-mark").length).toBe(7);
  expect(row.querySelector(".look-now")?.textContent).toBe("GuildQuartermaster, Scout, Artificer, Scribe, Warden, Wizard, SurveyorChange");
  // The sheet: the everyday packs, then the ones that bring a decoration, then a place for yours.
  const sheet = open("theme pack");
  expect(within(sheet).getAllByRole("group").map((g) => g.getAttribute("aria-label"))).toEqual(["Everyday", "With a decoration", "Your own"]);
  expect([...within(sheet).getByRole("group", { name: "With a decoration" }).querySelectorAll(".look-card")].map(cardName)).toEqual(["Winter", "Halloween", "New Year", "Spring", "Autumn", "Retro Arcade"]);
  expect(within(sheet).getByRole("button", { name: /Guild/ }).getAttribute("aria-pressed")).toBe("true");
  const starship = within(sheet).getByRole("button", { name: /Starship/ });
  expect(starship.getAttribute("aria-pressed")).toBe("false");
  expect(starship.textContent).toMatch(/Commander, Navigator, Engineer, Comms Officer, Security Chief/);
  await act(async () => { fireEvent.click(starship); });
  expect(posts).toEqual([{ path: "/api/pack", body: { id: "starship" } }]);
  expect(refresh).toHaveBeenCalled();
  // The page wears it at once: the pack's attribute, and the colours it suggests (none were chosen).
  expect([document.documentElement.dataset.pack, document.documentElement.dataset.palette]).toEqual(["starship", "harbor"]);
  done();
  expect(rowOf("Colours").querySelector(".look-now b")?.textContent).toBe("Harbor");
  // The one that's on does nothing when clicked again.
  const guild = within(open("theme pack")).getByRole("button", { name: /Guild/ });
  await act(async () => { fireEvent.click(guild); });
  expect(posts).toHaveLength(1);
  delete document.documentElement.dataset.pack; delete document.documentElement.dataset.palette; localStorage.clear();
});

test("choosing a theme pack shows even after you've chosen colours: the pack's colours go on in their place", async () => {
  const { PACKS } = await import("../../../src/shared/packs.ts");
  show("appearance", { ...camp(), pack: "guild", packs: PACKS } as CampState);
  const colours = within(open("colours")).getByRole("group", { name: "Colours" });
  expect([...colours.querySelectorAll(".look-card")].map(cardName)).toEqual(["Camp", "Harbor", "Moss", "Heather", "Ochre"]);
  fireEvent.click(within(colours).getByRole("button", { name: /^Moss/ }));
  expect(document.documentElement.dataset.palette).toBe("moss");
  done();
  const starship = within(open("theme pack")).getByRole("button", { name: /Starship/ });
  await act(async () => { fireEvent.click(starship); });
  done();
  expect([document.documentElement.dataset.pack, document.documentElement.dataset.palette]).toEqual(["starship", "harbor"]);
  const now = within(open("colours"));
  expect(now.getByRole("button", { name: /^Harbor/ }).getAttribute("aria-pressed")).toBe("true");
  expect(now.getByRole("button", { name: /^Moss/ }).getAttribute("aria-pressed")).toBe("false");
  expect(rowOf("Theme pack").textContent).toMatch(/puts its colours on \(choose others below whenever you like\)/);
  delete document.documentElement.dataset.pack; delete document.documentElement.dataset.palette; localStorage.clear();
});

test("the theme pack sheet makes packs of your own: New pack… opens the dialog, yours have an edit button, and one that was left out says why", async () => {
  const { PACKS } = await import("../../../src/shared/packs.ts");
  const pirates = {
    id: "pirates", name: "Pirates", about: "A ship and her hands.", custom: true, palette: "moss",
    crew: { quartermaster: { name: "Captain", emoji: "🦜" }, scout: { name: "Lookout", emoji: "🔭" }, scribe: { name: "Chronicler", emoji: "📜" }, artificer: { name: "Shipwright", emoji: "🪚" }, warden: { name: "Bosun", emoji: "⚓" }, wizard: { name: "Sea Witch", emoji: "🌊" }, surveyor: { name: "Sailmaker", emoji: "🧵" } },
    words: { crew: "hands", quest: "errand", quests: "errands", camp: "ship", expedition: "voyage" }, place: "the good ship Mae",
  };
  const S = { ...camp(), pack: "guild", packs: [...PACKS, pirates], packsLeftOut: [{ id: "mutiny", why: "The Scout needs a name in this pack." }] } as unknown as CampState;
  const { refresh } = show("appearance", S);
  const row = rowOf("Theme pack");
  expect(row.textContent).toMatch(/You can make a pack of your own: it's kept in camp\/packs\.json, and it leaves the orb's colours as they are\./);
  expect(row.querySelector(".pack-left-out")?.textContent).toBe(`The pack "mutiny" in camp/packs.json was left out. The Scout needs a name in this pack.`);
  // Yours has a group of its own, with a pencil beside it and New pack… after it; the camp's have none.
  let sheet = open("theme pack");
  const mine = within(sheet).getByRole("group", { name: "Your own" });
  expect([...mine.querySelectorAll(".look-card")].map((b) => b.textContent)).toEqual(["🦜🔭🪚📜⚓🌊🧵PiratesCaptain, Lookout, Shipwright, Chronicler, Bosun, Sea Witch, Sailmaker", "New pack…"]);
  expect(within(sheet).getAllByRole("button", { name: /^Edit the / }).map((b) => b.getAttribute("aria-label"))).toEqual(["Edit the Pirates pack"]);
  expect(within(mine).getByRole("button", { name: /^Pirates/ }).title).toBe("A ship and her hands.");

  // It's put on like any other, and the page takes the colours it suggests.
  await act(async () => { fireEvent.click(within(mine).getByRole("button", { name: /^Pirates/ })); });
  expect(posts).toEqual([{ path: "/api/pack", body: { id: "pirates" } }]);
  expect([document.documentElement.dataset.pack, document.documentElement.dataset.palette]).toEqual(["pirates", "moss"]);

  // New pack…: the sheet gives way to the dialog, empty; cancelled, nothing is left open.
  expect(screen.queryByRole("dialog", { name: "New theme pack" })).toBeNull();
  fireEvent.click(within(sheet).getByRole("button", { name: "New pack…" }));
  expect(screen.queryByRole("dialog", { name: "Theme pack" })).toBeNull();
  const fresh = screen.getByRole("dialog", { name: "New theme pack" });
  expect(fresh.closest(".pc-setrow__control")).toBeNull(); // not inside the row, whose styles are for its own controls
  fireEvent.click(within(fresh).getByRole("button", { name: "Cancel" }));
  expect(screen.queryByRole("dialog", { name: "New theme pack" })).toBeNull();

  // The pencil: the dialog with that pack in it.
  refresh.mockClear();
  sheet = open("theme pack");
  fireEvent.click(within(sheet).getByRole("button", { name: "Edit the Pirates pack" }));
  const edit = screen.getByRole("dialog", { name: "Edit the Pirates pack" });
  expect((within(edit).getByLabelText("Name for Scout") as HTMLInputElement).value).toBe("Lookout");
  fireEvent.change(within(edit).getByLabelText("Name for Scout"), { target: { value: "Spotter" } });
  await act(async () => { fireEvent.click(within(edit).getByRole("button", { name: "Save" })); });
  expect(posts.at(-1)).toMatchObject({ path: "/api/packs", body: { action: "update", id: "pirates", pack: { name: "Pirates", crew: { scout: { name: "Spotter", emoji: "🔭" } } } } });
  expect(screen.queryByRole("dialog", { name: "Edit the Pirates pack" })).toBeNull();
  expect(refresh).toHaveBeenCalled();
  delete document.documentElement.dataset.pack; delete document.documentElement.dataset.palette; localStorage.clear();
});

test("the Decorations sheet has sliders for how often visitors come and how many at once, only while a decoration is on: kept in this browser, and Never turns them off", () => {
  localStorage.clear();
  show("appearance");
  const pick = (name: RegExp) => fireEvent.click(within(screen.getByRole("dialog", { name: "Decorations" })).getByRole("button", { name }));
  // Decorations off: no visitors, so nothing to set, on the page or in the sheet.
  open("decorations");
  expect(screen.queryByRole("slider")).toBeNull();
  pick(/Winter/);
  const often = screen.getByRole("slider", { name: /How often/ }) as HTMLInputElement;
  const many = screen.getByRole("slider", { name: /At once/ }) as HTMLInputElement;
  expect(often.closest(".look-sheet")).toBeTruthy();
  expect([often.value, often.getAttribute("aria-valuetext"), many.value, many.disabled]).toEqual(["3", "Often", "1", false]);
  fireEvent.change(often, { target: { value: "4" } });
  fireEvent.change(many, { target: { value: "3" } });
  expect([localStorage.getItem("camp-visitor-pace"), localStorage.getItem("camp-visitors-at-once")]).toEqual(["4", "3"]);
  expect([often.getAttribute("aria-valuetext"), many.getAttribute("aria-valuetext")]).toEqual(["All the time", "Up to 3"]);
  // Never: none come, so how many at once has nothing to say.
  fireEvent.change(often, { target: { value: "0" } });
  expect([often.getAttribute("aria-valuetext"), many.disabled, localStorage.getItem("camp-visitor-pace")]).toEqual(["Never", true, "0"]);
  // Following the calendar counts as on; Off takes the sliders away again, and what was set is kept.
  pick(/Follow the calendar/);
  expect(screen.getAllByRole("slider")).toHaveLength(2);
  pick(/^Off/);
  expect([screen.queryByRole("slider"), localStorage.getItem("camp-visitor-pace")]).toEqual([null, "0"]);
  // None of it is on the page behind the sheet.
  done();
  expect([rowOf("How much"), rowOf("Visitors"), screen.queryByRole("slider")]).toEqual([undefined, undefined, null]);
  expect(posts).toEqual([]);
  localStorage.clear();
});

test("the Decorations sheet can make a decoration ambient, only while one is on: kept in this browser, and the visitors' sliders go while it's ambient", () => {
  localStorage.clear();
  show("appearance");
  const sheet = open("decorations");
  expect(within(sheet).queryByRole("button", { name: "Ambient" })).toBeNull();
  fireEvent.click(within(sheet).getByRole("button", { name: /Winter/ }));
  const all = within(sheet).getByRole("button", { name: "Everything" }), ambient = within(sheet).getByRole("button", { name: "Ambient" });
  expect([all.getAttribute("aria-pressed"), ambient.getAttribute("aria-pressed"), within(sheet).getAllByRole("slider").length]).toEqual(["true", "false", 2]);
  expect(within(sheet).getByText(/Ambient keeps what falls, the lights and what piles up along the bottom, with no visitors\./)).toBeTruthy();
  act(() => { fireEvent.click(ambient); });
  expect([all.getAttribute("aria-pressed"), ambient.getAttribute("aria-pressed"), screen.queryByRole("slider"), localStorage.getItem("camp-decor-ambient")]).toEqual(["false", "true", null, "1"]);
  act(() => { fireEvent.click(all); });
  expect([within(sheet).getAllByRole("slider").length, localStorage.getItem("camp-decor-ambient")]).toEqual([2, "0"]);
  expect(posts).toEqual([]);
  localStorage.clear();
});

test("the Decorations sheet can turn off what piles up along the bottom, only while a decoration is on: on until you choose, and kept in this browser", () => {
  localStorage.clear();
  show("appearance");
  const sheet = open("decorations");
  expect(within(sheet).queryByRole("checkbox", { name: "Piles along the bottom" })).toBeNull();
  fireEvent.click(within(sheet).getByRole("button", { name: /Autumn/ }));
  const piles = within(sheet).getByRole("checkbox", { name: "Piles along the bottom" }) as HTMLInputElement;
  expect([piles.checked, piles.closest("label")?.textContent?.trim()]).toEqual([true, "On"]);
  act(() => { fireEvent.click(piles); });
  expect([piles.checked, piles.closest("label")?.textContent?.trim(), localStorage.getItem("camp-decor-piles")]).toEqual([false, "Off", "0"]);
  // It leaves the visitors as they are.
  expect(within(sheet).getAllByRole("slider")).toHaveLength(2);
  act(() => { fireEvent.click(piles); });
  expect([piles.checked, localStorage.getItem("camp-decor-piles")]).toEqual([true, "1"]);
  expect(posts).toEqual([]);
  localStorage.clear();
});


test("the Decorations sheet can keep the snow off the message box, whatever piles up along the bottom: on until you choose, and kept in this browser", () => {
  localStorage.clear();
  show("appearance");
  const sheet = open("decorations");
  expect(within(sheet).queryByRole("checkbox", { name: "Piles on the message box" })).toBeNull();
  fireEvent.click(within(sheet).getByRole("button", { name: /Winter/ }));
  const bank = within(sheet).getByRole("checkbox", { name: "Piles on the message box" }) as HTMLInputElement;
  expect([bank.checked, bank.closest("label")?.textContent?.trim()]).toEqual([true, "On"]);
  act(() => { fireEvent.click(bank); });
  expect([bank.checked, bank.closest("label")?.textContent?.trim(), localStorage.getItem("camp-decor-bank")]).toEqual([false, "Off", "0"]);
  act(() => { fireEvent.click(bank); });
  expect([bank.checked, localStorage.getItem("camp-decor-bank")]).toEqual([true, "1"]);
  // It's apart from the piles: with those off it's still there to choose, and stays as it was.
  act(() => { fireEvent.click(within(sheet).getByRole("checkbox", { name: "Piles along the bottom" })); });
  expect((within(sheet).getByRole("checkbox", { name: "Piles on the message box" }) as HTMLInputElement).checked).toBe(true);
  expect(posts).toEqual([]);
  localStorage.clear();
});

test("each decoration's card has its top bar choices down its right side, as pictures: choosing one changes what it hangs, not which decoration is on", () => {
  localStorage.clear();
  show("appearance");
  const sheet = open("decorations");
  const picks = (name: string) => within(sheet).getByRole("group", { name: `What ${name} hangs under the top bar` });
  const pressed = (name: string) => Array.from(picks(name).querySelectorAll("button")).map((b) => `${b.getAttribute("aria-label")}:${b.getAttribute("aria-pressed")}`);
  expect(pressed("Winter")).toEqual(["Lights:true", "Garland:false", "Icicles:false"]);
  expect(pressed("Halloween")).toEqual(["Lights:true", "Pumpkins:false", "Cobwebs:false", "Paper bats:false"]);
  expect(picks("Spring").querySelectorAll("svg").length).toBe(3);
  // Off and Follow the calendar have none.
  expect(within(sheet).queryByRole("group", { name: /What (Off|Follow the calendar) hangs/ })).toBeNull();
  act(() => { fireEvent.click(within(picks("Winter")).getByRole("button", { name: "Icicles" })); });
  expect([pressed("Winter"), localStorage.getItem("camp-garland-winter"), localStorage.getItem("camp-season")]).toEqual([["Lights:false", "Garland:false", "Icicles:true"], "icicles", null]);
  // Each decoration keeps its own: Spring's choice leaves Winter's be.
  act(() => { fireEvent.click(within(picks("Spring")).getByRole("button", { name: "Blossoms" })); });
  expect([localStorage.getItem("camp-garland-spring"), localStorage.getItem("camp-garland-winter")]).toEqual(["blossoms", "icicles"]);
  // There's no separate line for it under Decorations.
  done();
  expect(screen.queryByRole("group", { name: /hangs under the top bar/ })).toBeNull();
  expect(posts).toEqual([]);
  localStorage.clear();
});

test("clicking anywhere on a look's card opens its sheet, not just Change", () => {
  localStorage.clear();
  show("appearance");
  fireEvent.click(rowOf("Decorations").querySelector(".look-text b")!);
  expect(screen.getByRole("dialog", { name: "Decorations" })).toBeTruthy();
});

test("colours are picked for the mode showing: a sun and a moon mark what light and dark wear, and the line says both when they differ", () => {
  localStorage.clear(); localStorage.setItem("camp-theme", "light");
  wearPack(undefined); // no pack left on from another test, suggesting its colours
  show("appearance");
  // The sheet says what each side wears, in the corner of its card: a sun for light, a moon for dark.
  const wears = (sheet: HTMLElement) => ["Light", "Dark"].map((side) => {
    const card = [...sheet.querySelectorAll(".look-card")].find((c) => c.querySelector(`.look-mark [aria-label="${side} mode wears it"]`));
    return `${side} mode:${card && cardName(card)}`;
  });
  const pick = (sheet: HTMLElement, name: string) => fireEvent.click(within(sheet).getByRole("button", { name: new RegExp(`^${name}`) }));
  let sheet = open("colours");
  expect(wears(sheet)).toEqual(["Light mode:Camp", "Dark mode:Camp"]);
  const forSide = within(sheet).getByRole("group", { name: "Choosing colours for" });
  expect(within(forSide).getByRole("button", { name: /Light/ }).getAttribute("aria-pressed")).toBe("true");
  pick(sheet, "Harbor");
  expect(wears(sheet)).toEqual(["Light mode:Harbor", "Dark mode:Camp"]);
  // Choosing for dark shows dark, and what you pick then is dark's.
  act(() => { fireEvent.click(within(forSide).getByRole("button", { name: /Dark/ })); });
  expect([document.documentElement.dataset.theme, localStorage.getItem("camp-theme")]).toEqual(["dark", "dark"]);
  expect(within(sheet).getByRole("button", { name: /^Camp/ }).getAttribute("aria-pressed")).toBe("true");
  pick(sheet, "Moss");
  expect(wears(sheet)).toEqual(["Light mode:Harbor", "Dark mode:Moss"]);
  expect((screen.getByRole("combobox", { name: "Theme" }) as HTMLSelectElement).value).toBe("dark");
  done();
  expect(rowOf("Colours").querySelector(".look-now")?.textContent).toBe("MossHarborMossChange");
  expect(rowOf("Colours").querySelector(".look-sides .look-showing")?.textContent).toBe("Moss");
  // The same on both: the line is the palette's own.
  sheet = open("colours");
  pick(sheet, "Harbor");
  done();
  expect(rowOf("Colours").querySelector(".look-now")?.textContent).toBe("HarborCool paper and deep blue.Change");
  delete document.documentElement.dataset.theme; delete document.documentElement.dataset.palette; localStorage.clear();
});

test("Appearance has no switch for another layout: the meter's and the trading cards' are its only ones", () => {
  localStorage.clear();
  show("appearance");
  expect(screen.getAllByRole("checkbox").map((box) => box.getAttribute("aria-label"))).toEqual(["Show context and limits in the message box", "Trading cards"]);
});

test("Appearance switches the crew's trading cards off and on: on until you choose, and this browser keeps the choice", () => {
  localStorage.clear();
  show("appearance");
  const row = rowOf("Trading cards");
  expect(row.textContent).toMatch(/Off takes the button away and changes nothing else/);
  expect(row.textContent).toMatch(/Remembered in this browser/);
  const box = within(row as HTMLElement).getByRole("checkbox", { name: "Trading cards" }) as HTMLInputElement;
  expect(box.checked).toBe(true);
  expect(tradingCards.get()).toBe(true);
  fireEvent.click(box);
  expect(tradingCards.get()).toBe(false);
  expect((within(rowOf("Trading cards") as HTMLElement).getByRole("checkbox", { name: "Trading cards" }) as HTMLInputElement).checked).toBe(false);
  expect(posts).toEqual([]); // nothing is asked of the camp
  fireEvent.click(box);
  expect(tradingCards.get()).toBe(true);
  localStorage.clear();
});

test("Appearance says where crew badges show: on until you choose, the camp keeps the choice, and Off says they're still counted", () => {
  const { refresh } = show("appearance");
  const row = rowOf("Crew badges");
  expect(row.textContent).toMatch(/no model is asked, and the crew never see them/);
  expect(row.textContent).toMatch(/Off shows nothing, and they're still counted/);
  expect(row.textContent).toMatch(/Kept for this outpost/);
  const where = within(row as HTMLElement).getByRole("group", { name: "Where crew badges show" });
  const chosen = () => within(where).getAllByRole("button").map((r) => `${r.textContent}:${r.getAttribute("aria-pressed")}`);
  expect(chosen()).toEqual(["On:true", "Quiet:false", "Off:false"]);
  fireEvent.click(within(where).getByRole("button", { name: "Quiet" }));
  expect(posts).toEqual([{ path: "/api/crew-badges", body: { shown: "quiet" } }]);
  cleanup();
  show("appearance", { ...camp(), badges: { shown: "off", members: {} } } as unknown as CampState);
  expect(within(rowOf("Crew badges") as HTMLElement).getAllByRole("button").map((r) => r.getAttribute("aria-pressed"))).toEqual(["false", "false", "true"]);
  void refresh;
});
