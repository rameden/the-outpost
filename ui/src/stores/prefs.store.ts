// Display choices kept in this browser that one part of the page sets and another reads (Settings
// changes them; the header shows or hides what they name). A change shows at once, here and in
// any other tab of the camp.

import { useSyncExternalStore } from "react";
import { storeGet, storeRemove, storeSet } from "../services/api.service.ts";
import { PACE, VISIT_PACES } from "../visitors/visit.ts";
import { garlandFor, type GarlandId } from "../utils/garlands.ts";

const CHANGED = "camp:pref";

function subscribe(fn: () => void) {
  window.addEventListener(CHANGED, fn);
  window.addEventListener("storage", fn); // another tab changed it
  return () => { window.removeEventListener(CHANGED, fn); window.removeEventListener("storage", fn); };
}

// A yes/no choice, `fallback` (on, unless said) until you choose.
function flag(key: string, fallback = true) {
  const get = () => { const kept = storeGet(key); return kept === null ? fallback : kept !== "0"; };
  return {
    get,
    set(on: boolean) { storeSet(key, on ? "1" : "0"); window.dispatchEvent(new Event(CHANGED)); },
    use: () => useSyncExternalStore(subscribe, get),
  };
}

// Today's cost (or, on the subscription, its estimate at API prices) in the top bar's status menu.
export const showCost = flag("camp-show-cost");

// The meter at the message box's edge (components/ComposerMeter.tsx): how full the conversation's
// context is, and your plan's weekly limit. Off until you turn it on.
export const showMeter = flag("camp-show-meter", false);

// The crew's trading cards (components/TradingCard.tsx): the way to one under a crew member's badges
// on About. On until you switch them off (Settings → Appearance).
export const tradingCards = flag("camp-trading-cards");

// A number from min to max, `fallback` until you choose another.
function level(key: string, min: number, max: number, fallback: number) {
  const get = () => { const kept = storeGet(key); const n = kept ? Number(kept) : NaN; return Number.isInteger(n) && n >= min && n <= max ? n : fallback; };
  return {
    get, min, max,
    set(n: number) { storeSet(key, String(Math.min(max, Math.max(min, Math.round(n))))); window.dispatchEvent(new Event(CHANGED)); },
    use: () => useSyncExternalStore(subscribe, get),
  };
}

// A decoration's visitors (visitors/Visitors.tsx): how often one comes, from never (0) to all the
// time (VISIT_PACES in visit.ts has what each step means), and how many can be about at once.
export const visitorPace = level("camp-visitor-pace", 0, VISIT_PACES.length - 1, PACE);
export const visitorsAtOnce = level("camp-visitors-at-once", 1, 4, 1);

// A decoration in ambient: what falls, the lights and what piles up along the bottom, with no
// visitors, no hidden finds, no pumpkins and no midnight show. Off until you choose it.
export const decorAmbient = flag("camp-decor-ambient", false);

// What piles up along the bottom of the window (the scene's drift: Winter's snow, Autumn's leaves,
// Spring's petals, New Year's confetti; the arcade's stack), and so the scene in it. On until you
// turn it off; the falling, the lights and the visitors stay as they are.
export const decorPiles = flag("camp-decor-piles", true);

// A bank of it on the top edge of the message box too, where the decoration's scene has one
// (scenes/Bank.tsx: Winter's snow, which the pointer rolls into a snowball). On until you turn it
// off; apart from what piles up along the bottom.
export const decorBank = flag("camp-decor-bank", true);

// What each decoration hangs under the top bar (utils/garlands.ts has the choices): what you chose
// for it, or its own until you choose. Kept per decoration.
const garlandKey = (season: string) => `camp-garland-${season}`;
export const garland = {
  get: (season: string | null): GarlandId | null => (season ? garlandFor(season, storeGet(garlandKey(season))) : null),
  set(season: string, id: GarlandId) { storeSet(garlandKey(season), id); window.dispatchEvent(new Event(CHANGED)); },
  use: (season: string | null) => useSyncExternalStore(subscribe, () => garland.get(season)),
};

// A run's worktrees (feed/Workspaces.tsx), when there's more than one: shown row by row, or folded
// to the one line that sums them up. The last box you opened or folded sets it for the next.
export const worktreesOpen = flag("camp-worktrees-open", false);

// Settings → Approvals: the note that what was allowed with no folder applies in every folder,
// shown until you've said to keep them (settings/ApprovalsPage.tsx).
export const everyFolderNoted = flag("camp-every-folder-noted", false);

// One of a few named choices, `fallback` until you choose (or when what's kept isn't one of them).
function choice<T extends string>(key: string, options: readonly T[], fallback: T) {
  const get = (): T => options.find((o) => o === storeGet(key)) ?? fallback;
  return {
    get, options,
    set(v: T) { storeSet(key, v); window.dispatchEvent(new Event(CHANGED)); },
    use: () => useSyncExternalStore(subscribe, get),
  };
}

// How the files view (components/FilesView.tsx) lays out a diff: old beside new, or one column.
export const diffLayout = choice("camp-diff-layout", ["split", "unified"] as const, "split");

// Dictation (components/Dictate.tsx): hold the key while you talk, or tap it once to start and
// again to stop. The mic button is a tap either way.
export const dictateMode = choice("camp-dictate-mode", ["hold", "tap"] as const, "hold");
// Words as you speak: where the outpost's speech provider has a live service, the words show dimmed
// in the box while you talk. Off, a clip goes when you let go, as with any other provider.
export const dictateLive = flag("camp-dictate-live");

// A line of your own, nothing (null) until you set one; set(null) forgets it.
function line(key: string) {
  const get = () => storeGet(key);
  return {
    get,
    set(v: string | null) { if (v === null) storeRemove(key); else storeSet(key, v); window.dispatchEvent(new Event(CHANGED)); },
    use: () => useSyncExternalStore(subscribe, get),
  };
}

// The dictation key, when you've changed it: as config/shortcuts.ts writes a key down. That file
// reads it too (dictateKey), and says what a key may be; nothing else should read this one.
export const dictateKeyKept = line("camp-dictate-key");
