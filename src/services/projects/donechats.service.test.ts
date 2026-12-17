// Done conversations: marked by you or by their ticket closing, taken off again by a reply, and
// never put back by the ticket once you've taken the mark off yourself.
import { after, test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { enterSandbox } from "../../../tests/helpers/sandbox.ts";

enterSandbox("donechats");

const { recordTurn } = await import("../../stores/threads.store.ts");
const c = await import("./conversations.service.ts");
const { markClosedTickets, forgetAskedForTests, ASK_PER_ROUND } = await import("./donechats.service.ts");
const { rl } = await import("../run/terminal.service.ts");
after(() => rl.close()); // the terminal's prompt, which this file's imports open: it holds the process otherwise

const turn = (thread: string, expedition: string, more: object = {}) =>
  recordTurn({ thread, expedition, agent: "quartermaster", direct: false, task: `Work on ${thread}`, reply: "Done.", status: "done", ...more });
const conv = (id: string) => c.history().conversations.find((x) => x.id === id);
const pause = () => new Promise((r) => setTimeout(r, 5));
beforeEach(() => forgetAskedForTests());

test("marking done by hand, and a reply taking the mark off", async () => {
  turn("hand", "hand");
  assert.equal(conv("hand")!.done, undefined);
  await pause();
  assert.ok(c.markDone("hand", true));
  assert.equal(conv("hand")!.done?.by, "you");
  assert.ok(!c.markDone("no-such-thread", true), "only a conversation that exists");

  await pause();
  turn("hand", "hand2"); // you replied: a run after the mark
  assert.equal(conv("hand")!.done, undefined, "the reply takes it off");
  assert.ok(!c.markDoneByTicket("hand"), "and its ticket can't put it back: it was marked once");

  await pause();
  assert.ok(c.markDone("hand", true));
  assert.ok(conv("hand")!.done);
  assert.ok(c.markDone("hand", false));
  assert.equal(conv("hand")!.done, undefined);
  assert.ok(!c.markDoneByTicket("hand"), "taken off by you: its ticket closing leaves it alone");
});

test("only conversations on a ticket, never marked either way, wait for it", async () => {
  turn("jira-one", "jira-one", { jira: "APP-1" });
  turn("plain", "plain");
  turn("unmarked", "unmarked", { linear: "ENG-2" });
  await pause();
  c.markDone("unmarked", false);
  const ids = c.awaitingTicket().map((x) => x.id);
  assert.ok(ids.includes("jira-one"));
  assert.ok(!ids.includes("plain"));
  assert.ok(!ids.includes("unmarked"));
  await pause();
  assert.ok(c.markDoneByTicket("jira-one"));
  assert.equal(conv("jira-one")!.done?.by, "ticket");
  assert.ok(!c.awaitingTicket().some((x) => x.id === "jira-one"));
});

const fakeTracker = (closed: Set<string>, asked: string[], o: { connected?: boolean; fails?: string } = {}) => ({
  id: "jira" as const, key: /^[A-Z]+-\d+$/, connected: () => o.connected ?? true,
  closed: async (key: string) => { asked.push(key); if (key === o.fails) throw new Error("no"); return closed.has(key); },
});

test("a round marks the conversations whose ticket has closed", async () => {
  const asked: string[] = [];
  const tracker = fakeTracker(new Set(["APP-1"]), asked, { fails: "APP-3" });
  const marked: string[] = [];
  const got = await markClosedTickets({
    waiting: () => [{ id: "a", jira: "APP-1" }, { id: "b", jira: "APP-1" }, { id: "c", jira: "APP-2" }, { id: "d", jira: "APP-3" }, { id: "e", ticket: "OP-9" }, { id: "f", ticket: "OP-10" }, { id: "busy", jira: "APP-1" }],
    trackerFor: (x) => (x.jira ? { tracker, key: x.jira } : null),
    outpostDone: (key) => key === "OP-9",
    mark: (t) => { marked.push(t); return true; },
    running: new Set(["busy"]),
  });
  assert.deepEqual(got.sort(), ["a", "b", "e"], "both on the closed ticket, and the Outpost ticket that's done");
  assert.deepEqual(asked.sort(), ["APP-1", "APP-2", "APP-3"], "each ticket asked once, whoever shares it");
});

test("a round asks a few tickets, the ones asked longest ago first, and none of an unlinked tracker", async () => {
  const asked: string[] = [];
  const tracker = fakeTracker(new Set(), asked);
  const many = Array.from({ length: ASK_PER_ROUND + 5 }, (_, i) => ({ id: `t${i}`, jira: `APP-${i}` }));
  const deps = { waiting: () => many, trackerFor: (x: { jira?: string }) => ({ tracker, key: x.jira! }), mark: () => true, running: new Set<string>() };
  await markClosedTickets({ ...deps, now: 1 });
  assert.equal(asked.length, ASK_PER_ROUND);
  asked.length = 0;
  await markClosedTickets({ ...deps, now: 2 });
  assert.deepEqual(asked.slice(0, 5).sort(), ["APP-15", "APP-16", "APP-17", "APP-18", "APP-19"], "the ones not asked yet come first");

  asked.length = 0;
  const off = fakeTracker(new Set(["APP-1"]), asked, { connected: false });
  assert.deepEqual(await markClosedTickets({ ...deps, trackerFor: (x) => ({ tracker: off, key: x.jira! }) }), []);
  assert.equal(asked.length, 0);
});
