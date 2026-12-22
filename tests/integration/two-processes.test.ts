// Two processes of one outpost at the same files (the server and its watcher, the terminal beside
// the server): the audit's stress scripts, made sure. Each test runs real processes through the
// stores' own functions and holds one of them at a point in atomic.ts (its test seam) until the
// other has done its part, so the two cross every time, and every line is accounted for afterwards.
// Nothing here passes or fails on how long anything takes.
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { spawn } from "node:child_process";
import { gunzipSync } from "node:zlib";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { enterSandbox } from "../helpers/sandbox.ts";

const camp = enterSandbox("two-processes");
const SRC = resolve(import.meta.dirname, "..", "..", "src");
const threads = await import("../../src/stores/threads.store.ts");
const feed = await import("../../src/stores/feed.store.ts");
const memlog = await import("../../src/stores/memlog.store.ts");
const { ARCHIVE_DIR } = await import("../../src/stores/archive.store.ts");
const { RULES_PATH } = await import("../../src/stores/rules.store.ts");
const { SETTINGS_PATH } = await import("../../src/services/outposts/settings.service.ts");
const { workspace } = await import("../../src/services/memory/memory.service.ts");
const { projectsDir } = await import("../../src/config/paths.ts");
const { readJsonl } = await import("../../src/utils/atomic.ts");
const { rl } = await import("../../src/services/run/terminal.service.ts");
after(() => rl.close()); // the terminal's prompt, loaded along the way, holds stdin

const linesOf = (path: string) => readFileSync(path, "utf8").split("\n").filter(Boolean);
const archived = (kind: string): string[] => {
  const dir = join(ARCHIVE_DIR, kind);
  return existsSync(dir) ? readdirSync(dir).sort().flatMap((f) => gunzipSync(readFileSync(join(dir, f))).toString("utf8").split("\n").filter(Boolean)) : [];
};
const locksLeft = (dir: string) => readdirSync(dir).filter((f) => f.includes(".lock"));

// Another process of this outpost: it calls one exported function of one module, once per list of
// arguments, stopping at the gates it's given. A gate is a point of atomic.ts's seam, for the file
// whose path ends with `file`; the first time the process is there it writes `mark`, and given
// `wait` it stays until that file exists (30 s at most, so a test gone wrong fails, not hangs). It
// waits for a lock for as long as that takes, not the second and a half a server would.
type Gate = { file: string; mark: string; wait?: string };
type Part = { mod: string; fn: string; calls: unknown[][]; gates?: Record<string, Gate> };
const worker = `
import { existsSync, writeFileSync } from "node:fs";
const part = JSON.parse(process.argv[2]);
const { setSharedFileSeamForTests } = await import(process.env.OUTPOST_SRC + "/utils/atomic.ts");
const nap = new Int32Array(new SharedArrayBuffer(4));
const been = new Set();
const gate = (name) => (path) => {
  const g = part.gates?.[name];
  if (!g || been.has(name) || !path.endsWith(g.file)) return;
  been.add(name);
  writeFileSync(g.mark, "");
  for (let waited = 0; g.wait && !existsSync(g.wait); waited += 2) {
    if (waited > 30000) throw new Error("nobody opened the gate " + name);
    Atomics.wait(nap, 0, 0, 2);
  }
};
const mod = await import(process.env.OUTPOST_SRC + "/" + part.mod);
setSharedFileSeamForTests({ opened: gate("opened"), appended: gate("appended"), read: gate("read"), replaced: gate("replaced"), locked: gate("locked"), waiting: gate("waiting"), wait: 30000 });
for (const args of part.calls) mod[part.fn](...args);
process.exit(0);
`;
writeFileSync(join(camp, "worker.mjs"), worker);
mkdirSync(join(camp, "marks"));
let n = 0;
const mark = (name: string) => join(camp, "marks", `${n++}-${name}`);
function start(part: Part) {
  const child = spawn(process.execPath, ["--import", "tsx", "worker.mjs", JSON.stringify(part)], {
    cwd: camp, env: { ...process.env, OUTPOST_SRC: pathToFileURL(SRC).href }, stdio: ["ignore", "ignore", "pipe"],
  });
  let err = "";
  child.stderr.on("data", (d) => (err += d));
  const done = new Promise<void>((ok, fail) => child.on("exit", (code) => (code === 0 ? ok() : fail(new Error(`${part.fn} exited ${code}: ${err.slice(-2000)}`)))));
  done.catch(() => { /* reported where it's awaited */ });
  const reached = async (file: string) => {
    while (!existsSync(file)) {
      if (child.exitCode !== null) { await done; assert.fail(`${part.fn} ended without reaching ${file.split("/").pop()}`); }
      await new Promise((r) => setTimeout(r, 3));
    }
  };
  return { done, reached };
}
const open = (file: string) => writeFileSync(file, "");

// ---------- A log one process rewrites while another adds to it ----------

const turn = (expedition: string, status: string) => ({ thread: `th-${expedition}`, expedition, agent: "scout", direct: false, task: `task of ${expedition}`, reply: status === "done" ? "Done." : "", status });
const runsOnFile = () => readJsonl<{ expedition: string }>(threads.THREADS_PATH).map((t) => t.expedition);

test("runs recorded while another process compacts the runs' file are all kept", async () => {
  for (let i = 0; i < 30; i++) { threads.recordTurn(turn(`old${i}`, "running")); threads.recordTurn(turn(`old${i}`, "done")); }
  assert.equal(linesOf(threads.THREADS_PATH).length, 60);
  const read = mark("read"), go = mark("go");
  const compaction = start({ mod: "stores/threads.store.ts", fn: "compactThreads", calls: [[]], gates: { read: { file: "threads.jsonl", mark: read, wait: go } } });
  await compaction.reached(read); // it has read sixty lines and made thirty of them; the old file is still the one at the path
  for (let i = 0; i < 5; i++) threads.recordTurn(turn(`new${i}`, "done"));
  open(go);
  await compaction.done;
  const runs = runsOnFile();
  assert.deepEqual(runs.filter((r) => r.startsWith("new")), ["new0", "new1", "new2", "new3", "new4"], "each run recorded meanwhile is there, once");
  assert.deepEqual(runs.filter((r) => r.startsWith("old")).sort(), Array.from({ length: 30 }, (_, i) => `old${i}`).sort(), "and each run it had, on one line now");
  assert.deepEqual(locksLeft(join(camp, "camp")), []);
});

test("a run another process is recording when the runs' file is compacted is kept, once", async () => {
  for (let i = 0; i < 10; i++) { threads.recordTurn(turn(`more${i}`, "running")); threads.recordTurn(turn(`more${i}`, "done")); }
  const before = new Set(runsOnFile());
  const opened = mark("opened"), write = mark("write");
  // The other process has the file open to add its line, and hasn't written it.
  const recording = start({ mod: "stores/threads.store.ts", fn: "recordTurn", calls: [[turn("late", "done")]], gates: { opened: { file: "threads.jsonl", mark: opened, wait: write } } });
  await recording.reached(opened);
  assert.equal(threads.compactThreads(), 10, "ten lines of runs that have ended since are dropped");
  open(write); // its line goes into the file that was replaced; it sees that, and writes it again
  await recording.done;
  const runs = runsOnFile();
  assert.equal(runs.filter((r) => r === "late").length, 1);
  assert.deepEqual([...new Set(runs)].sort(), [...before, "late"].sort());
  assert.equal(runs.length, new Set(runs).size, "one line a run");
});

test("what's said while another process cuts the feed back is kept: every line is in the feed or its archive", async () => {
  const seeded = Array.from({ length: 300 }, (_, i) => JSON.stringify({ type: "status", n: i, text: "a line of the feed with some words in it" }));
  writeFileSync(feed.FEED_PATH, seeded.join("\n") + "\n");
  const read = mark("read"), go = mark("go");
  const trim = start({ mod: "stores/feed.store.ts", fn: "trimFeed", calls: [[2_000, true]], gates: { read: { file: "feed.jsonl", mark: read, wait: go } } });
  await trim.reached(read);
  const said = Array.from({ length: 5 }, (_, i) => ({ type: "status", n: `new-${i}` }));
  for (const e of said) feed.saveToFeed(e as never);
  open(go);
  await trim.done;
  const now = linesOf(feed.FEED_PATH), old = archived("feed");
  assert.ok(old.length > 0 && now.length < 300, `it was cut back (${old.length} archived, ${now.length} left)`);
  assert.deepEqual([...old, ...now], [...seeded, ...said.map((e) => JSON.stringify(e))], "nothing lost, nothing twice, in the order it was said");
});

test("notes kept while another process trims the memory log are kept", async () => {
  const day = (i: number) => new Date(Date.UTC(2026, 0, 1) + i * 60_000).toISOString();
  const seeded = Array.from({ length: 60 }, (_, i) => JSON.stringify({ time: day(i), where: "about", text: `Kept note ${i}`, how: "remember" }));
  writeFileSync(memlog.MEMLOG_PATH, seeded.join("\n") + "\n");
  const read = mark("read"), go = mark("go");
  const trim = start({ mod: "stores/memlog.store.ts", fn: "trimMemoryLog", calls: [[10]], gates: { read: { file: "memory-log.jsonl", mark: read, wait: go } } });
  await trim.reached(read);
  for (let i = 0; i < 3; i++) memlog.logKept("about", `A note kept meanwhile ${i}`, "remember");
  open(go);
  await trim.done;
  const now = linesOf(memlog.MEMLOG_PATH), old = archived("memory-log");
  assert.deepEqual(now.slice(-3).map((l) => JSON.parse(l).text), [0, 1, 2].map((i) => `A note kept meanwhile ${i}`));
  assert.equal(now.length, 13, "ten of what it had, and the three");
  assert.deepEqual([...old, ...now.slice(0, 10)].sort(), [...seeded].sort(), "what was cut is in the archive");
});

// ---------- A file two processes read, change and write ----------

// One process is held with the file's lock in its hand; the other is started on its own change and
// is seen to wait for that lock. (With no lock it would go straight through, and never be seen
// waiting: the test fails.) Then the first is let go, and both changes must be in the file.
async function takeTurns(file: string, one: Omit<Part, "gates">, other: Omit<Part, "gates">) {
  const locked = mark("locked"), waiting = mark("waiting");
  const first = start({ ...one, gates: { locked: { file, mark: locked, wait: waiting } } });
  await first.reached(locked);
  const second = start({ ...other, gates: { waiting: { file, mark: waiting } } });
  await second.reached(waiting);
  await Promise.all([first.done, second.done]);
}

test("two processes adding a note to one project: both notes are kept", async () => {
  const notes = { mod: "services/projects/projects.service.ts", fn: "addProjectNote" };
  await takeTurns("notes.md", { ...notes, calls: [["web1", "The first process's note"]] }, { ...notes, calls: [["web1", "The second process's note"]] });
  const text = readFileSync(join(projectsDir("web1"), "notes.md"), "utf8");
  assert.match(text, /The first process's note/);
  assert.match(text, /The second process's note/);
  assert.deepEqual(locksLeft(projectsDir("web1")), []);
});

test("two processes adding to one crew member's memory: both lines are kept", async () => {
  const memory = { mod: "services/memory/memory.service.ts", fn: "appendMemory" };
  await takeTurns("memory.md", { ...memory, calls: [["scout", "Cites a primary source for every number"]] }, { ...memory, calls: [["scout", "Checks the date of a page before quoting it"]] });
  const text = readFileSync(workspace("scout").memory, "utf8");
  assert.match(text, /Cites a primary source for every number/);
  assert.match(text, /Checks the date of a page before quoting it/);
});

test("two processes putting a rule change in front of you: both are waiting", async () => {
  const ask = { mod: "services/memory/keeping.service.ts", fn: "proposeRule" };
  await takeTurns("memory-proposals.json",
    { ...ask, calls: [[{ change: "add", place: "camp", text: "Sign every commit", by: "you" }]] },
    { ...ask, calls: [[{ change: "add", place: "camp", text: "Cite a primary source", by: "you" }]] });
  const k = await import("../../src/services/memory/keeping.service.ts");
  assert.deepEqual(k.proposals().map((p) => (p as { after?: string }).after).sort(), ["Cite a primary source", "Sign every commit"]);
});

test("two processes adding a rule: both rules are there", async () => {
  const rule = { mod: "stores/rules.store.ts", fn: "addRule" };
  await takeTurns("rules.json", { ...rule, calls: [[{ place: "camp", text: "Never push to main" }]] }, { ...rule, calls: [[{ place: "camp", text: "Run the tests before a commit" }]] });
  const texts = (JSON.parse(readFileSync(RULES_PATH, "utf8")).rules as { text: string }[]).map((r) => r.text).sort();
  assert.deepEqual(texts, ["Never push to main", "Run the tests before a commit"]);
});

test("two processes each changing a setting: neither puts the other's back", async () => {
  const settings = "services/outposts/settings.service.ts";
  await takeTurns("settings.json", { mod: settings, fn: "setBudgetUsd", calls: [[12]] }, { mod: settings, fn: "setParallelLimit", calls: [[5]] });
  const s = JSON.parse(readFileSync(SETTINGS_PATH, "utf8"));
  assert.equal(s.budgetUsd, 12);
  assert.equal(s.parallel, 5);
});

test("two processes filling in the rules' evidence when there's no log yet: its first lines are written once", async () => {
  const { EVIDENCE_PATH } = await import("../../src/stores/evidence.store.ts");
  rmSync(EVIDENCE_PATH, { force: true });
  assert.ok(linesOf(memlog.MEMLOG_PATH).length > 0, "there are kept notes to take evidence from");
  const fill = { mod: "stores/evidence.store.ts", fn: "backfillEvidence", calls: [[]] };
  await takeTurns("rule-evidence.jsonl", fill, fill);
  const lines = linesOf(EVIDENCE_PATH);
  assert.ok(lines.length > 0);
  assert.equal(new Set(lines).size, lines.length, "no line twice");
});
