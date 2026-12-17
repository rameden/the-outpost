// The journal of what a task changed (oplog.service.ts) with the saved transcript (runstore.store.ts)
// through runAgent, against a fake API: a task broken off more than once, at the points where the
// two are out of step, must not make a change twice.
import { test, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { enterSandbox } from "../helpers/sandbox.ts";
import { startFakeApi, type Reply } from "../helpers/fake-api.ts";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { REPO } from "../helpers/sandbox.ts";

enterSandbox("oplog-repeats");
// A stand-in MCP connector (tests/fixtures/http-mcp-server.mjs): delete_thing makes a change and
// says nothing of itself (no hints), list_things is marked read-only. seen.deleted: each delete it did.
const { startHttpMcp } = await import(pathToFileURL(join(REPO, "tests/fixtures/http-mcp-server.mjs")).href);
const things = await startHttpMcp({ bare: true });
writeFileSync("camp/mcp.json", JSON.stringify({ servers: { things: { url: things.url, agents: ["scribe"], allowWrite: true } } }));
let script: (body: any) => Reply | Promise<Reply> = () => ({ text: "ok" });
const api = await startFakeApi((body) => script(body));
process.env.ANTHROPIC_BASE_URL = api.url; // must be set before src/services/run/agent.service.ts loads

const { runAgent } = await import("../../src/services/run/agent.service.ts");
const { setRetryWaitsForTests } = await import("../../src/services/run/retry.service.ts");
const { withExpedition } = await import("../../src/services/run/context.service.ts");
const { markCampClosing } = await import("../../src/services/run/oplog.service.ts");
const { runsSettled } = await import("../../src/stores/runstore.store.ts");
const { rl } = await import("../../src/tools/tools.tool.ts");
const { mcpToolsFor, closeConnectors } = await import("../../src/services/integrations/mcp.service.ts");
const { setAsker } = await import("../../src/services/run/ask.service.ts");
after(async () => { markCampClosing(false); rl.close(); await closeConnectors(); await things.close(); await api.close(); });
beforeEach(() => { api.seen.length = 0; setRetryWaitsForTests([]); });

const shellTool = (run: (input: any) => Promise<string> | string) => ({ def: { name: "bash", description: "run", input_schema: { type: "object" as const, properties: { command: { type: "string" } } } }, run: async (input: any) => run(input) });
const specWith = (tools: any[]) => ({ id: "scribe" as const, name: "Scribe", emoji: "📜", role: "test", persona: "test", tools, skillDirs: [] });
const sent = (i: number) => JSON.stringify(api.seen[i]?.body.messages ?? []);

// gh pr create opens a pull request, and the outpost closes as it comes back when `closes` is set.
// "npm test" is long: the outpost closes during it. (A check isn't journaled, so it runs each time.)
function remote() {
  const opened: string[] = [];
  const state = { opened, closes: false };
  const shell = shellTool(async ({ command }) => {
    if (command === "npm test") { markCampClosing(); return "Stopped by the user."; }
    opened.push(command);
    if (state.closes) markCampClosing();
    return `opened #${opened.length}`;
  });
  return { state, shell };
}
const pr = { name: "bash", input: { command: "gh pr create --fill" } };
const long = { name: "bash", input: { command: "npm test" } };
// One run of the Scribe in a conversation, replying to the run before it. replies: what the model
// says, turn by turn; past the last of them the API fails, which is where the run breaks off.
// unattended: a run nobody is there for (a job's), as far as asking goes.
function runsIn(thread: string, shell: any) {
  let n = 0;
  const start = (replies: Reply[], orElse: Reply, o: { unattended?: boolean } = {}) => {
    let turn = 0;
    script = () => replies[turn++] ?? orElse;
    api.seen.length = 0;
    n++;
    return withExpedition({ id: `${thread}-${n}`, thread, ...(n > 1 ? { replyTo: `${thread}-${n - 1}` } : {}), ...(o.unattended ? { unattended: true } : {}) } as any,
      () => runAgent(specWith([shell].flat()) as any, n > 1 ? "carry on" : "Open the pull request", { plain: true }));
  };
  return {
    brokeOff: async (replies: Reply[], o?: { unattended?: boolean }) => {
      await assert.rejects(start(replies, { status: 400 }, o));
      await runsSettled();
      markCampClosing(false);
    },
    finished: async (replies: Reply[], o?: { unattended?: boolean }) => assert.equal((await start(replies, { text: "done" }, o)).status, "done"),
  };
}
const WARNING = /outcome was never recorded/;

test("O2: a call cut off after it took effect isn't made again, however often the pick-up breaks off before the crew's transcript has been told", async () => {
  const { state, shell } = remote();
  const { brokeOff, finished } = runsIn("t-o2", shell);

  // Run 1: opens the pull request; the outpost closes as the call comes back, so it's on record as started only.
  state.closes = true;
  await brokeOff([{ tools: [pr] }]);
  state.closes = false;
  assert.deepEqual(state.opened, ["gh pr create --fill"]);

  // Three pick-ups that break off before they ask for anything.
  for (let i = 0; i < 3; i++) {
    await brokeOff([]);
    assert.doesNotMatch(sent(0), WARNING);
  }
  // Three that ask for it again with npm test beside it. It's held back ("check first"), and the
  // outpost closes during npm test, before the turn's answers are saved: each of them, and the run
  // after, carries on from a transcript that ends on calls answered "Interrupted".
  for (let i = 0; i < 3; i++) {
    await brokeOff([{ tools: [pr, long] }]);
    assert.doesNotMatch(sent(0), WARNING, "the warning isn't in what this run was sent: the run before never saved it");
    assert.match(sent(0), /Interrupted/);
    assert.equal(state.opened.length, 1, `pick-up ${i + 1}: held back`);
  }
  // The run after them asks again too. It's told, not handed a second pull request.
  await finished([{ tools: [pr] }, { text: "It's open already." }]);
  assert.doesNotMatch(sent(0), WARNING);
  assert.match(JSON.stringify(api.seen[1]?.body.messages.at(-1)), WARNING, "told again");
  assert.equal(state.opened.length, 1, "the pull request was opened once");
});

test("O2: once the crew's transcript has been told, asking again runs the call, once; a retry cut off in its turn is held back the same way", async () => {
  const { state, shell } = remote();
  const { brokeOff, finished } = runsIn("t-o2-told", shell);
  state.closes = true;
  await brokeOff([{ tools: [pr] }]);
  state.closes = false;

  // The pick-up is told, and that answer is saved; then it breaks off, and so do the two runs after it.
  await brokeOff([{ tools: [pr] }]);
  assert.match(JSON.stringify(api.seen[1]?.body.messages.at(-1)), WARNING);
  for (let i = 0; i < 2; i++) {
    await brokeOff([]);
    assert.match(sent(0), WARNING, "restored with the answer in it");
  }
  assert.equal(state.opened.length, 1);

  // The next run has "check first" in front of it and asks again all the same: that's its call to
  // make, and it runs. The outpost closes as it comes back.
  state.closes = true;
  await brokeOff([{ tools: [pr] }]);
  state.closes = false;
  assert.match(sent(0), WARNING);
  assert.equal(state.opened.length, 2, "asked for again by a crew that was told: run");

  // That one has no outcome on record either. Two pick-ups lose the answer, and a third finishes: none opens a third.
  for (let i = 0; i < 2; i++) {
    await brokeOff([{ tools: [pr, long] }]);
    assert.equal(state.opened.length, 2, `pick-up ${i + 1}: held back`);
  }
  await finished([{ tools: [pr] }, { text: "It's open." }]);
  assert.match(JSON.stringify(api.seen[1]?.body.messages.at(-1)), WARNING, "told about the retry");
  assert.equal(state.opened.length, 2);
});

// The connector's tools as the Scribe is given them (mcp.service.ts). The outpost closes as
// delete_thing comes back when `closes` is set (the change made, its outcome never recorded), and
// during list_things when `closesOnList` is (cutting off the turn it's in, before its answers are saved).
async function connector() {
  const state = { closes: false, closesOnList: false, asked: 0, listed: 0 };
  setAsker(async () => { state.asked++; return "y"; });
  const tools = await mcpToolsFor("scribe");
  const del = tools.find((t: any) => t.def.name === "mcp__things__delete_thing")!;
  const list = tools.find((t: any) => t.def.name === "mcp__things__list_things")!;
  return {
    state,
    tools: [
      { ...del, run: async (input: any, ctx: any) => { const out = await del.run!(input, ctx); if (state.closes) markCampClosing(); return out; } },
      { ...list, run: async (input: any, ctx: any) => { state.listed++; if (state.closesOnList) markCampClosing(); return list.run!(input, ctx); } },
    ],
  };
}
const del = (name: string) => ({ name: "mcp__things__delete_thing", input: { name } });
const list = { name: "mcp__things__list_things", input: {} };

test("O5: an MCP call that makes changes, cut off after it took effect, isn't made again when the task is picked up; asked for again knowingly, it asks and runs", async () => {
  const { state, tools } = await connector();
  const { brokeOff, finished } = runsIn("t-o5", tools);
  things.seen.deleted.length = 0;

  state.closes = true;
  await brokeOff([{ tools: [del("alpha")] }]);
  state.closes = false;
  assert.deepEqual(things.seen.deleted, ["alpha"]);
  assert.equal(state.asked, 1);

  // Picked up three times: the first asks for it again and breaks off once that answer is saved,
  // the two after ask for nothing. Held back, with no approval card.
  await brokeOff([{ tools: [del("alpha")] }]);
  assert.match(JSON.stringify(api.seen[1]?.body.messages.at(-1)), WARNING, "told it may already have taken effect");
  for (let i = 0; i < 2; i++) await brokeOff([]);
  assert.deepEqual(things.seen.deleted, ["alpha"], "not made again");
  assert.equal(state.asked, 1, "no card for a call that was held back");

  // The crew was told, looked, and asks again: that's its call. It asks for approval as always, and runs.
  await finished([{ tools: [del("alpha")] }, { text: "Deleted." }]);
  assert.match(sent(0), WARNING);
  assert.deepEqual(things.seen.deleted, ["alpha", "alpha"]);
  assert.equal(state.asked, 2);
});

test("O5: unattended, a picked-up MCP change is held back and a knowing retry is refused; the refusal isn't taken for a call that ran, and a read runs afresh", async () => {
  const { state, tools } = await connector();
  const { brokeOff, finished } = runsIn("t-o5-unattended", tools);
  things.seen.deleted.length = 0;
  // Run 1 is attended (approved); the outpost closes as the call comes back.
  state.closes = true;
  await brokeOff([{ tools: [del("beta")] }]);
  state.closes = false;

  // Run 2, nobody there: held back and told, before anything is asked (so not "nobody is here to approve it").
  await brokeOff([{ tools: [del("beta")] }], { unattended: true });
  const told = JSON.stringify(api.seen[1]?.body.messages.at(-1));
  assert.match(told, WARNING);
  assert.doesNotMatch(told, /nobody is here/);

  // Run 3, nobody there: asks again knowingly and is refused, since nobody can approve it; the
  // outpost closes during list_things beside it, before that turn's answers are saved.
  state.closesOnList = true;
  await brokeOff([{ tools: [del("beta"), list] }], { unattended: true });
  state.closesOnList = false;
  assert.deepEqual(things.seen.deleted, ["beta"]);
  assert.equal(state.asked, 1);

  // Run 4, attended, picks that up from a transcript without the refusal and asks under the same
  // operation: the refused call never ran, so it's neither held back nor answered with the old
  // refusal. It asks, and runs. list_things, a read, runs afresh though it was cut off.
  await finished([{ tools: [del("beta"), list] }, { text: "Deleted." }]);
  const answered = JSON.stringify(api.seen[1]?.body.messages.at(-1));
  assert.doesNotMatch(answered, /never recorded|nobody is here|Recorded result reused/);
  assert.deepEqual(things.seen.deleted, ["beta", "beta"]);
  assert.equal(state.asked, 2);
  assert.equal(state.listed, 2);
});

// ---------- wiki_write (O6) ----------
// The Scribe appends a dated entry to a wiki note with npm test beside it. The outpost closes
// during npm test, so the turn's answers are never saved: the run picked up carries on from a
// transcript where the append was answered "Interrupted", and asks for it again.
const { wikiWrite, WIKI_DIR } = await import("../../src/services/memory/wiki.service.ts");
const { readFileSync } = await import("node:fs");
const note = (content: string) => ({ name: "wiki_write", input: { section: "notes", page: "release-steps", summary: "How a release goes out", content, sources: ["docs/release.md"] } });
const entries = (text: string) => readFileSync(join(WIKI_DIR, "notes", "release-steps.md"), "utf8").split(text).length - 1;

test("O6: a wiki append cut off before its answer was saved isn't appended again when the task is picked up", async () => {
  const { shell } = remote();
  const { brokeOff, finished } = runsIn("t-o6", [shell, wikiWrite(["notes"])]);
  await brokeOff([{ tools: [note("Tag, then push the tag."), long] }]);
  assert.equal(entries("Tag, then push the tag."), 1);

  await finished([{ tools: [note("Tag, then push the tag.")] }, { text: "Saved." }]);
  assert.match(sent(0), /Interrupted/, "picked up from a transcript without the append's answer");
  assert.equal(entries("Tag, then push the tag."), 1, "the entry is on the page once");
  assert.match(JSON.stringify(api.seen[1]?.body.messages.at(-1)), /Recorded result reused/, "and the crew is told so");
});

test("O6: an append the crew makes twice on purpose, or with other words after a pick-up, is added each time", async () => {
  const { shell } = remote();
  const twice = runsIn("t-o6-twice", [shell, wikiWrite(["notes"])]);
  await twice.finished([{ tools: [note("Bump the version.")] }, { tools: [note("Bump the version.")] }, { text: "Saved twice." }]);
  assert.equal(entries("Bump the version."), 2, "the same words twice in one run: two entries");

  const other = runsIn("t-o6-other", [shell, wikiWrite(["notes"])]);
  await other.brokeOff([{ tools: [note("Write the changelog."), long] }]);
  await other.finished([{ tools: [note("Write the changelog.")] }, { tools: [note("Write the changelog, then tag.")] }, { text: "Saved." }]);
  assert.equal(entries("Write the changelog.\n"), 1, "the cut-off append, once");
  assert.equal(entries("Write the changelog, then tag."), 1, "the new words, added");
});

// ---------- a failure on record (O8) ----------
// post_review fails as told (`fails`: the error it throws), and the outpost closes as it comes back
// when `closes` is set. npm test beside it closes the outpost before the turn's answers are saved.
function reviewer() {
  const state = { tries: 0, posted: 0, fails: "" as string, closes: false };
  const tool = { def: { name: "post_review", description: "post", input_schema: { type: "object" as const, properties: { body: { type: "string" } } } },
    run: async () => {
      state.tries++;
      try {
        if (state.fails) throw Object.assign(new Error(state.fails), state.fails.includes("ETIMEDOUT") ? { code: "ETIMEDOUT" } : {});
        state.posted++;
        return "Review posted.";
      } finally { if (state.closes) markCampClosing(); }
    } };
  return { state, tool };
}
const review = { name: "post_review", input: { body: "Looks good." } };

test("O8: a call that failed before the break runs again when the picked-up run asks for it, instead of being handed the old error", async () => {
  const { shell } = remote();
  const { state, tool } = reviewer();
  const { brokeOff, finished } = runsIn("t-o8", [shell, tool]);
  state.fails = "gh: error connecting to api.github.com (connect ECONNREFUSED)";
  await brokeOff([{ tools: [review, long] }]);
  assert.equal(state.tries, 1);

  state.fails = "";
  await finished([{ tools: [review] }, { text: "Posted." }]);
  assert.match(sent(0), /Interrupted/, "picked up from a transcript without the failure");
  const answered = JSON.stringify(api.seen[1]?.body.messages.at(-1));
  assert.doesNotMatch(answered, /Recorded result reused|ECONNREFUSED/, "not handed the old error");
  assert.match(answered, /Review posted/);
  assert.equal(state.tries, 2);
  assert.equal(state.posted, 1);
});

test("O8: a failure run again and cut off as it comes back is held back on the next pick-up, like any call with no outcome", async () => {
  const { shell } = remote();
  const { state, tool } = reviewer();
  const { brokeOff, finished } = runsIn("t-o8-cut", [shell, tool]);
  state.fails = "HTTP 502 from api.github.com";
  await brokeOff([{ tools: [review, long] }]);
  state.fails = "";
  state.closes = true;
  await brokeOff([{ tools: [review, long] }]);
  state.closes = false;
  assert.equal(state.posted, 1, "the retry ran");

  await finished([{ tools: [review] }, { text: "It's up already." }]);
  assert.match(JSON.stringify(api.seen[1]?.body.messages.at(-1)), WARNING, "held back: it may have taken effect");
  assert.equal(state.posted, 1);
});

test("O8: a call that timed out waiting for the other end may have taken effect: it's held back, not run again or replayed", async () => {
  const { shell } = remote();
  const { state, tool } = reviewer();
  const { brokeOff, finished } = runsIn("t-o8-timeout", [shell, tool]);
  state.fails = "request to api.github.com failed: ETIMEDOUT";
  await brokeOff([{ tools: [review, long] }]);
  state.fails = "";

  await finished([{ tools: [review] }, { text: "Checked." }]);
  const answered = JSON.stringify(api.seen[1]?.body.messages.at(-1));
  assert.match(answered, WARNING);
  assert.doesNotMatch(answered, /Recorded result reused/);
  assert.equal(state.tries, 1);
});

// ---------- browser actions after a restart (O7) ----------
// browser_type as the journal sees it: it says which tab it acts in (journalIn). A restart is a new tab.
function typist() {
  const state = { tab: "tab-1", typed: [] as string[] };
  const tool = { def: { name: "browser_type", description: "type", input_schema: { type: "object" as const, properties: { text: { type: "string" }, submit: { type: "boolean" } } } },
    journalIn: () => state.tab,
    run: async ({ text }: any) => { state.typed.push(`${state.tab}:${text}`); return `Typed it. Now at ${state.tab}.`; } };
  return { state, tool };
}
const typeIt = (submit = false) => ({ name: "browser_type", input: { text: "hello", ...(submit ? { submit } : {}) } });
const LOST = /page it acted on is gone/;

test("O7: a browser action on record is reused while its tab is the one in hand", async () => {
  const { shell } = remote();
  const { state, tool } = typist();
  const { brokeOff, finished } = runsIn("t-o7-same", [shell, tool]);
  await brokeOff([{ tools: [typeIt(true), long] }]);
  await finished([{ tools: [typeIt(true)] }, { text: "Sent." }]);
  assert.match(JSON.stringify(api.seen[1]?.body.messages.at(-1)), /Recorded result reused/);
  assert.deepEqual(state.typed, ["tab-1:hello"]);
});

test("O7: after a restart a browser action on record isn't reused or repeated: the crew is told the page was lost, and asking again runs it", async () => {
  const { shell } = remote();
  const { state, tool } = typist();
  const { brokeOff, finished } = runsIn("t-o7-lost", [shell, tool]);
  await brokeOff([{ tools: [typeIt(true), long] }]);
  state.tab = "tab-2"; // the outpost restarted: a new browser, a new tab

  await finished([{ tools: [typeIt(true)] }, { tools: [typeIt(true)] }, { text: "Typed again." }]);
  const told = JSON.stringify(api.seen[1]?.body.messages.at(-1));
  assert.match(told, LOST);
  assert.doesNotMatch(told, /Recorded result reused/);
  assert.deepEqual(state.typed, ["tab-1:hello", "tab-2:hello"], "not typed again until asked for again");
});

test("O7: the browser's click, type and key say which tab they act in; the others aren't journaled", async () => {
  const { browserFor } = await import("../../src/tools/browser.tool.ts");
  const named = browserFor("scribe").filter((t: any) => typeof t.journalIn === "function").map((t: any) => t.def.name);
  assert.deepEqual(named.sort(), ["browser_click", "browser_key", "browser_type"]);
});

// A journal that can't be written as a run begins (a full disk, here a file that can't be written to)
// fails that run like any other failure: nothing holds its transcript or the run itself, so the
// reply after it carries on from it rather than starting again from nothing.
test("a run whose journal can't be written as it begins fails, and leaves its transcript for the reply that carries it on", async () => {
  const { chmodSync, mkdirSync } = await import("node:fs");
  const { OPS_DIR } = await import("../../src/services/run/oplog.service.ts");
  const { state, shell } = remote();
  const { brokeOff, finished } = runsIn("t-full-begin", shell);
  const path = `${OPS_DIR}/t-full-begin_scribe.jsonl`;
  mkdirSync(OPS_DIR, { recursive: true });
  writeFileSync(path, "");
  chmodSync(path, 0o400);
  try { await brokeOff([{ text: "never asked" }]); } finally { chmodSync(path, 0o600); }
  assert.equal(api.seen.length, 0, "the run failed before it asked the model anything");
  await finished([{ text: "done" }]);
  assert.match(sent(0), /Open the pull request/, "the reply carried on from the run that failed");
  assert.deepEqual(state.opened, []);
});
