// Memory log & near log: cap/rotation to archive and de-duplication of immediate follow-up
// logKept calls (e.g. keeping.service.ts enriching an external keep right after addLine).
import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { appendFileSync, existsSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { gunzipSync } from "node:zlib";
import { enterSandbox } from "../../tests/helpers/sandbox.ts";

enterSandbox("memlog");
const {
  MEMLOG_PATH, MEMLOG_MAX, NEAR_LOG_PATH, NEAR_MAX,
  logKept, logNear, nearLog, originsOf, trimMemoryLog, trimNearLog,
  addAbout, readAbout, writeAbout,
} = await import("./memlog.store.ts");
const k = await import("../services/memory/keeping.service.ts");
(await import("../tools/tools.tool.ts")).rl.close();
const { ARCHIVE_DIR } = await import("./archive.store.ts");
const { EVIDENCE_PATH, allEvidence } = await import("./evidence.store.ts");

const rawLines = (path: string) => (existsSync(path) ? readFileSync(path, "utf8").split("\n").filter(Boolean) : []);

beforeEach(() => {
  for (const p of [MEMLOG_PATH, NEAR_LOG_PATH, EVIDENCE_PATH]) rmSync(p, { force: true });
  rmSync(ARCHIVE_DIR, { recursive: true, force: true });
});

test("logKept de-duplicates an immediate external-origin follow-up and merges its provenance", () => {
  const source = { kind: "pr-review" as const, repo: "acme/web", reviewers: ["dana"], prs: [42] };
  logKept("agent:scribe", "Link the PR in each changelog entry", "suggestion", "run-1", undefined, "proj-1", undefined, "scribe");
  logKept("agent:scribe", "Link the PR in each changelog entry", "suggestion", "run-1", source, undefined, "pr-study", "scribe");

  const rows = rawLines(MEMLOG_PATH).map((l) => JSON.parse(l));
  assert.equal(rows.length, 1, "one row in memory-log.jsonl, not two");
  assert.deepEqual(rows[0].source, source);
  assert.equal(rows[0].from, "pr-study");
  assert.equal(rows[0].project, "proj-1", "prior project preserved on merge");
  assert.equal(rows[0].agent, "scribe");
  assert.deepEqual(originsOf("agent:scribe").get("link the pr in each changelog entry")?.source, source);

  // Calling again with identical provenance writes neither a duplicate row nor extra evidence.
  const evBefore = allEvidence().length;
  logKept("agent:scribe", "Link the PR in each changelog entry", "suggestion", "run-1", source, undefined, "pr-study", "scribe");
  assert.equal(rawLines(MEMLOG_PATH).length, 1);
  assert.equal(allEvidence().length, evBefore, "no extra evidence for already-external duplicate");

  // A different run or different how is kept as a distinct entry.
  logKept("agent:scribe", "Link the PR in each changelog entry", "remember", "run-2");
  assert.equal(rawLines(MEMLOG_PATH).length, 2);
});

// Another process of the outpost (the watcher, the terminal) writes to the same log. Its lines are
// put straight into the file here, as its own appendLine would.
const others = (text: string) => appendFileSync(MEMLOG_PATH, JSON.stringify({ time: new Date().toISOString(), where: "about", text, how: "remember" }) + "\n");

test("a keep's follow-up is merged onto its own line when another process's line has come after it", () => {
  const source = { kind: "pr-review" as const, repo: "acme/web", reviewers: ["dana"], prs: [42] };
  logKept("agent:scribe", "Link the PR in each changelog entry", "suggestion", "run-1", undefined, "proj-1", undefined, "scribe");
  others("Prefers short answers");
  const evBefore = allEvidence().length;
  logKept("agent:scribe", "Link the PR in each changelog entry", "suggestion", "run-1", source, undefined, "pr-study", "scribe");

  const rows = rawLines(MEMLOG_PATH).map((l) => JSON.parse(l));
  assert.deepEqual(rows.map((r) => r.text), ["Link the PR in each changelog entry", "Prefers short answers"], "one row for the keep, where it was, and the other process's after it");
  assert.deepEqual(rows[0].source, source);
  assert.equal(rows[0].project, "proj-1");
  assert.equal(allEvidence().length, evBefore + 1, "one more piece of evidence (it became external), not a second keep");
});

test("what this process holds of the log has another process's lines in it after its own next keep", () => {
  logKept("about", "Works in the mornings", "remember");
  assert.equal(originsOf("about").size, 1); // read, and held
  others("Prefers short answers"); // written between this process's read and its next line
  logKept("about", "Has two dogs", "remember");
  assert.deepEqual([...originsOf("about").keys()].sort(), ["has two dogs", "prefers short answers", "works in the mornings"]);
  assert.equal(rawLines(MEMLOG_PATH).length, 3);
});

test("memory-log.jsonl rotates to archive once it grows past MEMLOG_MAX + slack", () => {
  const baseTime = Date.parse("2026-11-01T00:00:00Z");
  const seeded = Array.from({ length: MEMLOG_MAX + 200 }, (_, i) =>
    JSON.stringify({ time: new Date(baseTime + i * 1000).toISOString(), where: "agent:scout", text: `Kept note ${i}`, how: "remember" })
  ).join("\n") + "\n";
  writeFileSync(MEMLOG_PATH, seeded);

  logKept("agent:scout", "Newest kept note", "remember");

  const rows = rawLines(MEMLOG_PATH).map((l) => JSON.parse(l));
  assert.equal(rows.length, MEMLOG_MAX, "trimmed back to MEMLOG_MAX");
  assert.equal(rows.at(-1).text, "Newest kept note");
  assert.equal(rows[0].text, "Kept note 201", "oldest 201 entries were archived");

  const dir = `${ARCHIVE_DIR}/memory-log`;
  const gz = readdirSync(dir).filter((f) => f.endsWith(".jsonl.gz"));
  assert.equal(gz.length, 1);
  const archived = gunzipSync(readFileSync(`${dir}/${gz[0]}`)).toString("utf8").split("\n").filter(Boolean);
  assert.equal(archived.length, 201);
  assert.equal(JSON.parse(archived[0]).text, "Kept note 0");

  // Explicit trim helper trims to a smaller cap too.
  assert.equal(trimMemoryLog(50), true);
  assert.equal(rawLines(MEMLOG_PATH).length, 50);
  assert.equal(trimMemoryLog(50), false);
});

test("memory-near.jsonl rotates to archive once it grows past NEAR_MAX + slack and redacts credentials", () => {
  const baseTime = Date.parse("2026-11-01T00:00:00Z");
  const seeded = Array.from({ length: NEAR_MAX + 50 }, (_, i) =>
    JSON.stringify({ time: new Date(baseTime + i * 1000).toISOString(), where: "agent:scout", text: `Near ${i}`, near: { text: `Old ${i}`, score: 0.7, by: "words" } })
  ).join("\n") + "\n";
  writeFileSync(NEAR_LOG_PATH, seeded);

  const key = "sk-" + "a1B2c3D4e5".repeat(4);
  logNear("agent:scout", `Use ${key} for staging`, { text: `Staging uses ${key}`, score: 0.82, by: "meaning" });

  const list = nearLog();
  assert.equal(list.length, NEAR_MAX, "trimmed back to NEAR_MAX");
  assert.equal(list.at(-1)!.text, "Use [redacted:api-key] for staging");
  assert.equal(list.at(-1)!.near.text, "Staging uses [redacted:api-key]");
  assert.equal(list[0].text, "Near 51", "oldest 51 entries were archived");

  const dir = `${ARCHIVE_DIR}/memory-near`;
  const gz = readdirSync(dir).filter((f) => f.endsWith(".jsonl.gz"));
  assert.equal(gz.length, 1);
  const archived = gunzipSync(readFileSync(`${dir}/${gz[0]}`)).toString("utf8").split("\n").filter(Boolean);
  assert.equal(archived.length, 51);

  assert.equal(trimNearLog(20), true);
  assert.equal(nearLog().length, 20);
  assert.equal(trimNearLog(20), false);
});

test("about-you past 20,000 characters keeps every other note when one is forgotten, edited or archived", () => {
  writeAbout("");
  for (let i = 1; i <= 150; i++) addAbout(`Preference ${i}: for part ${i} use --part-${i}, ${"and say what was left out ".repeat(5).trim()}`);
  let rows = readAbout().split("\n");
  assert.equal(rows.length, 150);
  assert.ok(rows.join("\n").length > 20_000);

  k.forgetLine("about", rows[0]);
  rows = rows.slice(1);
  assert.deepEqual(readAbout().split("\n"), rows, "forgotten: only that one goes");

  k.editLine("about", rows[0], "Preference 2 is told another way");
  const edited = readAbout().split("\n");
  assert.match(edited[0], /Preference 2 is told another way/);
  assert.deepEqual(edited.slice(1), rows.slice(1), "edited: the rest are as they were");

  assert.ok(k.archiveNote("about", edited[3], "not used in 90 days", "2026-12-21"));
  assert.deepEqual(readAbout().split("\n"), edited.filter((_, i) => i !== 3), "archived: only that one goes");
});
