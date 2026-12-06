// What the command palette offers: nothing while it's closed or before the camp has answered; when
// open, the commands, pages, crew, conversations, memories and the rest, and what picking each does.
import { cleanup, renderHook, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import type { PaletteItem } from "../../components/Palette.tsx";
import { camp, conv, project } from "../app.fixtures.ts";
import { usePaletteItems, type PaletteFor } from "./usePaletteItems.ts";

const S = camp({
  characters: [{ id: "scout", name: "Scout", role: "Looks around" }],
  history: { projects: [project({ id: "general", name: "General" }), project({ links: ["api"] })], conversations: [conv({ id: "c1", title: "First chat", project: "site" })] },
  memory: [
    { where: "agent:scout", kind: "agent", name: "Scout's memory", lines: [{ text: "short line" }, { text: `${"x".repeat(79)} ${"y".repeat(30)}` }] },
    { where: "shared", kind: "shared", name: "Shared memory", lines: [{ text: "for everyone" }] },
  ],
});
const fns = { setSettings: vi.fn(), openSettings: vi.fn(), setView: vi.fn(), setAgentId: vi.fn(), showNote: vi.fn() };
const act_ = { current: { command: vi.fn() } };
let fetched: string[];

beforeEach(() => {
  vi.clearAllMocks(); fetched = [];
  vi.stubGlobal("fetch", vi.fn((path: string) => {
    fetched.push(path);
    const note = { id: "n1", title: "Shopping", text: "milk", created: "2026-01-01T00:00:00.000Z", updated: "2026-01-01T00:00:00.000Z" };
    return Promise.resolve(new Response(JSON.stringify(path === "/api/notes" ? { notes: [note] } : { tickets: [] })));
  }));
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

const items = (o: Partial<PaletteFor> = {}) => renderHook((p: Partial<PaletteFor>) => usePaletteItems({
  palette: { start: "" }, S, inbox: { waiting: 0, fresh: 0, total: 0 }, tickets: { tickets: [{ key: "OP-7", title: "Fix it" }] } as never, act: act_, ...fns, ...p,
}), { initialProps: o });
const find = (list: PaletteItem[], id: string) => list.find((i) => i.id === id)!;

test("it offers nothing while the palette is closed or the camp hasn't answered", () => {
  expect(items({ palette: null }).result.current).toEqual([]);
  expect(fetched).toEqual([]); // nothing is loaded for a palette nobody opened
  expect(items({ S: null }).result.current).toEqual([]);
});

test("opening it loads the notes and the tickets, and the notes are offered", async () => {
  const { result, rerender } = items({ palette: null });
  rerender({ palette: { start: "" } });
  await waitFor(() => expect(result.current.some((i) => i.id === "n:n1")).toBe(true));
  expect(fetched).toEqual(expect.arrayContaining(["/api/notes", "/api/tickets"]));
  const note = find(result.current, "n:n1");
  expect(note).toMatchObject({ group: "Notes", label: "Shopping" });
  note.run();
  expect(fns.showNote).toHaveBeenCalledWith("n1");
});

test("the commands are listed except help, find, good and bad, and running one runs it by name", () => {
  const { result } = items();
  const doing = result.current.filter((i) => i.group === "Do");
  const ids = doing.map((i) => i.id);
  expect(ids).toContain("do:orbit");
  expect(ids).toContain("do:note");
  for (const left of ["help", "find", "good", "bad"]) expect(ids).not.toContain(`do:${left}`);
  expect(find(result.current, "do:orbit").hint).toMatch(/^\/orbit/);
  find(result.current, "do:orbit").run();
  expect(act_.current.command).toHaveBeenCalledWith("orbit");
});

test("a page closes Settings and goes there", () => {
  const { result } = items();
  find(result.current, "page:All runs").run();
  expect(fns.setSettings).toHaveBeenCalledWith(null);
  expect(fns.setView).toHaveBeenCalledWith({ kind: "all" });
});

test("a crew member opens that member", () => {
  const { result } = items();
  expect(find(result.current, "crew:scout")).toMatchObject({ label: "Scout", hint: "Looks around" });
  find(result.current, "crew:scout").run();
  expect(fns.setAgentId).toHaveBeenCalledWith("scout");
});

test("a conversation shows the project it's in and opens; General is not offered as a project", () => {
  const { result } = items();
  expect(find(result.current, "c:c1")).toMatchObject({ label: "First chat", hint: "The Site" });
  find(result.current, "c:c1").run();
  expect(fns.setView).toHaveBeenCalledWith({ kind: "conversation", id: "c1" });
  expect(result.current.some((i) => i.id === "p:general")).toBe(false);
  expect(find(result.current, "p:site").hint).toBe("links/api");
});

test("Settings sections open Settings on that section", () => {
  const { result } = items();
  const row = result.current.find((i) => i.group === "Settings")!;
  row.run();
  expect(fns.openSettings).toHaveBeenCalledWith(row.id.slice(2));
});

test("a ticket opens the tickets page", () => {
  const { result } = items();
  expect(find(result.current, "t:OP-7").label).toBe("OP-7: Fix it");
  find(result.current, "t:OP-7").run();
  expect(fns.setView).toHaveBeenCalledWith({ kind: "tickets" });
});

test("a memory line over 80 characters is cut with an ellipsis", () => {
  const { result } = items();
  expect(find(result.current, "m:agent:scout:0").label).toBe("short line");
  const long = find(result.current, "m:agent:scout:1").label;
  expect(long).toBe(`${"x".repeat(79)}…`);
});

test("a line opens its place on By member: a member's by their id, any other by its where", () => {
  const { result } = items();
  find(result.current, "m:agent:scout:0").run();
  expect(fns.setView).toHaveBeenLastCalledWith({ kind: "memory", tab: "member", member: "scout" });
  find(result.current, "m:shared:0").run();
  expect(fns.setView).toHaveBeenLastCalledWith({ kind: "memory", tab: "member", member: "shared" });
  expect(fns.setSettings).toHaveBeenCalledWith(null);
});
