// /parallel as the message box reads it: the seats (who, and on which model), and the brief they're all given.
import { expect, test } from "vitest";
import { ownLine } from "./goal.ts";
import { parseParallel, seatAt } from "./parallel.ts";

const names = (...all: string[]) => all.map((name) => ({ name }));

test("the seats after /parallel, in the order typed, then the brief", () => {
  expect(parseParallel("/parallel @artificer @wizard @scout is the importer safe to ship?")).toEqual({ seats: names("artificer", "wizard", "scout"), brief: "is the importer safe to ship?" });
  expect(parseParallel("  /parallel   @scout  @wizard\nread the diff\nand say what breaks  ")).toEqual({ seats: names("scout", "wizard"), brief: "read the diff\nand say what breaks" });
  expect(parseParallel("/parallel @scout, @wizard, @data-lead review it")).toEqual({ seats: names("scout", "wizard", "data-lead"), brief: "review it" }); // written as a list
  expect(parseParallel("/parallel @Scout @testpilot x")).toEqual({ seats: names("Scout", "testpilot"), brief: "x" }); // as typed: the outpost knows who they are
});

test("a seat can name its model after a colon, and one member can sit on several", () => {
  expect(parseParallel("/parallel @wizard:claude-opus-5-6 @wizard:gpt-6.2-sol @artificer review this")).toEqual({
    seats: [{ name: "wizard", model: "claude-opus-5-6" }, { name: "wizard", model: "gpt-6.2-sol" }, { name: "artificer" }], brief: "review this" });
  // A provider's model has colons and slashes of its own: everything after the first colon is the model.
  expect(parseParallel("/parallel @wizard:openai:gpt-6.2-sol, @scout:openrouter:meta/llama-4:free x")).toEqual({
    seats: [{ name: "wizard", model: "openai:gpt-6.2-sol" }, { name: "scout", model: "openrouter:meta/llama-4:free" }], brief: "x" });
  // A colon with nothing after it names no model.
  expect(parseParallel("/parallel @wizard: @scout x")).toEqual({ seats: names("wizard", "scout"), brief: "x" });
});

test("no seats, one seat, or no brief: read all the same, for the message box to say what's missing", () => {
  expect(parseParallel("/parallel")).toEqual({ seats: [], brief: "" });
  expect(parseParallel("/parallel is the importer safe?")).toEqual({ seats: [], brief: "is the importer safe?" });
  expect(parseParallel("/parallel @scout is the importer safe?")).toEqual({ seats: names("scout"), brief: "is the importer safe?" });
  expect(parseParallel("/parallel @scout @wizard")).toEqual({ seats: names("scout", "wizard"), brief: "" });
});

test("once the brief has started, an @word is part of it", () => {
  expect(parseParallel("/parallel @scout @wizard compare with what @scribe wrote")).toEqual({ seats: names("scout", "wizard"), brief: "compare with what @scribe wrote" });
  expect(parseParallel("/parallel @scout review this with @wizard:gpt-6.2-sol")).toEqual({ seats: names("scout"), brief: "review this with @wizard:gpt-6.2-sol" });
  // A file isn't a seat, so it starts the brief; so does anything else that's more than a name.
  expect(parseParallel("/parallel @scout @wizard @src/importer.ts is it safe?")).toEqual({ seats: names("scout", "wizard"), brief: "@src/importer.ts is it safe?" });
  expect(parseParallel("/parallel @scout @wizard @README.md")).toEqual({ seats: names("scout", "wizard"), brief: "@README.md" });
  expect(parseParallel("/parallel @scout @wizard's last answer, is it right?")).toEqual({ seats: names("scout"), brief: "@wizard's last answer, is it right?" });
});

test("with no names first, every name in the sentence is a seat and the brief is the whole of it", () => {
  const line = "Can we send the @engineer @testpilot @designofficer to review the attached document. Are naps the problem?";
  expect(parseParallel(`/parallel ${line}`)).toEqual({ seats: names("engineer", "testpilot", "designofficer"), brief: line });
  expect(parseParallel("/parallel have @scout, @wizard:gpt-6.2-sol and (@artificer) read it, then @scout.")).toEqual({
    seats: [{ name: "scout" }, { name: "wizard", model: "gpt-6.2-sol" }, { name: "artificer" }], brief: "have @scout, @wizard:gpt-6.2-sol and (@artificer) read it, then @scout." });
  expect(parseParallel("/parallel compare @wizard:openai:gpt-6.2-sol with @wizard:claude-opus-5-6.")).toEqual({
    seats: [{ name: "wizard", model: "openai:gpt-6.2-sol" }, { name: "wizard", model: "claude-opus-5-6" }], brief: "compare @wizard:openai:gpt-6.2-sol with @wizard:claude-opus-5-6." });
  // A file, an address or a possessive isn't a name.
  expect(parseParallel("/parallel is @src/importer.ts safe, @README.md right, a@b.c real, and @wizard's answer good? ask @scout")).toMatchObject({ seats: names("scout") });
});

test("a seat given twice counts once; the same name on another model is a seat of its own", () => {
  expect(parseParallel("/parallel @scout @wizard @scout x")).toEqual({ seats: names("scout", "wizard"), brief: "x" });
  expect(parseParallel("/parallel @scout @Scout x")).toEqual({ seats: names("scout"), brief: "x" });
  expect(parseParallel("/parallel @wizard:gpt-6.2-sol @wizard:GPT-6.2-sol x")).toEqual({ seats: [{ name: "wizard", model: "gpt-6.2-sol" }], brief: "x" });
  expect(parseParallel("/parallel @wizard @wizard:gpt-6.2-sol x")).toEqual({ seats: [{ name: "wizard" }, { name: "wizard", model: "gpt-6.2-sol" }], brief: "x" }); // no model is a value of its own
});

test("anything else isn't a /parallel, and the page's commands never take the line", () => {
  for (const text of ["", "parallel @scout @wizard x", "/parallels @scout @wizard x", "please /parallel @scout @wizard x", "@scout /parallel @wizard x"]) expect(parseParallel(text)).toBeNull();
  expect(ownLine("/parallel @scout @wizard x")).toBe(true);
  expect(ownLine("/parallel")).toBe(true);
  expect(ownLine("/parallels")).toBe(false);
});

test("the @ list knows when the caret is in a seat: in its name, or after its colon", () => {
  for (const before of ["/parallel @", "/parallel @sc", "/parallel @scout @", "/parallel @scout, @wizard:gpt-6.2-sol\n@ar", "/parallel @wizard @wiz"]) expect(seatAt(before)).toEqual({ part: "name" });
  expect(seatAt("/parallel @wizard:")).toEqual({ part: "model", typed: "" });
  expect(seatAt("/parallel @scout @wizard:gpt-6.2")).toEqual({ part: "model", typed: "gpt-6.2" });
  expect(seatAt("/parallel @wizard:openai:gpt")).toEqual({ part: "model", typed: "openai:gpt" });
  // With no names first, a name anywhere in the sentence is a seat.
  expect(seatAt("/parallel can we send the @")).toEqual({ part: "name" });
  expect(seatAt("/parallel can we send @scout and @wiz")).toEqual({ part: "name" });
  expect(seatAt("/parallel ask @wizard:gpt")).toEqual({ part: "model", typed: "gpt" });
  // Not in a seat: the brief has started, there's no @word at the caret, or it isn't a /parallel.
  for (const before of ["/parallel @scout review this with @", "/parallel @scout review this with @wizard:", "/parallel @scout @wizard ", "/parallel@", "/parallel @:", "@", "@scout:", "/goal @", "/parallel @scout @src/"]) expect(seatAt(before)).toBeNull();
});
