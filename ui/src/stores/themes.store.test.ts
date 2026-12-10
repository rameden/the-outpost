// Light or dark, and which colours: two choices, kept in this browser and shared with the tour.
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { DARK_PALETTE_KEY, LOOK_KEY, MODE_KEY, PACK_KEY, PALETTE_KEY, PALETTES, SEASON_KEY, modeNow, packNow, paletteFor, paletteNow, layoutNow, seasonChoice, seasonNow, setLook, setMode, setPalette, setSeason, sideNow, startThemes, toggleMode, choosePack, wearPack } from "./themes.store.ts";

const root = document.documentElement;
beforeEach(() => { localStorage.clear(); wearPack(undefined); localStorage.clear(); delete root.dataset.theme; delete root.dataset.palette; });

test("a palette goes on the side showing as you pick it, and each side keeps the one last picked on it", () => {
  expect([modeNow(), paletteNow()]).toEqual(["system", "camp"]);
  setPalette("harbor"); // the system is light here
  expect(root.dataset.palette).toBe("harbor");
  expect(root.dataset.theme).toBeUndefined(); // still matching the system
  setMode("dark");
  expect([root.dataset.theme, root.dataset.palette]).toEqual(["dark", undefined]); // dark kept what it wore: the camp's own
  setPalette("moss");
  expect(root.dataset.palette).toBe("moss");
  toggleMode(); // the header's switch: light and dark only, each in its own colours
  expect([root.dataset.theme, root.dataset.palette]).toEqual(["light", "harbor"]);
  toggleMode();
  expect([root.dataset.theme, root.dataset.palette]).toEqual(["dark", "moss"]);
  expect([localStorage.getItem(MODE_KEY), localStorage.getItem(PALETTE_KEY), localStorage.getItem(DARK_PALETTE_KEY)]).toEqual(["dark", "harbor", "moss"]);
});

test("colours kept before there were two sides go on both, until you pick for one", () => {
  localStorage.setItem(PALETTE_KEY, "heather");
  expect([paletteFor("light"), paletteFor("dark")]).toEqual(["heather", "heather"]);
  setMode("dark");
  expect(root.dataset.palette).toBe("heather");
  // Picking for light leaves dark in what it wore.
  setMode("light"); setPalette("ochre");
  expect([paletteFor("light"), paletteFor("dark"), localStorage.getItem(DARK_PALETTE_KEY)]).toEqual(["ochre", "heather", "heather"]);
  // A side can be named; the page shows the side showing.
  setPalette("camp", "dark");
  expect([paletteFor("dark"), root.dataset.palette, localStorage.getItem(DARK_PALETTE_KEY)]).toEqual(["camp", "ochre", ""]);
});

test("matching the system, the page wears the side the system is on, and changes with it", () => {
  let dark = false;
  const heard: (() => void)[] = [];
  vi.stubGlobal("matchMedia", (q: string) => ({ media: q, get matches() { return q.includes("dark") && dark; }, addEventListener: (_: string, fn: () => void) => heard.push(fn) }));
  try {
    setPalette("harbor"); setPalette("moss", "dark");
    startThemes();
    expect([sideNow(), root.dataset.theme, root.dataset.palette]).toEqual(["light", undefined, "harbor"]);
    dark = true; heard.forEach((fn) => fn());
    expect([sideNow(), root.dataset.theme, root.dataset.palette]).toEqual(["dark", undefined, "moss"]);
    // A mode you chose holds, whatever the system does.
    setMode("light");
    dark = false; heard.forEach((fn) => fn()); dark = true; heard.forEach((fn) => fn());
    expect([root.dataset.theme, root.dataset.palette]).toEqual(["light", "harbor"]);
  } finally { vi.unstubAllGlobals(); }
});

test("the camp's own colours and \"match system\" are the defaults: nothing is kept and nothing is set", () => {
  setPalette("moss"); setMode("dark");
  setPalette("camp"); setMode("system"); setPalette("camp"); // each side, back to the camp's own
  expect([root.dataset.theme, root.dataset.palette]).toEqual([undefined, undefined]);
  expect([localStorage.getItem(MODE_KEY), localStorage.getItem(PALETTE_KEY)]).toEqual(["", ""]);
});

test("as the page opens it wears what was chosen last time, and follows a change made in another tab", () => {
  localStorage.setItem(MODE_KEY, "dark"); localStorage.setItem(PALETTE_KEY, "heather");
  startThemes();
  expect([root.dataset.theme, root.dataset.palette]).toEqual(["dark", "heather"]);
  // The tour (or Settings in another window) changes it: this page follows.
  localStorage.setItem(PALETTE_KEY, "harbor"); localStorage.setItem(MODE_KEY, "");
  window.dispatchEvent(new StorageEvent("storage", { key: PALETTE_KEY, newValue: "harbor" }));
  expect([root.dataset.theme, root.dataset.palette]).toEqual([undefined, "harbor"]);
  localStorage.setItem(MODE_KEY, "dark"); localStorage.setItem(DARK_PALETTE_KEY, "moss");
  window.dispatchEvent(new StorageEvent("storage", { key: DARK_PALETTE_KEY, newValue: "moss" }));
  expect([root.dataset.theme, root.dataset.palette]).toEqual(["dark", "moss"]);
  localStorage.removeItem(DARK_PALETTE_KEY); localStorage.setItem(MODE_KEY, "");
  // A value this page doesn't know (an older tab, a typo) is the camp's own.
  localStorage.setItem(PALETTE_KEY, "neon"); localStorage.setItem(MODE_KEY, "sepia");
  window.dispatchEvent(new StorageEvent("storage", { key: MODE_KEY, newValue: "sepia" }));
  expect([root.dataset.theme, root.dataset.palette, modeNow(), paletteNow()]).toEqual([undefined, undefined, "system", "camp"]);
});

test("every palette is named and described, and the first is the camp's own", () => {
  expect(PALETTES.map((p) => p.id)).toEqual(["camp", "harbor", "moss", "heather", "ochre"]);
  for (const p of PALETTES) expect(p.name.length > 0 && p.about.length > 0).toBe(true);
});

const PACKS = [{ id: "guild" }, { id: "starship", palette: "harbor" }, { id: "winter", palette: "harbor" }, { id: "halloween", palette: "heather" }];

test("a theme pack shows on the page and suggests colours, until you choose your own", () => {
  wearPack("starship", PACKS);
  expect([root.dataset.pack, root.dataset.palette, packNow(), paletteNow()]).toEqual(["starship", "harbor", "starship", "harbor"]);
  expect(localStorage.getItem(PALETTE_KEY)).toBeNull(); // a suggestion isn't a choice
  setPalette("moss");
  expect([root.dataset.pack, root.dataset.palette]).toEqual(["starship", "moss"]);
  // The camp's own colours, chosen on purpose, win too.
  setPalette("camp");
  expect([root.dataset.pack, root.dataset.palette, paletteNow()]).toEqual(["starship", undefined, "camp"]);
  // Back to the Guild: no attribute, and the colours you chose stay.
  setPalette("heather");
  wearPack("guild", PACKS);
  expect([root.dataset.pack, root.dataset.palette, packNow()]).toEqual([undefined, "heather", "guild"]);
});

test("choosing a pack yourself puts its colours on over the ones you chose, and colours chosen after it hold", () => {
  setPalette("moss"); setPalette("ochre", "dark");
  choosePack("starship", PACKS);
  expect([root.dataset.pack, root.dataset.palette, paletteFor("light"), paletteFor("dark")]).toEqual(["starship", "harbor", "harbor", "harbor"]);
  expect([localStorage.getItem(PALETTE_KEY), localStorage.getItem(DARK_PALETTE_KEY)]).toEqual([null, null]);
  // The camp's own colours, chosen on purpose, give way too.
  setPalette("camp");
  choosePack("starship", PACKS);
  expect(root.dataset.palette).toBe("harbor");
  // Colours chosen after the pack stay, and the camp saying the pack again (a refresh) leaves them.
  setPalette("heather");
  wearPack("starship", PACKS);
  expect([root.dataset.pack, root.dataset.palette]).toEqual(["starship", "heather"]);
  // A pack with no colours of its own gives back the camp's.
  choosePack("guild", PACKS);
  expect([root.dataset.pack, root.dataset.palette, paletteNow()]).toEqual([undefined, undefined, "camp"]);
});

test("a holiday pack puts its decoration on, and takes it off when you leave; the calendar and your own choice are left alone", () => {
  choosePack("winter", PACKS);
  expect([root.dataset.pack, root.dataset.season, seasonChoice(), root.dataset.palette]).toEqual(["winter", "winter", "winter", "harbor"]);
  choosePack("halloween", PACKS);
  expect([root.dataset.pack, root.dataset.season]).toEqual(["halloween", "halloween"]);
  choosePack("starship", PACKS);
  expect([root.dataset.pack, root.dataset.season, seasonChoice()]).toEqual(["starship", undefined, ""]);
  // A decoration you chose yourself stays when the pack you leave isn't its own.
  setSeason("newyear");
  choosePack("guild", PACKS);
  expect(seasonChoice()).toBe("newyear");
  // Following the calendar is never changed by a pack.
  setSeason("auto");
  choosePack("winter", PACKS);
  choosePack("guild", PACKS);
  expect(seasonChoice()).toBe("auto");
  setSeason("");
});

test("with no colours chosen, leaving a pack gives back the camp's own", () => {
  wearPack("starship", PACKS);
  wearPack("guild", PACKS);
  expect([root.dataset.pack, root.dataset.palette, paletteNow(), localStorage.getItem(PACK_KEY)]).toEqual([undefined, undefined, "camp", ""]);
});

test("the page opens wearing the pack it wore last time, before the camp has said anything", () => {
  wearPack("starship", PACKS);
  expect(localStorage.getItem(PACK_KEY)).toBe("starship harbor");
  delete root.dataset.pack; delete root.dataset.palette;
  startThemes();
  expect([root.dataset.pack, root.dataset.palette]).toEqual(["starship", "harbor"]);
  // A pack nobody knows is no pack.
  wearPack("nonesuch", PACKS);
  expect(root.dataset.pack).toBeUndefined();
});

// Decorations: a fourth choice, only for looks, kept in this browser.
afterEach(() => vi.useRealTimers());
const today = (year: number, month: number, day: number) => { vi.useFakeTimers({ toFake: ["Date"] }); vi.setSystemTime(new Date(year, month - 1, day, 9)); };

test("decorations are off until you turn one on: nothing is kept and nothing is set", () => {
  today(2026, 12, 25); // even on a day one is in season
  startThemes();
  expect([seasonChoice(), seasonNow(), root.dataset.season, localStorage.getItem(SEASON_KEY)]).toEqual(["", null, undefined, null]);
});

test("a decoration shows on the page as data-season, whatever the date, and Off takes it away", () => {
  today(2026, 7, 1);
  setSeason("halloween");
  expect([root.dataset.season, seasonChoice(), seasonNow(), localStorage.getItem(SEASON_KEY)]).toEqual(["halloween", "halloween", "halloween", "halloween"]);
  // It sits on top of the rest: the mode, the colours and the pack stay as they are.
  setMode("dark"); setPalette("moss"); wearPack("starship", PACKS);
  expect([root.dataset.theme, root.dataset.palette, root.dataset.pack, root.dataset.season]).toEqual(["dark", "moss", "starship", "halloween"]);
  setSeason("winter");
  expect(root.dataset.season).toBe("winter");
  setSeason("");
  expect([root.dataset.season, seasonNow(), localStorage.getItem(SEASON_KEY)]).toEqual([undefined, null, ""]);
  expect([root.dataset.theme, root.dataset.palette, root.dataset.pack]).toEqual(["dark", "moss", "starship"]);
});

test("\"Follow the calendar\" wears whatever is in season today, and nothing the rest of the year", () => {
  today(2026, 12, 10);
  setSeason("auto");
  expect([seasonChoice(), seasonNow(), root.dataset.season]).toEqual(["auto", "winter", "winter"]);
  expect(seasonNow(new Date(2026, 9, 30))).toBe("halloween");
  expect(seasonNow(new Date(2026, 11, 31))).toBe("newyear");
  expect(seasonNow(new Date(2026, 5, 1))).toBeNull();
});

test("following the calendar, the page changes with the date when you come back to it", () => {
  today(2026, 12, 30);
  localStorage.setItem(SEASON_KEY, "auto");
  startThemes();
  expect(root.dataset.season).toBe("winter");
  const heard = vi.fn();
  window.addEventListener("camp:season", heard);
  today(2026, 12, 31);
  window.dispatchEvent(new Event("focus"));
  expect(root.dataset.season).toBe("newyear");
  today(2027, 1, 7);
  document.dispatchEvent(new Event("visibilitychange"));
  expect(root.dataset.season).toBeUndefined();
  expect(heard).toHaveBeenCalledTimes(2); // whatever draws it is told, once per change
  window.removeEventListener("camp:season", heard);
  // A decoration chosen by name doesn't follow the date.
  setSeason("winter");
  window.dispatchEvent(new Event("focus"));
  expect(root.dataset.season).toBe("winter");
});

test("a decoration chosen in another tab shows here, and a value nobody knows is off", () => {
  startThemes();
  localStorage.setItem(SEASON_KEY, "halloween");
  window.dispatchEvent(new StorageEvent("storage", { key: SEASON_KEY, newValue: "halloween" }));
  expect(root.dataset.season).toBe("halloween");
  localStorage.setItem(SEASON_KEY, "easter");
  window.dispatchEvent(new StorageEvent("storage", { key: SEASON_KEY, newValue: "easter" }));
  expect([root.dataset.season, seasonChoice()]).toEqual([undefined, ""]);
});

test("the Ledger look is off unless kept as \"ledger\": the switch sets and clears data-look and the kept value, and other tabs follow", () => {
  delete root.dataset.look;
  // Nothing kept, or a value this page doesn't know, is the look everyone knows.
  expect(layoutNow()).toBe("");
  localStorage.setItem(LOOK_KEY, "neon");
  startThemes();
  expect([layoutNow(), root.dataset.look]).toEqual(["", undefined]);
  setLook("ledger");
  expect([localStorage.getItem(LOOK_KEY), root.dataset.look, layoutNow()]).toEqual(["ledger", "ledger", "ledger"]);
  setLook("");
  expect([localStorage.getItem(LOOK_KEY), root.dataset.look, layoutNow()]).toEqual(["", undefined, ""]);
  // Another tab turns it on: this page follows, and its colours are left as they were.
  localStorage.setItem(LOOK_KEY, "ledger");
  window.dispatchEvent(new StorageEvent("storage", { key: LOOK_KEY, newValue: "ledger" }));
  expect([root.dataset.look, root.dataset.palette]).toEqual(["ledger", undefined]);
  localStorage.setItem(LOOK_KEY, "");
  window.dispatchEvent(new StorageEvent("storage", { key: LOOK_KEY, newValue: "" }));
  expect(root.dataset.look).toBeUndefined();
});
