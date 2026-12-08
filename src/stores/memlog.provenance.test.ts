// Memory log trimming: keeps the latest origin of every note still on disk so the Memory page
// doesn't lose provenance for older live notes, while archiving superseded and removed-note entries.
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { gunzipSync } from "node:zlib";
import { enterSandbox } from "../../tests/helpers/sandbox.ts";
import type { KeptLine } from "./memlog.store.ts";

enterSandbox("memlog-store");

const {
  ABOUT_PATH,
  MEMLOG_MAX,
  MEMLOG_PATH,
  logKept,
  norm,
  originsOf,
  trimMemoryLog,
} = await import("./memlog.store.ts");
const { ARCHIVE_DIR } = await import("./archive.store.ts");
const { describe } = await import("../services/memory/keeping.service.ts");
const { addProject } = await import("../services/projects/conversations.service.ts");
const { rl } = await import("../tools/tools.tool.ts");
after(() => rl.close());

const writeSeed = (entries: KeptLine[]) => {
  mkdirSync("camp", { recursive: true });
  writeFileSync(MEMLOG_PATH, entries.map((e) => JSON.stringify(e)).join("\n") + "\n");
};

const readMemlog = (): KeptLine[] =>
  readFileSync(MEMLOG_PATH, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l) as KeptLine);

const readArchivedMemlog = (): KeptLine[] => {
  const dir = `${ARCHIVE_DIR}/memory-log`;
  return readdirSync(dir)
    .sort()
    .flatMap((f) =>
      gunzipSync(readFileSync(`${dir}/${f}`))
        .toString("utf8")
        .split("\n")
        .filter(Boolean)
        .map((l) => JSON.parse(l) as KeptLine),
    );
};

test("trimMemoryLog preserves origins of older live notes across about, agents, and projects while archiving dead and superseded entries", () => {
  const proj = addProject({ name: "Harbour" });

  // Live notes on disk in all three kinds of places.
  writeFileSync(ABOUT_PATH, "- 2026-01-05 Prefer short bulleted status updates\n");
  mkdirSync("camp/agents/scout", { recursive: true });
  writeFileSync("camp/agents/scout/memory.md", "# Scout's memory\n\n- 2026-01-02 Always verify primary sources first\n");
  mkdirSync(`camp/projects/${proj.id}`, { recursive: true });
  writeFileSync(`camp/projects/${proj.id}/notes.md`, "- 2026-01-03 Run migrations before seeding\n");

  const seed: KeptLine[] = [
    // Superseded earlier entry for scout's live note (should be archived, not kept twice).
    { time: "2026-01-01T10:00:00.000Z", where: "agent:scout", text: "Always verify primary sources first", how: "remember", run: "old-run-0", agent: "scout" },
    // Latest entry for scout's live note (must survive trim).
    { time: "2026-01-02T10:00:00.000Z", where: "agent:scout", text: "Always verify primary sources first", how: "feedback", run: "live-run-scout", agent: "scout" },
    // Latest entry for project's live note (must survive trim).
    { time: "2026-01-03T10:00:00.000Z", where: `project:${proj.id}`, text: "Run migrations before seeding", how: "suggestion", run: "live-run-proj", agent: "artificer" },
    // Latest entry for about-you live note (must survive trim).
    { time: "2026-01-05T10:00:00.000Z", where: "about", text: "Prefer short bulleted status updates", how: "you", run: "live-run-about" },
    // 10 newer entries for dead/removed notes.
    ...Array.from({ length: 10 }, (_, i) => ({
      time: `2026-02-${String(i + 1).padStart(2, "0")}T10:00:00.000Z`,
      where: "agent:scout",
      text: `Removed old note ${i}`,
      how: "remember" as const,
      run: `dead-${i}`,
    })),
  ];
  writeSeed(seed);

  // Trim to max = 5: should keep the 3 live-note origins + the 2 newest dead entries = 5 total.
  assert.equal(trimMemoryLog(5), true);
  const kept = readMemlog();
  assert.equal(kept.length, 5, "total kept lines respects max when live notes fit within max");
  assert.deepEqual(
    kept.map((e) => e.run),
    ["live-run-scout", "live-run-proj", "live-run-about", "dead-8", "dead-9"],
    "kept entries stay in chronological order: latest live origins + newest recent entries",
  );

  // Origins remain visible both through originsOf() and through the Memory page's describe().
  assert.equal(originsOf("agent:scout").get(norm("Always verify primary sources first"))?.run, "live-run-scout");
  assert.equal(originsOf(`project:${proj.id}`).get(norm("Run migrations before seeding"))?.run, "live-run-proj");
  assert.equal(originsOf("about").get(norm("Prefer short bulleted status updates"))?.run, "live-run-about");

  const scoutPlace = describe("agent:scout");
  assert.equal(scoutPlace.lines[0]?.origin?.how, "feedback");
  assert.equal(scoutPlace.lines[0]?.origin?.run, "live-run-scout");
  const projPlace = describe(`project:${proj.id}`);
  assert.equal(projPlace.lines[0]?.origin?.how, "suggestion");
  assert.equal(projPlace.lines[0]?.origin?.run, "live-run-proj");
  const aboutPlace = describe("about");
  assert.equal(aboutPlace.lines[0]?.origin?.how, "you");
  assert.equal(aboutPlace.lines[0]?.origin?.run, "live-run-about");

  // Superseded older entry and evicted dead entries were archived as before.
  const archived = readArchivedMemlog();
  assert.deepEqual(
    archived.map((e) => e.run),
    ["old-run-0", "dead-0", "dead-1", "dead-2", "dead-3", "dead-4", "dead-5", "dead-6", "dead-7"],
  );

  // When a previously live note is removed from disk, a subsequent trim archives and drops it.
  writeFileSync(ABOUT_PATH, "");
  assert.equal(trimMemoryLog(4), true);
  assert.equal(originsOf("about").get(norm("Prefer short bulleted status updates")), undefined);
  assert.equal(originsOf("agent:scout").get(norm("Always verify primary sources first"))?.run, "live-run-scout");
});

test("trimMemoryLog never drops live notes when more live notes exist than max, and returns false when nothing is archivable", () => {
  rmSync(`${ARCHIVE_DIR}/memory-log`, { recursive: true, force: true });
  writeFileSync(ABOUT_PATH, "- 2026-01-01 Live one\n- 2026-01-02 Live two\n- 2026-01-03 Live three\n");
  writeSeed([
    { time: "2026-01-01T00:00:00.000Z", where: "about", text: "Live one", how: "you", run: "l1" },
    { time: "2026-01-02T00:00:00.000Z", where: "about", text: "Live two", how: "you", run: "l2" },
    { time: "2026-01-03T00:00:00.000Z", where: "about", text: "Live three", how: "you", run: "l3" },
    { time: "2026-01-04T00:00:00.000Z", where: "about", text: "Dead four", how: "remember", run: "d4" },
  ]);

  // Cap of 2 with 3 live notes: archives only Dead four and preserves all 3 live notes.
  assert.equal(trimMemoryLog(2), true);
  assert.deepEqual(readMemlog().map((e) => e.run), ["l1", "l2", "l3"]);
  assert.deepEqual(readArchivedMemlog().map((e) => e.run), ["d4"]);

  // Second trim sees no archivable entries and returns false without rewriting.
  assert.equal(trimMemoryLog(2), false);
});

test("logKept auto-trimming past MEMLOG_MAX + slack preserves origins of older live notes", () => {
  rmSync(`${ARCHIVE_DIR}/memory-log`, { recursive: true, force: true });
  mkdirSync("camp/agents/artificer", { recursive: true });
  writeFileSync("camp/agents/artificer/memory.md", "# Artificer's memory\n\n- 2026-01-01 Keep node_modules symlinked in worktrees\n");

  const seed: KeptLine[] = [
    { time: "2026-01-01T00:00:00.000Z", where: "agent:artificer", text: "Keep node_modules symlinked in worktrees", how: "remember", run: "ancient-live-run", agent: "artificer" },
    ...Array.from({ length: MEMLOG_MAX + 200 }, (_, i) => ({
      time: `2026-03-01T00:00:${String(i % 60).padStart(2, "0")}.000Z`,
      where: "agent:artificer",
      text: `Transient dead note ${i}`,
      how: "remember" as const,
      run: `transient-${i}`,
    })),
  ];
  writeSeed(seed);

  // One more logKept crosses MEMLOG_MAX + MEMLOG_SLACK (2200) and triggers auto-trim to MEMLOG_MAX.
  logKept("agent:artificer", "Newest note triggering trim", "remember", "trigger-run", undefined, undefined, undefined, "artificer");

  const kept = readMemlog();
  assert.equal(kept.length, MEMLOG_MAX);
  assert.equal(originsOf("agent:artificer").get(norm("Keep node_modules symlinked in worktrees"))?.run, "ancient-live-run");
  assert.equal(originsOf("agent:artificer").get(norm("Newest note triggering trim"))?.run, "trigger-run");
  const archived = readArchivedMemlog();
  assert.equal(archived.length, 202);
  assert.ok(!archived.some((e) => e.run === "ancient-live-run"), "live note was not archived");
});
