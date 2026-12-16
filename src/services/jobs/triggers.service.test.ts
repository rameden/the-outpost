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
// Linear, as a stand-in: the issues the trigger's filter matches now, each with Linear's own id,
// what it's called, and when it was made and last changed. It answers the way linear.service.ts's
// changedIssues does: everything that changed from `since` on, or (cut) only the newest few with
// word that there's more.
const { pollTrigger, setTriggerEnabled, watching } = await import("./triggers.service.ts");
const { linearFilter } = await import("../outposts/settings.service.ts");
const { sha256 } = await import("../../utils/hash.ts");
type Issue = { uid: string; id: string; created: string; updated: string };
const day = (d: number) => `2026-12-${String(d).padStart(2, "0")}T09:00:00.000Z`;
const OLD = "2026-03-01T09:00:00.000Z"; // made long before any trigger here
const issue = (id: string, created: string, updated: string): Issue => ({ uid: `uid-${id}`, id, created, updated });
let board: Issue[] = [];
let cut = 0;
let duringRead: (() => void) | null = null; // something that happens in Linear while a look is reading it
const asked: (string | undefined)[] = [];
const sources = {
  githubIssues: async () => [], githubPulls: async () => [], jiraTickets: async () => [], jiraText: async () => "", linearText: async () => "",
  linearIssues: async (_filter: unknown, since?: string) => {
    asked.push(since);
    const hits = board.filter((i) => !since || i.updated >= since).sort((a, b) => b.updated.localeCompare(a.updated));
    duringRead?.(); duringRead = null;
    return { more: !!cut && hits.length > cut, items: (cut ? hits.slice(0, cut) : hits).map((i) => ({ id: i.id, uid: i.uid, title: i.id, url: `https://linear.app/acme/issue/${i.id}`, body: "", linear: i.id, updated: i.updated, created: i.created })) };
  },
};
const make = (name: string, more: Record<string, unknown> = {}) => { board = []; cut = 0; asked.length = 0; saveTriggers([{ name, kind: "linear", task: "Fix it.", enabled: true, created: day(1), ...more } as any]); };
const kept = () => loadTriggers()[0];
const had = () => Object.keys(kept().had ?? {}).map((uid) => uid.replace("uid-", ""));
const poll = async (hand?: (i: { id: string }) => Promise<unknown>) => (await pollTrigger(kept(), sources, hand)).map((i) => i.id);
const touch = (id: string, d: number) => { board = board.map((i) => (i.id === id ? { ...i, updated: day(d) } : i)); };
// A backlog as big as the trigger remembers: B-0 made first, B-1999 last, a minute apart.
const madeAt = (n: number) => new Date(Date.UTC(2026, 0, 1) + n * 60_000).toISOString();
const backlog = (n = 2000) => Array.from({ length: n }, (_, k) => issue(`B-${k}`, madeAt(k), day(1)));

test("a Linear trigger's first look notes what's there and starts nothing; its cursor is the newest change", async () => {
  make("first-look");
  board = [issue("ENG-1", OLD, day(1)), issue("ENG-2", day(2), day(2))];
  assert.deepEqual(await poll(), [], "the backlog isn't started");
  assert.equal(asked[0], undefined, "the first look asks for everything the filter matches");
  assert.equal(kept().cursor, day(2));
  assert.deepEqual(had().sort(), ["ENG-1", "ENG-2"]);
  assert.equal(kept().floor, undefined);
  assert.deepEqual(await poll(), [], "and not on the next look either");
  assert.equal(asked.at(-1), day(2), "which asks from the cursor on");

  // Nothing there at all: the cursor has nowhere to start, and whatever comes to match is new.
  make("empty-first-look");
  assert.deepEqual(await poll(), []);
  assert.equal(kept().cursor, undefined);
  board = [issue("ENG-3", OLD, day(3))];
  assert.deepEqual(await poll(), ["ENG-3"]);
});

test("an issue edited while the first look was reading is noted too, not started on the next", async () => {
  make("edited-meanwhile");
  board = [issue("ENG-1", OLD, day(1)), issue("ENG-2", OLD, day(2))];
  // ENG-3 was there all along, on a page not yet read; a comment moves it to the front, behind the reader.
  duringRead = () => { board.push(issue("ENG-3", OLD, day(3))); };
  assert.deepEqual(await poll(), []);
  assert.deepEqual(had().sort(), ["ENG-1", "ENG-2", "ENG-3"], "found by looking again from the newest change read");
  assert.equal(kept().cursor, day(3));
  assert.deepEqual(await poll(), [], "so it doesn't start as if it had just come to match");
});

test("an issue that comes to match later starts work once, however old it is, and a later edit doesn't start it again", async () => {
  make("late");
  board = [issue("ENG-1", OLD, day(1))];
  await poll();
  // Made months ago, assigned to you today.
  board.push(issue("ENG-7", OLD, day(3)));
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

test("an issue moved to another team keeps Linear's id, so its new identifier doesn't start it again", async () => {
  make("moved");
  await poll();
  board = [issue("ENG-4", OLD, day(2))];
  assert.deepEqual(await poll(), ["ENG-4"]);
  board = [{ ...board[0], id: "OPS-9", updated: day(3) }]; // the same issue, in another team now
  assert.deepEqual(await poll(), [], "the same issue under a new name");
  assert.deepEqual(Object.keys(kept().had ?? {}), ["uid-ENG-4"], "remembered by the id that stays");
});

test("the cursor is kept with the trigger, so a restart carries on from it", async () => {
  make("restart");
  board = [issue("ENG-1", OLD, day(1))];
  await poll();
  board.push(issue("ENG-2", OLD, day(2)));
  assert.deepEqual(await poll(), ["ENG-2"]);
  // A new process knows only what camp/triggers.json says.
  const fromDisk = JSON.parse(readFileSync(TRIGGERS_PATH, "utf8"))[0];
  assert.equal(fromDisk.cursor, day(2));
  assert.deepEqual(Object.keys(fromDisk.had).sort(), ["uid-ENG-1", "uid-ENG-2"]);
  board.push(issue("ENG-3", day(3), day(3)));
  assert.deepEqual((await pollTrigger(fromDisk, sources)).map((i) => i.id), ["ENG-3"], "only what's new since");
  assert.equal(asked.at(-1), day(2), "asked from the cursor it was left with");
});

test("issues changed in the same instant are all started, a few at a time, and none twice", async () => {
  make("same-instant");
  board = [issue("ENG-1", OLD, day(1))];
  await poll();
  for (const n of [1, 2, 3, 4, 5]) board.push(issue(`ENG-2${n}`, OLD, day(2))); // a bulk edit: five at once
  assert.deepEqual(await poll(), ["ENG-21", "ENG-22", "ENG-23"], "a few at a time");
  assert.equal(kept().cursor, day(2), "the cursor waits at the instant of the ones still to start");
  assert.deepEqual(await poll(), ["ENG-24", "ENG-25"], "the rest of that instant, without the first three again");
  assert.equal(asked.at(-1), day(2), "asked from that instant, not after it");
  assert.deepEqual(await poll(), []);
});

test("an issue that can't be started is tried on three looks, then given up on and left alone", async () => {
  make("held");
  await poll();
  board = [issue("ENG-1", OLD, day(2)), issue("ENG-2", OLD, day(3))];
  const tried: string[] = [], looks: { started: string[]; error?: string; cursor?: string; had: string[] }[] = [];
  const failing = async (i: { id: string }) => { tried.push(i.id); if (i.id === "ENG-1") throw new Error("no such project"); };
  for (let n = 0; n < 5; n++) looks.push({ started: await poll(failing), error: kept().lastError, cursor: kept().cursor, had: had() });
  assert.deepEqual(tried, ["ENG-1", "ENG-2", "ENG-1", "ENG-1"], "three tries in all, and none after");
  assert.deepEqual(looks.map((l) => l.started), [["ENG-2"], [], [], [], []], "the other one starts on the first look, once");
  assert.match(looks[0].error ?? "", /Couldn't start ENG-1 \(try 1 of 3\): no such project/);
  assert.equal(looks[0].cursor, day(2), "not moved past the one that wasn't handed on");
  assert.deepEqual(looks[0].had, ["ENG-2"]);
  assert.match(looks[1].error ?? "", /try 2 of 3/);
  assert.match(looks[2].error ?? "", /Gave up on ENG-1 after 3 tries: no such project/);
  assert.equal(looks[2].cursor, day(3), "the cursor is let go");
  assert.equal(looks[4].error, undefined);
  assert.equal(kept().tries, undefined);

  // One that fails once and then starts is simply started.
  board.push(issue("ENG-3", OLD, day(4)));
  let first = true;
  assert.deepEqual(await poll(async () => { if (first) { first = false; throw new Error("busy"); } }), []);
  assert.deepEqual(await poll(async () => {}), ["ENG-3"]);
});

test("issues that can't be started don't take the places of ones that can", async () => {
  make("places");
  await poll();
  board = [issue("ENG-1", OLD, day(2)), issue("ENG-2", OLD, day(2)), issue("ENG-3", OLD, day(2)), issue("ENG-4", OLD, day(3))];
  const failing = async (i: { id: string }) => { if (i.id !== "ENG-4" && i.id !== "ENG-5") throw new Error("no"); };
  assert.deepEqual(await poll(failing), ["ENG-4"], "three older ones failed, and the fourth still started on the same look");
  board.push(issue("ENG-5", OLD, day(4)));
  const order: string[] = [];
  assert.deepEqual(await poll(async (i) => { order.push(i.id); await failing(i); }), ["ENG-5"]);
  assert.equal(order[0], "ENG-5", "one not tried yet goes before the ones that failed");
});

test("a trigger primed before it kept a cursor is primed again from the present, not started for what's there", async () => {
  // As the last version left it: primed, with its filter's fingerprint the old way, issues by identifier, and no cursor.
  const f = linearFilter();
  const before = sha256(JSON.stringify([f.team, f.state, f.assignee, f.label].map((v) => v.trim().toLowerCase())), 16);
  make("upgraded", { primed: true, watching: before, seen: ["ENG-1", "ENG-0"] });
  assert.notEqual(watching(kept()), before);
  board = [issue("ENG-1", OLD, day(1)), issue("ENG-2", day(2), day(2)), issue("ENG-3", OLD, day(2))];
  assert.deepEqual(await poll(), [], "nothing starts on the first look after the change, made since the trigger or not");
  assert.equal(kept().cursor, day(2));
  assert.deepEqual(had().sort(), ["ENG-1", "ENG-2", "ENG-3"]);
  board.push(issue("ENG-4", OLD, day(3)), issue("ENG-0", OLD, day(3)));
  assert.deepEqual(await poll(), ["ENG-4"], "then it starts what comes to match; ENG-0, started by the last version, isn't started again");

  // Turned off and on again: what arrived meanwhile is noted, and the cursor moves to the present.
  setTriggerEnabled("upgraded", false);
  board.push(issue("ENG-5", day(4), day(4)));
  setTriggerEnabled("upgraded", true);
  assert.deepEqual(await poll(), []);
  assert.equal(kept().cursor, day(4));
});

test("with as many issues remembered as it keeps, every new one still starts", async () => {
  make("full");
  board = backlog();
  assert.deepEqual(await poll(), []);
  for (const n of [1, 2, 3, 4, 5]) board.push(issue(`NEW-${n}`, day(2), day(2)));
  assert.deepEqual(await poll(), ["NEW-1", "NEW-2", "NEW-3"]);
  const between = kept();
  assert.deepEqual(await poll(), ["NEW-4", "NEW-5"], "the ones that waited start too");
  assert.deepEqual(await poll(), []);
  assert.equal(between.floor, undefined, "nothing was dropped while some still waited to start");
  assert.equal(Object.keys(between.had ?? {}).length, 2003);
  assert.equal(had().length, 2000, "then it's back to its size");
  assert.equal(kept().floor, madeAt(4), "the five made earliest were dropped, and the floor is when the last of them was made");
  for (const n of [1, 2, 3, 4, 5]) assert.ok(had().includes(`NEW-${n}`));
});

test("once it's full, an old issue still starts when it comes to match, unless it's older than everything remembered", async () => {
  make("full-late");
  board = backlog();
  await poll();
  board.push(issue("NEW-1", day(2), day(2)));
  assert.deepEqual(await poll(), ["NEW-1"]);
  const afterFirst = kept().floor;
  // Made in January, between B-10 and B-11; given the label today.
  board.push(issue("LATE-1", new Date(Date.parse(madeAt(10)) + 30_000).toISOString(), day(3)));
  assert.deepEqual(await poll(), ["LATE-1"], "late entry still works");
  assert.equal(afterFirst, madeAt(0), "B-0 was dropped to make room for the first");
  assert.equal(kept().floor, madeAt(1), "and the floor rose only as far as the next one dropped");
  // Made before anything it remembers: it can't say whether it had this one.
  board.push(issue("ANCIENT-1", "2025-06-01T00:00:00.000Z", day(4)));
  assert.deepEqual(await poll(), []);
  const floor = kept().floor;
  touch("B-7", 5);
  assert.deepEqual(await poll(), []);
  assert.deepEqual(await poll(), []);
  assert.equal(kept().floor, floor, "a look that drops nothing leaves the floor where it was");
});

test("turning a full trigger off and on doesn't let an issue it dropped start again", async () => {
  make("full-off-on");
  board = backlog();
  await poll();
  board = board.filter((i) => i.id !== "B-0"); // closed: it no longer matches
  board.push(issue("NEW-1", day(2), day(2)));
  assert.deepEqual(await poll(), ["NEW-1"]); // and B-0, made earliest, is the one dropped to make room
  assert.ok(!had().includes("B-0"));
  setTriggerEnabled("full-off-on", false);
  setTriggerEnabled("full-off-on", true);
  assert.deepEqual(await poll(), [], "primed again");
  const floor = kept().floor;
  board.push(issue("B-0", madeAt(0), day(5))); // reopened, and edited
  assert.deepEqual(await poll(), [], "an issue it once had doesn't start");
  assert.equal(floor, madeAt(0), "the floor is kept through turning it off and on");
});

test("more than one look can read is noted, not started; after that only issues made since start work", async () => {
  // (Times in the past here: the floor it sets is this machine's own "now".)
  const nov = (d: number) => `2026-11-${String(d).padStart(2, "0")}T09:00:00.000Z`;
  make("flood");
  board = [issue("ENG-1", OLD, nov(1))];
  await poll();
  // A long time away: more changed than a look reads (here, two).
  cut = 2;
  for (const n of [2, 3, 4]) board.push(issue(`ENG-${n}`, OLD, nov(n)));
  const began = Date.now();
  assert.deepEqual(await poll(), [], "noted, not started");
  assert.equal(kept().cursor, nov(4));
  assert.deepEqual(had().sort(), ["ENG-1", "ENG-3", "ENG-4"], "what it read");
  assert.ok(Date.parse(kept().floor!) >= began, "what it couldn't read it can't vouch for: nothing made before now starts");
  cut = 0;
  // ENG-2, which it never read, changes again: it can't be told from one that has just come to match.
  board = board.map((i) => (i.id === "ENG-2" ? { ...i, updated: nov(5) } : i));
  const soon = new Date(Date.now() + 60_000).toISOString();
  board.push(issue("ENG-9", soon, soon));
  assert.deepEqual(await poll(), ["ENG-9"], "only the one made since");
  assert.deepEqual(await poll(), []);
});

// ---------- When a trigger is looked at again ----------
// The poll comes round every minute (decision 42). GitHub's triggers look each time; Jira's and
// Linear's every five minutes, as before. A trigger whose source couldn't be read waits twice as
// long each time it fails, up to half an hour, so a GitHub that's down isn't asked every minute.
const { pollDue, POLL_MS, SLOW_POLL_MS, MAX_BACKOFF_MS } = await import("./triggers.service.ts");

test("GitHub triggers are due every minute; Jira and Linear every five", () => {
  const at = Date.parse("2026-12-16T12:00:00.000Z");
  const ago = (ms: number) => new Date(at - ms).toISOString();
  const github = (lastPoll?: string) => ({ name: "gh", kind: "github-pr", lastPoll }) as any;
  const jira = (lastPoll?: string) => ({ name: "j", kind: "jira", lastPoll }) as any;
  assert.equal(POLL_MS, 60_000);
  assert.equal(SLOW_POLL_MS, 5 * 60_000);
  assert.equal(pollDue(github(), at), true, "never looked: due");
  assert.equal(pollDue(github(ago(POLL_MS)), at), true);
  assert.equal(pollDue(github(ago(50_000)), at), true, "a tick that comes round a little early still looks");
  assert.equal(pollDue(github(ago(20_000)), at), false, "just looked (a Check now a moment ago)");
  assert.equal(pollDue(jira(), at), true);
  assert.equal(pollDue(jira(ago(POLL_MS)), at), false);
  assert.equal(pollDue(jira(ago(4 * 60_000)), at), false);
  assert.equal(pollDue(jira(ago(SLOW_POLL_MS - 5_000)), at), true);
  assert.equal(pollDue({ name: "l", kind: "linear", lastPoll: ago(2 * 60_000) } as any, at), false);
});

test("a trigger whose source fails backs off, up to half an hour, and a good read puts it back to every minute", async () => {
  saveTriggers([{ name: "down", kind: "github-issue", link: "gone", label: "outpost", task: "Fix it.", enabled: true, created: day(1) } as any]);
  const waits: number[] = [];
  for (let n = 0; n < 7; n++) {
    await pollTrigger(kept(), sources);
    const t = kept(), last = Date.parse(t.lastPoll!);
    assert.match(t.lastError ?? "", /isn't linked/);
    // The shortest wait after which it's due again.
    let wait = 0;
    while (!pollDue(t, last + wait)) wait += 10_000;
    waits.push(wait);
  }
  assert.deepEqual(waits.map((w) => Math.round(w / 60_000)), [2, 4, 8, 16, 30, 30, 30]);
  assert.equal(MAX_BACKOFF_MS, 30 * 60_000);

  // Read again (a Jira trigger reads fine here): back to its own spacing.
  saveTriggers([{ ...kept(), kind: "jira", link: undefined }]);
  await pollTrigger(kept(), sources);
  assert.equal(kept().lastError, undefined);
  assert.equal(pollDue(kept(), Date.parse(kept().lastPoll!) + SLOW_POLL_MS), true);
});
