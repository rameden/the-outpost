// History: conversations are read from the camp's own record of runs, filed under projects you
// can add, rename, and delete; and a conversation can be read back as feed events, even after the
// feed itself has forgotten it.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, realpathSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { enterSandbox } from "../../../tests/helpers/sandbox.ts";

enterSandbox("conversations");
const repo = realpathSync.native(mkdtempSync(join(tmpdir(), "outpost-proj-")));
mkdirSync(join(repo, "src"));

const { recordTurn, threadFor } = await import("../../stores/threads.store.ts");
const { saveToFeed } = await import("../../stores/feed.store.ts");
const { addLink } = await import("./links.service.ts");
const c = await import("./conversations.service.ts");
const { projectBlock } = await import("./projects.service.ts");
const { rl } = await import("../../tools/tools.tool.ts");
after(() => rl.close());

const turn = (thread: string, expedition: string, task: string, reply: string, status = "done", more: object = {}) =>
  recordTurn({ thread, expedition, agent: "quartermaster", direct: false, task, reply, status, ...more });
const linkName = addLink(repo, "read").name;

test("conversations come from the record of runs, newest first, titled by their first request", () => {
  turn("a", "a", "Rebuild the mission control page in React, keeping every feature it has today and adding tests", "", "running");
  turn("a", "a", "Rebuild the mission control page in React, keeping every feature it has today and adding tests", "Rebuilt.");
  turn("b", "b", "What's new this month?", "Three things.", "done", { agent: "scout", direct: true });
  turn("a", "a2", "Now add a dark theme", "", "running");
  const h = c.history();
  assert.deepEqual(h.conversations.map((x) => x.id), ["a", "b"], "the one with the newest run first");
  const a = h.conversations[0];
  assert.equal(a.title, "Rebuild the mission control page in React, keeping every featur…");
  assert.deepEqual(a.expeditions, ["a", "a2"]);
  assert.equal(a.status, "running");
  assert.equal(a.project, "general");
  assert.deepEqual([h.conversations[1].agent, h.conversations[1].direct], ["scout", true]);
});

test("projects: General, one per linked folder, and your own; filing, moving, renaming, removing", () => {
  let h = c.history();
  assert.deepEqual(h.projects.map((p) => [p.name, p.links]), [["General", undefined], [linkName, [linkName]]]);
  const linked = h.projects[1];
  const mine = c.addProject("  Mae  ");
  assert.equal(mine.name, "Mae");

  c.fileConversation("b", mine.id); // a new conversation started inside a project
  c.fileConversation("b", linked.id); // already filed: a later send doesn't move it
  assert.ok(c.moveConversation("a", linked.id));
  assert.ok(!c.moveConversation("a", "no-such-project"));
  c.renameConversation("a", "React rebuild");
  h = c.history();
  assert.deepEqual(h.conversations.map((x) => [x.title, x.project]), [["React rebuild", linked.id], ["What's new this month?", mine.id]]);

  // What you write about a project reaches the crew, along with its folders.
  assert.match(projectBlock("scout", linked.id), new RegExp(`project "${linkName}"[\\s\\S]*links/${linkName}/ \\(read-only\\)`));
  assert.match(projectBlock("scout", mine.id), /^## Project: Mae\nThe user filed this conversation under their project "Mae"\./);
  assert.equal(projectBlock("scout", "general"), "");
  assert.equal(projectBlock("scout", undefined), "", "no project, nothing added");
  assert.ok(c.updateProject(mine.id, { description: "  My home assistant.\nNever restart the hub without asking.  ", links: [linkName, "not-a-link", linkName] }));
  assert.deepEqual(c.getProject(mine.id)!.links, [linkName], "only folders that are really linked, each once");
  const note = projectBlock("scout", mine.id);
  assert.match(note, new RegExp(`links/${linkName}/ \\(read-only\\)`));
  assert.match(note, /### What the user wrote about this project[^\n]*\nMy home assistant\.\nNever restart the hub without asking\./);
  assert.ok(c.updateProject(mine.id, { links: [] }), "the folders can be taken off again");
  assert.doesNotMatch(projectBlock("scout", mine.id), /links\//);
  assert.ok(c.updateProject("general", { description: "Odds and ends.", links: [linkName] }));
  assert.match(projectBlock("scout", "general"), /isn't filed under a particular project[\s\S]*Odds and ends\./);
  assert.equal(c.history().projects[0].links, undefined, "General has no folders of its own");
  c.updateProject("general", { description: "" });

  assert.ok(c.renameProject(mine.id, "Mae (home)"));
  assert.ok(!c.removeProject("general"), "General can't be deleted");
  assert.ok(c.removeProject(linked.id));
  h = c.history();
  assert.deepEqual(h.projects.map((p) => p.name), ["General", "Mae (home)"], "a deleted link project doesn't come back");
  assert.equal(h.conversations.find((x) => x.id === "a")!.project, "general", "its conversations go back to General");

  c.removeConversation("b");
  assert.deepEqual(c.history().conversations.map((x) => x.id), ["a"]);
  assert.deepEqual(c.history().removed, ["b"], "named, so the trail map can leave its plans out too");
  assert.ok(threadFor("b"), "removing only hides it: the record is still there");
});

test("a default project is where a chat from Today starts, until it's taken off or deleted", () => {
  const p = c.addProject("Home base");
  assert.equal(c.history().defaultProject, undefined, "none unless you set one");
  assert.ok(!c.setDefaultProject("general"), "General isn't a default: no default already means outside every project");
  assert.ok(!c.setDefaultProject("nope"), "only a project that exists");
  assert.ok(c.setDefaultProject(p.id));
  assert.equal(c.history().defaultProject, p.id);
  assert.ok(c.setDefaultProject(undefined));
  assert.equal(c.history().defaultProject, undefined, "taken off again");
  c.setDefaultProject(p.id);
  c.removeProject(p.id);
  assert.equal(c.history().defaultProject, undefined, "deleting the project clears it");
});

test("projects keep the order you drag them into, with General and pinned ones on top", () => {
  const a = c.addProject("Alpha"), b = c.addProject("Beta"), d = c.addProject("Delta");
  const names = () => c.history().projects.map((p) => p.name).filter((n) => ["General", "Alpha", "Beta", "Delta"].includes(n));
  assert.deepEqual(names(), ["General", "Alpha", "Beta", "Delta"], "in the order you made them, to start with");
  assert.ok(c.orderProjects([d.id, a.id]));
  assert.deepEqual(names(), ["General", "Delta", "Alpha", "Beta"], "ones it doesn't name keep their place after the ones it does");
  c.updateProject(b.id, { pinned: true });
  assert.deepEqual(names(), ["General", "Beta", "Delta", "Alpha"], "pinned goes up beside General");
  assert.ok(c.orderProjects([b.id, "general", d.id, a.id]));
  assert.deepEqual(names(), ["Beta", "General", "Delta", "Alpha"], "General can go below a pinned project");
  assert.ok(!c.orderProjects("nope"));
  for (const p of [a, b, d]) c.removeProject(p.id);
});

test("a project made with a folder doesn't get a second, automatic project for that folder", () => {
  const other = realpathSync.native(mkdtempSync(join(tmpdir(), "outpost-proj2-")));
  const name = addLink(other, "write").name; // what the dialog's "Link another folder…" does first
  const p = c.addProject({ name: "Garden sensors", description: "ESP32 boards.", links: [name] });
  assert.deepEqual([p.name, p.links, p.description], ["Garden sensors", [name], "ESP32 boards."]);
  assert.equal(c.history().projects.filter((x) => x.links?.includes(name)).length, 1);
  assert.equal(c.addProject({ link: "not-a-link" }).links, undefined, "only folders that are really linked");
  assert.deepEqual(c.addProject({ name: "Older form", link: name }).links, [name], "one folder by name still works");
});

test("a conversation reads back as feed events; a run the feed has forgotten is rebuilt from its record", () => {
  const ev = (seq: number, id: string, body: object) => saveToFeed({ time: new Date().toISOString(), seq, expeditionId: id, ...body } as any);
  turn("a", "a2", "Now add a dark theme", "Added it.");
  ev(1, "a2", { type: "expedition_start", id: "a2", task: "Now add a dark theme", source: "user", thread: "a", replyTo: "a" });
  ev(2, "a2", { type: "tool", who: "Quartermaster", emoji: "🧭", depth: 0, tool: "read_file", input: "{}" });
  ev(3, "other", { type: "expedition_start", id: "other", task: "Someone else's", source: "user", thread: "other" });
  ev(4, "a2", { type: "expedition_end", id: "a2", status: "done", text: "Added it." });
  const events = c.conversationEvents("a");
  assert.deepEqual(events.map((e) => `${e.expeditionId}:${e.type}`), [
    "a:expedition_start", "a:text", "a:expedition_end",   // not in the feed: from the record
    "a2:expedition_start", "a2:tool", "a2:expedition_end", // as the feed recorded it
  ]);
  assert.equal((events[1] as any).text, "Rebuilt.");
  assert.equal((events[0] as any).thread, "a");
  assert.deepEqual(c.conversationEvents("nope"), []);
});

test("a reply to a run that is still going says so, instead of calling it cut off", () => {
  turn("live", "live", "Long job", "", "running");
  assert.match(threadFor("live", () => true)!.history, /still going, in parallel with this one/);
  assert.match(threadFor("live")!.history, /cut off before it finished/);
});

test("a conversation can be forked from any finished run, or gone back to with later runs' file changes put back", async () => {
  const { withExpedition } = await import("../run/context.service.ts");
  const { writeFileFor } = await import("../../tools/tools.tool.ts");
  const { readFileSync } = await import("node:fs");
  turn("fk", "fk1", "Write a plan", "Plan written.", "done", { agent: "scribe", direct: true });
  // A later run changes a file with the file tools.
  await withExpedition({ id: "fk2" }, () => writeFileFor("scribe").run!({ path: "camp/agents/scribe/outputs/plan.md", content: "second draft\n" }));
  turn("fk", "fk2", "Redo it", "Redone.", "done", { agent: "scribe", direct: true });
  c.renameConversation("fk", "The plan");

  const f = c.forkConversation("fk1");
  assert.ok(!("error" in f));
  if ("error" in f) return;
  const h = c.history();
  const copy = h.conversations.find((x) => x.id === f.thread)!;
  assert.equal(copy.title, "The plan (fork)");
  assert.equal(copy.expeditions.length, 1, "the copy stops at the run you picked");
  assert.equal(f.expedition, copy.expeditions[0]);
  assert.ok(h.conversations.find((x) => x.id === "fk")!.expeditions.length === 2, "the original is untouched");
  assert.match(threadFor(f.expedition)!.history, /Write a plan[\s\S]*Plan written\./);
  assert.doesNotMatch(threadFor(f.expedition)!.history, /Redo it/);
  assert.equal(readFileSync("camp/agents/scribe/outputs/plan.md", "utf8"), "second draft\n", "a plain fork leaves files alone");

  const back = c.forkConversation("fk1", { rewind: true });
  assert.ok(!("error" in back) && back.restored.includes("camp/agents/scribe/outputs/plan.md"));
  assert.throws(() => readFileSync("camp/agents/scribe/outputs/plan.md", "utf8"), /ENOENT/, "the later run's new file is gone again");
  assert.deepEqual(c.forkConversation("fk1", { rewind: true, running: (e) => e === "fk2" }), { error: "A later run in this conversation is still going. Stop it first." });
  assert.deepEqual(c.forkConversation("nope"), { error: "There's no record of that run." });
});

test("one expedition's events are read from the feed without reading the rest, as the file grows and after it's rewritten", async () => {
  const { feedEventsOf, FEED_PATH } = await import("../../stores/feed.store.ts");
  const { appendFileSync, writeFileSync } = await import("node:fs");
  const ev = (exp: string, text: string) => JSON.stringify({ type: "text", who: "Scout", emoji: "🏹", depth: 0, text, expeditionId: exp, time: "t", seq: 1 });
  writeFileSync(FEED_PATH, [ev("ix1", "one"), ev("ix2", "two"), ev("ix1", 'quotes "expeditionId":"ix2" inside a text')].join("\n") + "\n");
  assert.deepEqual(feedEventsOf(["ix1"]).map((e: any) => e.text), ["one", 'quotes "expeditionId":"ix2" inside a text']);
  assert.deepEqual(feedEventsOf(["ix2"]).map((e: any) => e.text), ["two"], "a text that looks like a key doesn't count");
  appendFileSync(FEED_PATH, ev("ix2", "three") + "\n" + ev("ix1", "half-writ").slice(0, 20));
  assert.deepEqual(feedEventsOf(["ix2"]).map((e: any) => e.text), ["two", "three"], "what's appended is picked up");
  assert.deepEqual(feedEventsOf(["ix1"]).length, 2, "a line still being written isn't read");
  appendFileSync(FEED_PATH, ev("ix1", "half-writ").slice(20) + "\n");
  assert.deepEqual(feedEventsOf(["ix1"]).map((e: any) => e.text).at(-1), "half-writ", "and is once it's finished");
  assert.deepEqual(feedEventsOf(["ix1", "ix2"]).map((e: any) => e.text), ["one", "two", 'quotes "expeditionId":"ix2" inside a text', "three", "half-writ"], "several at once, in file order");
  writeFileSync(FEED_PATH, ev("ix3", "after a trim") + "\n");
  assert.deepEqual(feedEventsOf(["ix1"]), [], "a rewritten file is read again from the start");
  assert.deepEqual(feedEventsOf(["ix3"]).map((e: any) => e.text), ["after a trim"]);
});

test("an expedition's start and end come back with its events, though they name it only as \"id\"", async () => {
  const { feedEventsOf, FEED_PATH } = await import("../../stores/feed.store.ts");
  const { writeFileSync } = await import("node:fs");
  // As emit() writes them: no expeditionId on the start or the end.
  const lines = [
    { type: "expedition_start", id: "ed1", task: 'mentions "expeditionId":"ed2"', source: "user", thread: "ed1", time: "t", seq: 1 },
    { type: "tool", who: "Scout", emoji: "🏹", depth: 0, tool: "read_file", input: "{}", expeditionId: "ed1", time: "t", seq: 2 },
    { type: "expedition_start", id: "ed2", task: "another", source: "user", thread: "ed2", time: "t", seq: 3 },
    { type: "expedition_end", id: "ed1", status: "done", text: "Done.", time: "t", seq: 4 },
  ];
  writeFileSync(FEED_PATH, ""); feedEventsOf(["ed1"]); // a file that shrank is read again from the start (the test above left its own)
  writeFileSync(FEED_PATH, lines.map((l) => JSON.stringify(l)).join("\n") + "\n");
  const got = feedEventsOf(["ed1"]);
  assert.deepEqual(got.map((e) => e.type), ["expedition_start", "tool", "expedition_end"]);
  assert.ok(got.every((e) => e.expeditionId === "ed1"), "each says whose it is");
  assert.deepEqual(feedEventsOf(["ed2"]).map((e) => e.seq), [3], "a still-running one has its start");
});

test("the history stamp changes with a new run, a rename, or a new linked folder, and not otherwise", async () => {
  const { mkdtempSync: mk, realpathSync: real } = await import("node:fs");
  const v0 = c.historyVersion();
  assert.equal(c.historyVersion(), v0, "steady while nothing changes");
  turn("hv", "hv1", "Stamp me", "Stamped.");
  const v1 = c.historyVersion();
  assert.notEqual(v1, v0, "a run is recorded");
  c.renameConversation("hv", "Stamped conversation");
  const v2 = c.historyVersion();
  assert.notEqual(v2, v1, "a title changes");
  addLink(real(mk(join(tmpdir(), "outpost-hv-"))), "read");
  assert.notEqual(c.historyVersion(), v2, "a folder is linked");
});

test("folders within a project: filing a conversation, renaming, and taking a folder away", () => {
  const p = c.addProject("Folders");
  turn("f1", "f1", "Write the launch copy", "Written.");
  turn("f2", "f2", "Fix the build", "Fixed.");
  assert.ok(c.moveConversation("f1", p.id));
  assert.ok(c.moveConversation("f2", p.id));
  const copy = c.addCategory(p.id, "  Copy ")!;
  const dev = c.addCategory(p.id, "Dev")!;
  assert.equal(copy.name, "Copy");
  assert.equal(c.addCategory(p.id, "   "), undefined, "a folder needs a name");
  assert.equal(c.addCategory("no-such-project", "R&D"), undefined);

  assert.ok(c.fileInCategory("f1", copy.id));
  assert.ok(c.fileInCategory("f2", dev.id));
  assert.ok(!c.fileInCategory("f2", "no-such-folder"));
  assert.ok(!c.fileInCategory("no-such-thread", dev.id));
  const of = (id: string) => c.history().conversations.find((x) => x.id === id)?.category;
  assert.equal(of("f1"), copy.id);
  assert.equal(of("f2"), dev.id);

  assert.ok(c.renameCategory(p.id, copy.id, "Copywriting"));
  assert.deepEqual(c.history().projects.find((x) => x.id === p.id)?.categories?.map((x) => x.name), ["Copywriting", "Dev"]);

  // Taken out of its folder, or its folder taken away: loose in the project, still there.
  assert.ok(c.fileInCategory("f1", ""));
  assert.equal(of("f1"), undefined);
  assert.ok(c.removeCategory(p.id, dev.id));
  assert.equal(of("f2"), undefined);
  assert.equal(c.history().conversations.find((x) => x.id === "f2")?.project, p.id);

  // Moving to another project leaves its folder behind.
  assert.ok(c.fileInCategory("f1", copy.id));
  assert.ok(c.moveConversation("f1", "general"));
  assert.ok(c.moveConversation("f1", p.id));
  assert.equal(of("f1"), undefined);
});

test("a conversation carries how full its context was at the end of its latest run, from the quest log", async () => {
  const { logQuest } = await import("../../stores/questlog.store.ts");
  const ran = (run: string, kind: "expedition" | "quest", model: string, lastInput?: number) =>
    logQuest(kind, "Quartermaster", "t", new Date(), { text: "", status: "done", turns: 3, model, usage: { input: 900_000, output: 10, cacheRead: 0, cacheWrite: 0 }, ...(lastInput ? { lastInput } : {}) }, undefined, undefined, run);
  const of = (id: string) => c.history().conversations.find((x) => x.id === id)?.context;
  // The lead's own line is the one read: a crew member's dispatch in the same run isn't the conversation's context.
  ran("cx1", "quest", "claude-haiku-4-5", 150_000);
  ran("cx1", "expedition", "claude-fable-5-2", 340_000);
  turn("cx1", "cx1", "First", "Done.");
  assert.deepEqual(of("cx1"), { tokens: 340_000, model: "claude-fable-5-2", window: 1_000_000 });
  // A run still going, or one whose log line has no figure (a runner's), leaves the last one known.
  turn("cx1", "cx2", "Second", "", "running");
  ran("cx3", "expedition", "codex:gpt-5");
  turn("cx1", "cx3", "Third", "Done.");
  assert.deepEqual(of("cx1"), { tokens: 340_000, model: "claude-fable-5-2", window: 1_000_000 });
  // A model whose window isn't known: the tokens alone.
  ran("cx4", "expedition", "deepseek:deepseek-chat", 42_000);
  turn("cx1", "cx4", "Fourth", "Done.");
  assert.deepEqual(of("cx1"), { tokens: 42_000, model: "deepseek:deepseek-chat" });
  // A direct chat's own run is logged as the crew member's, the last line of its run.
  ran("cx5", "quest", "claude-haiku-4-5", 100_000);
  turn("cx5", "cx5", "Look this up", "Found.", "done", { agent: "scout", direct: true });
  assert.deepEqual(of("cx5"), { tokens: 100_000, model: "claude-haiku-4-5", window: 200_000 });
  // Nothing logged: nothing claimed.
  turn("cx6", "cx6", "Hello", "Hi.");
  assert.equal(of("cx6"), undefined);
});

test("the list of conversations follows runs another process writes, and what it hands out is the caller's own", async () => {
  const { appendFileSync } = await import("node:fs");
  const { allTurns, THREADS_PATH } = await import("../../stores/threads.store.ts");
  const elsewhere = (thread: string, expedition: string, more: object = {}) => appendFileSync(THREADS_PATH, JSON.stringify({ thread, expedition, agent: "scout", direct: false,
    task: `Asked in ${expedition}`, reply: "Done.", status: "done", time: new Date(Date.now() + 60_000).toISOString(), ...more }) + "\n");
  // The list as it was built before: every run, grouped by conversation in the order they began.
  const rebuilt = () => {
    const byThread = new Map<string, string[]>();
    for (const t of allTurns()) byThread.set(t.thread, [...(byThread.get(t.thread) ?? []), t.expedition]);
    return byThread;
  };
  const check = (why: string) => {
    const h = c.history(), want = rebuilt(), removed = new Set(h.removed ?? []);
    for (const x of h.conversations) assert.deepEqual(x.expeditions, want.get(x.id), `${x.id}: ${why}`);
    assert.deepEqual(h.conversations.map((x) => x.id).sort(), [...want.keys()].filter((id) => !removed.has(id)).sort(), `every conversation, once: ${why}`);
  };
  check("to begin with");
  turn("ox", "ox1", "Watch the build", "Watching.");
  elsewhere("ox", "ox2", { links: [linkName] }); // a scheduled job, from the watcher
  let h = c.history();
  const ox = h.conversations.find((x) => x.id === "ox")!;
  assert.deepEqual(ox.expeditions, ["ox1", "ox2"]);
  assert.equal(h.conversations[0].id, "ox", "newest first");
  assert.deepEqual(ox.links, [linkName]);
  check("after another process added a run");
  ox.expeditions.push("not-a-run");
  ox.links!.push("not-a-folder");
  h = c.history();
  assert.deepEqual(h.conversations.find((x) => x.id === "ox")!.expeditions, ["ox1", "ox2"], "changing what was handed out changes nothing kept");
  assert.deepEqual(h.conversations.find((x) => x.id === "ox")!.links, [linkName]);
  elsewhere("oy", "ox1"); // a run written again under another conversation
  h = c.history();
  assert.deepEqual(h.conversations.find((x) => x.id === "ox")!.expeditions, ["ox2"]);
  assert.deepEqual(h.conversations.find((x) => x.id === "oy")!.expeditions, ["ox1"]);
  check("after a run moved");
});

// ---------- Part of a conversation (the newest runs, and the ones before them a page at a time) ----------
const runsOf = (events: { expeditionId?: string }[]) => [...new Set(events.map((e) => e.expeditionId))];
const turns = (n: number, more: (i: number) => object = () => ({})) =>
  Array.from({ length: n }, (_, i) => ({ thread: "t", expedition: `t${i}`, agent: "quartermaster", direct: false, time: "", task: `ask ${i}`, reply: `answer ${i}`, status: "done", ...more(i) }));

test("a part is cut on run boundaries: the newest runs, then the ones before a run, stopping at the start", () => {
  const all = turns(75);
  assert.deepEqual(c.partOf(all, { last: 30 }), Array.from({ length: 30 }, (_, i) => 45 + i), "the newest thirty");
  assert.deepEqual(c.partOf(all, { last: 30, before: "t45" }), Array.from({ length: 30 }, (_, i) => 15 + i), "the thirty before the oldest of those");
  assert.deepEqual(c.partOf(all, { last: 30, before: "t15" }), Array.from({ length: 15 }, (_, i) => i), "what's left, down to the first");
  assert.deepEqual(c.partOf(all, { last: 30, before: "t0" }), [], "nothing is before the first run");
  assert.equal(c.partOf(all, { last: 30, before: "not-a-run" }), undefined, "a run the conversation doesn't have");
  assert.deepEqual(c.partOf(turns(3), { last: 30 }), [0, 1, 2], "a short conversation is whole");
  assert.deepEqual(c.partOf([], { last: 30 }), []);
  assert.equal(c.partOf(all, {})!.length, c.PART_RUNS, "the usual size when none is asked for");
  assert.equal(c.partOf(turns(500), { last: 100_000 })!.length, c.PART_RUNS_MOST, "and never more than the most a page may ask for");
  for (const odd of [-4, 0, 0.5, Number.NaN]) assert.equal(c.partOf(all, { last: odd })!.length, c.PART_RUNS, `a size that's no size (${odd}) is the usual one`);
  assert.equal(c.partOf(all, { last: 1 })!.length, 1);
});

test("a run that's going or waiting on you comes with the newest part, however old; a page before a run has only the runs before it", () => {
  const all = turns(80, (i) =>
    i === 3 ? { status: "running" }                                                   // still going
    : i === 7 ? { parked: { text: "1. A step", ask: "plan-7" } }                         // a plan approved for later, not started
    : i === 9 ? { parked: { text: "1. A step", ask: "plan-9" } }                         // one that was started since (by run 12)
    : i === 12 ? { started: "plan-9" }
    : i === 11 ? { parked: { text: "1. A step", ask: "plan-11", aside: "2026-12-01T00:00:00Z" } } // one set aside
    : i === 20 ? { status: "interrupted" } : {});                                      // stopped long ago: not waiting on anyone
  assert.deepEqual(c.partOf(all, { last: 30 }), [3, 7, ...Array.from({ length: 30 }, (_, i) => 50 + i)]);
  assert.deepEqual(c.partOf(all, { last: 30, before: "t50" }), Array.from({ length: 30 }, (_, i) => 20 + i), "no run from further back comes with an older page");
  assert.deepEqual(c.partOf(all, { last: 30, before: "t20" }), Array.from({ length: 20 }, (_, i) => i));
  // One inside the newest part is there once.
  assert.deepEqual(c.partOf(turns(40, (i) => (i === 35 ? { status: "running" } : {})), { last: 30 }), Array.from({ length: 30 }, (_, i) => 10 + i));
});

test("large runs make a part shorter: it stops once they pass the size, and the newest run always goes whole", () => {
  const all = turns(40);
  const size = (id: string) => (id === "t39" ? 5_000 : 400);
  assert.deepEqual(c.partOf(all, { last: 30 }, size, 1_000), [39], "the newest alone is already over");
  assert.deepEqual(c.partOf(all, { last: 30, before: "t39" }, size, 1_000), [36, 37, 38], "400 + 400 is under, the third passes it");
  assert.deepEqual(c.partOf(all, { last: 2, before: "t39" }, size, 1_000), [37, 38], "the count still holds");
});

test("a 5,000-run conversation sends a bounded part: thirty runs' events, where each sits, the run before, and the total", () => {
  for (let i = 0; i < 5000; i++) turn("big", `big${i}`, `Ask ${i}`, `Answer ${i}.`, i === 100 ? "running" : "done", i % 1000 === 500 ? { workspaces: {} } : {});
  const whole = c.conversationEvents("big");
  assert.equal(runsOf(whole).length, 5000);
  const part = c.conversationPart("big", { last: 30 })!;
  assert.equal(part.total, 5000);
  assert.deepEqual(part.runs.map((r) => r.at), [100, ...Array.from({ length: 30 }, (_, i) => 4970 + i)]);
  assert.deepEqual(part.runs.map((r) => r.id), ["big100", ...Array.from({ length: 30 }, (_, i) => `big${4970 + i}`)]);
  assert.deepEqual(part.runs.filter((r) => r.prev).map((r) => [r.id, r.prev]), [["big100", "big99"], ["big4970", "big4969"]], "the run before each stretch, for a changed message to fork from");
  assert.deepEqual(runsOf(part.events), part.runs.map((r) => r.id), "whole runs, in order, and no others");
  assert.equal(part.events.length, 1 + 30 * 3, "the running one's start, and three events for each of the thirty");
  assert.ok(JSON.stringify(part).length * 100 < JSON.stringify({ events: whole }).length, "under a hundredth of the whole answer");
  assert.equal(part.inRepo, false, "none of its runs had a repository to work in");
  // Going back: each page ends where the one after it began, down to the first run.
  const older = c.conversationPart("big", { last: 30, before: "big4970" })!;
  assert.deepEqual(older.runs.map((r) => r.at), Array.from({ length: 30 }, (_, i) => 4940 + i));
  assert.equal(older.runs[0].prev, "big4939");
  assert.equal(older.events.at(-1)!.expeditionId, "big4969");
  const first = c.conversationPart("big", { last: 30, before: "big10" })!;
  assert.deepEqual(first.runs.map((r) => r.at), Array.from({ length: 10 }, (_, i) => i));
  assert.equal(first.runs[0].prev, undefined, "nothing is before the conversation's first run");
  assert.equal(c.conversationPart("big", { before: "nope" }), undefined);
  assert.deepEqual(c.conversationPart("nobody", { last: 30 }), { events: [], runs: [], total: 0, inRepo: false });
});

test("a part's runs read the same as they do in the whole conversation, from the feed or from the record", () => {
  const ev = (seq: number, id: string, body: object) => saveToFeed({ time: new Date().toISOString(), seq, expeditionId: id, ...body } as any);
  turn("mix", "mix0", "First", "One.");
  turn("mix", "mix1", "Second", "Two.", "done", { workspaces: { [linkName]: { path: "/tmp/w", branch: "b" } } });
  turn("mix", "mix2", "Third", "Three.");
  ev(101, "mix1", { type: "expedition_start", id: "mix1", task: "Second", source: "user", thread: "mix", replyTo: "mix0" });
  ev(102, "mix1", { type: "tool", who: "Quartermaster", emoji: "🧭", depth: 0, tool: "read_file", input: "{}" });
  ev(103, "mix1", { type: "expedition_end", id: "mix1", status: "done", text: "Two.", workspaces: [{ link: linkName, path: "/tmp/w", branch: "b", changed: 1, commits: 1 }] });
  const whole = c.conversationEvents("mix");
  const part = c.conversationPart("mix", { last: 2 })!;
  assert.deepEqual(part.events, whole.filter((e) => e.expeditionId !== "mix0"));
  assert.deepEqual(part.runs, [{ id: "mix1", at: 1, prev: "mix0" }, { id: "mix2", at: 2 }]);
  assert.equal(part.inRepo, true, "a run of it worked in a worktree");
  assert.deepEqual(c.conversationPart("mix", { last: 2, before: "mix1" })!.events, whole.filter((e) => e.expeditionId === "mix0"));
});

// The page's own rule (shared/inrepo.ts, worksInRepo in the page's reducer), for the runs a part leaves out.
test("a part says whether any run of the conversation had a repository to work in, by the page's rule, sent or not", () => {
  let seq = 500;
  const ev = (id: string, body: object) => saveToFeed({ time: new Date().toISOString(), seq: ++seq, expeditionId: id, ...body } as any);
  const run = (thread: string, i: number, more: { end?: object; tool?: string; record?: object } = {}) => {
    const id = `${thread}${i}`;
    turn(thread, id, `Ask ${i}`, `Answer ${i}.`, "done", more.record ?? {});
    if (!more.end && !more.tool) return; // from the record alone
    ev(id, { type: "expedition_start", id, task: `Ask ${i}`, source: "user", thread });
    if (more.tool) ev(id, { type: "tool", who: "Scout", emoji: "", depth: 1, tool: more.tool, input: "{}" });
    ev(id, { type: "expedition_end", id, status: "done", text: "", ...more.end });
  };
  const worktree = [{ link: linkName, path: "/tmp/w", branch: "b", changed: 1, commits: 1 }];
  const said = (thread: string) => { const part = c.conversationPart(thread, { last: 2 })!; assert.equal(part.runs.length, 2); return part.inRepo; };
  // Each conversation's telling run is its first, four runs back from a part of two.
  const conversation = (thread: string, first: Parameters<typeof run>[2]) => { run(thread, 0, first); for (let i = 1; i < 5; i++) run(thread, i, { end: {} }); };
  conversation("remote", { end: { repo: true } });
  assert.equal(said("remote"), true, "a repository with a remote and no worktree");
  conversation("pr", { tool: "pull_request" });
  assert.equal(said("pr"), true, "a run that only read a pull request");
  conversation("plain", { end: { repo: false, workspaces: worktree } });
  assert.equal(said("plain"), false, "a worktree with nowhere to push to: the run's own word wins");
  conversation("before", { end: { workspaces: worktree } });
  assert.equal(said("before"), true, "a run from before that was noted, by its worktree");
  conversation("record", { record: { workspaces: { [linkName]: { path: "/tmp/w", branch: "b" } } } });
  assert.equal(said("record"), false, "a worktree on the record alone: the page, sent that run, would have nothing to go by either");
  conversation("tools", { tool: "read_file" });
  assert.equal(said("tools"), false);
  // An answer is kept by how much the feed holds of the run: more recorded of it is read again.
  ev("tools0", { type: "tool", who: "Scout", emoji: "", depth: 1, tool: "pull_request", input: "{}" });
  assert.equal(said("tools"), true, "the same run, once it has read a pull request");
  assert.equal(said("plain"), false, "and what's kept for another conversation still stands");
});

test("a conversation's linked Slack threads: one per thread, filled in and read further by linking again, gone when unlinked or the conversation is removed", () => {
  turn("slack-a", "slack-a", "Look at the tide tables thread", "Looked.");
  const at = { channel: "C01HARB0UR", ts: "1773504415.791319" };
  assert.deepEqual(c.slackLinks("slack-a"), { threads: [], looked: false });
  const first = c.linkSlack("slack-a", at, new Date("2026-03-14T12:00:00Z"))!;
  assert.deepEqual(first, { ...at, linked: "2026-03-14T12:00:00.000Z" });
  // Again: still one, with what's now known, when it was first linked, and readTo only ever later.
  c.linkSlack("slack-a", { ...at, name: "harbour", title: "Do we still print the tide tables?", readTo: "1773509646.833009" });
  c.linkSlack("slack-a", { ...at, permalink: "https://quay.slack.com/archives/C01HARB0UR/p1773504415791319", readTo: "1773509116.845699", title: "Another title" });
  assert.deepEqual(c.slackLinks("slack-a").threads, [{ ...at, name: "harbour", permalink: "https://quay.slack.com/archives/C01HARB0UR/p1773504415791319", title: "Do we still print the tide tables?", readTo: "1773509646.833009", linked: "2026-03-14T12:00:00.000Z" }]);
  c.linkSlack("slack-a", { channel: "C02LAMPR00M", ts: "1773326713.283929", gateway: true });
  const listed = c.history().conversations.find((x) => x.id === "slack-a")!.slack!;
  assert.deepEqual(listed.map((l) => [l.channel, l.gateway]), [["C01HARB0UR", undefined], ["C02LAMPR00M", true]]);
  // No more than it may hold.
  for (let i = 0; i < c.MAX_SLACK_LINKS; i++) c.linkSlack("slack-a", { channel: "C03OLDP1ER", ts: `17735000${String(i).padStart(2, "0")}.000100` });
  assert.equal(c.slackLinks("slack-a").threads.length, c.MAX_SLACK_LINKS);
  assert.equal(c.linkSlack("slack-a", { channel: "C03OLDP1ER", ts: "1773509999.000100" }), undefined);
  assert.ok(c.linkSlack("slack-a", { ...at, readTo: "1773516062.237219" }), "one already linked can still be read further");
  // Unlinked: gone, and the list stays as looked at. Unlinking what isn't there changes nothing.
  assert.equal(c.unlinkSlack("slack-a", at.channel, at.ts), true);
  assert.equal(c.unlinkSlack("slack-a", at.channel, at.ts), false);
  assert.ok(!c.slackLinks("slack-a").threads.some((l) => l.ts === at.ts));
  // A list written by hand: only what reads as a link counts.
  turn("slack-b", "slack-b", "Another", "Done.");
  c.slackLooked("slack-b");
  assert.deepEqual(c.slackLinks("slack-b"), { threads: [], looked: true });
  assert.equal(c.history().conversations.find((x) => x.id === "slack-b")!.slack, undefined);
  // Taken off the list (archived): its links go with it, and nothing links to it afterwards.
  c.removeConversation("slack-a");
  assert.deepEqual(c.slackLinks("slack-a"), { threads: [], looked: false });
  assert.equal(c.linkSlack("slack-a", at), undefined);
  assert.ok(!readFileSync(c.CONVERSATIONS_PATH, "utf8").includes("C01HARB0UR"), "nothing of it is left in the file");
});
