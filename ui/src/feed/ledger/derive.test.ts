import { expect, test } from "vitest";
import type { FeedNode, PlanNode, QuestNode } from "../reducer.ts";
import { filesOf, planRows, questState, secondsBetween, unsent, verbOf } from "./derive.ts";

const quest = (over: Partial<QuestNode>): QuestNode => ({ kind: "quest", id: "q1", who: "Scout", emoji: "🔭", status: null, nodes: [], ...over });
const file = (id: string, path: string, change: "created" | "updated", bytes = 10): FeedNode => ({ kind: "file", id, who: "Scribe", path, change, bytes });

test("an action line's verb is the sort of call it was, as condense.ts sorts them", () => {
  expect(["read_file", "grep", "list_dir", "write_file", "bash", "web_search", "mcp__camp__recall", "remember"].map(verbOf))
    .toEqual(["read", "search", "list", "edit", "run", "web", "search", "tool"]);
});

test("a quest's row is working while it's out, waiting while something in it needs your answer, and says how it came back", () => {
  expect(questState(quest({}))).toBe("working");
  const ask: FeedNode = { kind: "ask", id: "a1", askId: "x", askKind: "shell", title: "", body: "rm -rf build", who: "Scout", outcome: null };
  expect(questState(quest({ nodes: [ask] }))).toBe("waiting");
  expect(questState(quest({ nodes: [{ ...ask, outcome: "✓ allowed" }] }))).toBe("working");
  expect(questState(quest({ status: "done" }))).toBe("done");
  expect(questState(quest({ status: "failed" }))).toBe("failed");
  expect(questState(quest({ status: "out_of_turns" }))).toBe("failed");
  expect(questState(quest({ status: "stopped" }))).toBe("stopped");
  // Its run ended with it still out: no return came, only the time the run ended.
  expect(questState(quest({ ended: "2026-12-10T21:56:00.000Z" }))).toBe("stopped");
});

test("a duration needs both of its times: with either missing or unreadable there is none", () => {
  expect(secondsBetween("2026-12-10T21:54:00.000Z", "2026-12-10T21:56:10.000Z")).toBe(130);
  expect(secondsBetween("2026-12-10T21:54:00.000Z", new Date("2026-12-10T21:54:58.000Z").getTime())).toBe(58);
  expect(secondsBetween(undefined, "2026-12-10T21:56:10.000Z")).toBeUndefined();
  expect(secondsBetween("2026-12-10T21:54:00.000Z", undefined)).toBeUndefined();
  expect(secondsBetween("not a time", "2026-12-10T21:56:10.000Z")).toBeUndefined();
  expect(secondsBetween("2026-12-10T21:56:10.000Z", "2026-12-10T21:54:00.000Z")).toBe(0); // clocks that disagree never count backwards
});

test("a run's files are gathered from its quests too, once each, keeping the newest size and that the run made it", () => {
  const nodes: FeedNode[] = [
    quest({ nodes: [file("f1", "outputs/a.md", "created", 10), file("f2", "outputs/b.md", "updated", 5)] }),
    file("f3", "outputs/a.md", "updated", 64),
  ];
  expect(filesOf(nodes).map((f) => [f.path, f.change, f.bytes])).toEqual([["outputs/a.md", "created", 64], ["outputs/b.md", "updated", 5]]);
  expect(filesOf([])).toEqual([]);
});

test("the steps nobody has been sent on, and how each stands once the run is over", () => {
  const plan: PlanNode = { kind: "plan", id: "p1", steps: [
    { n: 1, text: "Survey", quests: [{ node: "q1", who: "Scout", emoji: "🔭", status: "done" }] },
    { n: 2, text: "Write it up", quests: [] },
    { n: 3, text: "I read it", quests: [] },
  ] };
  expect(unsent(plan).map((u) => [u.step.n, u.state])).toEqual([[2, "todo"], [3, "todo"]]);
  expect(unsent({ ...plan, ended: "done" }).map((u) => u.state)).toEqual(["done", "done"]);
  expect(unsent({ ...plan, ended: "stopped" }).map((u) => u.state)).toEqual(["stopped", "stopped"]);
});

test("a written plan reads as numbered rows, with what's under a step kept with it; a plan with no numbers is left as written", () => {
  const plan = planRows("Research, then writing.\n\n1. Scout: survey four harnesses\n   Brings back sources\n2) Scribe: write the doc\n\nAbout six minutes.");
  expect(plan).toEqual({
    before: "Research, then writing.",
    rows: [{ n: "1", text: "Scout: survey four harnesses", more: ["Brings back sources"] }, { n: "2", text: "Scribe: write the doc", more: [] }],
    after: "About six minutes.",
  });
  expect(planRows("1. Backend\n2. Studio UI\n3. I read the diffs")?.rows.map((r) => r.text)).toEqual(["Backend", "Studio UI", "I read the diffs"]);
  expect(planRows("I'll look into it and report back.")).toBeNull();
});
