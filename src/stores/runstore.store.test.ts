// Which saved transcript a run picks up when a crew member had more than one quest in a
// conversation: the one saved for the same work, and never another quest's. Then how the file is
// kept: a line added for each save, what a crash can leave of it, and a file from before lines.
// (What a restored transcript looks like to the model is in tests/integration/long-runs.test.ts.)
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { existsSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { REPO, enterSandbox } from "../../tests/helpers/sandbox.ts";

enterSandbox("runstore");
const { RunStore, RUNS_DIR, runsSettled, flushRuns, savedRun, keptMessages, forgetRuns } = await import("./runstore.store.ts");

type Store = InstanceType<typeof RunStore>;
const save = (s: Store, said: string) => s.save({ model: "m", turn: 1, messages: [{ role: "user", content: said }], authorOf: () => undefined, ops: [] });
const saidIn = (s: Store) => s.restored?.messages[0].content ?? null;
// Quests of one crew member that were going side by side (so each has its own file), saved their
// transcripts and broke off.
async function brokeOff(thread: string, ...quests: [run: string, work: { key: string; brief?: string } | undefined, said: string][]) {
  const stores = quests.map(([run, work, said]) => { const s = new RunStore(thread, "artificer", run, undefined, work); save(s, said); return s; });
  for (const s of stores) s.abandon();
  await runsSettled();
}

test("a saved transcript goes back to the quest for the same plan step, whichever quest of that crew member comes first", async () => {
  await brokeOff("t-steps", ["e1:q2:artificer:1", { key: "step:2" }, "step 2's work"], ["e1:q3:artificer:2", { key: "step:3" }, "step 3's work"]);
  // Step 1 finished before the restart and left nothing: sent again, it starts fresh, and writes over nobody's file.
  const one = new RunStore("t-steps", "artificer", "e2:q1:artificer:1", "e1", { key: "step:1" });
  assert.equal(one.restored, null);
  save(one, "step 1, again");
  const three = new RunStore("t-steps", "artificer", "e2:q3:artificer:2", "e1", { key: "step:3" });
  assert.equal(saidIn(three), "step 3's work");
  const two = new RunStore("t-steps", "artificer", "e2:q2:artificer:3", "e1", { key: "step:2" });
  assert.equal(saidIn(two), "step 2's work", "still there after step 1's new quest saved its own");
  assert.equal(new Set([one.path, two.path, three.path]).size, 3);
  for (const s of [one, two, three]) s.finish();
});

test("a helper's transcript isn't handed to the quest that sent it, nor a quest's to the run's lead", async () => {
  await brokeOff("t-kinds", ["e1:q1:artificer:1", { key: "step:1" }, "the quest's"], ["e1:q9:artificer:2", { key: "step:1>helper" }, "its helper's"]);
  const lead = new RunStore("t-kinds", "artificer", "e2:-:artificer:1", "e1", { key: "lead" });
  assert.equal(lead.restored, null);
  const helper = new RunStore("t-kinds", "artificer", "e2:q8:artificer:2", "e1", { key: "step:1>helper" });
  assert.equal(saidIn(helper), "its helper's");
  const quest = new RunStore("t-kinds", "artificer", "e2:q7:artificer:3", "e1", { key: "step:1" });
  assert.equal(saidIn(quest), "the quest's");
  for (const s of [lead, helper, quest]) s.finish();
});

test("two quests sent without a step are told apart by their brief when it is the same word for word", async () => {
  await brokeOff("t-briefs", ["e1:q1:artificer:1", { key: "quest", brief: "aaa" }, "the first brief's"], ["e1:q2:artificer:2", { key: "quest", brief: "bbb" }, "the second brief's"]);
  const second = new RunStore("t-briefs", "artificer", "e2:q1:artificer:1", "e1", { key: "quest", brief: "bbb" });
  assert.equal(saidIn(second), "the second brief's");
  // Worded differently this time: it is still a quest off the plan, and takes what is left for one.
  const reworded = new RunStore("t-briefs", "artificer", "e2:q2:artificer:2", "e1", { key: "quest", brief: "ccc" });
  assert.equal(saidIn(reworded), "the first brief's");
  for (const s of [second, reworded]) s.finish();
});

test("a transcript saved before files said what they were for is picked up as it always was: by the first run of that crew member", async () => {
  await brokeOff("t-old", ["e1:q2:artificer:1", undefined, "saved by the code before"]);
  const first = new RunStore("t-old", "artificer", "e2:q1:artificer:1", "e1", { key: "step:1" });
  assert.equal(saidIn(first), "saved by the code before");
  const next = new RunStore("t-old", "artificer", "e2:q2:artificer:2", "e1", { key: "step:2" });
  assert.equal(next.restored, null);
  for (const s of [first, next]) s.finish();
  // And a run that doesn't say what it is for takes whatever was left, as before.
  await brokeOff("t-old", ["e3:q2:artificer:1", { key: "step:2" }, "saved for step 2"]);
  const plain = new RunStore("t-old", "artificer", "e4:q1:artificer:1", "e3");
  assert.equal(saidIn(plain), "saved for step 2");
  plain.finish();
});

test("a transcript is picked up once, and only by a reply to the run that left it", async () => {
  await brokeOff("t-rule", ["e1:q2:artificer:1", { key: "step:2" }, "step 2's work"]);
  const taker = new RunStore("t-rule", "artificer", "e2:q2:artificer:1", "e1", { key: "step:2" });
  assert.equal(saidIn(taker), "step 2's work");
  const again = new RunStore("t-rule", "artificer", "e2:q2b:artificer:2", "e1", { key: "step:2" });
  assert.equal(again.restored, null, "a second quest for the same step, beside the first, starts fresh");
  taker.abandon(); again.finish();
  const other = new RunStore("t-rule", "artificer", "e9:q2:artificer:1", "e0", { key: "step:2" });
  assert.equal(other.restored, null, "the same step, in a reply to some other run");
  other.finish();
});

test("F4: a run's transcripts are let go of by name: its own and no other run's, and never one a run has in hand", async () => {
  await brokeOff("t-forget", ["e1:q1:artificer:1", { key: "step:1" }, "e1's step 1"], ["e1:q2:artificer:2", { key: "step:2" }, "e1's step 2"]);
  await brokeOff("t-forgetful", ["e1:q1:artificer:1", { key: "step:1" }, "another conversation's"]);
  // Another run of the same conversation, with another crew member (so in a file of its own).
  const scribe = new RunStore("t-forget", "scribe", "e5:q1:scribe:1", undefined, { key: "step:9" });
  save(scribe, "another run's"); scribe.abandon();
  await runsSettled();
  const files = () => readdirSync(RUNS_DIR).filter((n) => n.startsWith("t-forget_") && n.endsWith(".json")).length;
  assert.equal(files(), 3);
  // A run that has picked one up holds it: letting go leaves that file alone.
  const holder = new RunStore("t-forget", "artificer", "e2:q2:artificer:1", "e1", { key: "step:2" });
  assert.equal(saidIn(holder), "e1's step 2");
  forgetRuns("t-forget", ["e1"]);
  assert.equal(files(), 2, "e1's step 1 is gone, and nothing else");
  const after = new RunStore("t-forget", "artificer", "e9:q1:artificer:1", "e1", { key: "step:1" });
  assert.equal(after.restored, null);
  after.finish(); holder.abandon();
  const others = new RunStore("t-forget", "scribe", "e9:q9:scribe:1", "e5", { key: "step:9" });
  assert.equal(saidIn(others), "another run's");
  others.finish();
  const elsewhere = new RunStore("t-forgetful", "artificer", "e9:q1:artificer:1", "e1", { key: "step:1" });
  assert.equal(saidIn(elsewhere), "another conversation's");
  elsewhere.finish();
});

test("a transcript is still found after a run that picked its run up broke off in turn before getting to that work", async () => {
  // e1 broke off with steps 2 and 3 out. e2 picked it up, carried step 3 on in the same file, and
  // broke off before it sent step 2 again: step 2's file still carries e1's id.
  await brokeOff("t-twice", ["e1:q2:artificer:1", { key: "step:2" }, "step 2's work"], ["e1:q3:artificer:2", { key: "step:3" }, "step 3, as e1 left it"]);
  const carried = new RunStore("t-twice", "artificer", "e2:q3:artificer:1", "e1", { key: "step:3" });
  save(carried, "step 3, as e2 left it");
  carried.abandon();
  await runsSettled();
  // A reply to e2 alone (as before runs said what they carried on) finds step 3's and not step 2's.
  const alone = new RunStore("t-twice", "artificer", "e3:q2:artificer:1", "e2", { key: "step:2" });
  assert.equal(alone.restored, null, "the gap: e1's file isn't e2's");
  alone.abandon(); // (it wrote nothing; finished, it would have removed e1's file as one nobody continues)
  // e3 carries on e2 and, through it, e1: both steps get their own back.
  const two = new RunStore("t-twice", "artificer", "e3:q2:artificer:2", ["e2", "e1"], { key: "step:2" });
  assert.equal(saidIn(two), "step 2's work");
  const three = new RunStore("t-twice", "artificer", "e3:q3:artificer:3", ["e2", "e1"], { key: "step:3" });
  assert.equal(saidIn(three), "step 3, as e2 left it", "the nearest run's file");
  for (const s of [two, three]) s.finish();
});

// ---------- How the file is kept ----------
type M = { role: "user" | "assistant"; content: any };
const said = (i: number): M => ({ role: i % 2 ? "assistant" : "user", content: `m${i}: café ☕ ${"x".repeat(200)}` });
const upTo = (n: number) => Array.from({ length: n }, (_, i) => said(i));
// One save, as the loop makes it: the messages so far, and the journal's count of the one call made each turn.
const saveAt = (s: Store, messages: M[], turn: number, ops: [string, number][] = [["bash\nx", turn]]) => s.save({ model: "m", turn, messages, authorOf: (m) => (m.role === "assistant" ? "model-a" : undefined), ops });
const linesOf = (path: string) => readFileSync(path, "utf8").trimEnd().split("\n").map((l) => JSON.parse(l));
const mode = (path: string) => statSync(path).mode & 0o777;

test("a save adds one line holding only what is new, and never touches the lines before it", async () => {
  const s = new RunStore("t-add", "scribe", "a1:-:scribe:1", undefined, { key: "step:1", brief: "b" });
  const texts: string[] = [];
  for (let n = 1; n <= 6; n++) { saveAt(s, upTo(n), n); await runsSettled(); texts.push(readFileSync(s.path, "utf8")); }
  for (let i = 1; i < texts.length; i++) {
    assert.ok(texts[i].startsWith(texts[i - 1]), "the file only grows at its end");
    assert.ok(texts[i].length - texts[i - 1].length < 2 * JSON.stringify(said(i)).length, "by about one message, not by the transcript");
  }
  const lines = linesOf(s.path);
  assert.deepEqual(lines[0], { v: 2, run: "a1:-:scribe:1", agent: "scribe", work: "step:1", brief: "b" });
  assert.deepEqual(lines.slice(1).map((l) => [l.at, l.messages.length, l.ops]), [1, 2, 3, 4, 5, 6].map((n) => [n - 1, 1, [["bash\nx", n]]]));
  assert.deepEqual(savedRun(s.path), { v: 2, run: "a1:-:scribe:1", agent: "scribe", model: "m", turn: 6, savedAt: lines[6].savedAt, messages: upTo(6),
    authors: [null, "model-a", null, "model-a", null, "model-a"], ops: [["bash\nx", 6]], work: "step:1", brief: "b" });
  assert.deepEqual([mode(s.path), mode(RUNS_DIR)], [0o600, 0o700], "private, written whole or added to");
  // A count that didn't change isn't written again; one that did, or is new, is.
  saveAt(s, upTo(7), 7, [["bash\nx", 6], ["bash\ny", 1]]);
  await runsSettled();
  assert.deepEqual(linesOf(s.path).at(-1).ops, [["bash\ny", 1]]);
  assert.deepEqual(savedRun(s.path)?.ops, [["bash\nx", 6], ["bash\ny", 1]]);
  s.finish();
  assert.equal(existsSync(s.path), false);
});

test("the last message added to is a line that replaces it; history that changed is the file written whole", async () => {
  const s = new RunStore("t-change", "scribe", "c1:-:scribe:1");
  const messages = upTo(5);
  saveAt(s, messages, 1);
  saveAt(s, messages, 1); // nothing new: a line with no messages
  // Carrying on past the turn limit adds to the last message where it stands.
  messages[4].content = [{ type: "text", text: messages[4].content }, { type: "text", text: "carry on" }];
  saveAt(s, messages, 2);
  messages.push(said(5));
  saveAt(s, messages, 3);
  await runsSettled();
  assert.deepEqual(linesOf(s.path).slice(1).map((l) => [l.at, l.messages.length]), [[0, 5], [5, 0], [4, 1], [5, 1]]);
  assert.deepEqual(savedRun(s.path)?.messages, messages);
  // The context made smaller: the earlier messages are other messages now.
  const smaller: M[] = [messages[0], { role: "assistant", content: "[summary of what was done]" }, ...messages.slice(4)];
  saveAt(s, smaller, 4);
  await runsSettled();
  assert.deepEqual(linesOf(s.path).slice(1).map((l) => [l.at, l.messages.length]), [[0, 4]], "one line again: nothing of the old history is left in the file");
  assert.deepEqual(savedRun(s.path)?.messages, smaller);
  // And it is added to from there, as before.
  saveAt(s, [...smaller, said(6)], 5);
  // A count that went away can't be said by a line either.
  saveAt(s, [...smaller, said(6)], 6, []);
  await runsSettled();
  assert.deepEqual(linesOf(s.path).slice(1).map((l) => [l.at, l.messages.length]), [[0, 5]]);
  assert.deepEqual([savedRun(s.path)?.turn, savedRun(s.path)?.ops], [6, []]);
  s.finish();
});

test("a last line torn anywhere is left out: what reads is the save before it, whole, and the run that picks it up carries on from that", async () => {
  const s = new RunStore("t-torn", "scribe", "t1:-:scribe:1");
  for (let n = 1; n <= 3; n++) saveAt(s, upTo(n), n);
  s.abandon();
  await runsSettled();
  const whole = readFileSync(s.path);
  const lastLine = whole.lastIndexOf("\n", whole.length - 2) + 1;
  const before = { turn: 2, messages: upTo(2), ops: [["bash\nx", 2]] };
  const got = () => { const r = savedRun(s.path); return r && { turn: r.turn, messages: r.messages, ops: r.ops }; };
  // Cut at every byte of the last line (some of them in the middle of a character).
  for (let cut = lastLine; cut < whole.length - 1; cut++) {
    writeFileSync(s.path, whole.subarray(0, cut));
    assert.deepEqual(got(), before, `cut at byte ${cut - lastLine} of the last line`);
  }
  writeFileSync(s.path, whole.subarray(0, whole.length - 1)); // all of it but the line's end
  assert.equal(got()?.turn, 3);
  // What a power loss can leave after the last flushed byte.
  for (const tail of [Buffer.alloc(300), Buffer.from("\n\n"), Buffer.from('{"at":2,"model":"m"'), Buffer.from("garbage\n")]) {
    writeFileSync(s.path, Buffer.concat([whole.subarray(0, lastLine), tail]));
    assert.deepEqual(got(), before);
  }
  // A line that doesn't follow on from the ones before it ends the reading too, whatever comes after.
  const gap = JSON.stringify({ at: 9, model: "m", turn: 9, savedAt: 1, authors: [null], ops: [["bash\nx", 9]], messages: [said(9)] });
  writeFileSync(s.path, Buffer.concat([whole.subarray(0, lastLine), Buffer.from(`${gap}\n`), whole.subarray(lastLine)]));
  assert.deepEqual(got(), before);
  assert.equal(keptMessages("t1"), 2);

  // Left torn, it is picked up as the save before, and that run's first save writes the file whole.
  writeFileSync(s.path, whole.subarray(0, whole.length - 40));
  const next = new RunStore("t-torn", "scribe", "t2:-:scribe:1", "t1");
  assert.deepEqual([next.path, next.restored?.turn, next.restored?.messages, next.restored?.ops], [s.path, 2, upTo(2), [["bash\nx", 2]]]);
  saveAt(next, upTo(3), 3);
  saveAt(next, upTo(4), 4);
  await runsSettled();
  assert.deepEqual(linesOf(s.path).map((l) => l.at ?? l.run), ["t2:-:scribe:1", 0, 3]);
  assert.deepEqual(savedRun(s.path)?.messages, upTo(4));
  next.finish();
});

test("a file from before lines (one JSON object, compact or pretty-printed) is read, picked up, and written on in lines", async () => {
  for (const [thread, indent] of [["t-old-a", undefined], ["t-old-b", 2]] as const) {
    const file = `${RUNS_DIR}/${thread}_scribe.json`;
    const old = { v: 1, run: "o1:-:scribe:1", agent: "scribe", model: "m", turn: 3, savedAt: 1, messages: upTo(4), authors: [null, "model-a", null, "model-a"], ops: [["bash\nx", 3]], work: "step:2" };
    writeFileSync(file, JSON.stringify(old, null, indent) + (indent ? "\n" : ""), { mode: 0o600 });
    assert.deepEqual(savedRun(file), old);
    assert.equal(keptMessages("o1"), 4);
    assert.equal(new RunStore(thread, "scribe", "x:-:scribe:1", "o1", { key: "step:9" }).restored, null, "still only for the work it was saved for");
    const next = new RunStore(thread, "scribe", "o2:-:scribe:1", "o1", { key: "step:2" });
    assert.deepEqual([next.path, next.restored?.messages, next.restored?.authors, next.restored?.ops], [file, old.messages, old.authors, old.ops]);
    assert.deepEqual(savedRun(file), old, "untouched until the run that took it saves");
    saveAt(next, upTo(5), 4);
    await runsSettled();
    assert.deepEqual(linesOf(file).map((l) => l.at ?? l.v), [2, 0], "written whole, in lines, by its first save");
    saveAt(next, upTo(6), 5);
    next.abandon();
    await runsSettled();
    assert.deepEqual(linesOf(file).map((l) => l.at ?? l.v), [2, 0, 5], "and added to after that");
    assert.deepEqual(savedRun(file), { v: 2, run: "o2:-:scribe:1", agent: "scribe", model: "m", turn: 5, savedAt: savedRun(file)!.savedAt, messages: upTo(6),
      authors: [null, "model-a", null, "model-a", null, "model-a"], ops: [["bash\nx", 5]], work: "step:2" });
    assert.equal(mode(file), 0o600);
    rmSync(file);
  }
});

test("lines waiting when the outpost closes are written there and then, once; a line never brings back a file that was removed", async () => {
  const s = new RunStore("t-close", "scribe", "f1:-:scribe:1");
  saveAt(s, upTo(1), 1);
  await runsSettled();
  for (let n = 2; n <= 5; n++) saveAt(s, upTo(n), n); // the first of these is on its way to disk, the rest wait
  assert.equal(savedRun(s.path)?.turn, 5, "read from memory meanwhile");
  flushRuns();
  const flushed = readFileSync(s.path, "utf8");
  assert.deepEqual(linesOf(s.path).slice(1).map((l) => [l.at, l.messages.length]), [[0, 5]]);
  await runsSettled();
  assert.equal(readFileSync(s.path, "utf8"), flushed, "the write that was under way stood down");
  saveAt(s, upTo(6), 6);
  await runsSettled();
  assert.deepEqual(savedRun(s.path)?.messages, upTo(6));
  // Ended on its own terms with a line on its way.
  saveAt(s, upTo(7), 7);
  s.finish();
  await runsSettled();
  assert.equal(existsSync(s.path), false);
});

test("a line that couldn't be written isn't followed by another: the next save writes the file whole", async () => {
  const s = new RunStore("t-fail", "scribe", "w1:-:scribe:1");
  saveAt(s, upTo(1), 1);
  await runsSettled();
  rmSync(s.path); // (the file went away under the run: adding to it fails)
  saveAt(s, upTo(2), 2);
  await runsSettled();
  assert.equal(existsSync(s.path), false);
  assert.equal(savedRun(s.path)?.turn, 2, "still held, to be written");
  saveAt(s, upTo(3), 3);
  await runsSettled();
  assert.deepEqual(linesOf(s.path).slice(1).map((l) => [l.at, l.messages.length]), [[0, 3]]);
  saveAt(s, upTo(4), 4);
  await runsSettled();
  assert.deepEqual(savedRun(s.path)?.messages, upTo(4));
  s.finish();
});

test("a process killed while it is saving leaves a file that reads, and a run after the restart carries on from it", async () => {
  // Another process saves as fast as it can (some saves alone, some waiting and going in together) until it is killed.
  const script = join(process.cwd(), "saver.mts");
  writeFileSync(script, `
    const { RunStore, runsSettled } = await import(${JSON.stringify(join(REPO, "src/stores/runstore.store.ts"))});
    const store = new RunStore("t-kill", "scribe", "k1:-:scribe:1");
    const messages = [{ role: "user", content: "m0" }];
    for (let i = 1; i < 3000; i++) {
      messages.push({ role: i % 2 ? "assistant" : "user", content: "m" + i + " " + "x".repeat(3000) });
      store.save({ model: "m", turn: i, messages, authorOf: () => undefined, ops: [["bash\\nx", i]] });
      if (i % 3) await runsSettled();
    }`);
  const file = `${RUNS_DIR}/t-kill_scribe.json`;
  const child = spawn(process.execPath, ["--import", import.meta.resolve("tsx"), script], { stdio: ["ignore", "ignore", "pipe"] }); // node itself, so the kill reaches the process that is saving
  let errors = "";
  child.stderr.on("data", (d) => { errors += d; });
  const gone = new Promise<void>((done) => child.on("exit", () => done()));
  const size = () => { try { return statSync(file).size; } catch { return 0; } };
  for (let i = 0; i < 6000 && size() < 400_000 && child.exitCode === null; i++) await new Promise((r) => setTimeout(r, 5));
  child.kill("SIGKILL");
  await gone;
  assert.ok(size() >= 400_000, `the other process saved for a while before it was killed${errors && `: ${errors}`}`);

  const left = savedRun(file)!;
  assert.ok(left, "what it left can be read");
  const n = left.messages.length;
  assert.ok(n > 100, `${n} messages`);
  assert.deepEqual(left.messages.map((m) => String(m.content).split(" ")[0]), Array.from({ length: n }, (_, i) => `m${i}`), "every message up to a save, in order, none twice");
  assert.deepEqual([left.turn, left.ops], [n - 1, [["bash\nx", n - 1]]], "and the journal's counts as they were at that same save");

  const next = new RunStore("t-kill", "scribe", "k2:-:scribe:1", "k1");
  assert.deepEqual([next.path, next.restored?.messages.length], [file, n]);
  saveAt(next, [...left.messages, said(n)] as M[], n);
  saveAt(next, [...left.messages, said(n), said(n + 1)] as M[], n + 1);
  next.abandon();
  await runsSettled();
  assert.deepEqual(linesOf(file).map((l) => l.at ?? l.run), ["k2:-:scribe:1", 0, n + 1]);
  assert.equal(savedRun(file)?.messages.length, n + 2);
});

// ---------- A transcript a run can still be carried on from is never written over (the gap review of 12/16/2026) ----------

test("a run that picks nothing up never writes over, or removes, a transcript its journal still holds open: it keeps its own beside it", async () => {
  const { OpJournal } = await import("../services/run/oplog.service.ts");
  // The Artificer's run was stopped by you: its journal run is open, and its transcript is kept.
  const j1 = new OpJournal("t-over:artificer", "e1:q1:artificer:1", undefined, "e1", { key: "step:1" });
  const s1 = new RunStore("t-over", "artificer", "e1:q1:artificer:1", undefined, { key: "step:1" });
  j1.begin(); save(s1, "the stopped run's work");
  await runsSettled();
  j1.abandon(true); s1.abandon();
  // A job fires in the conversation and sends the Artificer: it carries nothing.
  const j2 = new OpJournal("t-over:artificer", "e2:q1:artificer:2", [], "e2", { key: "step:1" }, true);
  const s2 = new RunStore("t-over", "artificer", "e2:q1:artificer:2", [], { key: "step:1" });
  assert.notEqual(s2.path, s1.path, "a file of its own");
  j2.begin(); save(s2, "the job's work");
  await runsSettled();
  assert.equal(savedRun(s1.path)?.run, "e1:q1:artificer:1", "the stopped run's transcript is as it was");
  j2.end(); s2.finish();
  assert.equal(existsSync(s2.path), false, "its own is removed when it ends");
  assert.equal(existsSync(s1.path), true);
  // Resume.
  const s3 = new RunStore("t-over", "artificer", "e3:q1:artificer:3", "e1", { key: "step:1" });
  assert.equal(saidIn(s3), "the stopped run's work");
  s3.finish();
  // One that broke off is kept from a run beside it the same way; a message of yours that replies to
  // something else moves the task on, as it does in the journal, and writes over it as before.
  const j6 = new OpJournal("t-over3:artificer", "e1:q1:artificer:1", undefined, "e1", { key: "step:1" });
  const s6 = new RunStore("t-over3", "artificer", "e1:q1:artificer:1", undefined, { key: "step:1" });
  j6.begin(); save(s6, "the work that broke off");
  await runsSettled();
  j6.abandon(); s6.abandon();
  const stepIn = new RunStore("t-over3", "artificer", "e2:q1:artificer:2", [], { key: "quest" }, true);
  assert.notEqual(stepIn.path, s6.path, "someone stepping in keeps a file of their own");
  stepIn.finish();
  // Its own expedition's next quest for that work (sent again after it failed) starts over in the same file.
  const sentAgain = new RunStore("t-over3", "artificer", "e1:q1b:artificer:3", undefined, { key: "step:1" });
  assert.equal(sentAgain.path, s6.path);
  sentAgain.abandon();
  const moved = new RunStore("t-over3", "artificer", "e5:q1:artificer:4", "e0", { key: "step:1" });
  assert.equal(moved.path, s6.path, "the task moved on");
  moved.finish();
  // A transcript no journal holds open (its run ended, or was let go of) is written over as before.
  const s4 = new RunStore("t-over2", "artificer", "e1:q1:artificer:1", undefined, { key: "step:1" });
  save(s4, "nobody's"); s4.abandon();
  await runsSettled();
  const s5 = new RunStore("t-over2", "artificer", "e2:q1:artificer:2", [], { key: "step:1" });
  assert.equal(s5.path, s4.path);
  s5.finish();
});

// ---------- A message's text is kept while the message says the same (fix 10 of 12/25/2026) ----------
// A save used to turn every message into text again, pictures and all, on the server's one thread.

// The save as it was before any text was kept, and what it would have left in the file, save by
// save: every message turned into text at every save, and a line or the whole file chosen from those.
type Saving = Parameters<Store["save"]>[0];
function asBefore(run: string, agent: string) {
  let last: { texts: string[]; authors: (string | null)[]; counts: Map<string, number> } | null = null;
  let file = "";
  const line = (at: number, now: { model: string; turn: number; savedAt: number; on?: string[] }, texts: string[], authors: (string | null)[], ops: [string, number][]) =>
    `{"at":${at},"model":${JSON.stringify(now.model)},"turn":${JSON.stringify(now.turn)},"savedAt":${now.savedAt},${now.on ? `"on":${JSON.stringify(now.on)},` : ""}"authors":${JSON.stringify(authors)},"ops":${JSON.stringify(ops)},"messages":[${texts.join(",")}]}\n`;
  return (s: Saving): string => {
    const texts = s.messages.map((m) => JSON.stringify(m));
    const authors = s.messages.map((m) => s.authorOf(m) ?? null);
    const now = { model: s.model, turn: s.turn, savedAt: Date.now(), ...(s.on ? { on: s.on } : {}) };
    const head = '{"v":2,' + JSON.stringify({ run, agent }).slice(1);
    const was = last;
    let same = 0;
    if (was) while (same < was.texts.length && same < texts.length && was.texts[same] === texts[same] && was.authors[same] === authors[same]) same++;
    const addable = !!was && same >= was.texts.length - 1 && s.ops.filter(([k]) => was.counts.has(k)).length === was.counts.size;
    file = addable ? file + line(same, now, texts.slice(same), authors.slice(same), s.ops.filter(([k, n]) => was!.counts.get(k) !== n)) : `${head}\n${line(0, now, texts, authors, s.ops)}`;
    last = { texts, authors, counts: new Map(s.ops) };
    return file;
  };
}
// Stand-ins for what a run reads: a picture or a PDF as base64 (never the same one twice), and the calls around them.
let stamp = 0;
const base64 = (chars: number) => { const seed = `${(++stamp).toString(36)}/`; return (seed + "iVBORw0KGgoAAAANSUhEUgAA+/".repeat(Math.ceil(chars / 26))).slice(0, chars); };
const picture = (chars: number) => ({ type: "image", source: { type: "base64", media_type: "image/png", data: base64(chars) } });
const pdf = (chars: number) => ({ type: "document", source: { type: "base64", media_type: "application/pdf", data: base64(chars) }, title: "a.pdf" });
const call = (id: string, input: unknown = { command: "ls" }): M => ({ role: "assistant", content: [{ type: "text", text: "Looking." }, { type: "tool_use", id, name: "bash", input }] });
const result = (id: string, content: unknown): M => ({ role: "user", content: [{ type: "tool_result", tool_use_id: id, content }] });
const MARK = "outpost-long-string-left-out"; // what the store puts where a long string was, when it reads what a message says (runstore.store.ts)

test("fix 10: a save turns into text only what is new, not every picture the transcript already holds", async (t) => {
  const s = new RunStore("t-kept", "scout", "k1:-:scout:1");
  const messages: M[] = upTo(40);
  for (let i = 0; i < 6; i++) messages.push(call(`shot_${i}`, {}), result(`shot_${i}`, [picture(2_000_000)]));
  // How much text JSON.stringify makes while a save is made.
  const textMade = (f: () => void) => {
    const real = JSON.stringify;
    let made = 0;
    JSON.stringify = ((...a: Parameters<typeof real>) => { const out = real(...a); made += out?.length ?? 0; return out; }) as typeof real;
    try { f(); } finally { JSON.stringify = real; }
    return made;
  };
  assert.ok(textMade(() => saveAt(s, messages, 1)) > 12_000_000, "the first save has it all to write");
  messages.push(said(41));
  const again = textMade(() => saveAt(s, messages, 2));
  assert.ok(again < 100_000, `one short message more made ${again.toLocaleString()} characters of text: the six pictures were turned into text again`);
  await runsSettled();
  assert.deepEqual(savedRun(s.path)?.messages, messages);
  // How long a save takes, the old way and now (said, not held to: the clock here is anyone's).
  const old = asBefore("k1:-:scout:1", "scout");
  const time = (f: () => void) => { const at = performance.now(); f(); return performance.now() - at; };
  const middle = (ms: number[]) => ms.sort((a, b) => a - b)[ms.length >> 1];
  const before: number[] = [], after: number[] = [];
  for (let n = 3; n < 12; n++) {
    messages.push(said(40 + n));
    before.push(time(() => old({ model: "m", turn: n, messages, authorOf: () => undefined, ops: [] })));
    after.push(time(() => saveAt(s, messages, n)));
  }
  t.diagnostic(`a save of a transcript with six 2 MB pictures: ${middle(before).toFixed(1)} ms before, ${middle(after).toFixed(2)} ms now (the middle of ${before.length} saves)`);
  await runsSettled();
  assert.deepEqual(savedRun(s.path)?.messages, messages);
  s.finish();
});

test("fix 10: what a save writes is, byte for byte, what it wrote when every message was turned into text each time", async (t) => {
  // (The old save and the new one are made at the same moment, so they stamp it the same. From the
  // real time on: the store clears out files that are a week old by this clock.)
  let clock = Date.now();
  t.mock.method(Date, "now", () => clock);
  let runs = 0;
  // A run's saves, each set against the file the old save would have left.
  const run = () => {
    const id = `b${++runs}:-:scout:1`, s = new RunStore(`t-bytes-${runs}`, "scout", id), old = asBefore(id, "scout");
    let turn = 0;
    return { s, save: async (messages: M[], what: string, ops: [string, number][] = [["bash\nx", turn + 1]]) => {
      clock += 1_000;
      const saving: Saving = { model: "m", turn: ++turn, messages, authorOf: (m) => (m.role === "assistant" ? "model-a" : undefined), ops, on: ["model-a"] };
      const expected = old(saving);
      s.save(saving);
      await runsSettled();
      assert.ok(readFileSync(s.path, "utf8") === expected, `the file differs after: ${what}`);
      assert.deepEqual(savedRun(s.path)?.messages, JSON.parse(JSON.stringify(messages)), `what reads back differs after: ${what}`);
    } };
  };

  // Each way the loop, or anything else, can change what a saved message says.
  const a = run();
  // (Values of every kind JSON has a rule for, in a message with a long string and in one without.)
  const odd = { n: 1.5, zero: -0, large: 1e21, small: 1e-7, none: null, yes: true, gone: undefined, list: [1, [2, {}], undefined, () => 1, "é\"\\\n\t\u0007"], "a \"key\" ☕": "\ud83d", when: new Date(0), deep: { a: { b: [] } } };
  const m: M[] = [{ role: "user", content: "Look at these." }, call("c1", odd), result("c1", "a\nb \"quoted\" \\ \u2028 \ud800 ☕ ".repeat(300)), call("c2", { path: "/tmp/shot.png", note: "x".repeat(1_500), ...odd }),
    result("c2", [{ type: "text", text: "Two pictures:" }, picture(40_000), picture(40_000)]), call("c3"), result("c3", [pdf(60_000)]), { role: "assistant", content: "Seen." }, { role: "user", content: "y".repeat(5_000) }];
  await a.save(m, "the first save");
  await a.save(m, "nothing new");
  m.push(call("c4"));
  await a.save(m, "a call added");
  m.push(result("c4", [picture(30_000)]));
  await a.save(m, "a picture added");
  m[10].content = [...m[10].content, { type: "text", text: "carry on" }];
  await a.save(m, "the last message added to where it stands");
  m[10].content[0].content[0].source.data = base64(30_000);
  await a.save(m, "the last message's picture become another of the same length");
  m.push({ role: "assistant", content: "On it." });
  await a.save(m, "a reply added");
  m[4].content[0].content[1].source.data = base64(40_000);
  await a.save(m, "an earlier picture become another of the same length, in place");
  const pair = m[4].content[0].content;
  [pair[1], pair[2]] = [pair[2], pair[1]];
  await a.save(m, "two pictures changed places in one message");
  pair[1].cache_control = { type: "ephemeral" };
  await a.save(m, "a cache marker put on a picture");
  delete pair[1].cache_control;
  await a.save(m, "and taken off again");
  pair[2] = { type: "text", text: "[This picture was too large to keep.]" };
  await a.save(m, "a picture swapped for a line of text");
  m[6].content[0].content[0].title = "b.pdf";
  await a.save(m, "a PDF renamed in place");
  m[6].content[0].content[0].source = { ...m[6].content[0].content[0].source, data: m[6].content[0].content[0].source.data.slice(0, -4) + "AAAA" };
  await a.save(m, "a PDF's last few characters changed");
  m[2].content[0].content = "[Old tool result cleared.]";
  await a.save(m, "an old tool result cleared in place");
  m[3].content[1].input.note = "z".repeat(1_500);
  await a.save(m, "a call's long input changed in place");
  m[8].content += "!";
  await a.save(m, "a long message added to");
  m[8] = { role: "user", content: m[8].content };
  await a.save(m, "a message replaced by another that says the same");
  m[6] = JSON.parse(JSON.stringify(m[6]));
  await a.save(m, "a message with a PDF replaced by a copy of itself");
  m[1] = call("c1", { command: "pwd" });
  await a.save(m, "a message replaced by one that says something else");
  m[4].content[0].content[1] = { ...pair[1] };
  m[4].content[0].content[0].text = MARK;
  await a.save(m, "a message that holds the store's own mark as a string");
  m[4].content[0].content[1].source.data = base64(40_000);
  await a.save(m, "and its picture changed, the mark still there");
  m[4].content[0].content[0].text = `It said "${MARK}`;
  m[4].content[0].content.push({ type: "text", text: MARK.repeat(60) });
  await a.save(m, "the mark at the end of a string after a quote, and in a long string");
  m[4].content[0].content[1].source.data = base64(40_000);
  await a.save(m, "and its picture changed again");
  // (Read with long strings left out, these two say the same: only the count of marks tells them apart.)
  m[0].content = [{ type: "text", text: MARK }, { type: "text", text: "v".repeat(1_200) }];
  await a.save(m, "the mark as one block's words, and a long string as the next's");
  m[0].content.reverse();
  await a.save(m, "and the two turned round");
  m.splice(2, 4, { role: "assistant", content: "[summary of what was done]" });
  await a.save(m, "the context made smaller");
  m.push(call("c5"), result("c5", [picture(20_000), pdf(20_000)]));
  await a.save(m, "added to after that", []);
  m.pop();
  await a.save(m, "a message taken off the end");
  m.push({ role: "assistant", content: MARK });
  await a.save(m, "a reply that is the mark and nothing else");
  m.at(-1)!.content = [{ type: "text", text: MARK }, { type: "text", text: `"${MARK}"` }];
  await a.save(m, "and changed where it stands");
  a.s.finish();

  // And changes nobody thought of: a few hundred made by chance (the same ones each time), a save after each.
  let seed = 20261225;
  const rnd = (n: number) => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return Math.floor((seed / 2 ** 32) * n); };
  const block = () => [() => ({ type: "text", text: `t${rnd(1_000)}` }), () => ({ type: "text", text: "w".repeat(990 + rnd(20)) }), () => picture(1_000 + rnd(3_000)), () => pdf(1_000 + rnd(3_000)), () => ({ type: "text", text: MARK })][rnd(5)]();
  const b = run();
  const f: M[] = [{ role: "user", content: "Begin." }];
  let ids = 0;
  await b.save(f, "the first save");
  for (let step = 0; step < 300; step++) {
    const at = rnd(f.length), blocks = f[at].content, kind = rnd(12);
    let what: string;
    if (kind < 4 || f.length < 3) { const id = `f${++ids}`; f.push(call(id, { n: rnd(5) }), result(id, Array.from({ length: 1 + rnd(3) }, block))); what = "a call and its result added"; }
    else if (typeof blocks === "string") { f[at].content = [{ type: "text", text: blocks }, block()]; what = "a message of words given a block"; }
    else if (kind === 4) { blocks.push(block()); what = "a block added in place"; }
    else if (kind === 5) { f[at].content = [...blocks, block()]; what = "a message's blocks replaced by more"; }
    else if (kind === 6) { const inner = blocks[0]?.content; if (Array.isArray(inner)) inner[rnd(inner.length)] = block(); else blocks[0] = block(); what = "a block replaced in place"; }
    else if (kind === 7) { const inner = blocks[0]?.content; const p = Array.isArray(inner) ? inner.find((x: any) => x.source) : undefined; if (p) p.source.data = base64(p.source.data.length); what = "a picture or PDF become another of the same length"; }
    else if (kind === 8) { const inner = blocks[0]?.content; if (Array.isArray(inner)) inner.reverse(); what = "a result's blocks turned round"; }
    else if (kind === 9) { f[at] = JSON.parse(JSON.stringify(f[at])); what = "a message replaced by a copy of itself"; }
    else if (kind === 10) { f[at] = { role: f[at].role, content: `said again ${rnd(100)}` }; what = "a message replaced by other words"; }
    else { const from = 1 + rnd(f.length - 2); f.splice(from, 1 + rnd(3), { role: "assistant", content: "[summary]" }); what = "the middle made smaller"; }
    await b.save(f, `step ${step}: ${what}`, rnd(10) ? [["bash\nx", step]] : []);
  }
  b.s.finish();
});
