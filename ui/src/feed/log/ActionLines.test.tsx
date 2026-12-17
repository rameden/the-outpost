// What a step did, as one mono line per tool call.
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, test } from "vitest";
import { clock } from "../../utils/format.ts";
import { Detail } from "../context/Detail.tsx";
import type { FeedNode } from "../reducer.ts";
import { ActionLines, KEPT } from "./ActionLines.tsx";

afterEach(cleanup);

const tool = (id: string, name: string, input: string, time?: string): FeedNode => ({ kind: "tool", id, who: "Scribe", tool: name, input, ...(time ? { time } : {}) });
// Each line as [verb, what, when]: the catalog's tool line holds the verb and what, the tail the time.
const lines = () => [...document.querySelectorAll(".lg-act")].map((l) => [l.querySelector(".pc-toolline b")?.textContent, l.querySelector(".pc-toolline code")?.textContent, l.querySelector(".lg-tail")?.textContent]);
const view = (n: FeedNode) => <span>today's {n.kind}</span>;

test("each call is a line of verb, what and when; the verb is the sort of call, and a call with no time leaves the tail empty", () => {
  render(<ActionLines view={view} nodes={[
    tool("t1", "read_file", "notes/findings.md", "2026-12-10T21:56:00.000Z"),
    tool("t2", "write_file", "outputs/agent-memory.md"),
    tool("t3", "bash", "npm test"),
    tool("t4", "mcp__camp__browser_open", "opencode.ai/docs"),
    tool("t5", "remember", "the kiosk runs Chromium"),
  ]} />);
  expect(lines()).toEqual([
    ["read", "notes/findings.md", clock("2026-12-10T21:56:00.000Z")],
    ["edit", "outputs/agent-memory.md", ""],
    ["run", "npm test", ""],
    ["web", "opencode.ai/docs", ""],
    ["tool", "remember the kiosk runs Chromium", ""], // no word for it: the line names the tool
  ]);
});

test("calls made in the same minute say the time once", () => {
  render(<ActionLines view={view} nodes={[
    tool("t1", "read_file", "a.md", "2026-12-10T21:56:05.000Z"), tool("t2", "read_file", "b.md", "2026-12-10T21:56:40.000Z"),
    tool("t3", "read_file", "c.md"), tool("t4", "read_file", "d.md", "2026-12-10T21:56:59.000Z"), tool("t5", "read_file", "e.md", "2026-12-10T21:57:01.000Z"),
  ]} />);
  expect(lines().map((l) => l[2])).toEqual([clock("2026-12-10T21:56:05.000Z"), "", "", "", clock("2026-12-10T21:57:01.000Z")]);
});

test("the newest line of a step that's still going is marked now", () => {
  render(<ActionLines now view={view} nodes={[tool("t1", "read_file", "a.md", "2026-12-10T21:56:00.000Z"), tool("t2", "write_file", "b.md", "2026-12-10T21:56:20.000Z")]} />);
  expect(lines().map((l) => l[2])).toEqual([clock("2026-12-10T21:56:00.000Z"), "now"]);
  expect(document.querySelectorAll(".lg-act.now")).toHaveLength(1);
});

test("condensed keeps a long stretch to its last lines, with a line that opens the rest; detailed shows every one", () => {
  const many = Array.from({ length: KEPT + 7 }, (_, i) => tool(`t${i}`, "read_file", `src/${i}.ts`));
  render(<ActionLines view={view} nodes={many} />);
  expect(lines().map((l) => l[1])).toEqual(many.slice(-KEPT).map((n) => (n.kind === "tool" ? n.input : "")));
  const more = screen.getByRole("button", { name: /7 earlier actions/ });
  expect(more.getAttribute("aria-expanded")).toBe("false");
  fireEvent.click(more);
  expect(lines()).toHaveLength(KEPT + 7);
  expect(screen.queryByRole("button")).toBeNull();
  cleanup();

  render(<Detail.Provider value="detailed"><ActionLines view={view} nodes={many} /></Detail.Provider>);
  expect(lines()).toHaveLength(KEPT + 7);
});

test("what isn't a tool call (the model being picked, a command you answered) is drawn as the feed draws it, in its place", () => {
  const route: FeedNode = { kind: "route", id: "r1", who: "Scribe", model: "claude-fable-5-2", choice: "auto:balanced", reason: "writing", switched: false };
  render(<ActionLines view={view} nodes={[tool("t1", "read_file", "a.md"), route, tool("t2", "write_file", "b.md")]} />);
  expect([...document.querySelector(".lg-acts")!.children].map((c) => c.textContent)).toEqual(["reada.md", "today's route", "editb.md"]);
});
