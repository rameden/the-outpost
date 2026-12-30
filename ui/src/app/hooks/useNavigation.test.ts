// Where the page is: the view and Settings section it opens on, how Orbit, the trail map and the
// memory map take turns over the page, and what going to another view does.
import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { fakeComposer } from "../app.fixtures.ts";
import { useNavigation } from "./useNavigation.ts";

beforeEach(() => { localStorage.clear(); history.replaceState(null, "", "/"); });
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

const open = () => { const c = fakeComposer(); return { ...c, hook: renderHook(() => useNavigation(c.ref)) }; };

test("the page opens on the view kept in this browser", () => {
  localStorage.setItem("camp-view", JSON.stringify({ kind: "all" }));
  expect(open().hook.result.current.view).toEqual({ kind: "all" });
});

test("with nothing kept, the page opens on the first view", () => {
  const { hook } = open();
  expect(hook.result.current.view.kind).toBe("home");
  expect(hook.result.current.settings).toBeNull();
});

test("an address opens its own page and wins over the one kept", () => {
  localStorage.setItem("camp-view", JSON.stringify({ kind: "all" }));
  history.replaceState(null, "", "/c/c-1");
  expect(open().hook.result.current.view).toEqual({ kind: "conversation", id: "c-1" });
});

test("a Settings address opens Settings on that section", () => {
  history.replaceState(null, "", "/settings/models");
  expect(open().hook.result.current.settings).toBe("models");
});

test("Settings opens on the section named, else the last one used, else General", () => {
  const { hook } = open();
  act(() => hook.result.current.openSettings());
  expect(hook.result.current.settings).toBe("general");
  act(() => hook.result.current.setSection("models"));
  act(() => hook.result.current.closeSettings());
  expect(hook.result.current.settings).toBeNull();
  act(() => hook.result.current.openSettings());
  expect(hook.result.current.settings).toBe("models");
  act(() => hook.result.current.openSettings("connectors"));
  expect(hook.result.current.settings).toBe("connectors");
});

test("Settings can open on one tile of a section, which is forgotten once another section or way in is chosen", () => {
  const { hook } = open();
  expect(hook.result.current.settingsAt).toBe("");
  act(() => hook.result.current.openSettings("connectors", "jira"));
  expect([hook.result.current.settings, hook.result.current.settingsAt]).toEqual(["connectors", "jira"]);
  act(() => hook.result.current.setSection("folders"));
  expect(hook.result.current.settingsAt).toBe("");
  act(() => hook.result.current.openSettings("connectors", "mcp:slack"));
  act(() => hook.result.current.closeSettings());
  act(() => hook.result.current.openSettings("connectors"));
  expect([hook.result.current.settings, hook.result.current.settingsAt]).toEqual(["connectors", ""]);
});

test("a section kept that isn't one any more is passed over for General", () => {
  localStorage.setItem("camp-settings", "nonsense");
  const { hook } = open();
  act(() => hook.result.current.openSettings());
  expect(hook.result.current.settings).toBe("general");
});

test("choosing a Settings section remembers it", () => {
  const { hook } = open();
  act(() => hook.result.current.setSection("models"));
  expect(localStorage.getItem("camp-settings")).toBe("models");
});

test("Orbit, the trail map and the memory map take the page one at a time", () => {
  const { hook } = open();
  act(() => hook.result.current.toggleTrail());
  expect(hook.result.current.trail).toBe(true);
  act(() => hook.result.current.toggleOrbit());
  expect(hook.result.current).toMatchObject({ orbit: "live", trail: false, mapFull: false });
  act(() => hook.result.current.openMap());
  expect(hook.result.current).toMatchObject({ orbit: false, mapFull: true });
  act(() => hook.result.current.toggleTrail());
  expect(hook.result.current).toMatchObject({ trail: true, mapFull: false, orbit: false });
  act(() => hook.result.current.toggleOrbit());
  expect(hook.result.current).toMatchObject({ orbit: "live", trail: false });
  act(() => hook.result.current.toggleOrbit());
  expect(hook.result.current.orbit).toBe(false);
});

test("the trail map from the Views menu opens on the latest plan, not the one a card named", () => {
  const { hook } = open();
  act(() => hook.result.current.setTrailPick("r9"));
  act(() => hook.result.current.toggleTrail());
  expect(hook.result.current.trailPick).toBeUndefined();
});

test("going to another view leaves all three full-screen views, keeps the view and focuses the message box", () => {
  const { hook, handle } = open();
  act(() => hook.result.current.setOrbit("demo"));
  act(() => hook.result.current.setTrail(true));
  act(() => hook.result.current.setMapFull(true));
  act(() => hook.result.current.setView({ kind: "conversation", id: "c-2" }));
  expect(hook.result.current).toMatchObject({ orbit: false, trail: false, mapFull: false, view: { kind: "conversation", id: "c-2" } });
  expect(JSON.parse(localStorage.getItem("camp-view")!)).toEqual({ kind: "conversation", id: "c-2" });
  expect(handle.focus).toHaveBeenCalledTimes(1);
});

test("Memory and Activity keep the focus they were given", () => {
  const { hook, handle } = open();
  act(() => hook.result.current.setView({ kind: "memory" }));
  act(() => hook.result.current.setView({ kind: "activity" }));
  expect(handle.focus).not.toHaveBeenCalled();
});

test("the memory map opens on Memory → Map, over the page, and toggles off again", () => {
  const { hook } = open();
  act(() => hook.result.current.openSettings("models"));
  act(() => hook.result.current.openMap());
  expect(hook.result.current).toMatchObject({ settings: null, view: { kind: "memory", tab: "map" }, mapFull: true, mapOpen: true });
  expect(JSON.parse(localStorage.getItem("camp-view")!)).toEqual({ kind: "memory", tab: "map" });
  act(() => hook.result.current.toggleMap());
  expect(hook.result.current).toMatchObject({ mapFull: false, mapOpen: false, view: { kind: "memory", tab: "map" } });
  act(() => hook.result.current.toggleMap());
  expect(hook.result.current.mapOpen).toBe(true);
});

test("the Views menu row for the map is off once something else is under it", () => {
  const { hook } = open();
  act(() => hook.result.current.setMapFull(true));
  expect(hook.result.current.mapOpen).toBe(false); // Memory → Map isn't what's under it
});
