// How the page looks: light or dark (or whichever the system is on), and a set of colours.
//
// They're two separate choices. "camp-theme" is light, dark, or nothing for "match the system";
// "camp-palette" is which colours: the camp's own warm ones (nothing kept), or one of the others.
// Every palette has a light and a dark side, so switching light and dark never changes palette,
// and matching the system works for all of them. On the page they are two attributes on <html>
// (data-theme, data-palette) that the stylesheet keys on.
//
// The colours are kept for each side: whichever you pick goes on the side showing as you pick it,
// so light can wear one palette and dark another. "camp-palette" is the light side's and
// "camp-palette-dark" the dark side's; while there's no dark one, dark wears the light side's (as
// it always did), and picking for light with no dark one kept first keeps dark as it is.
//
// Both are kept in this browser, and the tour (docs/index.html, served at /splash) reads the same
// two keys, so it always looks like the page you came from. A change made in another tab (the
// tour's own switches, or Settings in another window) shows here at once.
//
// A theme pack (Settings → General) is a third thing, and the camp keeps it, not the browser,
// because it renames the crew. It shows on the page as data-pack (nothing for the Guild's), which
// recolours the orb, and it may suggest a palette: that one is worn until you choose colours
// yourself, and your choice then holds until you next choose a pack (which puts its own colours
// on again, so choosing one always shows). "camp-pack" is this browser's copy of it ("<pack>
// <its palette>"), kept only so the page (and the tour, and the sign-in page) opens wearing it.
//
// Decorations (seasons.ts) are a fourth, and only for looks: snow, lights, a tint on the orb. Kept
// in this browser as "camp-season": nothing for off, "auto" to follow the calendar, or one by
// name. Whichever is on shows as data-season, on top of any pack and any colours.
//
// A look is a fifth: how the page is laid out and drawn, not its colours. Kept in this browser as
// "camp-look": nothing for the look everyone knows, or "ledger" for the cleaner one being tried
// out (Settings → Appearance). Ledger shows as data-look="ledger", and styles/ledger.css keys on it.

import { useSyncExternalStore } from "react";
import { storeGet, storeRemove, storeSet } from "../services/api.service.ts";
import { isSeason, seasonFor, type SeasonId } from "../utils/seasons.ts";

export type Mode = "system" | "light" | "dark";
// swatch: the palette's accent on its light side, for the dot beside its name.
export const PALETTES = [
  { id: "camp", name: "Camp", about: "Warm paper and amber. The original." },
  { id: "harbor", name: "Harbor", about: "Cool paper and deep blue." },
  { id: "moss", name: "Moss", about: "Pale lichen and green." },
  { id: "heather", name: "Heather", about: "Soft lilac and plum." },
  { id: "ochre", name: "Ochre", about: "Cream, navy and ochre. The app's own." },
] as const;
export type PaletteId = (typeof PALETTES)[number]["id"];

export const MODE_KEY = "camp-theme";
export const PALETTE_KEY = "camp-palette";
export const DARK_PALETTE_KEY = "camp-palette-dark";
export type Side = "light" | "dark";
const isMode = (v: unknown): v is "light" | "dark" => v === "light" || v === "dark";
const isPalette = (v: unknown): v is PaletteId => PALETTES.some((p) => p.id === v);

export const PACK_KEY = "camp-pack";
let pack = "";                          // the theme pack on the page ("" for the Guild's)
let suggested: PaletteId | null = null; // the palette it suggests, if it suggests one

export const modeNow = (): Mode => { const v = storeGet(MODE_KEY); return isMode(v) ? v : "system"; };
const systemDark = () => typeof matchMedia === "function" && matchMedia("(prefers-color-scheme: dark)").matches;
// Which side shows: the one you chose, else the system's.
export const sideNow = (mode: Mode = modeNow()): Side => (mode === "system" ? (systemDark() ? "dark" : "light") : mode);
// A side's colours: your own choice for it (kept as "" when it's the camp's own), else (for dark)
// the light side's, else the pack's, else the camp's.
const chosen = (key: string): PaletteId | null => { const v = storeGet(key); return isPalette(v) ? v : v === "" ? "camp" : null; };
export const paletteFor = (side: Side): PaletteId => (side === "dark" ? chosen(DARK_PALETTE_KEY) : null) ?? chosen(PALETTE_KEY) ?? suggested ?? "camp";
export const paletteNow = (): PaletteId => paletteFor(sideNow());
export const packNow = () => pack || "guild";

// Decorations. What you chose ("" is off), and which one that puts on the page today.
export const SEASON_KEY = "camp-season";
export type SeasonChoice = "" | "auto" | SeasonId;
export const seasonChoice = (): SeasonChoice => { const v = storeGet(SEASON_KEY); return v === "auto" || isSeason(v) ? v : ""; };
export function seasonNow(today = new Date()): SeasonId | null {
  const c = seasonChoice();
  return c === "auto" ? seasonFor(today)?.id ?? null : c || null;
}
const SEASON_CHANGED = "camp:season";
const onSeason = (fn: () => void) => { window.addEventListener(SEASON_CHANGED, fn); return () => window.removeEventListener(SEASON_CHANGED, fn); };
// The decoration on the page, for whatever draws it (App loads components/Decor.tsx only when there is one).
export const useSeason = () => useSyncExternalStore(onSeason, () => (document.documentElement.dataset.season as SeasonId | undefined) ?? null);

// The look: the Ledger switch. Anything kept but "ledger" is the look everyone knows.
export const LOOK_KEY = "camp-look";
export type LayoutLook = "" | "ledger";
export const layoutNow = (): LayoutLook => (storeGet(LOOK_KEY) === "ledger" ? "ledger" : "");

// The look as Settings shows it: the side showing, each side's colours, and whether Ledger is on.
// The same object until one of them changes, as useSyncExternalStore needs.
export type Look = { side: Side; light: PaletteId; dark: PaletteId; ledger: boolean };
const LOOK_CHANGED = "camp:look";
let look: Look = { side: "light", light: "camp", dark: "camp", ledger: false };
function lookNow(): Look {
  const side = sideNow(), light = paletteFor("light"), dark = paletteFor("dark"), ledger = layoutNow() === "ledger";
  if (side !== look.side || light !== look.light || dark !== look.dark || ledger !== look.ledger) look = { side, light, dark, ledger };
  return look;
}
const onLook = (fn: () => void) => { window.addEventListener(LOOK_CHANGED, fn); return () => window.removeEventListener(LOOK_CHANGED, fn); };
export const useLook = () => useSyncExternalStore(onLook, lookNow);

// Put a choice on the page, with the colours of the side it shows. (The camp's own palette is the
// stylesheet's default: no attribute.)
function show(mode: Mode) {
  const root = document.documentElement;
  const palette = paletteFor(sideNow(mode));
  if (pack) root.dataset.pack = pack; else delete root.dataset.pack;
  if (isMode(mode)) root.dataset.theme = mode; else delete root.dataset.theme;
  if (palette !== "camp") root.dataset.palette = palette; else delete root.dataset.palette;
  if (layoutNow() === "ledger") root.dataset.look = "ledger"; else delete root.dataset.look;
  window.dispatchEvent(new Event(LOOK_CHANGED));
  const season = seasonNow();
  if (season === (root.dataset.season ?? null)) return;
  if (season) root.dataset.season = season; else delete root.dataset.season;
  window.dispatchEvent(new Event(SEASON_CHANGED));
}

// A change you make yourself cross-fades the whole page from the old colours to the new, rather
// than snapping. The browser's view transition does it (a snapshot of before, faded into after;
// the timing is in styles/tokens.css under ::view-transition). Where there's no view transition, or you
// asked the system for less motion, or the tab is hidden, it just changes.
function fade(change: () => void) {
  const doc = document as Document & { startViewTransition?: (cb: () => void) => { ready?: Promise<unknown> } | undefined };
  if (!doc.startViewTransition || document.hidden || matchMedia("(prefers-reduced-motion: reduce)").matches) return change();
  // A second change before the fade is over cuts the first fade short (its change is still made),
  // and the browser says so by rejecting: that's expected, so it isn't left to show as an error.
  doc.startViewTransition(change)?.ready?.catch(() => {});
}

export function setMode(mode: Mode) {
  storeSet(MODE_KEY, mode === "system" ? "" : mode);
  fade(() => show(mode));
}
// Colours for one side, the one showing unless you say: the other side keeps its own.
export function setPalette(palette: PaletteId, side: Side = sideNow()) {
  const kept = (p: PaletteId) => (p === "camp" ? "" : p);
  if (side === "light" && storeGet(DARK_PALETTE_KEY) === null) storeSet(DARK_PALETTE_KEY, kept(paletteFor("dark")));
  storeSet(side === "dark" ? DARK_PALETTE_KEY : PALETTE_KEY, kept(palette));
  fade(() => show(modeNow()));
}
// The Ledger switch: on, or back to the look everyone knows ("" is kept for off, like the others).
export function setLook(choice: LayoutLook) {
  storeSet(LOOK_KEY, choice === "ledger" ? "ledger" : "");
  fade(() => show(modeNow()));
}
export function setSeason(choice: SeasonChoice) {
  storeSet(SEASON_KEY, choice);
  show(modeNow());
}
// Wear a theme pack: the camp says which one is on (in its state), and which palette it suggests.
export function wearPack(id: string | undefined, packs: { id: string; palette?: string }[] = []) {
  const p = id && id !== "guild" ? packs.find((x) => x.id === id) : undefined;
  pack = p ? p.id : "";
  suggested = p && isPalette(p.palette) ? p.palette : null;
  const kept = pack ? `${pack} ${suggested ?? ""}`.trim() : "";
  if ((storeGet(PACK_KEY) ?? "") !== kept) storeSet(PACK_KEY, kept);
  show(modeNow());
}
// Choosing a pack yourself (Settings → Appearance) puts its colours on too: the colours you chose
// before give way, on both sides, or with them still on the page the pack would seem to do nothing. Choose
// colours again afterwards and they hold, until the next pack you choose.
// A holiday pack (it shares its id with a decoration) puts that decoration on as well, and takes it
// off again when you leave for another pack. "Follow the calendar" is left as it is.
export function choosePack(id: string, packs: { id: string; palette?: string }[] = []) {
  storeRemove(PALETTE_KEY);
  storeRemove(DARK_PALETTE_KEY);
  const decor = seasonChoice();
  if (decor !== "auto") {
    if (isSeason(id) && packs.some((p) => p.id === id)) storeSet(SEASON_KEY, id);
    else if (decor && decor === pack) storeSet(SEASON_KEY, "");
  }
  fade(() => wearPack(id, packs));
}
function packKept() {
  const [id, palette] = (storeGet(PACK_KEY) ?? "").split(" ");
  pack = /^[a-z0-9-]+$/.test(id ?? "") ? id : "";
  suggested = pack && isPalette(palette) ? palette : null;
}
// The header's switch: to the other of light and dark, whatever the system is on, in that side's colours.
export function toggleMode() {
  setMode(sideNow() === "dark" ? "light" : "dark");
}

// As the page opens: what was chosen last time, before anything is drawn. And from then on,
// whatever another tab changes, and (matching the system) the system going light or dark, which
// brings that side's colours.
const KEYS = [MODE_KEY, PALETTE_KEY, DARK_PALETTE_KEY, PACK_KEY, SEASON_KEY, LOOK_KEY];
export function startThemes() {
  packKept();
  show(modeNow());
  window.addEventListener("storage", (ev) => {
    if (ev.key === PACK_KEY) packKept();
    if (ev.key && KEYS.includes(ev.key)) show(modeNow());
  });
  if (typeof matchMedia === "function") matchMedia("(prefers-color-scheme: dark)").addEventListener?.("change", () => { if (modeNow() === "system") show(modeNow()); });
  // "Follow the calendar" is worked out again when the day may have changed: on coming back to
  // the page, and once an hour for a page left open.
  const again = () => { if (seasonChoice() === "auto") show(modeNow()); };
  window.addEventListener("focus", again);
  document.addEventListener("visibilitychange", () => { if (!document.hidden) again(); });
  setInterval(again, 60 * 60_000);
}
