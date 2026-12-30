// Where the page is: the Settings section open over it (if any), the conversation or page in the
// middle, and which of the full-screen views (Orbit, the trail map, the memory map) is over it all.

import { useCallback, useState, type RefObject } from "react";
import { storeGet, storeSet } from "../../services/api.service.ts";
import type { ComposerHandle } from "../../components/Composer.tsx";
import { parseView, type View } from "../../feed/conversation.ts";
import { isSettingsSection, type SettingsSection } from "../../settings/sections.ts";
import { placeAt } from "../../utils/address.ts";

export function useNavigation(composer: RefObject<ComposerHandle | null>) {
  // Settings opens over everything; the last section is remembered. (While it's open, refreshes
  // bring the records it shows; the rest of the time they're left out.)
  // The address opens its own page (address.ts); the bare "/", the one you had open last.
  const [arrived] = useState(() => placeAt(location.pathname, location.search));
  const [settings, setSettings] = useState<SettingsSection | null>(arrived?.settings ?? null);
  // The tile of that section a way in means (Jira's on Connectors, from Standup), which is open when
  // Settings arrives; "" for none, and again once another section is chosen.
  const [settingsAt, setSettingsAt] = useState("");
  // Which conversation (or page) the middle of the screen shows (remembered across reloads).
  const [view, setViewState] = useState<View>(() => arrived?.view ?? parseView(storeGet("camp-view")));

  const openSettings = useCallback((s?: SettingsSection, at?: string) => {
    const saved = storeGet("camp-settings");
    setSettings(s ?? (isSettingsSection(saved) ? saved : "general"));
    setSettingsAt(typeof at === "string" ? at : "");
  }, []);
  const setSection = useCallback((s: SettingsSection) => { setSettings(s); setSettingsAt(""); storeSet("camp-settings", s); }, []);
  const closeSettings = useCallback(() => setSettings(null), []);

  // Orbit (orbit/Orbit.tsx): the crew at work as a solar system, over the whole page. Going anywhere on the page leaves it.
  // "demo": opened on its demo, a pretend camp at work (/orbit demo).
  const [orbit, setOrbit] = useState<false | "live" | "demo">(false);
  // The trail map (trail/Trail.tsx): the Quartermaster's plan as a trail, over the whole page. It and Orbit take the same
  // place, so opening one closes the other.
  const [trail, setTrail] = useState(false);
  const [trailPick, setTrailPick] = useState<string | undefined>(); // the run whose plan it opens on: a plan card's "Full screen" names its own
  // The memory map (constellation/Constellation.tsx) is Memory's Map view, drawn in that page. This is whether it's
  // over the whole page: its own "Full screen" does that, and /constellation opens it that way.
  const [mapFull, setMapFull] = useState(false);
  // Standup (standup/Standup.tsx): the team's daily standup from Jira, over the whole page.
  const [standup, setStandup] = useState(false);
  // One of the four is over the page at a time, and all four are in the Views menu in the top bar. The trail map
  // also opens from a plan card (or /trail), the memory map from Memory → Map (or /constellation), Standup from /standup.
  const toggleOrbit = useCallback(() => { setTrail(false); setMapFull(false); setStandup(false); setOrbit((on) => (on ? false : "live")); }, []);
  const closeOrbit = useCallback(() => setOrbit(false), []);
  // From the Views menu it opens on the latest plan, not on the one a card last named.
  const toggleTrail = useCallback(() => { setOrbit(false); setMapFull(false); setStandup(false); setTrailPick(undefined); setTrail((on) => !on); }, []);
  const closeTrail = useCallback(() => setTrail(false), []);
  // Leaving full screen leaves you on Memory → Map, with the map as you left it.
  const openMap = useCallback(() => { setSettings(null); setOrbit(false); setTrail(false); setStandup(false); setViewState({ kind: "memory", tab: "map" }); storeSet("camp-view", JSON.stringify({ kind: "memory", tab: "map" })); setMapFull(true); }, []);
  // The Views menu's row: over the page it's on only while Memory → Map is what's under it.
  const mapOpen = mapFull && view.kind === "memory" && view.tab === "map";
  const toggleMap = useCallback(() => { if (mapOpen) setMapFull(false); else openMap(); }, [mapOpen, openMap]);
  const toggleStandup = useCallback(() => { setOrbit(false); setTrail(false); setMapFull(false); setStandup((on) => !on); }, []);
  const closeStandup = useCallback(() => setStandup(false), []);

  // Going to another page never asks about a file with changes unsaved: it stays open over the page you
  // come to (the Files panel is kept for it, usePanels), so nothing is lost.
  const setView = useCallback((v: View) => {
    setOrbit(false);
    setTrail(false);
    setMapFull(false);
    setStandup(false);
    setViewState(v);
    storeSet("camp-view", JSON.stringify(v));
    if (v.kind !== "memory" && v.kind !== "activity") composer.current?.focus(); // (their tabs keep the focus they were given)
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  return {
    settings, settingsAt, setSettings, openSettings, setSection, closeSettings, view, setView,
    orbit, setOrbit, toggleOrbit, closeOrbit, trail, setTrail, trailPick, setTrailPick, toggleTrail, closeTrail,
    mapFull, setMapFull, openMap, mapOpen, toggleMap, standup, setStandup, toggleStandup, closeStandup,
  };
}
export type Navigation = ReturnType<typeof useNavigation>;
