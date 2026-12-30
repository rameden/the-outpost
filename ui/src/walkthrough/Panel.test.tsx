// The Walkthrough page's panel (Panel.tsx): the stop you're at in words, and the star you picked as
// its piece: what it uses, what uses it, where else it is, and what this stop changed in it.
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
import type { Edit } from "../../../src/shared/walkthrough.ts";
import { skyOf } from "./layout.ts";
import { Panel, rowsOf } from "./Panel.tsx";
import { LARGE, LARGE_FACTS } from "./walkthrough.fixtures.ts";

afterEach(cleanup);

const C = "ui/scenes/catapult.tsx", G = "ui/scenes/ghosttrain.tsx", W = "ui/scenes/tower.tsx";
const SKY = skyOf(LARGE.stops, LARGE_FACTS);
const onStop = vi.fn(), onPick = vi.fn();
const show = (stop: number, pick: string | null = null, w = LARGE) => render(<Panel w={w} sky={SKY} stop={stop} pick={pick} onStop={onStop} onPick={onPick} />);
const rows = (head: string | RegExp) => within(screen.getByRole("heading", { name: head }).parentElement!).getAllByRole("listitem").map((li) => li.textContent);

test("at a stop: which one, its title, what it's for, what to watch for, the line to say, and the answer behind a press", () => {
  show(0);
  expect(screen.getByRole("status").textContent).toBe("Stop 1 of 2");
  expect(screen.getByRole("heading", { name: "Rigs stand on levelled ground" })).toBeTruthy();
  const words = screen.getByText(/work their base out from/);
  expect(words.textContent).toBe("CatapultScene() and GhostTrainScene() work their base out from depthAt(), so what lands later doesn't lift them.");
  expect([...words.querySelectorAll("code")].map((c) => c.textContent)).toEqual(["CatapultScene()", "GhostTrainScene()", "depthAt()"]);
  expect(within(screen.getByText("Watch for").parentElement!).getAllByRole("listitem")).toHaveLength(2);
  expect(screen.getByText("The rigs remember how high the ground was when they were levelled.")).toBeTruthy();
  const q = screen.getByRole("button", { name: "What does arm() hang from?" });
  expect(screen.getByText("The rig's own level, not the heap's surface.").closest("[hidden]")).toBeTruthy();
  fireEvent.click(q);
  expect(screen.getByText("The rig's own level, not the heap's surface.").closest("[hidden]")).toBeNull();
  // Its changed pieces, the most changed first, each a row to press; what's in no stop has its place here too.
  expect(rows("In this stop: 7")).toEqual(["arm()+14 −0", "2 tests+13 −0", "CatapultScene()+8 −3", "oldLevel()+0 −9", "GhostTrainScene()+6 −2", "2 types and imports+3 −2", "LEVEL+1 −0"]);
  fireEvent.click(screen.getByRole("button", { name: /^arm\(\)/ }));
  expect(onPick).toHaveBeenLastCalledWith(`0:${C}#arm`);
  expect(screen.getByText("Not in a stop").parentElement!.textContent).toContain("package-lock.json: A lock file, rewritten by the install.");
  // Back and Next stop, each dead at its end.
  expect((screen.getByRole("button", { name: "Back" }) as HTMLButtonElement).disabled).toBe(true);
  fireEvent.click(screen.getByRole("button", { name: "Next stop" }));
  expect(onStop).toHaveBeenLastCalledWith(1);
});

test("the next stop's question starts closed again, and the last stop has nowhere further to go", () => {
  const { rerender } = show(0);
  fireEvent.click(screen.getByRole("button", { name: "What does arm() hang from?" }));
  rerender(<Panel w={LARGE} sky={SKY} stop={1} pick={null} onStop={onStop} onPick={onPick} />);
  expect(screen.getByRole("status").textContent).toBe("Stop 2 of 2");
  expect(screen.getByText("One frame.").closest("[hidden]")).toBeTruthy();
  expect(screen.queryByText("Watch for")).toBeNull(); // this stop has nothing to watch for, and doesn't say so
  expect((screen.getByRole("button", { name: "Next stop" }) as HTMLButtonElement).disabled).toBe(true);
  fireEvent.click(screen.getByRole("button", { name: "Back" }));
  expect(onStop).toHaveBeenLastCalledWith(0);
});

test("a stop whose pieces nothing joins says so, and one whose files couldn't be followed says its lines may be missing", () => {
  // Stop 2's three scenes are joined only by the edit repeated in them: with that, nothing is said.
  show(1);
  expect(screen.queryByText(/Nothing joins this stop's pieces/)).toBeNull();
  cleanup();
  render(<Panel w={LARGE} sky={{ ...SKY, repeats: [] }} stop={1} pick={null} onStop={onStop} onPick={onPick} />);
  expect(screen.getByText(/^Nothing joins this stop's pieces on the map/)).toBeTruthy();
  cleanup();
  show(1, null, { ...LARGE, facts: { ...LARGE_FACTS, unfollowed: [W, "ui/elsewhere.ts"] } });
  expect(screen.getByText("What uses what couldn't be followed in one of this stop's files, so its stars may have lines missing.")).toBeTruthy();
});

test("a picked star: what it is and where, what it uses, what uses it, and what this stop changed in it", () => {
  show(0, `0:${C}#CatapultScene`);
  expect(screen.getByRole("heading", { name: "CatapultScene()" })).toBeTruthy();
  expect(screen.getByText("Changed function · +8 −3")).toBeTruthy();
  expect(screen.getByText("ui/scenes/catapult.tsx:40")).toBeTruthy();
  expect(rows("Uses: 3")).toEqual(["arm()+14 −0", "LEVEL+1 −0", "depthAt()scene.ts:23"]);
  expect(rows("Used by: 3")).toEqual(["2 tests+13 −0", "HALLOWEENhalloween.ts:12", "+2 more"]);
  // One function in two stops: which other stop, by number and title, and a press goes to its star there.
  const also = screen.getByRole("heading", { name: "Also in" }).parentElement!;
  expect(also.textContent).toContain("This stop owns some of its edits and another owns the rest, so it stands in both. Here you see this stop's.");
  expect(within(also).getAllByRole("listitem").map((li) => li.textContent)).toEqual(["2Over at once when there's no room+3 −0"]);
  fireEvent.click(within(also).getByRole("button"));
  expect(onPick).toHaveBeenLastCalledWith(`1:${C}#CatapultScene`);
  // The diff is this stop's edits to it, and not the other stop's three lines.
  const diff = screen.getByRole("heading", { name: "What this stop changed in it" }).parentElement!;
  expect(diff.querySelectorAll(".pc-diff__sign")).toHaveLength(11); // three lines out, eight in
  expect(diff.textContent).toContain("catapult.tsx:40");
  expect(diff.textContent).toContain("+ CatapultScene 1.8");
  expect(diff.textContent).not.toContain("CatapultScene 2.1");
  // Back to the stop's words.
  fireEvent.click(screen.getByRole("button", { name: "Stop 1: Rigs stand on levelled ground" }));
  expect(onPick).toHaveBeenLastCalledWith(null);
});

test("a star in another stop is said to be there, and an edit made in several places lists the others", () => {
  show(1, `1:${W}#TowerScene`);
  expect(rows("Uses: 1")).toEqual(["LEVELstop 1 · +1 −0"]);
  expect(rows("The same 3 lines, added in 2 other places")).toEqual(["CatapultScene()+3 −0", "GhostTrainScene()+3 −0"]);
  fireEvent.click(screen.getByRole("button", { name: /^GhostTrainScene\(\)/ }));
  expect(onPick).toHaveBeenLastCalledWith(`1:${G}#GhostTrainScene`);
  expect(screen.queryByRole("heading", { name: "Also in" })).toBeNull();
  expect(screen.queryByRole("heading", { name: /^Used by/ })).toBeNull(); // nothing uses it: no empty list
});

test("unchanged code says so and has no diff; a fold shows each piece folded into it", () => {
  show(0, "0:hub:ui/scenes/scene.ts#depthAt");
  expect(screen.getByText("Unchanged. 3 changed pieces use it.")).toBeTruthy();
  expect(rows("Used by: 3")).toEqual(["CatapultScene()+8 −3", "GhostTrainScene()+6 −2", "arm()+14 −0"]);
  expect(screen.queryByRole("heading", { name: /What this stop changed/ })).toBeNull();
  cleanup();
  show(0, "0:more");
  expect(screen.getByText("Unchanged code that uses what this stop changed.")).toBeTruthy();
  expect(within(screen.getByRole("heading", { name: "Inside" }).parentElement!).getAllByRole("listitem")).toHaveLength(2);
  cleanup();
  show(0, "0:tests");
  expect(screen.getByText("Folded: 2 pieces, +13 −0")).toBeTruthy();
  const diffs = screen.getByRole("heading", { name: "What this stop changed in them: 2" }).parentElement!;
  expect([...diffs.querySelectorAll(".walk-diff-name")].map((p) => p.textContent)).toEqual(["the rig holds its level", "setup"]);
});

test("an edit's lines as a diff: what it took out beside what it put in, by line number, with a break between edits", () => {
  const edit = (line: number, was: number, removed: string[], added: string[]): Edit => ({ id: `e${line}`, line, was, removed, added }) as Edit;
  expect(rowsOf([edit(10, 8, ["a", "b"], ["A"]), edit(30, 29, [], ["x"])])).toEqual([
    { kind: "changed", left: { n: 8, text: "a" }, right: { n: 10, text: "A" } },
    { kind: "changed", left: { n: 9, text: "b" }, right: null },
    { kind: "hunk", left: null, right: null, label: "line 30" },
    { kind: "changed", left: null, right: { n: 30, text: "x" } },
  ]);
});
