// Cutting a log back (archive.store.ts, trimLog): nothing is dropped until its archive is down.
// With an archive that can't be written, every log that's trimmed keeps all its lines, says so
// once and leaves it for later; with one that can, the older lines are in the archive and the
// newer ones in the log, and between them every line is accounted for.
//
// The archive is made unwritable by putting a file where its folder goes, not by its mode: that
// fails for root too, which is who CI may run as.
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { gunzipSync } from "node:zlib";
import { enterSandbox } from "../../tests/helpers/sandbox.ts";

enterSandbox("archive-first");
const { ARCHIVE_DIR, forgetTrimTroubleForTests, halfOver, newestOver, tellTrimTroubleWith, trimLog } = await import("./archive.store.ts");
const { FEED_PATH, trimFeed } = await import("./feed.store.ts");
const { ERRORS_PATH, trimErrors, recentErrors } = await import("./errlog.store.ts");
const { EVIDENCE_PATH, trimEvidence } = await import("./evidence.store.ts");
const { SIGNALS_PATH, trimSignals } = await import("./signals.store.ts");
const { HEALTH_PATH, trimHealth } = await import("./rulehealth.store.ts");
const { MEMLOG_PATH, NEAR_LOG_PATH, trimMemoryLog, trimNearLog, logKept, logNear } = await import("./memlog.store.ts");
const { RECALL_LOG, RECALL_MAX, logRecalls } = await import("./recalllog.store.ts");
const { ROUTING_LOG, ROUTING_MAX, logOutcome } = await import("../services/routing/autoroute.service.ts");
const { MISS_LOG, trimMisses } = await import("../services/memory/recall.service.ts");
const { lockOf } = await import("../utils/atomic.ts");
// The routing log's service loads the terminal's prompt, which holds stdin: let it go, or this file never ends.
const { rl } = await import("../services/run/terminal.service.ts");
after(() => rl.close());

const linesOf = (path: string) => readFileSync(path, "utf8").split("\n").filter(Boolean);
const archived = (kind: string): string[] => {
  const dir = `${ARCHIVE_DIR}/${kind}`;
  return existsSync(dir) ? readdirSync(dir).sort().flatMap((f) => gunzipSync(readFileSync(`${dir}/${f}`)).toString("utf8").split("\n").filter(Boolean)) : [];
};
const breakArchive = () => { rmSync(ARCHIVE_DIR, { recursive: true, force: true }); writeFileSync(ARCHIVE_DIR, "a file where the archive's folder goes\n"); };
const mendArchive = () => { rmSync(ARCHIVE_DIR, { recursive: true, force: true }); mkdirSync(ARCHIVE_DIR, { recursive: true }); };
const day = (i: number) => new Date(Date.UTC(2026, 0, 1) + i * 60_000).toISOString();
const kept = (i: number) => JSON.stringify({ time: day(i), where: "about", text: `Kept note ${i}`, how: "remember" });
const near = (i: number) => JSON.stringify({ time: day(i), where: "about", text: `Near ${i}`, near: { text: `Other ${i}`, score: 0.7, by: "words" } });
const recall = (i: number) => JSON.stringify({ time: day(i), where: "about", key: `key ${i}`, how: "recall" });
const outcome = (i: number) => JSON.stringify({ kind: "outcome", at: day(i), task: `t${i}`, run: `r${i}`, agent: "scout", mode: "manual", status: "done", ok: true, seconds: 1, usd: 0, switches: 0, routes: [] });
const plain = (name: string) => (i: number) => JSON.stringify({ time: day(i), n: i, of: name, pad: "a line of plain words to give it some size" });
let more = 0; // what's added is new each time, so it's a line of its own and not the last one again

// Each log that's trimmed into the archive: where it is, its archive's folder, lines to start
// with, and what asks for the trim (as the store does after a line is added, or as housekeeping does).
// carries: a log of uses, which keeps the first line it had and each thing's last use through a cut,
// as copies marked carried (carried.ts). They're beside the lines accounted for here, not among them.
type Log = { name: string; path: string; kind: string; seed: (i: number) => string; count: number; trim: () => unknown; keeps: number; carries?: true };
const LOGS: Log[] = [
  { name: "the feed", path: FEED_PATH, kind: "feed", seed: plain("feed"), count: 400, trim: () => trimFeed(1_000), keeps: 200 },
  { name: "the errors", path: ERRORS_PATH, kind: "errors", seed: plain("errors"), count: 400, trim: () => trimErrors(1_000), keeps: 200 },
  { name: "the rules' evidence", path: EVIDENCE_PATH, kind: "rule-evidence", seed: plain("evidence"), count: 400, trim: () => trimEvidence(1_000), keeps: 200 },
  { name: "the signals", path: SIGNALS_PATH, kind: "signals", seed: plain("signals"), count: 400, trim: () => trimSignals(1_000), keeps: 200 },
  { name: "the rules' health", path: HEALTH_PATH, kind: "rule-health", seed: plain("health"), count: 400, trim: () => trimHealth(1_000), keeps: 200, carries: true },
  { name: "the memory log, trimmed", path: MEMLOG_PATH, kind: "memory-log", seed: kept, count: 60, trim: () => trimMemoryLog(20), keeps: 20 },
  { name: "the memory log, as a note is kept", path: MEMLOG_PATH, kind: "memory-log", seed: kept, count: 2_300, trim: () => logKept("about", `One more note ${more++}`, "remember"), keeps: 2_000 },
  { name: "the near log, trimmed", path: NEAR_LOG_PATH, kind: "memory-near", seed: near, count: 60, trim: () => trimNearLog(20), keeps: 20 },
  { name: "the near log, as a line is added", path: NEAR_LOG_PATH, kind: "memory-near", seed: near, count: 600, trim: () => logNear("about", `One more ${more++}`, { text: "Other", score: 0.7, by: "words" }), keeps: 500 },
  { name: "the recall log, as a recall is written down", path: RECALL_LOG, kind: "recall", seed: recall, count: RECALL_MAX + 600, trim: () => logRecalls("about", [{ text: `One more line ${more++}` }], "recall"), keeps: RECALL_MAX, carries: true },
  { name: "the routing log, as an outcome is written down", path: ROUTING_LOG, kind: "routing", seed: outcome, count: ROUTING_MAX + 600, trim: () => logOutcome({ task: "one more", run: `r-more-${more++}`, agent: "scout", mode: "manual", status: "done", ok: true, seconds: 1, usd: 0, switches: 0, routes: [] }), keeps: ROUTING_MAX },
];
const seedLog = (log: Log) => { mkdirSync("camp", { recursive: true }); writeFileSync(log.path, Array.from({ length: log.count }, (_, i) => log.seed(i)).join("\n") + "\n"); };

// First, before any test here listens in its place: the error log asked to be told when it loaded.
test("a trim that couldn't be made is on file too, through the error log", () => {
  const realError = console.error;
  const said: string[] = [];
  console.error = (...a: unknown[]) => { said.push(a.join(" ")); };
  try {
    breakArchive();
    seedLog(LOGS[0]);
    assert.equal(trimFeed(1_000), false);
  } finally { console.error = realError; mendArchive(); }
  assert.equal(said.filter((l) => l.includes("wasn't cut back")).length, 1, said.join(" | "));
  assert.ok(recentErrors().some((e) => JSON.stringify(e).includes("camp/feed.jsonl wasn't cut back")), "one line in camp/errors.jsonl says which log and why");
  assert.equal(linesOf(FEED_PATH).length, 400);
});

for (const log of LOGS) {
  test(`${log.name}: nothing is dropped while the archive can't be written, and it's said once`, () => {
    forgetTrimTroubleForTests();
    const said: string[] = [];
    tellTrimTroubleWith((what, err) => { said.push(`${what}: ${(err as Error)?.message ?? err}`); });
    breakArchive();
    seedLog(log);
    const before = linesOf(log.path);
    log.trim();
    const after = linesOf(log.path);
    assert.deepEqual(after.slice(0, before.length), before, "every line it had is still there, in order");
    assert.ok(after.length - before.length <= 1, "with at most the line that was being added");
    assert.ok(statSync(ARCHIVE_DIR).isFile(), "nothing was archived");
    assert.equal(said.length, 1, `said once: ${said.join(" | ")}`);
    assert.match(said[0], new RegExp(`${log.path.replace(/[.]/g, "\\.")} wasn't cut back`));
    log.trim();
    log.trim();
    assert.equal(said.length, 1, "not said again at every line added after it");
    assert.ok(linesOf(log.path).length >= before.length, "still whole");
    assert.ok(!existsSync(lockOf(log.path)), "no lock left on the log");

    // The archive can be written again: the older lines go into it, and none is in neither place.
    mendArchive();
    forgetTrimTroubleForTests(); // (as ten minutes on)
    const whole = linesOf(log.path);
    log.trim();
    const left = linesOf(log.path), carried = left.filter((l) => JSON.parse(l).carried === true);
    const now = left.filter((l) => !carried.includes(l)), old = archived(log.kind);
    assert.ok(now.length <= log.keeps && now.length < whole.length, `cut back to ${now.length}`);
    assert.equal(carried.length > 0, !!log.carries, `${carried.length} carried`);
    assert.ok(old.length > 0, "the older lines are in the archive");
    const held = new Map<string, number>();
    for (const line of [...old, ...now]) held.set(line, (held.get(line) ?? 0) + 1);
    const missing = whole.filter((line) => { const n = held.get(line) ?? 0; held.set(line, n - 1); return n <= 0; });
    assert.deepEqual(missing, [], "archive and log together hold every line it had");
    assert.ok(old.length + now.length - whole.length <= 1, "and nothing twice: at most the one line just added is new");
    assert.equal(said.length, 1);
  });
}

test("a trim you asked for is tried now, whatever went before; one the store asks for waits", () => {
  forgetTrimTroubleForTests();
  tellTrimTroubleWith(() => { /* said in the tests above */ });
  breakArchive();
  seedLog(LOGS[0]);
  assert.equal(trimFeed(1_000), false);
  mendArchive();
  assert.equal(trimFeed(1_000), false, "not tried again at once: the feed asks every six hours, the other logs at every line");
  assert.equal(linesOf(FEED_PATH).length, 400);
  assert.equal(trimFeed(1_000, true), true, "asked for from housekeeping: tried now");
  assert.equal(linesOf(FEED_PATH).length, 200);
  assert.equal(archived("feed").length, 200);
});

test("a log another process is cutting back is left alone, not cut twice", () => {
  forgetTrimTroubleForTests();
  const said: string[] = [];
  tellTrimTroubleWith((what, err) => { said.push(`${what}: ${(err as Error)?.message ?? err}`); });
  mendArchive();
  const path = "camp/some.jsonl";
  writeFileSync(path, Array.from({ length: 100 }, (_, i) => `line ${i}`).join("\n") + "\n");
  writeFileSync(lockOf(path), `${process.ppid} someone-else\n`); // held by a process that's alive and stays put
  assert.equal(trimLog(path, "some", newestOver(10)), false);
  assert.equal(linesOf(path).length, 100);
  assert.match(said[0], /is held by pid/);
  rmSync(lockOf(path));
  forgetTrimTroubleForTests();
  // The test for "too big" is asked of the file as it is under the lock: once it's been cut, a
  // second process that also saw it too big finds nothing to do.
  assert.equal(trimLog(path, "some", halfOver(500)), true);
  assert.equal(linesOf(path).length, 50);
  assert.equal(trimLog(path, "some", halfOver(500)), false);
  assert.equal(linesOf(path).length, 50, "not halved a second time");
  assert.equal(archived("some").length, 50);
});

test("the searches that found nothing are cut back with no archive, as before", () => {
  forgetTrimTroubleForTests();
  writeFileSync(MISS_LOG, Array.from({ length: 100 }, (_, i) => plain("miss")(i)).join("\n") + "\n");
  assert.equal(trimMisses(1_000), true);
  assert.equal(linesOf(MISS_LOG).length, 50);
  assert.equal(JSON.parse(linesOf(MISS_LOG)[0]).n, 50, "the newer half stays");
  assert.deepEqual(archived("recall-misses"), []);
});
