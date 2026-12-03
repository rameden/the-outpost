// The triggers file: one that can't be read is no triggers, and is never silently written over.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync, writeFileSync } from "node:fs";
import { enterSandbox } from "../../../tests/helpers/sandbox.ts";

enterSandbox("triggers");
const { loadTriggers, saveTriggers, TRIGGERS_PATH } = await import("./triggers.service.ts");
const damaged = () => readdirSync("camp").filter((f) => f.startsWith("triggers.json.damaged-"));

test("a triggers file that can't be read is no triggers, with the file as it was kept beside it", () => {
  assert.deepEqual(loadTriggers(), [], "none yet");
  const trigger = { name: "issues", kind: "github-issue", repo: "acme/shop", label: "outpost", task: "Fix it", enabled: true, created: "2026-11-29T00:00:00.000Z", seen: ["41", "42"] };
  saveTriggers([trigger as any]);
  assert.equal(loadTriggers()[0].name, "issues");

  // Cut short, as a crash or a slip of the hand in an editor leaves it.
  const whole = readFileSync(TRIGGERS_PATH, "utf8");
  writeFileSync(TRIGGERS_PATH, whole.slice(0, whole.length - 30));
  assert.deepEqual(loadTriggers(), []);
  assert.deepEqual(loadTriggers(), []);
  assert.equal(damaged().length, 1, "kept once, not on every read");
  assert.equal(readFileSync(`camp/${damaged()[0]}`, "utf8"), whole.slice(0, whole.length - 30), "what was seen so far can still be got back");

  // Something that parses but isn't a list of triggers is none, too.
  writeFileSync(TRIGGERS_PATH, '{"name":"issues"}');
  assert.deepEqual(loadTriggers(), []);
});

// ---------- A Linear trigger keeps a cursor ----------
// Linear, as a stand-in: the issues the trigger's filter matches now, each with when it was made
// and last changed. It answers the way linear.service.ts's changedIssues does: everything that
// changed from `since` on, or (cut) only the newest few with word that there's more.
const { pollTrigger, setTriggerEnabled, watching } = await import("./triggers.service.ts");
const { linearFilter } = await import("../outposts/settings.service.ts");
const { sha256 } = await import("../../utils/hash.ts");
type Issue = { id: string; created: string; updated: string };
const day = (d: number) => `2026-12-${String(d).padStart(2, "0")}T09:00:00.000Z`;
const OLD = "2026-03-01T09:00:00.000Z"; // made long before any trigger here
let board: Issue[] = [];
let cut = 0;
const asked: (string | undefined)[] = [];
const sources = {
  githubIssues: async () => [], githubPulls: async () => [], jiraTickets: async () => [], jiraText: async () => "", linearText: async () => "",
  linearIssues: async (_filter: unknown, since?: string) => {
    asked.push(since);
    const hits = board.filter((i) => !since || i.updated >= since).sort((a, b) => b.updated.localeCompare(a.updated));
    return { more: !!cut && hits.length > cut, items: (cut ? hits.slice(0, cut) : hits).map((i) => ({ id: i.id, title: i.id, url: `https://linear.app/acme/issue/${i.id}`, body: "", linear: i.id, updated: i.updated, created: i.created })) };
  },
};
const make = (name: string, more: Record<string, unknown> = {}) => { board = []; cut = 0; asked.length = 0; saveTriggers([{ name, kind: "linear", task: "Fix it.", enabled: true, created: day(1), ...more } as any]); };
const kept = () => loadTriggers()[0];
const poll = async (hand?: (i: { id: string }) => Promise<unknown>) => (await pollTrigger(kept(), sources, hand)).map((i) => i.id);
const touch = (id: string, d: number) => { board = board.map((i) => (i.id === id ? { ...i, updated: day(d) } : i)); };

test("a Linear trigger's first look notes what's there and starts nothing; its cursor is the newest change", async () => {
  make("first-look");
  board = [{ id: "ENG-1", created: OLD, updated: day(1) }, { id: "ENG-2", created: day(2), updated: day(2) }];
  assert.deepEqual(await poll(), [], "the backlog isn't started");
  assert.equal(asked.at(-1), undefined, "the first look asks for everything the filter matches");
  assert.equal(kept().cursor, day(2));
  assert.deepEqual(kept().seen, ["ENG-1", "ENG-2"]);
  assert.equal(kept().since, undefined);
  assert.deepEqual(await poll(), [], "and not on the next look either");
  assert.equal(asked.at(-1), day(2), "which asks from the cursor on");

  // Nothing there at all: the cursor has nowhere to start, and whatever comes to match is new.
  make("empty-first-look");
  assert.deepEqual(await poll(), []);
  assert.equal(kept().cursor, undefined);
  board = [{ id: "ENG-3", created: OLD, updated: day(3) }];
  assert.deepEqual(await poll(), ["ENG-3"]);
});

test("an issue that comes to match later starts work once, however old it is, and a later edit doesn't start it again", async () => {
  make("late");
  board = [{ id: "ENG-1", created: OLD, updated: day(1) }];
  await poll();
  // Made months ago, assigned to you today.
  board.push({ id: "ENG-7", created: OLD, updated: day(3) });
  assert.deepEqual(await poll(), ["ENG-7"]);
  assert.equal(kept().cursor, day(3), "the cursor moves once it's handed on");
  touch("ENG-7", 4); // someone comments on it
  assert.deepEqual(await poll(), [], "started once");
  assert.equal(kept().cursor, day(4));
  touch("ENG-1", 5); // and on one that was there when the trigger was made
  assert.deepEqual(await poll(), [], "a comment doesn't make the backlog new");
  assert.equal(kept().cursor, day(5));
  assert.equal(kept().lastError, undefined);
});

test("the cursor is kept with the trigger, so a restart carries on from it", async () => {
  make("restart");
  board = [{ id: "ENG-1", created: OLD, updated: day(1) }];
  await poll();
  board.push({ id: "ENG-2", created: OLD, updated: day(2) });
  assert.deepEqual(await poll(), ["ENG-2"]);
  // A new process knows only what camp/triggers.json says.
  const fromDisk = JSON.parse(readFileSync(TRIGGERS_PATH, "utf8"))[0];
  assert.equal(fromDisk.cursor, day(2));
  assert.deepEqual(fromDisk.seen, ["ENG-1", "ENG-2"]);
  board.push({ id: "ENG-3", created: day(3), updated: day(3) });
  assert.deepEqual((await pollTrigger(fromDisk, sources)).map((i) => i.id), ["ENG-3"], "only what's new since");
  assert.equal(asked.at(-1), day(2), "asked from the cursor it was left with");
});

test("issues changed in the same instant are all started, a few at a time, and none twice", async () => {
  make("same-instant");
  board = [{ id: "ENG-1", created: OLD, updated: day(1) }];
  await poll();
  for (const n of [1, 2, 3, 4, 5]) board.push({ id: `ENG-2${n}`, created: OLD, updated: day(2) }); // a bulk edit: five at once
  assert.deepEqual(await poll(), ["ENG-21", "ENG-22", "ENG-23"], "a few at a time");
  assert.equal(kept().cursor, day(2), "the cursor waits at the instant of the ones still to start");
  assert.deepEqual(await poll(), ["ENG-24", "ENG-25"], "the rest of that instant, without the first three again");
  assert.equal(asked.at(-1), day(2), "asked from that instant, not after it");
  assert.deepEqual(await poll(), []);
});

test("an issue that couldn't be started is tried again on the next look, and the cursor waits for it", async () => {
  make("held");
  await poll();
  board = [{ id: "ENG-1", created: OLD, updated: day(2) }, { id: "ENG-2", created: OLD, updated: day(3) }];
  const handed: string[] = [];
  const failing = async (i: { id: string }) => { if (i.id === "ENG-1") throw new Error("no such project"); handed.push(i.id); };
  assert.deepEqual(await poll(failing), ["ENG-2"], "the other one still starts");
  assert.match(kept().lastError ?? "", /Couldn't start ENG-1: no such project/);
  assert.equal(kept().cursor, day(2), "not moved past the one that wasn't handed on");
  assert.deepEqual(kept().seen, ["ENG-2"]);
  assert.deepEqual(await poll(async (i) => { handed.push(i.id); }), ["ENG-1"], "tried again, and ENG-2 isn't");
  assert.deepEqual(handed, ["ENG-2", "ENG-1"]);
  assert.equal(kept().cursor, day(3));
  assert.equal(kept().lastError, undefined);
});

test("a trigger primed before it kept a cursor is primed again from the present, not started for what's there", async () => {
  // As the last version left it: primed, with its filter's fingerprint the old way, and no cursor.
  const f = linearFilter();
  const before = sha256(JSON.stringify([f.team, f.state, f.assignee, f.label].map((v) => v.trim().toLowerCase())), 16);
  make("upgraded", { primed: true, watching: before, seen: ["ENG-1"] });
  assert.notEqual(watching(kept()), before);
  board = [{ id: "ENG-1", created: OLD, updated: day(1) }, { id: "ENG-2", created: day(2), updated: day(2) }, { id: "ENG-3", created: OLD, updated: day(2) }];
  assert.deepEqual(await poll(), [], "nothing starts on the first look after the change, made since the trigger or not");
  assert.equal(kept().cursor, day(2));
  assert.deepEqual(kept().seen, ["ENG-1", "ENG-2", "ENG-3"]);
  board.push({ id: "ENG-4", created: OLD, updated: day(3) });
  assert.deepEqual(await poll(), ["ENG-4"], "and then it starts what comes to match");

  // Turned off and on again: what arrived meanwhile is noted, and the cursor moves to the present.
  setTriggerEnabled("upgraded", false);
  board.push({ id: "ENG-5", created: day(4), updated: day(4) });
  setTriggerEnabled("upgraded", true);
  assert.deepEqual(await poll(), []);
  assert.equal(kept().cursor, day(4));
});

test("more than one look can read is noted, not started; after that only issues made since start work", async () => {
  make("flood");
  board = [{ id: "ENG-1", created: OLD, updated: day(1) }];
  await poll();
  // A long time away: more changed than a look reads (here, two).
  cut = 2;
  for (const n of [2, 3, 4]) board.push({ id: `ENG-${n}`, created: OLD, updated: day(n) });
  assert.deepEqual(await poll(), [], "noted, not started");
  assert.equal(kept().cursor, day(4));
  assert.equal(kept().since, day(4), "it can't know every issue it passed over, so from here it goes by when an issue was made");
  cut = 0;
  touch("ENG-2", 5); // one it never read, changed again: it can't be told from one that has just come to match
  board.push({ id: "ENG-9", created: day(5), updated: day(5) });
  assert.deepEqual(await poll(), ["ENG-9"], "only the one made since");
  assert.ok(kept().seen?.includes("ENG-2"), "the other is noted, so it isn't weighed again");
});
