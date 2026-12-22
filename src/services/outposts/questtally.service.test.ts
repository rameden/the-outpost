// The running totals say what adding up the whole log would, whatever has happened to it, and a light
// refresh reads only the rows added since the last one.
import { test, after, mock } from "node:test";
import assert from "node:assert/strict";
import { appendFileSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { enterSandbox } from "../../../tests/helpers/sandbox.ts";

enterSandbox("questtally");
const { questTally } = await import("./questtally.service.ts");
const { state } = await import("./campstate.service.ts");
const log = await import("../../stores/questlog.store.ts");
const { currentName } = await import("../crew/crew.service.ts");
const { rl } = await import("../../tools/tools.tool.ts");
after(() => rl.close());

const DAY = 86_400_000, HOUR = 3_600_000;
let seed = 7;
const rand = (n: number) => (seed = (seed * 48271) % 2147483647) % n;
const NAMES = ["Scout", "Scribe", "Artificer", "Someone Gone", ""];
const row = (now: number, ago = rand(20 * DAY)) => ({
  time: new Date(now - ago).toISOString(), kind: (["expedition", "quest", "job", "velocity", "small"] as const)[rand(5)], character: NAMES[rand(NAMES.length)],
  task: ["t", "Naming the conversation"][rand(2)], result: "r", status: rand(4) ? "done" : "error", model: ["claude-opus-5-5", "openai:gpt-4o", "groq:some-model"][rand(3)], turns: 1, seconds: rand(4000),
  usage: { input: rand(9000), output: rand(900), cacheRead: rand(90000), cacheWrite: rand(900) }, ...(rand(5) ? {} : { costUsd: rand(100) / 7, ...(rand(2) ? { guessedUsd: rand(50) / 7 } : {}) }),
});
const lines = (rows: object[]) => rows.map((r) => JSON.stringify(r) + "\n").join("");

// The whole log added up in one pass, as the state did it before.
function recount(all: readonly any[], now: number) {
  const day = new Date(now).setHours(0, 0, 0, 0);
  let today = 0, week = 0, total = 0;
  const small = { today: 0, week: 0, total: 0, count: 0 }, jobs: { what: string; count: number; cost: number; guessed: number }[] = [];
  const guessed = { today: 0, week: 0, total: 0, byAgent: {} as Record<string, number> };
  const byAgent: Record<string, number> = {}, xp: Record<string, number> = {};
  for (const q of all) {
    const c = log.questCost(q), t = Date.parse(q.time);
    total += c;
    const g = q.guessedUsd ?? 0; // (what was a guess when it was counted, on its own line: a line that says nothing of one had none)
    guessed.total += g; if (t >= day) guessed.today += g; if (now - t < 7 * DAY) guessed.week += g;
    if (q.kind === "small") { // money, and nobody's work
      small.total += c; small.count++;
      if (t >= day) { today += c; small.today += c; }
      if (now - t < 7 * DAY) {
        week += c; small.week += c;
        const j = jobs.find((x) => x.what === q.task);
        if (j) { j.count++; j.cost += c; j.guessed += g; } else jobs.push({ what: q.task, count: 1, cost: c, guessed: g });
      }
      continue;
    }
    if (t >= day) { today += c; if (q.character) { const who = currentName(q.character); byAgent[who] = (byAgent[who] ?? 0) + c; if (g) guessed.byAgent[who] = (guessed.byAgent[who] ?? 0) + g; } }
    if (now - t < 7 * DAY) week += c;
    if (q.status === "done") { const who = currentName(q.character); xp[who] = (xp[who] ?? 0) + 10; }
  }
  return { today, week, total, small: { ...small, jobs: jobs.sort((a, b) => b.cost - a.cost) }, guessed, byAgent, xp, finishedLately: log.expeditionsFinished(all, now - 14 * DAY) };
}
function same(now: number, when: string) {
  const all = log.allQuests();
  const { finishedVersion: _, ...got } = questTally(all, now);
  assert.deepEqual(got, recount(all, now), when); // to the last digit: nothing may drift
}

test("the totals equal a recount after any run of appends, trims, outside changes and clock moves", () => {
  let now = new Date(2026, 5, 15, 12).getTime();
  const path = log.QUEST_LOG_PATH;
  writeFileSync(path, lines(Array.from({ length: 60 }, () => row(now))));
  same(now, "the first count");
  for (let i = 0; i < 200; i++) {
    const what = rand(8);
    const kept = () => readFileSync(path, "utf8").split("\n").filter(Boolean);
    if (what <= 2) log.logQuest("expedition", NAMES[rand(4)], "t", new Date(now - rand(HOUR)), { text: "r", status: "done", model: "claude-opus-5-5", turns: 1, usage: row(now).usage } as any);
    else if (what === 3) appendFileSync(path, lines([row(now), row(now, rand(HOUR))]));               // another process adds
    else if (what === 4) writeFileSync(path, kept().slice(rand(5)).join("\n") + "\n");                    // trimmed from the front
    else if (what === 5) { const k = kept(); k.splice(rand(k.length), 1, JSON.stringify(row(now))); writeFileSync(path, k.join("\n") + "\n"); } // one row changed in the middle
    else if (what === 6) now += rand(3 * DAY);                                                           // days pass
    else now -= rand(2 * DAY);                                                                           // the clock is set back
    same(now, `step ${i}, kind ${what}`);
  }
  rmSync(path);
  same(now, "the log is gone");
});

test("a row leaves each window at the moment a recount would drop it", () => {
  const now = new Date(2026, 5, 15, 12).getTime();
  const done = { ...row(now, 0), kind: "expedition", status: "done", seconds: 0, character: "Scout" };
  writeFileSync(log.QUEST_LOG_PATH, lines([done]));
  const midnight = new Date(2026, 5, 16).getTime();
  for (const at of [now, midnight - 1, midnight, now + 7 * DAY - 1, now + 7 * DAY, now + 14 * DAY, now + 14 * DAY + 1]) same(at, new Date(at).toISOString());
});

test("a line another process adds while this one is adding its own isn't missed", () => {
  const now = Date.now();
  writeFileSync(log.QUEST_LOG_PATH, lines([row(now)]));
  same(now, "before");
  // It lands between the look at the file and this process's own line: the redaction of the entry comes before, its JSON after.
  const real = JSON.stringify, theirs = lines([row(now, HOUR)]);
  const m = mock.method(JSON, "stringify", (...a: any[]) => { m.mock.restore(); appendFileSync(log.QUEST_LOG_PATH, theirs); return (real as any)(...a); });
  log.logQuest("quest", "Scout", "t", new Date(now), { text: "r", status: "done", model: "claude-opus-5-5", turns: 1, usage: row(now).usage } as any);
  assert.equal(log.allQuests().length, 3);
  same(now, "after");
});

// How many quest-log rows are gone over while something runs.
async function rowsRead(run: () => Promise<unknown>): Promise<number> {
  const own = Array.prototype[Symbol.iterator];
  let n = 0;
  Array.prototype[Symbol.iterator] = function (this: any[]) { if (this[0]?.usage && this[0]?.kind) n += this.length; return own.call(this); } as any;
  try { await run(); } finally { Array.prototype[Symbol.iterator] = own; }
  return n;
}

test("a light refresh reads only the rows added since the last, and is sent finishedLately only when it changed", async () => {
  const now = Date.now();
  writeFileSync(log.QUEST_LOG_PATH, lines(Array.from({ length: 2000 }, () => row(now))));
  const light = (seen?: string) => state(false, undefined, true, null, seen);
  const add = (kind: "expedition" | "quest") => log.logQuest(kind, "Scout", "t", new Date(), { text: "r", status: "done", model: "claude-opus-5-5", turns: 1, usage: row(now).usage } as any);
  const first = await light();
  assert.ok(first.finishedLately.length > 50);
  assert.equal(await rowsRead(() => light(first.finishedVersion)), 0);
  const again = await light(first.finishedVersion);
  assert.equal(again.finishedLately, undefined, "the page has it");
  assert.equal(again.finishedVersion, first.finishedVersion);
  assert.ok(JSON.stringify(again).length < JSON.stringify(first).length - JSON.stringify(first.finishedLately).length);

  add("quest");
  const all = log.allQuests();
  assert.equal(await rowsRead(async () => questTally(all)), 1);
  assert.equal((await light(first.finishedVersion)).finishedLately, undefined, "a quest is no expedition");
  add("expedition");
  const more = await light(first.finishedVersion);
  assert.equal(more.finishedLately.length, first.finishedLately.length + 1);
  assert.notEqual(more.finishedVersion, first.finishedVersion);

  assert.deepEqual((await light()).finishedLately, more.finishedLately, "an older page says nothing of a stamp, and gets it every time");
  assert.deepEqual((await state(true, undefined, true, null, more.finishedVersion)).finishedLately, more.finishedLately, "a full load has everything");
});

test("a log that can't be read leaves the page the list it has, and it's sent again once it can", async () => {
  const had = await state(false, undefined, true, null);
  const aside = readFileSync(log.QUEST_LOG_PATH);
  rmSync(log.QUEST_LOG_PATH);
  mkdirSync(log.QUEST_LOG_PATH); // (a folder in its place can't be read, whoever runs this)
  const quiet = mock.method(console, "error", () => {});
  const none = await state(false, undefined, true, null, had.finishedVersion);
  assert.deepEqual([none.finishedLately, none.finishedVersion], [undefined, "unread"]);
  assert.deepEqual((await state(false, undefined, true, null)).finishedLately, [], "a page with nothing yet gets an empty one");
  quiet.mock.restore();
  rmSync(log.QUEST_LOG_PATH, { recursive: true });
  writeFileSync(log.QUEST_LOG_PATH, aside);
  assert.deepEqual((await state(false, undefined, true, null, "unread")).finishedLately, had.finishedLately);
});
