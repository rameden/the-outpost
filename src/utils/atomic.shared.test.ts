// Two processes at one file (atomic.ts: appendLine, rewriteLog, changingFile). Each test runs real
// processes and holds one of them at a named point (the seam in atomic.ts, or inside its change)
// until the other has done its part, so the crossing happens every time and not by luck: nothing
// here passes or fails on how long anything takes.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { spawn } from "node:child_process";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { appendLine, changingFile, lockOf, rewriteLog, setSharedFileSeamForTests } from "./atomic.ts";

const root = mkdtempSync(join(tmpdir(), "shared-file-"));
after(() => rmSync(root, { recursive: true, force: true }));
let n = 0;
const place = () => { const dir = join(root, String(n++)); mkdirSync(dir); return { dir, log: join(dir, "log.jsonl"), at: (name: string) => join(dir, name) }; };
const linesOf = (path: string) => readFileSync(path, "utf8").split("\n").filter(Boolean);

// One process doing one thing to a file, stopping where it's told to. A gate writes `mark` (so the
// test knows it's there) and, given `wait`, stays until that file exists; it gives up after 30 s, so
// a test that goes wrong fails instead of hanging.
//   append: appendLine for each of `lines`. Gates: opened, appended (the seam's points).
//   rewrite: rewriteLog, dropping the lines that start with `drop`. Gates: read, copied, replaced, carried.
//   change: changingFile on a JSON list, adding `add` to it. Gate: in (after its read, before its write).
// Either of the last two has the gate `waiting` as well: the lock is another's, and it's about to
// wait for it. It waits for as long as that takes (30 s, not the second and a half a server waits),
// so which of two goes first is never down to how fast either is.
type Gate = { mark: string; wait?: string };
type Part = { path: string; do: "append" | "rewrite" | "change"; lines?: string[]; drop?: string; add?: string; gates?: Record<string, Gate> };
const actor = `
import { existsSync, readFileSync, writeFileSync } from "node:fs";
const { appendLine, changingFile, rewriteLog, setSharedFileSeamForTests, writeJsonAtomic } = await import(process.env.ATOMIC_MODULE);
const part = JSON.parse(process.argv[2]);
const nap = new Int32Array(new SharedArrayBuffer(4));
const gate = (name) => () => {
  const g = part.gates?.[name];
  if (!g) return;
  writeFileSync(g.mark, "");
  for (let waited = 0; g.wait && !existsSync(g.wait); waited += 2) {
    if (waited > 30000) throw new Error("nobody opened the gate " + name);
    Atomics.wait(nap, 0, 0, 2);
  }
};
setSharedFileSeamForTests({ opened: gate("opened"), appended: gate("appended"), read: gate("read"), copied: gate("copied"), replaced: gate("replaced"), carried: gate("carried"), waiting: gate("waiting"), wait: 30000 });
if (part.do === "append") for (const line of part.lines) appendLine(part.path, line);
if (part.do === "rewrite") {
  rewriteLog(part.path, (text) => text.split("\\n").filter((l) => l && !l.startsWith(part.drop)).join("\\n") + "\\n");
}
if (part.do === "change") changingFile(part.path, () => {
  const list = existsSync(part.path) ? JSON.parse(readFileSync(part.path, "utf8")) : [];
  gate("in")();
  writeJsonAtomic(part.path, [...list, part.add]);
});
`;
const script = join(root, "actor.mjs");
writeFileSync(script, actor);
function start(part: Part) {
  const child = spawn(process.execPath, ["--import", "tsx", script, JSON.stringify(part)], {
    env: { ...process.env, ATOMIC_MODULE: pathToFileURL(resolve(import.meta.dirname, "atomic.ts")).href }, stdio: ["ignore", "ignore", "pipe"],
  });
  let err = "";
  child.stderr.on("data", (d) => (err += d));
  const done = new Promise<void>((ok, fail) => child.on("exit", (code) => (code === 0 ? ok() : fail(new Error(`${part.do} exited ${code}: ${err.slice(-2000)}`)))));
  done.catch(() => { /* reported where it's awaited */ });
  // Until the process has reached the gate that writes this file (or has ended without).
  const reached = async (mark: string) => {
    while (!existsSync(mark)) {
      if (child.exitCode !== null) { await done; assert.fail(`${part.do} ended before ${mark}`); }
      await new Promise((r) => setTimeout(r, 3));
    }
  };
  return { done, reached };
}
const open = (file: string) => writeFileSync(file, "");

test("a line appended after a rewrite has read the log, and before it replaces it, is carried over", async () => {
  const { log, at } = place();
  writeFileSync(log, ["old-1", "old-2", "keep-1", "keep-2", ""].join("\n"));
  const rewrite = start({ path: log, do: "rewrite", drop: "old-", gates: { read: { mark: at("read"), wait: at("go") } } });
  await rewrite.reached(at("read")); // it has read four lines and made the new text; the old file is still at the path
  for (const line of ["new-1", "new-2", "new-3"]) appendLine(log, line);
  open(at("go"));
  await rewrite.done;
  assert.deepEqual(linesOf(log), ["keep-1", "keep-2", "new-1", "new-2", "new-3"], "what was added meanwhile is in the new file, once, after what was kept");
});

// More than a little: forty lines of 4 KB with one of 150 KB among them, 310 KB in all. (Carried
// over 64 KB at a time, as it once was, a line was cut at a piece's end; the next append by anyone
// closed the cut-off half as a line of its own, and neither half was the line any more.)
const many = (tag: string) => [
  ...Array.from({ length: 20 }, (_, i) => `${tag}-${i}-${"a".repeat(4_000)}`),
  `${tag}-long-${"b".repeat(150_000)}`,
  ...Array.from({ length: 20 }, (_, i) => `${tag}-${i + 20}-${"c".repeat(4_000)}`),
];

test("far more than a line or two appended between a rewrite's read and its rename is carried over whole, in order", async () => {
  const { log, at } = place();
  writeFileSync(log, ["old-1", "keep-1", "old-2", "keep-2", ""].join("\n"));
  const rewrite = start({ path: log, do: "rewrite", drop: "old-", gates: { read: { mark: at("read"), wait: at("go") } } });
  await rewrite.reached(at("read"));
  const added = many("new");
  for (const line of added) appendLine(log, line);
  open(at("go"));
  await rewrite.done;
  assert.deepEqual(linesOf(log), ["keep-1", "keep-2", ...added]);
});

test("what lands in the old file just before the rename is carried in one piece: another process's append can't land inside it", async () => {
  const { log, at } = place();
  writeFileSync(log, ["old-1", "keep-1", ""].join("\n"));
  // The rewrite has its new file written, with all the old one had, and hasn't renamed it. Then it
  // stops again each time it has added something to the new file that the old one gained late.
  const rewrite = start({ path: log, do: "rewrite", drop: "old-", gates: { copied: { mark: at("copied"), wait: at("rename") }, carried: { mark: at("carried"), wait: at("on") } } });
  await rewrite.reached(at("copied"));
  const late = many("late");
  for (const line of late) appendLine(log, line); // into the old file: the rename hasn't happened
  open(at("rename"));
  await rewrite.reached(at("carried")); // the new file is in place, and something was carried
  appendLine(log, "live-1"); // someone appending to the new file, in the middle of the carrying if it's in pieces
  open(at("on"));
  await rewrite.done;
  assert.deepEqual(linesOf(log), ["keep-1", ...late, "live-1"], "every line whole and once, the carried ones together");
});

test("a line written to the old file after the rewrite replaced it is carried over, and not put down twice", async () => {
  const { log, at } = place();
  writeFileSync(log, ["old-1", "keep-1", ""].join("\n"));
  // The append has the old file open and hasn't written yet.
  const append = start({ path: log, do: "append", lines: ["late-1"], gates: { opened: { mark: at("opened"), wait: at("write") }, appended: { mark: at("appended"), wait: at("look") } } });
  await append.reached(at("opened"));
  // The rewrite has renamed the new file into place and hasn't looked at the old one again.
  const rewrite = start({ path: log, do: "rewrite", drop: "old-", gates: { replaced: { mark: at("replaced"), wait: at("carry") } } });
  await rewrite.reached(at("replaced"));
  assert.deepEqual(linesOf(log), ["keep-1"]);
  open(at("write"));
  await append.reached(at("appended")); // written, into the file that's no longer at the path
  assert.deepEqual(linesOf(log), ["keep-1"], "the line went into the old file");
  open(at("carry"));
  await rewrite.done; // it carried the line over and let the lock go
  assert.deepEqual(linesOf(log), ["keep-1", "late-1"]);
  open(at("look")); // the append now sees its file was replaced, and finds its line already there
  await append.done;
  assert.deepEqual(linesOf(log), ["keep-1", "late-1"], "carried over once, not added again by the append");
});

test("a line written to the old file after the rewrite is over is put down again by the append", async () => {
  const { log, at } = place();
  writeFileSync(log, ["old-1", "keep-1", ""].join("\n"));
  const append = start({ path: log, do: "append", lines: ["late-1", "late-2"], gates: { opened: { mark: at("opened"), wait: at("write") } } });
  await append.reached(at("opened"));
  assert.equal(rewriteLog(log, (text) => text.split("\n").filter((l) => l && !l.startsWith("old-")).join("\n") + "\n"), true); // start to finish, with nothing to carry over
  open(at("write"));
  await append.done;
  assert.deepEqual(linesOf(log), ["keep-1", "late-1", "late-2"], "the first went into a file that was gone, and was written again; the second went straight in");
});

test("a log removed under an append gets the line in a new file", async () => {
  const { log, at } = place();
  writeFileSync(log, "old-1\n");
  const append = start({ path: log, do: "append", lines: ["late-1"], gates: { opened: { mark: at("opened"), wait: at("write") } } });
  await append.reached(at("opened"));
  rmSync(log);
  open(at("write"));
  await append.done;
  assert.deepEqual(linesOf(log), ["late-1"]);
});

test("two rewrites of one log take turns: the second works on what the first left", async () => {
  const { log, at } = place();
  writeFileSync(log, ["a-1", "b-1", "keep-1", "a-2", "b-2", ""].join("\n"));
  // The first holds the lock, its text made, until the second is waiting for it.
  const first = start({ path: log, do: "rewrite", drop: "a-", gates: { read: { mark: at("read"), wait: at("waiting") } } });
  await first.reached(at("read"));
  const second = start({ path: log, do: "rewrite", drop: "b-", gates: { waiting: { mark: at("waiting") } } });
  await second.reached(at("waiting")); // with no lock it would have gone straight through, and this fails
  await Promise.all([first.done, second.done]);
  assert.deepEqual(linesOf(log), ["keep-1"], "neither put back what the other took out");
  assert.deepEqual(readdirSync(join(log, "..")).filter((f) => f.includes(".lock")), [], "no lock left behind");
});

test("two processes changing one file take turns: neither puts back what it read before the other's change", async () => {
  const { at } = place();
  const file = at("list.json");
  writeFileSync(file, JSON.stringify(["first"]));
  // One has read the list and holds the lock until the other is waiting for it.
  const one = start({ path: file, do: "change", add: "one", gates: { in: { mark: at("in"), wait: at("waiting") } } });
  await one.reached(at("in"));
  const other = start({ path: file, do: "change", add: "other", gates: { waiting: { mark: at("waiting") } } });
  await other.reached(at("waiting"));
  await Promise.all([one.done, other.done]);
  assert.deepEqual(JSON.parse(readFileSync(file, "utf8")), ["first", "one", "other"]);
  assert.ok(!existsSync(lockOf(file)), "let go");
});

// A lock that can't be had: a change goes ahead as it would have with no lock, saying so once; a
// rewrite doesn't, and leaves the log whole. (The holder named is this test's own parent: alive,
// and not about to let go.)
test("a lock held by a process that stays put: a change is made anyway and said once, a rewrite is not made", () => {
  const { log, at } = place();
  const file = at("list.json");
  const said: string[] = [];
  const realError = console.error;
  console.error = (...a: unknown[]) => { said.push(a.join(" ")); };
  let waits = 0;
  setSharedFileSeamForTests({ waiting: () => { waits++; } });
  try {
    writeFileSync(lockOf(file), `${process.ppid} someone-else\n`);
    const t = performance.now();
    assert.equal(changingFile(file, () => { writeFileSync(file, "[1]"); return "made"; }), "made");
    assert.ok(performance.now() - t < 4_000, "it waited a moment, not the five seconds a job waits");
    assert.equal(waits, 1);
    changingFile(file, () => writeFileSync(file, "[1,2]"));
    assert.equal(waits, 1, "the next change doesn't wait for it again: one wait, not one per change");
    assert.equal(readFileSync(file, "utf8"), "[1,2]");
    assert.equal(said.filter((s) => s.includes("list.json")).length, 1, `said once, not at every change: ${said.join(" | ")}`);
    assert.match(said[0], /list\.json\.lock is held by pid \d+, so .*list\.json is being changed without its lock\.$/);
    assert.doesNotMatch(said[0], /not saved|Try again/, "the change was made: it doesn't say it wasn't");
    assert.equal(readFileSync(lockOf(file), "utf8"), `${process.ppid} someone-else\n`, "the holder's lock is left alone");

    writeFileSync(log, "a\nb\n");
    writeFileSync(lockOf(log), `${process.ppid} someone-else\n`);
    assert.throws(() => rewriteLog(log, () => "b\n"), /log\.jsonl\.lock is held by pid \d+, so .*log\.jsonl wasn't rewritten: it's as it was\.$/);
    assert.deepEqual(linesOf(log), ["a", "b"], "left whole");
  } finally { console.error = realError; setSharedFileSeamForTests(null); }
});

test("a change that fails is reported as its own failure, with the lock let go", () => {
  const { at } = place();
  const file = at("list.json");
  let calls = 0;
  assert.throws(() => changingFile(file, () => { calls++; throw new Error("the change itself"); }), /the change itself/);
  assert.equal(calls, 1, "not run a second time as if the lock had failed");
  assert.ok(!existsSync(lockOf(file)));
  assert.equal(changingFile(file, () => changingFile(file, () => "inner")), "inner", "a second take of the same file's lock in this process goes ahead");
});

test("a rewrite that changes nothing, or of a log that isn't there, writes nothing", () => {
  const { log } = place();
  assert.equal(rewriteLog(log, () => "made from nothing\n"), false);
  assert.ok(!existsSync(log), "no log is made by a rewrite");
  writeFileSync(log, "a\nb");
  assert.equal(rewriteLog(log, () => null), false);
  assert.equal(readFileSync(log, "utf8"), "a\nb");
  appendLine(log, "c");
  assert.deepEqual(linesOf(log), ["a", "b", "c"], "a torn last line is closed off before the next one");
});
