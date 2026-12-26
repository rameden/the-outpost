// The feed reducer: several expeditions at once, replies streaming in, approvals, and Stop.
import { describe, expect, test } from "vitest";
import type { CampEvent } from "../types/camp.ts";
import { addSysLine, applyEvent, closeRuns, emptyFeed, findNodes, runningCount, stepState, worksInRepo, type ExpNode, type FeedNode, type FeedState, type PlanNode, type QuestNode } from "./reducer.ts";
import { ranInRepo } from "../../../src/shared/inrepo.ts";
import { longFeed } from "./feed.fixtures.ts";

// Events as the server sends them: numbered in order, a second apart.
type Body = CampEvent extends infer E ? (E extends CampEvent ? Omit<E, "seq" | "time"> : never) : never;
function feedOf(bodies: Body[], from: FeedState = emptyFeed): FeedState {
  let s = from;
  bodies.forEach((b, i) => {
    const seq = from.lastSeq + i + 1;
    s = applyEvent(s, { ...b, seq, time: new Date(Date.UTC(2026, 0, 1, 9, 0, seq)).toISOString() } as CampEvent);
  });
  return s;
}
const exp = (s: FeedState, id: string) => s.items.find((n): n is ExpNode => n.kind === "exp" && n.expId === id)!;
const kinds = (nodes: { kind: string }[]) => nodes.map((n) => n.kind);

const qm = { who: "Quartermaster", emoji: "🧭", depth: 0 };
const scout = { who: "Scout", emoji: "🔭", depth: 1 };
const scribe = { who: "Scribe", emoji: "✒️", depth: 1 };
const start = (id: string, task: string, source: "user" | "direct" | "job" = "user"): Body => ({ type: "expedition_start", id, task, source });

describe("parallel expeditions", () => {
  // Two expeditions whose events arrive interleaved, each with a quest; B's quest has the same id as A's.
  const s = feedOf([
    start("A", "Research memory"),
    start("B", "Write the changelog"),
    { type: "text", ...qm, text: "Plan for A", expeditionId: "A" },
    { type: "text", ...qm, text: "Plan for B", expeditionId: "B" },
    { type: "dispatch", ...scout, questId: "q1", expeditionId: "A" },
    { type: "dispatch", ...scribe, questId: "q1", expeditionId: "B" },
    { type: "tool", ...scout, tool: "web_search", input: "agent memory", questId: "q1", expeditionId: "A" },
    { type: "text", ...scribe, text: "Drafting", questId: "q1", expeditionId: "B" },
    { type: "text", ...scout, text: "Found three papers", questId: "q1", expeditionId: "A" },
  ]);

  test("each event lands in its own expedition's card, and in its own quest", () => {
    expect(s.items.map((n) => n.kind)).toEqual(["exp", "exp"]);
    expect(runningCount(s)).toBe(2);
    const [a, b] = [exp(s, "A"), exp(s, "B")];
    expect(kinds(a.nodes)).toEqual(["msg", "quest"]);
    expect(kinds(b.nodes)).toEqual(["msg", "quest"]);
    expect(a.nodes[0]).toMatchObject({ text: "Plan for A" });
    expect(b.nodes[0]).toMatchObject({ text: "Plan for B" });
    expect(a.nodes[1]).toMatchObject({ who: "Scout", status: null, nodes: [{ kind: "tool", tool: "web_search" }, { kind: "msg", text: "Found three papers" }] });
    expect(b.nodes[1]).toMatchObject({ who: "Scribe", status: null, nodes: [{ kind: "msg", text: "Drafting" }] });
  });

  test("a quest's worktree shows on its card: working, then how it ended; a helper is marked as one", () => {
    const smith = { who: "Artificer", emoji: "🔨", depth: 1 };
    const tree = { type: "quest_tree", ...smith, questId: "q1", expeditionId: "A", link: "web", branch: "outpost/quest-aaaaaaaa" } as const;
    let s = feedOf([
      start("A", "Two changes"),
      { type: "dispatch", ...smith, questId: "q1", expeditionId: "A" },
      { type: "dispatch", who: "Scribe", emoji: "✒️", questId: "q2", expeditionId: "A", helperOf: "q1" },
      { ...tree, state: "working" },
    ]);
    const cards = () => findNodes(s.items, "quest");
    expect(cards().find((q) => q.who === "Artificer")).toMatchObject({ trees: [{ link: "web", branch: "outpost/quest-aaaaaaaa", state: "working" }] });
    expect(cards().find((q) => q.who === "Scribe")).toMatchObject({ helper: true });
    expect(cards().find((q) => q.who === "Artificer")?.helper).toBeFalsy();
    s = feedOf([{ ...tree, state: "kept", reason: "its checks failed", files: 2 }], s);
    expect(cards().find((q) => q.who === "Artificer")?.trees).toEqual([{ link: "web", branch: "outpost/quest-aaaaaaaa", state: "kept", reason: "its checks failed", files: 2 }]);
  });

  test("two quests in one expedition stay apart", () => {
    const two = feedOf([
      start("A", "Do two things"),
      { type: "dispatch", ...scout, questId: "q1", expeditionId: "A" },
      { type: "dispatch", ...scribe, questId: "q2", expeditionId: "A" },
      { type: "text_delta", ...scribe, delta: "Dra", questId: "q2", expeditionId: "A" },
      { type: "text_delta", ...scout, delta: "Loo", questId: "q1", expeditionId: "A" },
      { type: "text_delta", ...scribe, delta: "ft", questId: "q2", expeditionId: "A" },
      { type: "return", who: "Scout", emoji: "🔭", status: "done", questId: "q1", expeditionId: "A" },
    ]);
    const [q1, q2] = findNodes(two.items, "quest");
    expect(q1).toMatchObject({ who: "Scout", status: "done", nodes: [{ kind: "msg", text: "Loo", streaming: false }] });
    expect(q2).toMatchObject({ who: "Scribe", status: null, nodes: [{ kind: "msg", text: "Draft", streaming: true }] });
  });

  test("the crew panel follows who is working where", () => {
    expect(s.crew.Quartermaster).toMatchObject({ status: "active" });
    expect(s.crew.Scout).toEqual({ status: "active", line: "Found three papers" });
    expect(s.crew.Scribe).toEqual({ status: "active", line: "Drafting" });
  });

  test("one finishing leaves the other running, and only its own crew go back to camp", () => {
    const after = feedOf([{ type: "expedition_end", id: "A", status: "done", text: "All done", changed: 2 }], s);
    expect(runningCount(after)).toBe(1);
    expect(exp(after, "A").end).toMatchObject({ status: "done", changed: 2 });
    expect(exp(after, "B").end).toBeNull();
    expect(after.crew.Scout.status).toBe("idle");
    expect(after.crew.Scribe.status).toBe("active");
    expect(after.crew.Quartermaster.status).toBe("active"); // still planning B
    expect(exp(after, "B")).toBe(exp(s, "B")); // B's card wasn't touched, so React skips it
  });

  test("a plan's card keeps what each of the Artificer's steps usually takes; a card of another kind keeps none", () => {
    const estimates = [{ n: 2, seconds: { mid: 252, low: 90, high: 540 }, quests: 12, from: "project" as const }];
    const asked = feedOf([
      { type: "ask", id: "ask1", kind: "plan", title: "📋 Plan for A", body: "1. Scout looks\n2. Artificer builds", estimates, expeditionId: "A" },
      { type: "ask", id: "ask2", kind: "shell", title: "🖥️ Run a command", body: "npm test", estimates, questId: "q1", expeditionId: "B" },
      { type: "ask", id: "ask3", kind: "plan", title: "📋 Plan for A", body: "1. Scout looks\n2. Scribe writes", estimates: [], expeditionId: "A" },
    ], s);
    expect(findNodes(exp(asked, "A").nodes, "ask").map((n) => n.estimates)).toEqual([estimates, undefined]);
    expect("estimates" in findNodes(exp(asked, "B").nodes, "ask")[0]).toBe(false);
  });

  test("an approval lands in the expedition that asked, and waits there", () => {
    const asked = feedOf([
      { type: "ask", id: "ask1", kind: "plan", title: "📋 Plan for A", body: "1. Scout", expeditionId: "A" },
      { type: "ask", id: "ask2", kind: "shell", title: "🖥️ Run a command", body: "npm test", questId: "q1", expeditionId: "B" },
    ], s);
    expect(asked.asks.map((a) => [a.id, a.who])).toEqual([["ask1", "Quartermaster"], ["ask2", "Scribe"]]);
    expect(asked.crew.Quartermaster.status).toBe("waiting");
    expect(asked.crew.Scribe.status).toBe("waiting");
    expect(kinds(exp(asked, "A").nodes)).toEqual(["msg", "quest", "ask"]);
    expect(findNodes(exp(asked, "B").nodes, "ask")).toMatchObject([{ askId: "ask2", askKind: "shell", outcome: null }]);

    const answered = feedOf([{ type: "answered", id: "ask2", answer: "always" }, { type: "answered", id: "ask1", answer: "" }], asked);
    expect(answered.asks).toEqual([]);
    expect(findNodes(answered.items, "ask").map((a) => a.outcome)).toEqual(["✓ Plan approved", "✓ Allowed, and won't ask again for this command"]);
    expect(answered.crew.Scribe.status).toBe("active");
  });
});

describe("streaming", () => {
  const streaming = feedOf([
    start("A", "Say hello"),
    { type: "text_delta", ...qm, delta: "Hel", expeditionId: "A" },
    { type: "text_delta", ...qm, delta: "lo **wor", expeditionId: "A" },
  ]);

  test("words arriving build one message, marked as still streaming", () => {
    expect(exp(streaming, "A").nodes).toMatchObject([{ kind: "msg", who: "Quartermaster", text: "Hello **wor", streaming: true }]);
    expect(streaming.crew.Quartermaster).toEqual({ status: "active", line: "Planning the expedition" });
  });

  test("the finished reply replaces what streamed in", () => {
    const done = feedOf([{ type: "text", ...qm, text: "Hello **world**", expeditionId: "A" }], streaming);
    expect(exp(done, "A").nodes).toMatchObject([{ kind: "msg", text: "Hello **world**", streaming: false }]);
    expect(exp(done, "A").nodes[0].id).toBe(exp(streaming, "A").nodes[0].id); // the same message, not a second one
    expect(done.live).toEqual({});
  });

  test("words after a tool call start a new message", () => {
    const s = feedOf([
      { type: "tool", ...qm, tool: "read_file", input: "README.md", expeditionId: "A" },
      { type: "text_delta", ...qm, delta: "Next", expeditionId: "A" },
    ], streaming);
    expect(exp(s, "A").nodes).toMatchObject([
      { kind: "msg", text: "Hello **wor", streaming: false },
      { kind: "tool", tool: "read_file" },
      { kind: "msg", text: "Next", streaming: true },
    ]);
  });

  test("two expeditions streaming at once don't mix their words", () => {
    const s = feedOf([
      start("B", "Second"),
      { type: "text_delta", ...qm, delta: "B says ", expeditionId: "B" },
      { type: "text_delta", ...qm, delta: "d", expeditionId: "A" },
      { type: "text_delta", ...qm, delta: "hi", expeditionId: "B" },
    ], streaming);
    expect(exp(s, "A").nodes).toMatchObject([{ text: "Hello **word" }]);
    expect(exp(s, "B").nodes).toMatchObject([{ text: "B says hi" }]);
  });

  test("a replayed event (after a reconnect) changes nothing", () => {
    const again = applyEvent(streaming, { type: "text_delta", ...qm, delta: "lo **wor", expeditionId: "A", seq: 3, time: new Date().toISOString() });
    expect(again).toBe(streaming);
  });
});

describe("stop", () => {
  // A is mid-reply with an approval waiting when you stop it; B carries on.
  const running = feedOf([
    start("A", "Long job"),
    start("B", "Other job"),
    { type: "dispatch", ...scout, questId: "q1", expeditionId: "A" },
    { type: "text_delta", ...scout, delta: "Looking into", questId: "q1", expeditionId: "A" },
    { type: "ask", id: "ask1", kind: "shell", title: "🖥️ Run a command", body: "rm -rf build", questId: "q1", expeditionId: "A" },
    { type: "text_delta", ...qm, delta: "B is still", expeditionId: "B" },
  ]);
  const stopped = feedOf([
    { type: "answered", id: "ask1", answer: "n" },
    { type: "return", who: "Scout", emoji: "🔭", status: "stopped", questId: "q1", expeditionId: "A" },
    { type: "expedition_end", id: "A", status: "stopped", text: "Stopped by you." },
  ], running);

  test("the stopped expedition closes: its approval is declined, its quest and reply end", () => {
    const a = exp(stopped, "A");
    expect(a.end).toMatchObject({ status: "stopped", changed: 0 });
    expect(findNodes(a.nodes, "ask")).toMatchObject([{ outcome: "✕ Declined" }]);
    expect(findNodes(a.nodes, "quest")).toMatchObject([{ status: "stopped" }]);
    expect(findNodes(a.nodes, "msg")).toMatchObject([{ text: "Looking into", streaming: false }]); // cut off, kept as it was
    expect(stopped.asks).toEqual([]);
    expect(stopped.crew.Scout).toEqual({ status: "idle", line: "Returned (stopped)" });
  });

  test("the other expedition keeps running and keeps streaming", () => {
    expect(runningCount(stopped)).toBe(1);
    expect(exp(stopped, "B").end).toBeNull();
    const more = feedOf([{ type: "text_delta", ...qm, delta: " going", expeditionId: "B" }], stopped);
    expect(exp(more, "B").nodes).toMatchObject([{ text: "B is still going", streaming: true }]);
  });

  test("an expedition that fails says why", () => {
    const failed = feedOf([{ type: "expedition_end", id: "B", status: "error", text: "The API is down." }], stopped);
    expect(exp(failed, "B").nodes.at(-1)).toMatchObject({ kind: "notice", text: "The API is down." });
    expect(findNodes(failed.items, "msg").every((m) => !m.streaming)).toBe(true);
    expect(runningCount(failed)).toBe(0);
  });
});

describe("the rest of the feed", () => {
  test("the line a run opens with goes first in it, above the steps taken before it was said", () => {
    const tool = (name: string) => ({ type: "tool" as const, ...qm, tool: name, input: "", expeditionId: "O" });
    const s = feedOf([
      start("O", "Resolve the review threads"),
      tool("submit_plan"),
      { type: "notice", ...qm, opens: true, text: "🗺️ One step, so started without asking: Artificer resolves the threads", expeditionId: "O" },
      tool("edit_file"),
      { type: "notice", ...qm, text: "A hook ran.", expeditionId: "O" },
    ]);
    expect(exp(s, "O").nodes).toMatchObject([
      { kind: "notice", opens: true, text: "One step, so started without asking: Artificer resolves the threads" }, // the old mark at its front is dropped
      { kind: "tool", tool: "submit_plan" }, { kind: "tool", tool: "edit_file" }, { kind: "notice", text: "A hook ran." },
    ]);
    // A run kept before the line was marked: known by how it reads.
    const kept = feedOf([start("K", "Research"), { ...tool("submit_plan"), expeditionId: "K" }, { type: "notice", ...qm, text: "🗺️ One step, so started without asking: Scout researches", expeditionId: "K" }]);
    expect(kinds(exp(kept, "K").nodes)).toEqual(["notice", "tool"]);
    // A second one in the same run (a new plan after it was steered) stays where it was said.
    const again = feedOf([{ type: "notice", ...qm, opens: true, text: "One step, so started without asking: Warden checks", expeditionId: "O" }], s);
    expect(kinds(exp(again, "O").nodes)).toEqual(["notice", "tool", "tool", "notice", "notice"]);
    expect(exp(again, "O").nodes.at(-1)).toMatchObject({ text: "One step, so started without asking: Warden checks" });
  });

  test("Auto's choice of model is a line in the run, and a switch part-way ends the message before it", () => {
    const art = { who: "Artificer", emoji: "🔧", depth: 0 };
    const s = feedOf([
      start("R", "Fix the duplicate notification", "direct"),
      { type: "route", ...art, model: "claude-sonnet-5-5", effort: "medium", choice: "auto:balanced", trigger: "new_task", reason: "claude-sonnet-5-5 (medium effort) for a debugging task.", switched: false, expeditionId: "R" },
      { type: "text_delta", ...art, delta: "Trying a patch", expeditionId: "R" },
      { type: "text", ...art, text: "Trying a patch.", expeditionId: "R" }, // a finished reply is whole before the next turn's switch (a broken one: below)
      { type: "route", ...art, model: "claude-opus-5-5", effort: "high", choice: "auto:balanced", trigger: "repeated_failure", reason: "Switched: after two distinct patches reproduced the same failure.", switched: true, expeditionId: "R" },
    ]);
    const nodes = exp(s, "R").nodes;
    expect(kinds(nodes)).toEqual(["route", "msg", "route"]);
    expect(nodes[2]).toMatchObject({ kind: "route", who: "Artificer", model: "claude-opus-5-5", effort: "high", switched: true, reason: "Switched: after two distinct patches reproduced the same failure." });
    expect(findNodes(s.items, "msg").every((m) => !m.streaming)).toBe(true);
  });

  test("job runs and the page's own notes are lines between the cards", () => {
    let s = feedOf([start("A", "One"), { type: "job", name: "digest", outcome: "running" }, { type: "job", name: "digest", outcome: "quiet" }]);
    s = addSysLine(s, "Queued (#1)");
    expect(s.items.map((n) => (n.kind === "sys" ? n.text : n.kind))).toEqual(["exp", 'Scheduled job "digest" is running', '"digest" found nothing new', "Queued (#1)"]);
  });

  test("a job that stayed quiet for a reason says the reason", () => {
    const s = feedOf([{ type: "job", name: "digest", outcome: "quiet", text: "its script printed nothing and gave no skip code, so no model was asked." }]);
    expect(s.items.map((n) => (n.kind === "sys" ? n.text : n.kind))).toEqual(['"digest" stayed quiet: its script printed nothing and gave no skip code, so no model was asked.']);
  });

  test("a direct message is one expedition with one quest, and no Quartermaster", () => {
    const s = feedOf([
      start("D", "@scout hello", "direct"),
      { type: "dispatch", ...scout, questId: "q1", expeditionId: "D" },
      { type: "text", ...scout, text: "Hello!", questId: "q1", expeditionId: "D" },
      { type: "return", who: "Scout", emoji: "🔭", status: "done", questId: "q1", expeditionId: "D" },
      { type: "expedition_end", id: "D", status: "done", text: "Hello!" },
    ]);
    expect(s.crew.Quartermaster).toBeUndefined();
    expect(exp(s, "D")).toMatchObject({ source: "direct", end: { status: "done" }, nodes: [{ kind: "quest", status: "done", nodes: [{ text: "Hello!" }] }] });
  });

  test("an approval that lapsed in a restart is closed, not left waiting", () => {
    const s = feedOf([
      start("A", "One"),
      { type: "ask", id: "ask1", kind: "plan", title: "📋 Plan", body: "1.", expeditionId: "A" },
      { type: "answered", id: "ask1", answer: "n", lapsed: true },
      { type: "expedition_end", id: "A", status: "interrupted", text: "The camp was restarted while this was running." },
    ]);
    expect(s.asks).toEqual([]);
    expect(findNodes(s.items, "ask")[0].outcome).toBe("Not answered (the camp was restarted)");
    expect(exp(s, "A").end?.status).toBe("interrupted");
  });
});

describe("a card that ended without your answer (A7)", () => {
  const ended = (why?: string, extra: object = {}) => {
    const s = feedOf([
      start("A", "One"),
      { type: "ask", id: "ask1", kind: "plan", title: "📋 Plan", body: "1.", expeditionId: "A" },
      { type: "answered", id: "ask1", answer: "n", ...(why ? { why } : {}), ...extra } as Body,
    ]);
    expect(s.asks).toEqual([]);
    return findNodes(s.items, "ask")[0];
  };

  test("each way it ends says so, and is kept as how it ended so the words follow the pack", () => {
    expect(ended("stopped")).toMatchObject({ outcome: "Not answered (the expedition was stopped)", ended: "stopped" });
    expect(ended("closed")).toMatchObject({ outcome: "Not answered (the camp was restarted)", ended: "closed" });
    expect(ended("gone")).toMatchObject({ outcome: "Not answered (what asked it had ended)", ended: "gone" });
    expect(ended("lapsed")).toMatchObject({ outcome: "Lapsed (not answered in time)", ended: "lapsed" });
  });

  test("your own no reads as a no, and carries no end of its own", () => {
    const n = ended("you");
    expect(n.outcome).toBe("✕ Plan stopped");
    expect(n.ended).toBeUndefined();
  });

  test("a plan withdrawn with the answer that holds one for later isn't held", () => {
    const s = feedOf([
      start("A", "One"),
      { type: "ask", id: "ask1", kind: "plan", title: "📋 Plan", body: "1.", expeditionId: "A" },
      { type: "answered", id: "ask1", answer: "later", why: "stopped" } as Body,
    ]);
    expect(findNodes(s.items, "ask")[0].held).toBeUndefined();
  });

  test("events saved before the reason was sent still read: a kill's lapsed card as a restart, anything else as before", () => {
    expect(ended(undefined, { lapsed: true })).toMatchObject({ outcome: "Not answered (the camp was restarted)", ended: "closed" });
    expect(ended(undefined).outcome).toBe("✕ Plan stopped");
  });
});

describe("working in linked repositories", () => {
  const ws = { link: "site", path: "/repos/site-wt", branch: "camp/fix-nav", base: "abc123", created: true, changed: 2, commits: 0 };
  const s = feedOf([
    start("A", "Fix the nav"),
    start("B", "Other work"),
    { type: "steer", id: "A", text: "Use the existing Button component", expeditionId: "A" },
    { type: "expedition_end", id: "A", status: "out_of_turns", text: "partial", workspaces: [ws] },
  ]);

  test("what you say to a running expedition shows in its own card", () => {
    expect(kinds(exp(s, "A").nodes)).toEqual(["steer"]);
    expect(exp(s, "A").nodes[0]).toMatchObject({ kind: "steer", text: "Use the existing Button component" });
    expect(exp(s, "B").nodes).toEqual([]);
  });

  test("a conversation could have a pull request when a run had a repository, a worktree, or read one", () => {
    const plain = feedOf([start("P", "Build a new app"), { type: "expedition_end", id: "P", status: "done", text: "ok", changed: 40 }]);
    expect(worksInRepo(plain.items)).toBe(false); // built in a plain folder: nothing to post on
    expect(worksInRepo(s.items)).toBe(true);      // ended with a worktree
    expect(worksInRepo(feedOf([start("R", "Fix it"), { type: "expedition_end", id: "R", status: "done", text: "ok", repo: true }]).items)).toBe(true);
    const read = feedOf([start("V", "Review the open pull request"), { type: "tool", ...scout, tool: "pull_request", input: "view 12", expeditionId: "V" }]);
    expect(worksInRepo(read.items)).toBe(true);
    // A new project the camp started: worktrees, but no remote, so nothing to post on.
    const local = feedOf([start("L", "Build it"), { type: "expedition_end", id: "L", status: "done", text: "ok", repo: false, workspaces: s.items.flatMap((n) => (n.kind === "exp" && n.end ? n.end.workspaces : [])) }]);
    expect(worksInRepo(local.items)).toBe(false);
  });

  // The camp answers the same question for the runs of a long conversation it hasn't sent (a part
  // at a time, past.ts), from each run's events: both go by src/shared/inrepo.ts and say the same.
  test("the camp's answer from a run's events is the page's answer from its cards", () => {
    const ws = [{ link: "app", path: "/tmp/w", branch: "b", changed: 1, commits: 1 }];
    const end = (more: object = {}): Body => ({ type: "expedition_end", id: "R", status: "done", text: "ok", ...more });
    const tool = (name: string): Body => ({ type: "tool", ...scout, tool: name, input: "{}", expeditionId: "R" });
    const runs: [string, Body[], boolean][] = [
      ["a repository with a remote, no worktree", [start("R", "Fix it"), end({ repo: true })], true],
      ["a worktree, from before a repository was noted", [start("R", "Fix it"), end({ workspaces: ws })], true],
      ["a worktree with nowhere to push to", [start("R", "Fix it"), end({ repo: false, workspaces: ws })], false],
      ["a plain folder", [start("R", "Fix it"), end({ changed: 40 })], false],
      ["only read a pull request", [start("R", "Fix it"), tool("pull_request"), end()], true],
      ["read one and is still going", [start("R", "Fix it"), tool("pull_request")], true],
      ["other tools", [start("R", "Fix it"), tool("read_file"), end()], false],
      ["still going", [start("R", "Fix it")], false],
    ];
    for (const [what, events, says] of runs) {
      expect(worksInRepo(feedOf(events).items), `the page: ${what}`).toBe(says);
      expect(ranInRepo(events as { type: string }[]), `the camp: ${what}`).toBe(says);
    }
  });

  test("a finished expedition keeps the worktrees it worked in", () => {
    expect(exp(s, "A").end).toMatchObject({ status: "out_of_turns", workspaces: [ws] });
    const ended = feedOf([{ type: "expedition_end", id: "B", status: "done", text: "ok" }], s);
    expect(exp(ended, "B").end?.workspaces).toEqual([]);
  });
});

describe("who's out", () => {
  const smith = { who: "Artificer", emoji: "🔨", depth: 1 };
  const out = (s: FeedState) => s.quests.map((q) => `${q.who} | ${q.brief} | ${q.line}${q.waiting ? " | waiting" : ""}`);

  test("two quests by the same crew member are two quests out, each with its own brief and what it's doing", () => {
    let s = feedOf([
      start("A", "Share a whole thread"),
      { type: "dispatch", ...smith, questId: "q1", expeditionId: "A", brief: "Backend: thread links in the export module" },
      { type: "dispatch", ...smith, questId: "q2", expeditionId: "A", brief: "Studio UI: Share in the history menu" },
      { type: "dispatch", ...scout, questId: "q3", expeditionId: "A" },
      { type: "tool", ...smith, tool: "read_file", input: "{}", questId: "q1", expeditionId: "A" },
      { type: "text_delta", ...smith, delta: "Adding", questId: "q2", expeditionId: "A" },
    ]);
    expect(out(s)).toEqual([
      "Artificer | Backend: thread links in the export module | Using read_file",
      "Artificer | Studio UI: Share in the history menu | Writing…",
      "Scout |  | Setting out",
    ]);
    expect(s.quests[0].started).toBe(Date.UTC(2026, 0, 1, 9, 0, 2));
    // The crew bar's own status is one per member: it can only show one of the two.
    expect(s.crew.Artificer.line).toBe("Using read_file");
    // Their blocks in the feed carry the brief too.
    expect(findNodes(s.items, "quest").map((q) => q.brief)).toEqual(["Backend: thread links in the export module", "Studio UI: Share in the history menu", undefined]);

    // One asks for your OK (its quest waits, the other carries on); answered, it's working again.
    s = feedOf([
      { type: "ask", id: "ok1", kind: "shell", title: "Run npm test?", body: "", questId: "q1", expeditionId: "A" },
      { type: "text", ...smith, text: "Wired the **menu item**.", questId: "q2", expeditionId: "A" },
    ], s);
    expect(out(s).slice(0, 2)).toEqual(["Artificer | Backend: thread links in the export module | Using read_file | waiting", "Artificer | Studio UI: Share in the history menu | Wired the menu item."]);
    s = feedOf([{ type: "answered", id: "ok1", answer: "y" }], s);
    expect(s.quests[0].waiting).toBe(false);

    // One comes back: it's no longer out, and the other still is.
    s = feedOf([{ type: "return", ...smith, status: "done", questId: "q2", expeditionId: "A" }], s);
    expect(s.quests.map((q) => q.id)).toEqual(["q1", "q3"]);
    expect(s.crew.Artificer).toEqual({ status: "active", line: "Using read_file" }); // back from one, still out on the other: not "at camp"
    // The run is stopped with quests still out: nobody's out any more.
    s = feedOf([{ type: "expedition_end", id: "A", status: "stopped", text: "Stopped by you." }], s);
    expect(s.quests).toEqual([]);
  });

  test("a quest says when it last did anything: each step moves it on, and an older event never takes it back", () => {
    const at = (sec: number) => Date.UTC(2026, 0, 1, 9, 0, sec);
    let s = feedOf([start("A", "Dig"), { type: "dispatch", ...smith, questId: "q1", brief: "b", expeditionId: "A" }]); // seq 2
    expect(s.quests[0].last).toBe(at(2));
    s = feedOf([{ type: "tool", ...smith, tool: "grep", input: "x", questId: "q1", expeditionId: "A" }], s); // seq 3
    expect(s.quests[0].last).toBe(at(3));
    s = feedOf([{ type: "text", ...smith, text: "found it", questId: "q1", expeditionId: "A" }], s); // seq 4
    expect(s.quests[0].last).toBe(at(4));
    // One that arrives with an earlier time (a replay out of order) leaves it where it was.
    s = applyEvent(s, { type: "tool", ...smith, tool: "grep", input: "y", questId: "q1", expeditionId: "A", seq: 5, time: new Date(at(1)).toISOString() } as CampEvent);
    expect(s.quests[0].last).toBe(at(4));
    // Someone else's work in the same run doesn't touch it.
    s = feedOf([{ type: "text", ...qm, text: "meanwhile", expeditionId: "A" }], s);
    expect(s.quests[0].last).toBe(at(4));
  });

  test("quests in different runs with the same id are kept apart", () => {
    const s = feedOf([
      start("A", "One"), start("B", "Two"),
      { type: "dispatch", ...scout, questId: "q1", expeditionId: "A", brief: "For A" },
      { type: "dispatch", ...scribe, questId: "q1", expeditionId: "B", brief: "For B" },
      { type: "tool", ...scribe, tool: "write_file", input: "{}", questId: "q1", expeditionId: "B" },
      { type: "return", ...scout, status: "done", questId: "q1", expeditionId: "A" },
    ]);
    expect(out(s)).toEqual(["Scribe | For B | Using write_file"]);
  });
});

describe("files the crew writes", () => {
  const path = "camp/agents/scribe/outputs/brief.md";
  const call = (p: string) => ({ type: "tool", ...scribe, tool: "write_file", input: JSON.stringify({ path: p, content: "# Brief" }), questId: "q1", expeditionId: "A" }) as Body;
  const made = (change: "created" | "updated", bytes: number) => ({ type: "file", ...scribe, path, change, bytes, questId: "q1", expeditionId: "A" }) as Body;

  test("a written file takes the place of the write_file line it came from, in its own quest", () => {
    const s = feedOf([
      start("A", "Write a brief"),
      { type: "dispatch", ...scribe, questId: "q1", expeditionId: "A" },
      call(path),
      { type: "tool", ...scribe, tool: "read_file", input: "{}", questId: "q1", expeditionId: "A" },
      made("created", 7),
      { type: "text", ...scribe, text: "Done", questId: "q1", expeditionId: "A" },
    ]);
    const quest = exp(s, "A").nodes[0] as Extract<ExpNode["nodes"][number], { kind: "quest" }>;
    expect(kinds(quest.nodes)).toEqual(["file", "tool", "msg"]);
    expect(quest.nodes[0]).toMatchObject({ kind: "file", who: "Scribe", path, change: "created", bytes: 7 });
  });

  test("a second write of it is a second card; with no line to stand in for, it goes at the end", () => {
    const s = feedOf([
      start("A", "Write a brief"),
      { type: "dispatch", ...scribe, questId: "q1", expeditionId: "A" },
      call(path), made("created", 7),
      call(path), made("updated", 12),
      made("updated", 20), // its call fell out of the replay buffer
    ]);
    const quest = exp(s, "A").nodes[0] as Extract<ExpNode["nodes"][number], { kind: "quest" }>;
    expect(quest.nodes.map((n) => (n.kind === "file" ? `${n.change}:${n.bytes}` : n.kind))).toEqual(["created:7", "updated:12", "updated:20"]);
  });

  test("a write of another file is left alone; one after its run ended goes at the end of the feed", () => {
    const s = feedOf([
      start("A", "Write a brief"),
      { type: "dispatch", ...scribe, questId: "q1", expeditionId: "A" },
      call("camp/agents/scribe/outputs/other.md"),
      made("created", 7),
      { type: "expedition_end", id: "A", status: "done", text: "" },
      { ...made("updated", 9), expeditionId: "gone" } as Body,
    ]);
    const quest = exp(s, "A").nodes[0] as Extract<ExpNode["nodes"][number], { kind: "quest" }>;
    expect(kinds(quest.nodes)).toEqual(["tool", "file"]);
    expect(kinds(s.items)).toEqual(["exp", "file"]);
  });
});

describe("a reply cut off and asked again", () => {
  const cutOff = "The reply was cut off (Network error). Asking again in 2s (1 of 3).";
  const broken: Body[] = [
    start("A", "Read the policy"),
    { type: "text_delta", ...qm, delta: "Reading the policy fi", expeditionId: "A" },
    { type: "notice", ...qm, text: cutOff, retry: true, expeditionId: "A" },
  ];

  test("the retry's words start a new message below the notice, and the broken words go", () => {
    const s = feedOf([...broken,
      { type: "text_delta", ...qm, delta: "Freezes start on", expeditionId: "A" },
      { type: "text_delta", ...qm, delta: " Monday.", expeditionId: "A" }]);
    expect(exp(s, "A").nodes).toMatchObject([{ kind: "notice", text: cutOff }, { kind: "msg", text: "Freezes start on Monday.", streaming: true }]);
    const done = feedOf([{ type: "text", ...qm, text: "Freezes start on Monday.", expeditionId: "A" }], s);
    expect(exp(done, "A").nodes).toMatchObject([{ kind: "notice" }, { kind: "msg", text: "Freezes start on Monday.", streaming: false }]);
    expect(done.live).toEqual({});
  });

  test("a retry that only calls tools leaves no broken message behind", () => {
    const s = feedOf([...broken, { type: "tool", ...qm, tool: "read_file", input: "policy.md", expeditionId: "A" }]);
    expect(kinds(exp(s, "A").nodes)).toEqual(["notice", "tool"]);
    expect(findNodes(s.items, "msg")).toEqual([]);
  });

  test("under a plan, a step's broken words go from its quest and no other speaker's do", () => {
    const s = feedOf([
      start("P", "Two steps"),
      { type: "plan", steps: [{ n: 1, text: "Look" }, { n: 2, text: "Write" }], expeditionId: "P" },
      { type: "dispatch", ...scout, questId: "q1", step: 1, expeditionId: "P" },
      { type: "dispatch", ...scribe, questId: "q2", step: 2, expeditionId: "P" },
      { type: "text_delta", ...scribe, delta: "Drafting", questId: "q2", expeditionId: "P" },
      { type: "text_delta", ...scout, delta: "Half a sen", questId: "q1", expeditionId: "P" },
      { type: "notice", ...scout, text: cutOff, retry: true, questId: "q1", expeditionId: "P" },
      { type: "text_delta", ...scout, delta: "A whole sentence.", questId: "q1", expeditionId: "P" },
    ]);
    const [q1, q2] = findNodes(exp(s, "P").nodes, "quest") as QuestNode[];
    expect(q1.nodes).toMatchObject([{ kind: "notice" }, { kind: "msg", text: "A whole sentence.", streaming: true }]);
    expect(q2.nodes).toMatchObject([{ kind: "msg", text: "Drafting", streaming: true }]);
  });

  test("under Auto, a cut-off reply that switches model leaves no broken words above the new model's", () => {
    const route = { type: "route", ...qm, model: "gpt-5", choice: "auto", trigger: "provider_unavailable", reason: "Claude's reply was cut off", switched: true, expeditionId: "A" } as Body;
    const s = feedOf([broken[0], broken[1], route, { type: "text_delta", ...qm, delta: "Freezes start on Monday.", expeditionId: "A" }]);
    expect(exp(s, "A").nodes).toMatchObject([{ kind: "route" }, { kind: "msg", text: "Freezes start on Monday.", streaming: true }]);
    expect(findNodes(s.items, "msg")).toHaveLength(1);
    const tools = feedOf([broken[0], broken[1], route, { type: "tool", ...qm, tool: "read_file", input: "policy.md", expeditionId: "A" }]);
    expect(kinds(exp(tools, "A").nodes)).toEqual(["route", "tool"]);
    expect(tools.live).toEqual({});
  });

  test("any other notice leaves a streaming reply as it is", () => {
    const s = feedOf([broken[0], broken[1], { type: "notice", ...qm, text: "A hook ran.", expeditionId: "A" }, { type: "text_delta", ...qm, delta: "le", expeditionId: "A" }]);
    expect(exp(s, "A").nodes).toMatchObject([{ kind: "msg", text: "Reading the policy file" }, { kind: "notice" }]);
  });
});

describe("the plan as a list", () => {
  const smith = { who: "Artificer", emoji: "🔨", depth: 1 };
  const steps = [{ n: 1, text: "Backend" }, { n: 2, text: "Studio UI" }, { n: 3, text: "I read the diffs" }];
  const plan = (s: FeedState) => findNodes(s.items, "plan")[0] as PlanNode;
  const says = (s: FeedState) => plan(s).steps.map((st) => `${st.n} ${stepState(st, plan(s).ended)}${st.quests.length ? ` (${st.quests.map((q) => q.who).join(", ")})` : ""}`);
  const approved: Parameters<typeof feedOf>[0] = [
    start("A", "Share a whole thread"),
    { type: "ask", id: "pl", kind: "plan", title: "🗺️  The Quartermaster's plan:", body: "1. Backend\n2. Studio UI\n3. I read the diffs", expeditionId: "A" },
    { type: "answered", id: "pl", answer: "" },
    { type: "plan", steps, expeditionId: "A" },
  ];

  test("a step that came back done and isn't finished is failed, not done; so is one left that way before a pick-up, and a step that never started after one", () => {
    const ordered = [{ n: 1, text: "Backend" }, { n: 2, text: "Studio UI" }, { n: 3, text: "Viewer", after: [1] }];
    let s = feedOf([...approved.slice(0, 3), { type: "plan", steps: ordered, expeditionId: "A" },
      { type: "dispatch", ...smith, questId: "q1", expeditionId: "A", brief: "Backend", step: 1 },
      { type: "dispatch", ...scout, questId: "q2", expeditionId: "A", brief: "Studio UI", step: 2 },
      { type: "return", ...smith, status: "done", questId: "q1", expeditionId: "A", unfinished: "its checks still fail (✗ npm test in links/web)" },
      { type: "return", ...scout, status: "done", questId: "q2", expeditionId: "A" },
    ]);
    expect(says(s)).toEqual(["1 failed (Artificer)", "2 done (Scout)", "3 todo"]);
    expect(findNodes(s.items, "quest").map((q) => q.unfinished)).toEqual(["its checks still fail (✗ npm test in links/web)", undefined]);
    // The run ends "done": the step that never started is not the Quartermaster's own, done with the run.
    const ended = feedOf([{ type: "expedition_end", id: "A", status: "done", text: "All done.", heldSteps: [3] }], s);
    expect(says(ended)).toEqual(["1 failed (Artificer)", "2 done (Scout)", "3 failed"]);
    // Without the camp's word on it, a step nobody was sent on is done with a run that ends well (as before).
    expect(says(feedOf([{ type: "expedition_end", id: "A", status: "done", text: "All done." }], s))[2]).toBe("3 done");
    // The check that failed after it passes now, after someone else's work in the folder: neither the list nor its row says "not finished" any more.
    const passes = feedOf([{ type: "step_finished", steps: [1], expeditionId: "A" }], s);
    expect(says(passes)).toEqual(["1 done (Artificer)", "2 done (Scout)", "3 todo"]);
    expect(findNodes(passes.items, "quest").map((q) => q.unfinished)).toEqual([undefined, undefined]);
    // Sent again and back finished, it is done.
    s = feedOf([{ type: "dispatch", ...smith, questId: "q3", expeditionId: "A", brief: "Backend, fixed", step: 1 }, { type: "return", ...smith, status: "done", questId: "q3", expeditionId: "A" }], s);
    expect(says(s)[0]).toBe("1 done (Artificer, Artificer)");
    // Picked up after a break: the plan's list comes with what was finished and what came back unfinished.
    const picked = feedOf([start("B", "Carry on"), { type: "plan", steps: ordered, done: [2], unfinished: [{ n: 1, why: "what it changed in links/web is NOT in the folder" }], expeditionId: "B" }]);
    const list = findNodes(picked.items, "plan")[0] as PlanNode;
    expect(list.steps.map((st) => stepState(st, list.ended))).toEqual(["failed", "done", "todo"]);
    expect(list.steps[0].left).toBe("what it changed in links/web is NOT in the folder");
  });

  test("what a step waits for comes through with it, and a plan sent again keeps who was on each step", () => {
    const waits = (s: FeedState) => plan(s).steps.map((st) => st.after ?? null);
    const ordered = [{ n: 1, text: "Backend" }, { n: 2, text: "Studio UI" }, { n: 3, text: "I read the diffs", after: [1, 2] }];
    let s = feedOf([...approved.slice(0, 3), { type: "plan", steps: ordered, expeditionId: "A" }]);
    expect(waits(s)).toEqual([null, null, [1, 2]]);
    // A step that waits for nothing has no list at all (an empty one would say the same in a second way).
    expect(feedOf([...approved.slice(0, 3), { type: "plan", steps: [{ n: 1, text: "Backend", after: [] }], expeditionId: "A" }]).items).toSatisfy(
      (items: FeedState["items"]) => !("after" in (findNodes(items, "plan")[0] as PlanNode).steps[0]));
    s = feedOf([
      { type: "dispatch", ...smith, questId: "q1", expeditionId: "A", brief: "Backend", step: 1 },
      { type: "plan", steps: [ordered[0], { ...ordered[1], after: [1] }, ordered[2]], expeditionId: "A" },
    ], s);
    expect(waits(s)).toEqual([null, [1], [1, 2]]);
    expect(says(s)[0]).toBe("1 out (Artificer)");
  });

  test("it fills in as quests go out and come back; a step nobody is sent on is the Quartermaster's", () => {
    let s = feedOf(approved);
    expect(says(s)).toEqual(["1 todo", "2 todo", "3 todo"]);
    // The list sits right after the approved plan's card, which folds its own text away.
    expect(kinds(exp(s, "A").nodes)).toEqual(["ask", "plan"]);
    expect(findNodes(s.items, "ask")[0].listed).toBe(true);
    s = feedOf([
      { type: "dispatch", ...smith, questId: "q1", expeditionId: "A", brief: "Backend", step: 1 },
      { type: "dispatch", ...smith, questId: "q2", expeditionId: "A", brief: "Studio UI", step: 2 },
      { type: "dispatch", ...scout, questId: "q3", expeditionId: "A", brief: "Check the docs", step: 2 },
      { type: "dispatch", ...scout, questId: "q4", expeditionId: "A", brief: "Not part of the plan" },
    ], s);
    expect(says(s)).toEqual(["1 out (Artificer)", "2 out (Artificer, Scout)", "3 todo"]);
    expect(findNodes(s.items, "quest").map((q) => q.step)).toEqual([1, 2, 2, undefined]);
    expect(s.quests.map((q) => q.step)).toEqual([1, 2, 2, undefined]);
    s = feedOf([
      { type: "return", ...smith, status: "done", questId: "q1", expeditionId: "A" },
      { type: "return", ...scout, status: "done", questId: "q3", expeditionId: "A" },
    ], s);
    expect(says(s)).toEqual(["1 done (Artificer)", "2 out (Artificer, Scout)", "3 todo"]); // step 2 still has one out
    s = feedOf([{ type: "return", ...smith, status: "max_turns", questId: "q2", expeditionId: "A" }], s);
    expect(says(s)[1]).toBe("2 failed (Artificer, Scout)");
    // The run finishes well: what the Quartermaster kept for itself is done with it.
    s = feedOf([{ type: "return", ...scout, status: "done", questId: "q4", expeditionId: "A" }, { type: "expedition_end", id: "A", status: "done", text: "Done." }], s);
    expect(says(s)).toEqual(["1 done (Artificer)", "2 failed (Artificer, Scout)", "3 done"]);
  });

  test("a plan picked up after a restart lists the steps that had finished as done, with nobody sent for them", () => {
    let s = feedOf([...approved.slice(0, 3), { type: "plan", steps, done: [1], expeditionId: "A" }]);
    expect(says(s)).toEqual(["1 done", "2 todo", "3 todo"]);
    // Stopped: the step that had finished is still done, the rest are cut short.
    expect(says(feedOf([{ type: "expedition_end", id: "A", status: "stopped", text: "Stopped by you." }], s))).toEqual(["1 done", "2 stopped", "3 stopped"]);
    // Sent for again after all (something more to do on it): it is as its quest is, like any step.
    s = feedOf([{ type: "dispatch", ...smith, questId: "q1", expeditionId: "A", brief: "Backend, the rest", step: 1 }], s);
    expect(says(s)[0]).toBe("1 out (Artificer)");
  });

  test("stopped mid-way, what was out is cut short; a plan submitted again keeps the quests already sent", () => {
    let s = feedOf([...approved, { type: "dispatch", ...smith, questId: "q1", expeditionId: "A", step: 1 }]);
    const again = feedOf([{ type: "plan", steps: [{ n: 1, text: "Backend, narrower" }, { n: 2, text: "Viewer" }], expeditionId: "A" }], s);
    expect(findNodes(again.items, "plan").length).toBe(1);
    expect(says(again)).toEqual(["1 out (Artificer)", "2 todo"]);
    expect(plan(again).steps[0].text).toBe("Backend, narrower");
    s = feedOf([{ type: "expedition_end", id: "A", status: "stopped", text: "Stopped by you." }], s);
    expect(says(s)).toEqual(["1 stopped (Artificer)", "2 stopped", "3 stopped"]);
    // A dispatch naming a step the plan doesn't have, or with no plan at all, is just a quest.
    const none = feedOf([start("B", "No plan"), { type: "dispatch", ...scout, questId: "q9", expeditionId: "B", step: 4 }]);
    expect(findNodes(none.items, "plan")).toEqual([]);
    expect(findNodes(none.items, "quest")[0].step).toBe(4);
  });
});

describe("a plain chat", () => {
  test("nobody from the crew is in it: the Quartermaster isn't lit up, and the words come from the model", () => {
    const s = feedOf([
      { type: "expedition_start", id: "C", task: "What's a rebase?", source: "user", chat: true },
      { type: "text_delta", who: "Chat", emoji: "💬", depth: 0, delta: "A rebase", expeditionId: "C" },
      { type: "text", who: "Chat", emoji: "💬", depth: 0, text: "A rebase replays your commits.", expeditionId: "C" },
    ]);
    expect(s.crew.Quartermaster).toBeUndefined();
    expect(findNodes(s.items, "msg").map((m) => `${m.who}: ${m.text}`)).toEqual(["Chat: A rebase replays your commits."]);
    expect(s.quests).toEqual([]);
    // The same request as an expedition does light the Quartermaster up.
    expect(feedOf([start("E", "Plan it")]).crew.Quartermaster.status).toBe("active");
    const done = feedOf([{ type: "expedition_end", id: "C", status: "done", text: "A rebase replays your commits." }], s);
    expect(exp(done, "C").end?.status).toBe("done");
  });
});

describe("approvals in plain words", () => {
  test("the summary joins its open card; one that arrives after you've answered is dropped", () => {
    let s = feedOf([start("A", "Fix it"), { type: "ask", id: "ask_1", kind: "shell", title: "⚔️ Run?", body: "gh api x | jq .", expeditionId: "A" },
      { type: "explained", id: "ask_1", text: "Does: Reads an alert.", expeditionId: "A" }]);
    expect(findNodes(s.items, "ask").map((a) => [a.body, a.plain])).toEqual([["gh api x | jq .", "Does: Reads an alert."]]);
    s = feedOf([{ type: "ask", id: "ask_2", kind: "shell", title: "⚔️ Run?", body: "ls", expeditionId: "A" }, { type: "answered", id: "ask_2", answer: "y" },
      { type: "explained", id: "ask_2", text: "Does: Lists files.", expeditionId: "A" }, { type: "explained", id: "ask_nope", text: "Does: ?" }], s);
    expect(findNodes(s.items, "ask").map((a) => a.plain)).toEqual(["Does: Reads an alert.", undefined]);
  });
});

describe("a theme pack's name for the lead", () => {
  test("a run and its plan belong to whoever the events say leads, and to the Quartermaster when they don't say", () => {
    const s = feedOf([
      { type: "expedition_start", id: "A", task: "Chart a course", source: "user", lead: "Commander" },
      { type: "ask", id: "ask_1", kind: "plan", title: "The plan", body: "1. Look", expeditionId: "A", lead: "Commander" },
      start("B", "An older run"),
    ]);
    expect(s.open.A.members).toEqual(["Commander"]);
    expect(s.crew.Commander.status).toBe("waiting");
    expect(s.asks[0].who).toBe("Commander");
    expect(s.open.B.members).toEqual(["Quartermaster"]);
    expect(s.crew.Quartermaster).toEqual({ status: "active", line: "Planning the expedition" });
  });
});

describe("closing runs the camp says have finished", () => {
  test("a run whose end never arrived is closed as stopped, and the page's place in the feed is unchanged", async () => {
    const { closeRuns } = await import("./reducer.ts");
    const s = feedOf([start("A", "Old work"), start("B", "Still going"), { type: "text", ...qm, text: "Working", expeditionId: "B" }]);
    expect(runningCount(s)).toBe(2);
    const r = closeRuns(s, ["A", "gone"]);
    expect(r.closed).toEqual(["A"]);
    expect(runningCount(r.state)).toBe(1);
    expect(r.state.open.B).toBeDefined();
    expect(exp(r.state, "A").end?.status).toBe("interrupted");
    expect(r.state.lastSeq).toBe(s.lastSeq);
    // The real end arriving later (the camp did have it) is not applied twice.
    expect(closeRuns(r.state, ["A"]).closed).toEqual([]);
  });

  test("an authoritative expedition_end supersedes a provisional closeRuns closure", async () => {
    const { closeRuns } = await import("./reducer.ts");
    const s = feedOf([
      start("A", "Work"),
      { type: "plan", steps: [{ n: 1, text: "Step one" }], expeditionId: "A" },
    ]);
    const closed = closeRuns(s, ["A"]).state;
    expect(exp(closed, "A").end?.status).toBe("interrupted");
    expect(findNodes(exp(closed, "A").nodes, "notice")).toHaveLength(1);

    const authoritative = applyEvent(closed, {
      type: "expedition_end",
      id: "A",
      status: "done",
      text: "Completed.",
      changed: 3,
      seq: closed.lastSeq + 1,
      time: new Date(Date.UTC(2026, 0, 1, 9, 1, 0)).toISOString(),
    } as CampEvent);
    const card = exp(authoritative, "A");
    expect(card.end?.status).toBe("done");
    expect(card.end?.changed).toBe(3);
    expect(findNodes(card.nodes, "notice")).toEqual([]);
    expect(findNodes(card.nodes, "plan")[0].ended).toBe("done");

    // Once authoritatively ended, another expedition_end does not overwrite it.
    const dup = applyEvent(authoritative, {
      type: "expedition_end",
      id: "A",
      status: "error",
      text: "Late duplicate",
      seq: authoritative.lastSeq + 1,
      time: new Date(Date.UTC(2026, 0, 1, 9, 2, 0)).toISOString(),
    } as CampEvent);
    expect(exp(dup, "A").end?.status).toBe("done");
  });
});

describe("times a log row reads", () => {
  const at = (seq: number) => new Date(Date.UTC(2026, 0, 1, 9, 0, seq)).toISOString();
  const quests = (s: FeedState) => findNodes(s.items, "quest");
  const out: Body[] = [
    start("A", "Look into it"),
    { type: "dispatch", ...scout, questId: "q1", expeditionId: "A" },
    { type: "tool", ...scout, tool: "grep", input: "memory", questId: "q1", expeditionId: "A" },
  ];

  test("a tool call keeps the time it was made", () => {
    expect(findNodes(feedOf(out).items, "tool")[0]).toMatchObject({ tool: "grep", time: at(3) });
  });

  test("a quest that is still out has no end time", () => {
    const [quest] = quests(feedOf(out));
    expect(quest).toMatchObject({ status: null, started: at(2) });
    expect(quest).not.toHaveProperty("ended");
  });

  test.each(["done", "error", "stopped", "interrupted"])("a quest that comes back %s keeps when it came back", (status) => {
    const s = feedOf([...out, { type: "return", ...scout, status, questId: "q1", expeditionId: "A" }]);
    expect(quests(s)[0]).toMatchObject({ status, started: at(2), ended: at(4) });
  });

  test("a quest still out when its run ends ends with the run, and keeps its status", () => {
    const s = feedOf([...out, { type: "expedition_end", id: "A", status: "stopped", text: "Stopped." }]);
    expect(quests(s)[0]).toMatchObject({ status: null, ended: at(4) });
  });

  test("a quest that came back keeps its own end time when the run ends later", () => {
    const s = feedOf([...out, { type: "return", ...scout, status: "done", questId: "q1", expeditionId: "A" }, { type: "expedition_end", id: "A", status: "done", text: "" }]);
    expect(quests(s)[0]).toMatchObject({ status: "done", ended: at(4) });
  });

  test("a run the page closes on its own ends the quests still out in it", () => {
    const { state } = closeRuns(feedOf(out), ["A"]);
    expect(quests(state)[0].ended).toEqual(expect.any(String));
  });

  test("events kept without a time still reduce, and their nodes simply have none", () => {
    let s = emptyFeed;
    const timeless: Body[] = [...out, { type: "return", ...scout, status: "done", questId: "q1", expeditionId: "A" }, { type: "expedition_end", id: "A", status: "done", text: "" }];
    timeless.forEach((b, i) => { s = applyEvent(s, { ...b, seq: i + 1 } as CampEvent); });
    const [quest] = quests(s);
    const [tool] = findNodes(s.items, "tool");
    expect(tool).toMatchObject({ who: "Scout", tool: "grep", input: "memory" });
    expect(tool).not.toHaveProperty("time");
    expect(quest).toMatchObject({ status: "done", nodes: [{ kind: "tool" }] });
    expect(quest).not.toHaveProperty("ended");
  });
});

// Audit U4: a streamed word copies only the path down to its message (its run, its quest, the
// message), so every other card keeps its identity and whatever is worked out from it is skipped.
describe("a delta leaves the rest of the feed alone", () => {
  const same = (a: FeedNode[], b: FeedNode[]) => a.filter((n, i) => n !== b[i]).map((n) => n.id);
  test.each([false, true])("streaming in the newest runs, or the oldest (%s)", (first) => {
    const { state: s, streams } = longFeed(400, { first });
    const st = streams[4]; // the middle quest of the second run that's out
    const next = applyEvent(s, { type: "text_delta", ...st, delta: " more", seq: s.lastSeq + 1, time: "2026-12-11T10:00:00.000Z" } as CampEvent);
    const run = s.items.find((n): n is ExpNode => n.kind === "exp" && n.expId === st.expeditionId)!;
    const quest = s.open[st.expeditionId].quests[st.questId].node;
    expect(same(s.items, next.items)).toEqual([run.id]);
    const after = next.items.find((n): n is ExpNode => n.id === run.id)!;
    expect(same(run.nodes, after.nodes)).toEqual([quest]);
    const q = (x: ExpNode) => x.nodes.find((n): n is QuestNode => n.id === quest)!;
    const changed = same(q(run).nodes, q(after).nodes);
    expect(changed).toHaveLength(1);
    expect(q(after).nodes.find((n) => n.id === changed[0])).toMatchObject({ kind: "msg", streaming: true, text: expect.stringMatching(/ more$/) });
    expect(next.open).toBe(s.open);
    expect(next.quests).toBe(s.quests);
    expect(next.asks).toBe(s.asks);
    expect(next.crew).toBe(s.crew);
    expect(next.live).toBe(s.live);
  });
});

describe("a next step offered at the end of a run", () => {
  const next = { id: "s1", label: "Post", who: "warden" };
  const startIn = (id: string, thread: string): Body => ({ type: "expedition_start", id, task: "Review it", source: "user", thread });
  test("it's kept on the run's end for the button, and dropped when the conversation moves on", () => {
    const s = feedOf([
      startIn("A", "t"), startIn("X", "u"),
      { type: "expedition_end", id: "A", status: "done", text: "Post it?", next },
      { type: "expedition_end", id: "X", status: "done", text: "Other", next: { ...next, id: "s2" } },
    ]);
    expect(exp(s, "A").end?.next).toEqual(next);
    const moved = feedOf([startIn("B", "t")], s);
    expect(exp(moved, "A").end?.next).toBeUndefined();
    expect(exp(moved, "X").end?.next).toEqual({ ...next, id: "s2" }); // another conversation's stays
  });
});

describe("a line said of a run from outside it (a badge earned)", () => {
  const earned = (expeditionId: string): Body => ({ type: "notice", who: "Badges", emoji: "🏅", depth: 0, text: "The Scout earned {Camp} Favourite II.", expeditionId });
  test("while the run is going it's one of the run's lines, and the crew member's own words carry on", () => {
    const s = feedOf([start("A", "Research memory"), { type: "dispatch", ...scout, questId: "q1", expeditionId: "A" }, earned("A")]);
    expect(exp(s, "A").nodes.at(-1)).toMatchObject({ kind: "notice", text: "The Scout earned Camp Favourite II." });
    expect(s.crew.Scout?.status).toBe("active");
  });
  test("after the run has ended it's a line under it", () => {
    const s = feedOf([start("A", "Research memory"), { type: "expedition_end", id: "A", status: "done", text: "Done." }, earned("A")]);
    expect(kinds(s.items)).toEqual(["exp", "notice"]);
    expect(s.items.at(-1)).toMatchObject({ text: "The Scout earned Camp Favourite II.", kept: "The Scout earned {Camp} Favourite II." });
  });
});
