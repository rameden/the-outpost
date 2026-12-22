// The record of every run: nothing written before is lost when a run is added or the file is tidied.
import { test } from "node:test";
import assert from "node:assert/strict";
import { appendFileSync, mkdirSync, readFileSync, renameSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { enterSandbox } from "../../tests/helpers/sandbox.ts";

enterSandbox("threads");
const { closeCutOff, recordTurn, copyTurns, allTurns, compactThreads, threadLines, turnsOf, turnOf, turnsByThread, threadFor, THREADS_PATH, recordSide, compactSides, sideTurns, SIDES_PATH } = await import("./threads.store.ts");

const turn = (i: number, status = "done") => ({ thread: `t${i}`, expedition: `r${i}`, agent: "scout", direct: true, task: `ask ${i}`, reply: status === "done" ? `answer ${i}` : "", status });
const line = (i: number, status = "done") => JSON.stringify({ ...turn(i, status), time: new Date(1_700_000_000_000 + i * 1000).toISOString() });
const onDisk = () => readFileSync(THREADS_PATH, "utf8").split("\n").filter(Boolean);
// Runs already on record that this process hasn't read: what the camp finds when it starts.
function leftBehind(runs: number, deadLines = 0) {
  mkdirSync("camp", { recursive: true });
  const lines: string[] = [];
  for (let i = 0; i < runs; i++) {
    if (i < deadLines) lines.push(line(i, "running"));
    lines.push(line(i));
  }
  writeFileSync(THREADS_PATH, lines.join("\n") + "\n");
}

test("a run added before anything was read keeps every run already on record", () => {
  leftBehind(300);
  recordTurn(turn(1000));
  assert.equal(allTurns().length, 301);
  assert.equal(allTurns()[0].expedition, "r0");
  assert.equal(allTurns().at(-1)!.expedition, "r1000");
});

test("a run that ends takes the place of its start, and keeps the time it started", () => {
  leftBehind(3);
  assert.equal(allTurns().length, 3); // read once, so the next writes add to what's known
  recordTurn(turn(7, "running"));
  const started = allTurns().find((t) => t.expedition === "r7")!.time;
  recordTurn(turn(7));
  assert.equal(allTurns().length, 4);
  const ended = allTurns().find((t) => t.expedition === "r7")!;
  assert.deepEqual([ended.status, ended.reply, ended.time], ["done", "answer 7", started]);
  assert.equal(onDisk().length, 5);
});

test("tidying the file by itself, as runs pile up, loses none of them", () => {
  leftBehind(300, 250); // 250 lines nothing reads any more: enough for the tidy to happen
  for (let i = 0; i < 40; i++) recordTurn(turn(2000 + i));
  assert.equal(allTurns().length, 340);
  assert.equal(onDisk().length, 340, "the file was tidied to one line per run, all 340 of them");
  recordTurn(turn(3000)); // the first write after a tidy
  assert.equal(allTurns().length, 341);
  assert.equal(onDisk().length, 341);
});

test("a run added right after a tidy keeps the rest", () => {
  leftBehind(50, 50);
  assert.equal(compactThreads(), 50);
  recordTurn(turn(4000));
  copyTurns([{ ...turn(4001), time: new Date().toISOString() }, { ...turn(4002), time: new Date().toISOString() }]);
  assert.equal(allTurns().length, 53);
  assert.deepEqual(threadLines(), { lines: 53, runs: 53 });
});

test("a file changed from outside is read again, not added to from memory", () => {
  leftBehind(10);
  assert.equal(allTurns().length, 10);
  leftBehind(25); // another process, or a hand edit
  recordTurn(turn(5000));
  assert.equal(allTurns().length, 26);
});

// ---------- What other processes write ----------
// The terminal, the watcher that runs jobs while the outpost is closed, and a tidy in another
// process all write this file too. What's read here has to match the file, whoever wrote it.

// The record as it's read from scratch: every line that parses, the last line for each run winning
// with the time of its first. Written apart from the store's own reading, to check it against.
function fromScratch() {
  let text = "";
  try { text = readFileSync(THREADS_PATH, "utf8"); } catch { /* no file */ }
  const last = new Map<string, any>();
  for (const l of text.split("\n")) {
    if (!l) continue;
    let t: any;
    try { t = JSON.parse(l); } catch { continue; }
    last.set(t.expedition, last.has(t.expedition) ? { ...t, time: last.get(t.expedition).time } : t);
  }
  const turns = [...last.values()];
  const threads = new Map<string, any[]>();
  for (const t of turns) threads.set(t.thread, [...(threads.get(t.thread) ?? []), t]);
  return { turns, threads };
}
function sameAsScratch(why: string) {
  const want = fromScratch();
  assert.deepEqual([...allTurns()], want.turns, `every run, in order (${why})`);
  assert.deepEqual(turnsByThread().map(([id, turns]) => [id, [...turns]]), [...want.threads].map(([id, turns]) => [id, turns]), `each conversation's runs (${why})`);
  for (const [id, turns] of want.threads) assert.deepEqual([...turnsOf(id)], turns, `conversation ${id} (${why})`);
  for (const t of want.turns) assert.deepEqual(turnOf(t.expedition), t, `run ${t.expedition} (${why})`);
}
// Another process's line, as appendLine writes it.
const elsewhere = (t: object) => appendFileSync(THREADS_PATH, JSON.stringify(t) + "\n");
const stamped = (thread: string, expedition: string, status = "done", reply = `answer ${expedition}`) =>
  ({ thread, expedition, agent: "scout", direct: false, task: `ask ${expedition}`, reply, status, time: new Date().toISOString() });

test("a run another process adds is read, without reading the file again", () => {
  leftBehind(20, 5);
  assert.equal(allTurns().length, 20);
  const before = turnsOf("t3"), first = turnOf("r0");
  elsewhere(stamped("t3", "x1", "running", ""));
  elsewhere(stamped("t9", "x2"));
  assert.equal(allTurns().length, 22);
  assert.deepEqual(turnsOf("t3").map((t) => t.expedition), ["r3", "x1"], "it joins its conversation");
  assert.equal(before.length, 1, "what was handed out before doesn't change under the caller");
  assert.equal(turnOf("r0"), first, "only the new lines were read: the runs already read are the same ones");
  elsewhere(stamped("t3", "x1")); // its end, from the other process
  assert.equal(turnOf("x1")!.status, "done");
  assert.equal(turnsOf("t3").at(-1)!.status, "done");
  assert.equal(threadFor("x1")!.turns, 2);
  sameAsScratch("appended elsewhere");
});

test("a file another process tidied or replaced is read again from the start", () => {
  leftBehind(30);
  assert.equal(allTurns().length, 30);
  // Replaced, as a tidy does (a new file put in its place), with an early run changed and one added:
  // longer than before, and the same bytes where reading stopped, so only being a new file gives it away.
  const lines = readFileSync(THREADS_PATH, "utf8").split("\n").filter(Boolean);
  lines[2] = lines[2].replace("answer 2", "ANSWER 2");
  lines.push(line(30));
  writeFileSync(`${THREADS_PATH}.tmp`, lines.join("\n") + "\n");
  const first = turnOf("r0");
  renameSync(`${THREADS_PATH}.tmp`, THREADS_PATH);
  assert.notEqual(turnOf("r0"), first, "read again from the start");
  assert.equal(turnOf("r2")!.reply, "ANSWER 2");
  assert.equal(allTurns().length, 31);
  sameAsScratch("replaced");

  // Rewritten where it is, at the same size.
  lines[4] = lines[4].replace("answer 4", "ANSWER 4");
  writeFileSync(THREADS_PATH, lines.join("\n") + "\n");
  utimesSync(THREADS_PATH, new Date(), new Date(Date.now() + 5000));
  assert.equal(turnOf("r4")!.reply, "ANSWER 4");
  sameAsScratch("rewritten in place");

  // Made shorter.
  writeFileSync(THREADS_PATH, lines.slice(0, 10).join("\n") + "\n");
  assert.equal(allTurns().length, 10);
  assert.equal(turnOf("r20"), undefined);
  sameAsScratch("shortened");
});

test("a line still being written isn't read until it's whole; a torn one is skipped", () => {
  leftBehind(5);
  assert.equal(allTurns().length, 5);
  const next = JSON.stringify(stamped("t1", "w1"));
  appendFileSync(THREADS_PATH, next.slice(0, 40)); // half of it, so far
  assert.equal(allTurns().length, 5);
  appendFileSync(THREADS_PATH, next.slice(40) + "\n");
  assert.equal(allTurns().length, 6);
  assert.equal(turnOf("w1")!.thread, "t1");
  // One that never finished (the writer died), and the next writer closing it off first.
  appendFileSync(THREADS_PATH, JSON.stringify(stamped("t1", "torn")).slice(0, 30));
  appendFileSync(THREADS_PATH, "\n" + JSON.stringify(stamped("t2", "w2")) + "\n");
  assert.equal(turnOf("torn"), undefined);
  assert.equal(turnOf("w2")!.thread, "t2");
  sameAsScratch("torn line");
  // A file that ends without a newline still has its last line read, and only once.
  writeFileSync(THREADS_PATH, [line(0), line(1)].join("\n"));
  assert.equal(allTurns().length, 2);
  appendFileSync(THREADS_PATH, "\n" + JSON.stringify(stamped("t1", "w3")) + "\n");
  assert.deepEqual(allTurns().map((t) => t.expedition), ["r0", "r1", "w3"]);
  sameAsScratch("no final newline");
});

test("what's handed out can't be changed by whoever holds it", () => {
  leftBehind(4);
  const all = allTurns() as any[], mine = turnsOf("t1") as any[], grouped = turnsByThread() as any[];
  assert.throws(() => all.push(all[0]));
  assert.throws(() => mine.pop());
  assert.throws(() => grouped[0].push([]));
  assert.throws(() => grouped.reverse());
  assert.equal(allTurns().length, 4);
  sameAsScratch("after trying");
});

test("a run that moves to another conversation leaves the first one", () => {
  leftBehind(3);
  assert.equal(turnsByThread().length, 3);
  elsewhere(stamped("t2", "r0")); // r0 is now in t2: t0 has no runs left, and t2 began first
  assert.deepEqual(turnsByThread().map(([id]) => id), ["t2", "t1"]);
  assert.deepEqual(turnsOf("t2").map((t) => t.expedition), ["r0", "r2"], "in the order the runs began");
  assert.deepEqual(turnsOf("t0"), []);
  sameAsScratch("moved");
});

test("whatever mix of writers, what's read is what reading the file from scratch gives", () => {
  let seed = 20261210;
  const rnd = () => ((seed = (Math.imul(seed, 1103515245) + 12345) >>> 0) / 2 ** 32);
  const pick = <T>(xs: T[]) => xs[Math.floor(rnd() * xs.length)];
  const runs = Array.from({ length: 50 }, (_, i) => `q${i}`);
  const home = new Map(runs.map((r) => [r, `c${Math.floor(rnd() * 8)}`]));
  leftBehind(10, 4);
  let torn = "";
  for (let step = 0; step < 400; step++) {
    const run = pick(runs), status = rnd() < 0.3 ? "running" : "done";
    if (rnd() < 0.03) home.set(run, `c${Math.floor(rnd() * 8)}`); // it moves
    const thread = home.get(run)!;
    const op = rnd();
    if (torn) { appendFileSync(THREADS_PATH, torn); torn = ""; } // the other writer finishes its line
    else if (op < 0.3) recordTurn({ thread, expedition: run, agent: "scout", direct: rnd() < 0.5, task: `ask ${step}`, reply: `answer ${step}`, status, ...(rnd() < 0.2 ? { links: [`l${step % 3}`] } : {}) });
    else if (op < 0.6) for (let k = 0; k < 1 + Math.floor(rnd() * 3); k++) { const other = pick(runs); elsewhere(stamped(home.get(other)!, other, status, `elsewhere ${step}.${k}`)); }
    else if (op < 0.7) { // half a line now, the rest on the next step
      const whole = JSON.stringify(stamped(thread, run, status, `slow ${step}`)) + "\n";
      const cut = 1 + Math.floor(rnd() * (whole.length - 2));
      appendFileSync(THREADS_PATH, whole.slice(0, cut));
      torn = whole.slice(cut);
    } else if (op < 0.75) copyTurns([stamped(thread, `${run}-copy${step}`)]);
    else if (op < 0.8) compactThreads();
    else if (op < 0.85) { // another process tidies it: a new file in its place
      const { turns } = fromScratch();
      writeFileSync(`${THREADS_PATH}.tmp`, turns.map((t) => JSON.stringify(t)).join("\n") + "\n");
      renameSync(`${THREADS_PATH}.tmp`, THREADS_PATH);
    } else if (op < 0.88) { // a torn line nobody finishes; the next writer closes it off
      appendFileSync(THREADS_PATH, JSON.stringify(stamped(thread, run)).slice(0, 25) + "\n");
    }
    if (rnd() < 0.6) sameAsScratch(`step ${step}`);
  }
  if (torn) appendFileSync(THREADS_PATH, torn);
  sameAsScratch("at the end");
});

test("a run the outpost went down under is closed on the record at the next start, and still reads as cut off", () => {
  recordTurn({ thread: "cut", expedition: "cut-1", agent: "quartermaster", direct: false, task: "first", reply: "done once", status: "done" });
  recordTurn({ thread: "cut", expedition: "cut-2", agent: "quartermaster", direct: false, task: "second", reply: "", status: "running" });
  recordTurn({ thread: "cut", expedition: "cut-3", agent: "quartermaster", direct: false, task: "third", reply: "all done", status: "done" });
  assert.equal(closeCutOff(["cut-2", "cut-2", "cut-3", "nobody"]), 1, "only a run whose record still says running, once");
  assert.equal(turnOf("cut-2")!.status, "interrupted");
  assert.equal(turnOf("cut-3")!.status, "done");
  assert.equal(turnsOf("cut").length, 3);
  assert.equal(closeCutOff(["cut-2"]), 0, "closed already");
  const ctx = threadFor("cut-2")!;
  assert.match(ctx.history, /The last run below was cut off part-way/);
  assert.match(ctx.history, /That run was cut off before it finished/);
  assert.equal(ctx.unfinished, true);
});

test("side questions: the lines that no longer count are dropped, and no question ever is", () => {
  const ask = (i: number) => ({ id: `s${i}`, thread: `t${i % 3}`, question: `Q${i}`, answer: "", status: "running" as const });
  const old = "2025-01-01T00:00:00.000Z";
  for (let i = 0; i < 150; i++) {
    recordSide({ ...ask(i), time: old });
    recordSide({ ...ask(i), status: "done", answer: `A${i}` });
    if (i % 2) recordSide({ ...ask(i), status: "done", answer: `A${i}`, added: "2025-01-02T00:00:00.000Z" });
  }
  const before = [0, 1, 2].map((t) => sideTurns(`t${t}`));
  assert.equal(before.flat().length, 150);
  assert.ok(readFileSync(SIDES_PATH, "utf8").split("\n").length < 375, "some went along the way");
  compactSides(1);
  assert.equal(readFileSync(SIDES_PATH, "utf8").trim().split("\n").length, 150, "one line each");
  assert.deepEqual([0, 1, 2].map((t) => sideTurns(`t${t}`)), before, "and they read as they did");
  assert.ok(sideTurns("t0").every((s) => s.time === old && s.status === "done"), "asked when they were asked");
  assert.equal(compactSides(1), 0, "nothing left to drop");
});

test("a side question's answer is written down when another process holds the lock", () => {
  writeFileSync("camp/sides.lock", `${process.ppid} someone-else\n`);
  try { recordSide({ id: "held", thread: "t-held", question: "Q", answer: "A", status: "done" }); }
  finally { rmSync("camp/sides.lock", { force: true }); }
  assert.deepEqual(sideTurns("t-held").map((s) => s.answer), ["A"]);
});
