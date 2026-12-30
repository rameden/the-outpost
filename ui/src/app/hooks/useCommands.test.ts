// What each of the page's /commands does when typed, picked in the palette or pressed as a
// shortcut: it moves the page, opens a panel, tells you why it can't, or asks the server.
import { cleanup, renderHook, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi, type Mock } from "vitest";
import type { Navigation } from "./useNavigation.ts";
import type { Panels } from "./usePanels.ts";
import type { Need } from "../../utils/needs.ts";
import { createFeedStore } from "../../feed/store.ts";
import { conv, fakeComposer, project, said } from "../app.fixtures.ts";
import { commandsOn } from "../../../../src/shared/commands.ts";
import { addZone, defaultLayout, MAX_ZONES, zoneOf, zonesOf, type Layout } from "../../utils/layout.ts";

const actual = await vi.importActual<typeof import("../../services/bus.service.ts")>("../../services/bus.service.ts");
const bus = vi.hoisted(() => ({ pageCommand: undefined as undefined | ((name: string) => unknown) }));
vi.mock("../../services/bus.service.ts", async (orig) => {
  const real = await orig<typeof import("../../services/bus.service.ts")>();
  return { ...real, pageCommand: (name: string) => (bus.pageCommand ? bus.pageCommand(name) : real.pageCommand(name)) };
});
const notes = vi.hoisted(() => ({ newNote: vi.fn() }));
vi.mock("../../stores/notes.store.ts", async (orig) => ({ ...(await orig<object>()), newNote: notes.newNote }));

const { useCommands } = await import("./useCommands.ts");

let calls: { path: string; body: any }[];
beforeEach(() => {
  bus.pageCommand = undefined; calls = []; vi.clearAllMocks();
  vi.stubGlobal("fetch", vi.fn((path: string, init?: RequestInit) => {
    calls.push({ path, body: JSON.parse(String(init?.body ?? "{}")) });
    const answer = path === "/api/week" ? { path: "camp/reviews/2026-w1.md" } : path === "/api/velocity/set" ? { ok: true, velocity: { crew: { name: "Outrider" } } } : {};
    return Promise.resolve(new Response(JSON.stringify(answer)));
  }));
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

const fns = <T extends string>(...names: T[]) => Object.fromEntries(names.map((n) => [n, vi.fn()])) as Record<T, Mock<(...a: any[]) => any>>;

function setup(o: { project?: ReturnType<typeof project>; conversation?: ReturnType<typeof conv>; convRunning?: boolean; adhdOn?: boolean; velocityOn?: boolean; here?: boolean; hasFiles?: boolean; hasNotes?: boolean; layout?: Layout; asks?: unknown[]; needs?: Need[] } = {}) {
  const store = createFeedStore();
  const { ref, handle } = fakeComposer();
  const nav = fns("setSettings", "openSettings", "setView", "setOrbit", "setTrail", "setTrailPick", "setMapFull", "openMap", "setStandup");
  const panels = { ...fns("showNotes", "toggleNotes", "toggleFiles", "toggleTerminal", "toggleHistory", "toggleFocus", "setLayoutEditor", "showBrowser", "toggleBrowser", "setLayout"),
    hasNotes: o.hasNotes ?? true, layout: o.layout ?? defaultLayout() };
  const h = fns("refresh", "nextDecision", "goToNeed", "noteIt", "goHome", "setPalette", "setKeysOpen", "setWizard");
  const openPath = vi.fn(() => Promise.resolve());
  const command = renderHook(() => useCommands({
    store, composer: ref, nav: nav as unknown as Navigation, panels: panels as unknown as Panels, conversation: o.conversation, project: o.project,
    convRunning: o.convRunning ?? false, adhdOn: o.adhdOn ?? false, velocityOn: o.velocityOn ?? false, here: o.here ?? true, hasFiles: o.hasFiles ?? true, asks: (o.asks ?? []) as never, needs: o.needs ?? [], openPath, ...h,
  })).result.current;
  return { command, store, nav, panels, h, handle, openPath };
}

test("orbit opens Orbit live, and orbit demo opens its demo, each leaving the other full-screen views", () => {
  const { command, nav } = setup();
  command("orbit");
  expect(nav.setOrbit).toHaveBeenLastCalledWith("live");
  command("orbit", " Demo ");
  expect(nav.setOrbit).toHaveBeenLastCalledWith("demo");
  expect(nav.setTrail).toHaveBeenCalledWith(false);
  expect(nav.setMapFull).toHaveBeenCalledWith(false);
  expect(nav.setStandup).toHaveBeenCalledWith(false);
});

test("trail opens the trail map on the run picked, or on the latest", () => {
  const { command, nav } = setup();
  command("trail", "r4");
  expect(nav.setTrailPick).toHaveBeenLastCalledWith("r4");
  expect(nav.setTrail).toHaveBeenLastCalledWith(true);
  expect(nav.setOrbit).toHaveBeenLastCalledWith(false);
  expect(nav.setStandup).toHaveBeenLastCalledWith(false);
  command("trail");
  expect(nav.setTrailPick).toHaveBeenLastCalledWith(undefined);
});

test("standup opens Standup and closes the other full-screen views", () => {
  const { command, nav } = setup();
  command("standup");
  expect(nav.setStandup).toHaveBeenLastCalledWith(true);
  expect(nav.setOrbit).toHaveBeenLastCalledWith(false);
  expect(nav.setTrail).toHaveBeenLastCalledWith(false);
  expect(nav.setMapFull).toHaveBeenLastCalledWith(false);
});

test("new starts a conversation in the project you're in, or a plain one outside any", () => {
  const inside = setup({ project: project() });
  inside.command("new");
  expect(inside.nav.setView).toHaveBeenCalledWith({ kind: "new", project: "site" });
  const outside = setup({ project: project({ id: "general" }) });
  outside.command("new");
  expect(outside.nav.setView).toHaveBeenCalledWith({ kind: "new" });
});

test("files toggles the files panel, or says there's no folder to show", () => {
  const some = setup();
  some.command("files");
  expect(some.panels.toggleFiles).toHaveBeenCalled();
  const none = setup({ hasFiles: false });
  none.command("files");
  expect(none.panels.toggleFiles).not.toHaveBeenCalled();
  expect(said(none.store)).toEqual(["No folder is attached here, so there are no files to show."]);
});

test("browser is a page command: it opens the browser on its stage, or closes it, whatever the layout", () => {
  expect(commandsOn("ui").map((c) => c.name)).toContain("browser");
  const { command, panels, store } = setup();
  command("browser");
  expect(panels.toggleBrowser).toHaveBeenCalledTimes(1);
  // The browser has no zone, so there's none to make room for: a full layout is no different.
  let full = defaultLayout();
  while (zonesOf(full).length < MAX_ZONES) full = addZone(full, zoneOf(full, "chat")!.id, "below").layout;
  const packed = setup({ layout: full });
  packed.command("browser");
  expect(packed.panels.toggleBrowser).toHaveBeenCalledTimes(1);
  expect(packed.panels.setLayout).not.toHaveBeenCalled();
  expect(packed.panels.setLayoutEditor).not.toHaveBeenCalled();
  expect(said(packed.store)).toEqual([]);
  expect(said(store)).toEqual([]);
});

test("notes toggles the panel, or tells you it has no zone and opens the layout editor", () => {
  const placed = setup();
  placed.command("notes");
  expect(placed.panels.toggleNotes).toHaveBeenCalled();
  const unplaced = setup({ hasNotes: false });
  unplaced.command("notes");
  expect(said(unplaced.store)[0]).toMatch(/^Notes has no zone in your layout/);
  expect(unplaced.panels.setLayoutEditor).toHaveBeenCalledWith({});
  expect(unplaced.panels.toggleNotes).not.toHaveBeenCalled();
});

test("note with words makes a note of them; without, it starts a blank one and shows the panel", () => {
  const withText = setup();
  withText.command("note", "buy milk");
  expect(withText.h.noteIt).toHaveBeenCalledWith("buy milk", true);
  const blank = setup();
  blank.command("note");
  expect(notes.newNote).toHaveBeenCalledTimes(1);
  expect(blank.panels.showNotes).toHaveBeenCalledWith(true);
  const noZone = setup({ hasNotes: false });
  noZone.command("note", "  ");
  expect(noZone.panels.showNotes).not.toHaveBeenCalled();
});

test("next goes to the next decision when there are asks or no needs, else to the first need", () => {
  const need = { key: "failed:c1", kind: "failed", conversation: "c1", title: "", says: "" } as Need;
  const asking = setup({ asks: [{ id: "a" }], needs: [need] });
  asking.command("next");
  expect(asking.h.nextDecision).toHaveBeenCalledTimes(1);
  const nothing = setup();
  nothing.command("next");
  expect(nothing.h.nextDecision).toHaveBeenCalledTimes(1);
  const needy = setup({ needs: [need] });
  needy.command("next");
  expect(needy.h.goToNeed).toHaveBeenCalledWith(need);
  expect(needy.h.nextDecision).not.toHaveBeenCalled();
});

test("settings opens the section named, or the last one when it isn't one", () => {
  const { command, nav } = setup();
  command("settings", " Models ");
  expect(nav.openSettings).toHaveBeenLastCalledWith("models");
  command("settings", "nonsense");
  expect(nav.openSettings).toHaveBeenLastCalledWith(undefined);
});

test("connectors opens Settings on Connectors, on the tile named when a way in means one", () => {
  const { command, nav } = setup();
  command("connectors");
  expect(nav.openSettings).toHaveBeenLastCalledWith("connectors", "");
  command("connectors", "jira");
  expect(nav.openSettings).toHaveBeenLastCalledWith("connectors", "jira");
  command("connectors", " mcp:slack ");
  expect(nav.openSettings).toHaveBeenLastCalledWith("connectors", "mcp:slack");
});

test("slack opens the Slack view, over whatever Settings had open", () => {
  const { command, nav } = setup();
  command("slack");
  expect(nav.setView).toHaveBeenLastCalledWith({ kind: "slack" });
  expect(nav.setSettings).toHaveBeenCalledWith(null);
});

test("memory opens a member's tab when one is named; tickets and wiki leave Settings", () => {
  const { command, nav } = setup();
  command("memory", " scout ");
  expect(nav.setView).toHaveBeenLastCalledWith({ kind: "memory", tab: "member", member: "scout" });
  command("memory");
  expect(nav.setView).toHaveBeenLastCalledWith({ kind: "memory" });
  command("tickets");
  expect(nav.setView).toHaveBeenLastCalledWith({ kind: "tickets" });
  expect(nav.setSettings).toHaveBeenCalledWith(null);
});

test("good rates the conversation's last finished run, and says so", async () => {
  const { command, store } = setup({ conversation: conv({ expeditions: ["e1", "e2"] }) });
  command("good", "nice");
  await waitFor(() => expect(said(store)).toEqual(["Rated good: nice"]));
  expect(calls).toEqual([{ path: "/api/feedback", body: { id: "e2", rating: "up", note: "nice" } }]);
});

test("bad, while a run is going, rates the one before it", async () => {
  const { command, store } = setup({ conversation: conv({ expeditions: ["e1", "e2"], status: "running" }) });
  command("bad");
  await waitFor(() => expect(said(store)).toEqual(["Rated bad"]));
  expect(calls[0].body).toEqual({ id: "e1", rating: "down" });
});

test("good and bad say so when there's no finished answer to rate", () => {
  for (const c of [undefined, conv({ expeditions: ["e1"], status: "running" })]) {
    const { command, store } = setup({ conversation: c });
    command("good");
    expect(said(store)).toEqual(["There's no finished answer here to rate yet."]);
  }
  expect(calls).toEqual([]);
});

test("a rating the server refuses is told as an error", async () => {
  vi.stubGlobal("fetch", vi.fn(() => Promise.resolve(new Response(JSON.stringify({ error: "no such run" }), { status: 400 }))));
  const { command, store } = setup({ conversation: conv() });
  command("good");
  await waitFor(() => expect(said(store)).toEqual(["no such run"]));
});

test("pause and resume ask the server, say what happened and refresh", async () => {
  const p = setup();
  p.command("pause", " lunch ");
  await waitFor(() => expect(p.h.refresh).toHaveBeenCalledTimes(1));
  expect(calls).toEqual([{ path: "/api/pause", body: { on: true, reason: "lunch" } }]);
  expect(said(p.store)[0]).toMatch(/^Paused/);
  const r = setup();
  r.command("resume");
  await waitFor(() => expect(r.h.refresh).toHaveBeenCalledTimes(1));
  expect(calls[1]).toEqual({ path: "/api/pause", body: { on: false } });
  expect(said(r.store)[0]).toMatch(/^Resumed/);
});

test("velocity switches Velocity over, or sets it on or off, and says who joined or left the crew", async () => {
  const off = setup();
  off.command("velocity");
  await waitFor(() => expect(off.h.refresh).toHaveBeenCalledTimes(1));
  expect(calls).toEqual([{ path: "/api/velocity/set", body: { on: true } }]);
  expect(said(off.store)[0]).toBe("Velocity is on: the Outrider has joined the crew.");
  const on = setup({ velocityOn: true });
  on.command("velocity");
  await waitFor(() => expect(on.h.refresh).toHaveBeenCalledTimes(1));
  expect(calls[1]).toEqual({ path: "/api/velocity/set", body: { on: false } });
  expect(said(on.store)[0]).toBe("Velocity is off: the Outrider has left the crew.");
  const told = setup({ velocityOn: true });
  told.command("velocity", " ON ");
  await waitFor(() => expect(told.h.refresh).toHaveBeenCalledTimes(1));
  expect(calls[2]).toEqual({ path: "/api/velocity/set", body: { on: true } });
  const wrong = setup();
  wrong.command("velocity", "maybe");
  expect(calls).toHaveLength(3);
  expect(said(wrong.store)[0]).toMatch(/^\/velocity on/);
  // From another machine it isn't asked for: Velocity is switched where the outpost runs.
  const away = setup({ here: false });
  away.command("velocity", "on");
  expect(calls).toHaveLength(3);
  expect(said(away.store)[0]).toMatch(/on the camp's own machine/);
  expect(away.h.refresh).not.toHaveBeenCalled();
});

test("adhd switches ADHD-style replies over, or sets them on or off, and says so", async () => {
  const off = setup();
  off.command("adhd");
  await waitFor(() => expect(off.h.refresh).toHaveBeenCalledTimes(1));
  expect(calls).toEqual([{ path: "/api/adhd-replies", body: { on: true } }]);
  expect(said(off.store)[0]).toMatch(/are on/);
  const on = setup({ adhdOn: true });
  on.command("adhd");
  await waitFor(() => expect(on.h.refresh).toHaveBeenCalledTimes(1));
  expect(calls[1]).toEqual({ path: "/api/adhd-replies", body: { on: false } });
  const told = setup({ adhdOn: true });
  told.command("adhd", " ON ");
  await waitFor(() => expect(told.h.refresh).toHaveBeenCalledTimes(1));
  expect(calls[2]).toEqual({ path: "/api/adhd-replies", body: { on: true } });
  const wrong = setup();
  wrong.command("adhd", "maybe");
  expect(calls).toHaveLength(3);
  expect(said(wrong.store)[0]).toMatch(/^\/adhd on/);
});

test("week writes the review and opens the file it made", async () => {
  const { command, openPath } = setup();
  command("week", " last ");
  await waitFor(() => expect(openPath).toHaveBeenCalledWith("camp/reviews/2026-w1.md"));
  expect(calls).toEqual([{ path: "/api/week", body: { arg: "last" } }]);
});

test("week says so when the review can't be written", async () => {
  vi.stubGlobal("fetch", vi.fn(() => Promise.resolve(new Response(JSON.stringify({ error: "disk full" }), { status: 500 }))));
  const { command, store, openPath } = setup();
  command("week");
  await waitFor(() => expect(said(store)).toEqual(["Couldn't write the weekly review: disk full"]));
  expect(openPath).not.toHaveBeenCalled();
});

test("goal puts /goal and the words in the message box", () => {
  const { command, handle } = setup();
  command("goal", "ship it");
  expect(handle.setText).toHaveBeenCalledWith("/goal ship it");
});

test("parallel puts /parallel in the message box, where the names and the brief are typed", () => {
  const { command, handle } = setup();
  command("parallel");
  expect(handle.setText).toHaveBeenCalledWith("/parallel ");
});

test("a command that waits for a run to finish tells you instead of running while one is going", () => {
  bus.pageCommand = (name) => ({ ...actual.pageCommand(name)!, busy: "reject" });
  const busy = setup({ convRunning: true });
  busy.command("orbit");
  expect(busy.nav.setOrbit).not.toHaveBeenCalled();
  expect(said(busy.store)).toHaveLength(1);
  expect(said(busy.store)[0]).toMatch(/^\/orbit waits until the .* that's going has finished\.$/);
  const idle = setup({ convRunning: false });
  idle.command("orbit");
  expect(idle.nav.setOrbit).toHaveBeenCalledWith("live");
});

test("a name the page doesn't know does nothing", () => {
  const { command, nav, store, h } = setup();
  command("nonsense", "x");
  command("undo"); // the terminal's, not the page's
  expect(nav.setView).not.toHaveBeenCalled();
  expect(h.setPalette).not.toHaveBeenCalled();
  expect(said(store)).toEqual([]);
});

test("help and find open the palette; shortcuts and ticket open their dialogs", () => {
  const { command, h } = setup();
  command("help");
  expect(h.setPalette).toHaveBeenLastCalledWith({ start: "/" });
  command("find", "api");
  expect(h.setPalette).toHaveBeenLastCalledWith({ start: "api" });
  command("shortcuts");
  expect(h.setKeysOpen).toHaveBeenCalledWith(true);
  command("ticket");
  expect(h.setWizard).toHaveBeenCalledWith({});
});

test("walkthrough asks for the conversation's own branch (or the folder named), and says why when there's nothing to walk through", async () => {
  const none = setup();
  none.command("walkthrough");
  expect(said(none.store)).toEqual(["A walkthrough explains the branch a conversation's work is on: open one that has made commits."]);
  expect(calls).toEqual([]);

  const { command, store } = setup({ conversation: conv() });
  command("walkthrough");
  command("walkthrough", " links/web/ ");
  await vi.waitFor(() => expect(calls).toHaveLength(2));
  expect(calls).toEqual([{ path: "/api/walkthrough", body: { thread: conv().id } }, { path: "/api/walkthrough", body: { thread: conv().id, link: "web" } }]);
  // It runs beside a run that's going: nothing waits.
  const busy = setup({ conversation: conv(), convRunning: true });
  busy.command("walkthrough", "lib");
  await vi.waitFor(() => expect(calls).toHaveLength(3));

  vi.stubGlobal("fetch", vi.fn(() => Promise.resolve(new Response(JSON.stringify({ error: "There's nothing to walk through here: a walkthrough explains a branch this conversation's work made, and it has made none." }), { status: 409 }))));
  // A folder not asked about yet: the same ask sent twice in a moment is one send (services/once.service.ts).
  command("walkthrough", "docs");
  await vi.waitFor(() => expect(said(store).at(-1)).toMatch(/^There's nothing to walk through here: /));
});
