// /parallel as the message box reads it: who is named, and the brief they're all given.
import { expect, test } from "vitest";
import { ownLine } from "./goal.ts";
import { namedSoFar, parseParallel } from "./parallel.ts";

test("the names after /parallel, in the order typed, then the brief", () => {
  expect(parseParallel("/parallel @artificer @wizard @scout is the importer safe to ship?")).toEqual({ names: ["artificer", "wizard", "scout"], brief: "is the importer safe to ship?" });
  expect(parseParallel("  /parallel   @scout  @wizard\nread the diff\nand say what breaks  ")).toEqual({ names: ["scout", "wizard"], brief: "read the diff\nand say what breaks" });
  expect(parseParallel("/parallel @scout, @wizard, @data-lead review it")).toEqual({ names: ["scout", "wizard", "data-lead"], brief: "review it" }); // written as a list
  expect(parseParallel("/parallel @Scout @testpilot x")).toEqual({ names: ["Scout", "testpilot"], brief: "x" }); // as typed: the outpost knows who they are
});

test("no names, one name, or no brief: read all the same, for the message box to say what's missing", () => {
  expect(parseParallel("/parallel")).toEqual({ names: [], brief: "" });
  expect(parseParallel("/parallel is the importer safe?")).toEqual({ names: [], brief: "is the importer safe?" });
  expect(parseParallel("/parallel @scout is the importer safe?")).toEqual({ names: ["scout"], brief: "is the importer safe?" });
  expect(parseParallel("/parallel @scout @wizard")).toEqual({ names: ["scout", "wizard"], brief: "" });
});

test("once the brief has started, an @word is part of it", () => {
  expect(parseParallel("/parallel @scout @wizard compare with what @scribe wrote")).toEqual({ names: ["scout", "wizard"], brief: "compare with what @scribe wrote" });
  expect(parseParallel("/parallel @scout review this with @wizard")).toEqual({ names: ["scout"], brief: "review this with @wizard" });
  // A file isn't a name, so it starts the brief; so does anything else that's more than a name.
  expect(parseParallel("/parallel @scout @wizard @src/importer.ts is it safe?")).toEqual({ names: ["scout", "wizard"], brief: "@src/importer.ts is it safe?" });
  expect(parseParallel("/parallel @scout @wizard @README.md")).toEqual({ names: ["scout", "wizard"], brief: "@README.md" });
  expect(parseParallel("/parallel @scout @wizard's last answer, is it right?")).toEqual({ names: ["scout"], brief: "@wizard's last answer, is it right?" });
});

test("a name given twice counts once", () => {
  expect(parseParallel("/parallel @scout @wizard @scout x")).toEqual({ names: ["scout", "wizard"], brief: "x" });
  expect(parseParallel("/parallel @scout @Scout x")).toEqual({ names: ["scout"], brief: "x" });
});

test("anything else isn't a /parallel, and the page's commands never take the line", () => {
  for (const text of ["", "parallel @scout @wizard x", "/parallels @scout @wizard x", "please /parallel @scout @wizard x", "@scout /parallel @wizard x"]) expect(parseParallel(text)).toBeNull();
  expect(ownLine("/parallel @scout @wizard x")).toBe(true);
  expect(ownLine("/parallel")).toBe(true);
  expect(ownLine("/parallels")).toBe(false);
});

test("the @ list knows when the caret is among the names, and who is named already", () => {
  expect(namedSoFar("/parallel @")).toEqual([]);
  expect(namedSoFar("/parallel @sc")).toEqual([]);
  expect(namedSoFar("/parallel @scout @")).toEqual(["scout"]);
  expect(namedSoFar("/parallel @scout, @wizard\n@ar")).toEqual(["scout", "wizard"]);
  // Not among the names: the brief has started, there's no @word at the caret, or it isn't a /parallel.
  expect(namedSoFar("/parallel @scout review this with @")).toBeNull();
  expect(namedSoFar("/parallel @scout @wizard ")).toBeNull();
  expect(namedSoFar("/parallel@")).toBeNull();
  expect(namedSoFar("@")).toBeNull();
  expect(namedSoFar("/goal @")).toBeNull();
  expect(namedSoFar("/parallel @scout @src/")).toBeNull(); // a path: that's a file
});
