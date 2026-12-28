// The crew's background processes: starting one, reading its output from where each reader left
// off, writing to it, waiting for a line, stopping it (and what ignores the polite ask), the limits,
// what ends with a quest or a run, and the sweep of what a killed camp left behind.
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { enterSandbox } from "../../../tests/helpers/sandbox.ts";

enterSandbox("procs");
const P = await import("./procs.service.ts");
const { groupAlive } = await import("../../utils/platform.ts");
const { TooSlow } = await import("../../utils/slowregex.ts");
const { processStart } = await import("../../utils/procstart.ts");
const { setAsker } = await import("./ask.service.ts");
const { bashFor, runShell, rl } = await import("../../tools/tools.tool.ts");
const { procToolsFor } = await import("../../tools/procs.tool.ts");
const { withExpedition, withQuest } = await import("./context.service.ts");

after(async () => { await P.resetProcsForTests(); rl.close(); });

const owner = (expedition = "e1", quest?: string) => ({ expedition, ...(quest ? { quest } : {}), agent: "artificer" });
async function start(command: string, o: { expedition?: string; quest?: string; scope?: "quest" | "expedition" } = {}) {
  const r = await P.startProc({ command, cwd: process.cwd(), owner: owner(o.expedition, o.quest), scope: o.scope });
  assert.ok(!("refused" in r), "refused" in r ? r.refused : "");
  return r as { proc: import("./procs.service.ts").Proc; first: string };
}

// Stopped, and seen to be: a stop that couldn't be seen to finish (a busy machine takes its time
// over a kill) leaves it on record and is tried again, as the minute's look does.
async function stopFully(id: string, why = "done") {
  const end = Date.now() + 30_000;
  let p = await P.stopProc(id, why, 300);
  while (p?.unstopped && Date.now() < end) p = await P.stopProc(id, why, 300);
  return p;
}

test("a process starts in the background: its first output comes back, colour codes are stripped, and the log keeps it all", async () => {
  const { proc, first } = await start("printf '\\033[32mready\\033[0m on 5173\\n'; sleep 30");
  assert.equal(proc.state, "running");
  assert.match(proc.id, /^p\d+$/);
  assert.equal(first, "ready on 5173\n");
  assert.ok(groupAlive(proc.pid), "it leads a process group of its own");
  const done = await stopFully(proc.id, "done here");
  assert.equal(done!.state, "stopped");
  assert.equal(readFileSync(proc.log, "utf8"), "ready on 5173\n");
  assert.deepEqual(JSON.parse(readFileSync(P.PROCS_FILE, "utf8")).procs, [], "procs.json lists only what's running");
});

test("a secret it was given on purpose is masked in its record, its output and its log, and a prompt isn't held up", async () => {
  const hide = { value: "plain-looking-value-7f3a9c", kind: "x" };
  const command = `: ${hide.value}; printf 'plain-looking-'; sleep 0.3; echo 'value-7f3a9c'; printf 'Your name: p'; sleep 30`;
  const r = await P.startProc({ command, cwd: process.cwd(), owner: owner(), hide });
  assert.ok("proc" in r);
  assert.equal(r.first, "[redacted:x]\nYour name: p");
  assert.ok(r.proc.command.startsWith(": [redacted:x]; "));
  for (const file of [P.PROCS_FILE, r.proc.log]) assert.ok(!readFileSync(file, "utf8").includes(hide.value), file);
  await stopFully(r.proc.id);
});

test("each reader gets what it hasn't seen yet; since all, tail and grep", async () => {
  const { proc } = await start("echo one; echo two; read go; echo three; sleep 30");
  await P.waitFor(proc.id, { line: /two/, timeoutSec: 5 });
  assert.equal(P.readOutput(proc.id, "artificer")!.text, "", "whoever started it saw its first 2 seconds as it started");
  assert.equal(P.readOutput(proc.id, "wizard")!.text, "one\ntwo\n", "another reader has its own place");
  assert.equal(P.readOutput(proc.id, "wizard")!.text, "", "nothing new");
  P.writeInput(proc.id, "x\n");
  await P.waitFor(proc.id, { line: /three/, timeoutSec: 5 });
  assert.equal(P.readOutput(proc.id, "artificer")!.text, "three\n");
  assert.equal(P.readOutput(proc.id, "wizard")!.text, "three\n");
  assert.equal(P.readOutput(proc.id, "artificer", { since: "all", tail: 2 })!.text, "two\nthree");
  assert.equal(P.readOutput(proc.id, "artificer", { since: "all", grep: /^t/ })!.text, "two\nthree");
  await P.stopProc(proc.id, "done", 300);
});

test("a pattern that would take hours is stopped in a moment: process_output and process_wait say it's too slow, once", async () => {
  await P.resetProcsForTests();
  const slow = "(?<=^|x)(a+)+$", long = `${"a".repeat(29)}!`; // seconds on these thirty characters, twice as long for each a more
  const [output, , wait] = procToolsFor("artificer");
  await withExpedition({ id: "e-slow" }, async () => {
    const { proc } = await start(`echo ready; read go; echo ${long}; echo ${long}; echo more; sleep 30`, { expedition: "e-slow" });
    await P.waitFor(proc.id, { line: /ready/, timeoutSec: 5 });
    // A line the pattern is slow on arrives while it waits: the wait ends there, and what's printed next isn't held up by it again.
    const waiting = P.waitFor(proc.id, { line: new RegExp(slow), timeoutSec: 20 });
    let began = Date.now();
    P.writeInput(proc.id, "x\n");
    assert.deepEqual(await waiting, { tooSlow: true });
    assert.equal((await P.waitFor(proc.id, { line: /(?<=^|x)more$/, timeoutSec: 5 }))!.found, "more", "an ordinary look-behind still finds its line");
    assert.ok(Date.now() - began < 2000, `the wait ended after ${Date.now() - began} ms`);
    began = Date.now();
    assert.throws(() => P.readOutput(proc.id, "wizard", { grep: new RegExp(slow) }), TooSlow);
    assert.equal(P.readOutput(proc.id, "wizard")!.text, `ready\n${long}\n${long}\nmore\n`, "what it hadn't read is still unread");
    assert.match(String(await output.run!({ id: proc.id, since: "all", grep: slow })), /^That isn't a regular expression I can use: it takes too long to run/);
    assert.match(String(await wait.run!({ id: proc.id, line: slow, timeoutSec: 20 })), /^That isn't a regular expression I can use: it takes too long to run/);
    assert.ok(Date.now() - began < 2500, `three answers after ${Date.now() - began} ms`);
    assert.equal(P.readOutput(proc.id, "wizard", { since: "all", grep: /(?<=^|x)a+!$/ })!.text, `${long}\n${long}`);
    await stopFully(proc.id);
  });
  await P.resetProcsForTests();
});

test("input reaches it, and eof closes it", async () => {
  const { proc } = await start("while read line; do echo \"got $line\"; done; echo bye");
  assert.equal(P.writeInput(proc.id, "hello\n"), "");
  assert.equal((await P.waitFor(proc.id, { line: /^got /, timeoutSec: 5 }))!.found, "got hello");
  P.writeInput(proc.id, "", true);
  assert.deepEqual(await P.waitFor(proc.id, { timeoutSec: 5 }), { ended: true });
  const p = P.getProc(proc.id)!;
  assert.equal(p.state, "exited");
  assert.equal(p.exitCode, 0);
  assert.match(P.readOutput(proc.id, "x", { since: "all" })!.text, /bye/);
  assert.match(P.writeInput(proc.id, "more\n")!, /isn't running any more/);
});

test("stopping asks the whole group, then makes it: a process that ignores SIGTERM is killed, and so is what it started", async () => {
  const { proc } = await start("trap '' TERM; (trap '' TERM; sleep 60) & while true; do sleep 0.1; done");
  const at = Date.now();
  await P.stopProc(proc.id, "stopped by the test", 400);
  assert.ok(Date.now() - at >= 400, "it was given its grace first");
  assert.equal(groupAlive(proc.pid), false, "nothing of it is left");
  assert.equal(P.getProc(proc.id)!.why, "stopped by the test");
});

test("a regex wait: what was printed already counts, a later line is waited for, and a timeout says so", async () => {
  const { proc } = await start("echo booting; sleep 0.4; echo 'Local: http://localhost:5173/'; sleep 30");
  assert.equal((await P.waitFor(proc.id, { line: /boot/, timeoutSec: 5 }))!.found, "booting");
  const at = Date.now();
  assert.equal((await P.waitFor(proc.id, { line: /localhost:(\d+)/, timeoutSec: 5 }))!.found, "Local: http://localhost:5173/");
  assert.ok(Date.now() - at < 3_000);
  assert.deepEqual(await P.waitFor(proc.id, { line: /never/, timeoutSec: 1 }), { timedOut: true });
  await P.stopProc(proc.id, "done", 300);
  assert.deepEqual(await P.waitFor(proc.id, { line: /never/, timeoutSec: 1 }), { ended: true });
});

test("one wait holds as long as a command bash waits on may take: two minutes, not one", async (t) => {
  const { proc } = await start("sleep 300");
  t.mock.timers.enable({ apis: ["setTimeout"] });
  let got: unknown;
  void P.waitFor(proc.id, { timeoutSec: 600 }).then((w) => { got = w; });
  t.mock.timers.tick(119_000);
  await Promise.resolve();
  assert.equal(got, undefined, "still waiting past a minute");
  t.mock.timers.tick(1_000);
  await new Promise((r) => setImmediate(r));
  assert.deepEqual(got, { timedOut: true });
  t.mock.timers.reset();
  await P.stopProc(proc.id, "done", 300);
  const wait = procToolsFor("artificer")[2];
  assert.match(JSON.stringify(wait.def), /up to 120\)/);
});

test("limits: 3 a run and 10 across the outpost by default, or what settings say", async () => {
  const started = [];
  for (let i = 0; i < 3; i++) started.push((await start("sleep 30", { expedition: "limits" })).proc);
  const fourth = await P.startProc({ command: "sleep 30", cwd: process.cwd(), owner: owner("limits") });
  assert.match("refused" in fourth ? fourth.refused : "", /already has 3 background processes running/);
  started.push((await start("sleep 30", { expedition: "limits-2" })).proc); // another run has room
  writeFileSync("camp/settings.json", JSON.stringify({ processes: { perRun: 5, perCamp: 4 } }));
  const fifth = await P.startProc({ command: "sleep 30", cwd: process.cwd(), owner: owner("limits-3") });
  assert.match("refused" in fifth ? fifth.refused : "", /4 background processes are running across the outpost/);
  writeFileSync("camp/settings.json", "{}");
  await Promise.all(started.map((p) => P.stopProc(p.id, "done", 300)));
});

test("a quest's processes end with the quest, unless kept for the run; the run's end stops the rest", async () => {
  const mine = (await start("sleep 30", { expedition: "e9", quest: "q1" })).proc;
  const kept = (await start("sleep 30", { expedition: "e9", quest: "q1", scope: "expedition" })).proc;
  assert.equal(mine.scope, "quest", "inside a quest, the quest is the default");
  assert.equal(await P.stopProcs({ quest: "q1" }, undefined, 300), 1);
  assert.equal(P.getProc(mine.id)!.state, "stopped");
  assert.equal(P.getProc(kept.id)!.state, "running");
  assert.equal(await P.stopProcs({ expedition: "e9" }, undefined, 300), 1);
  assert.equal(P.getProc(kept.id)!.why, "stopped when its run ended");
});

test("Stop ends it with the run", async () => {
  const stop = new AbortController();
  const r = await P.startProc({ command: "sleep 30", cwd: process.cwd(), owner: owner("e-stop"), signal: stop.signal });
  assert.ok(!("refused" in r));
  stop.abort();
  await new Promise((ok) => setTimeout(ok, 50));
  await P.stopProc(r.proc.id); // (waits for the stop already under way)
  assert.equal(P.getProc(r.proc.id)!.why, "stopped with the run");
  assert.equal(groupAlive(r.proc.pid), false);
});

test("Stop while it's being started: it's stopped at once, not left running after the run was stopped", async () => {
  const { localSpawner } = P;
  // Stop lands while the spawner is still at work (a sandboxed one waits for its proxy first).
  // (The shell forks the sleep rather than becoming it: its pipes close as soon as both are
  // killed, while the sleep can still be in the group until it's reaped. startProc waits for that.)
  const before = new AbortController();
  let spawned = false;
  const r1 = await P.startProc({ command: "sleep 30; :", cwd: process.cwd(), owner: owner("e-stop-start"), signal: before.signal,
    spawn: async (port, id) => { before.abort(); await new Promise((ok) => setTimeout(ok, 20)); spawned = true; return localSpawner("sleep 30; :", process.cwd())(port, id); } });
  if ("refused" in r1) assert.equal(spawned, false);
  else {
    assert.notEqual(r1.proc.state, "running", "stopped with the run, not left running after Stop");
    assert.equal(groupAlive(r1.proc.pid), false);
  }
});

test("at boot, what a killed camp left running is stopped, checked by pid and start time; and its ids aren't used again", async () => {
  await P.resetProcsForTests();
  const orphan = spawn("/bin/sh", ["-c", "sleep 60"], { detached: true, stdio: "ignore" });
  const stranger = spawn("/bin/sh", ["-c", "sleep 60"], { detached: true, stdio: "ignore" });
  await new Promise((ok) => setTimeout(ok, 100));
  const entry = (id: string, pid: number, startTime?: string) => ({ id, pid, command: "npm run dev", cwd: process.cwd(), owner: owner("old"), scope: "expedition", startedAt: Date.now(), startTime, log: "x" });
  writeFileSync(P.PROCS_FILE, JSON.stringify({ next: 41, procs: [
    entry("p40", orphan.pid!, P.startTimeOf(orphan.pid!)),
    entry("p41", stranger.pid!, "Mon Jan  1 00:00:00 2001"), // the same pid, but not the process that was started
  ] }));
  try {
    assert.equal(await P.sweepOrphans(300), 1);
    assert.equal(groupAlive(orphan.pid!), false, "the orphan is gone");
    assert.equal(groupAlive(stranger.pid!), true, "a process that only has its pid is left alone");
    assert.equal(P.endedOnRestart("p40")?.command, "npm run dev");
    const { proc } = await start("sleep 30");
    assert.equal(proc.id, "p42", "ids carry on from the last camp's");
    await P.stopProc(proc.id, "done", 300);
    // A crew member asking after one by its old id is told what became of it.
    const [output] = procToolsFor("artificer");
    assert.match(String(await output.run!({ id: "p40" })), /ended when the outpost restarted/);
  } finally {
    try { process.kill(-stranger.pid!, "SIGKILL"); } catch { /* gone */ }
    try { process.kill(-orphan.pid!, "SIGKILL"); } catch { /* gone */ }
  }
});

// ---------- the record, and what a killed outpost leaves on it ----------

type Entry = import("./procs.service.ts").OnRecord;
const onRecord = (): Entry[] => JSON.parse(readFileSync(P.PROCS_FILE, "utf8")).procs;
const putOnRecord = (procs: Entry[], next = 100) => writeFileSync(P.PROCS_FILE, JSON.stringify({ next, procs }));
const entryOf = (id: string, o: Partial<Entry> = {}): Entry => ({ id, command: "npm run dev", cwd: process.cwd(), owner: owner("old"), scope: "expedition", startedAt: Date.now(), log: `camp/procs/old/${id}.log`, ...o });
// A process of the test's own, leading a group of its own; it says when it's up.
async function standIn(): Promise<{ pid: number; end: () => void }> {
  const c = spawn("/bin/sh", ["-c", "echo up; sleep 60"], { detached: true, stdio: ["ignore", "pipe", "ignore"] });
  await new Promise<void>((ok) => c.stdout!.once("data", () => ok()));
  return { pid: c.pid!, end: () => { try { process.kill(-c.pid!, "SIGKILL"); } catch { /* gone */ } } };
}
const gone = async (pid: number, ms = 10_000) => { const until = Date.now() + ms; while (groupAlive(pid) && Date.now() < until) await new Promise((ok) => setTimeout(ok, 20)); return !groupAlive(pid); };

test("a reset between tests leaves nothing of its own on record, even one whose stop couldn't be seen to finish", async () => {
  await P.resetProcsForTests();
  putOnRecord([]);
  const { proc } = await start("sleep 60");
  P.setGroupStopForTests(async () => false);
  try {
    await P.resetProcsForTests();
    assert.deepEqual(onRecord(), []);
  } finally {
    P.setGroupStopForTests(null);
    endOwn(proc.pid);
  }
});

test("it's on record before it's started, with its port, so an outpost killed in between leaves a trace; one that never starts comes off", async () => {
  await P.resetProcsForTests();
  putOnRecord([]);
  let before: Entry | undefined;
  const spawner = P.localSpawner("sleep 30", process.cwd());
  const r = await P.startProc({ command: "sleep 30", cwd: process.cwd(), owner: owner(), spawn: (port, id) => { before = onRecord().find((k) => k.id === id); return spawner(port, id); } });
  assert.ok("proc" in r);
  assert.ok(before, "there as it's being started");
  assert.equal(before.pid, undefined, "with no number yet");
  assert.equal(before.by?.pid, process.pid);
  assert.equal(before.port, r.proc.port);
  assert.equal(onRecord().find((k) => k.id === r.proc.id)?.pid, r.proc.pid, "filled in once it has one");
  await stopFully(r.proc.id);
  const failed = await P.startProc({ command: "x", cwd: process.cwd(), owner: owner(), spawn: () => { throw new Error("no such thing"); } });
  assert.ok("refused" in failed);
  assert.deepEqual(onRecord(), []);
});

test("an outpost killed as it was starting one: nothing is known to stop, so it's kept on record and said, until you've seen to it", async () => {
  await P.resetProcsForTests();
  const dead = { pid: 2 ** 30, start: "never", run: "another life" };
  putOnRecord([entryOf("p50", { by: dead, seen: Date.now(), port: 3456 })]);
  assert.equal(await P.sweepOrphans(200), 0);
  assert.deepEqual(P.stillLeft().map((k) => [k.id, k.fate]), [["p50", "unknown"]]);
  const [output] = procToolsFor("artificer");
  const said = String(await output.run!({ id: "p50" }));
  assert.match(said, /whether it did start isn't known: if so it's still running, most likely on port 3456/);
  assert.match(said, /Look at what's running before you start it again/);
  // Another member's, from another run, isn't told of it.
  assert.match(String(await procToolsFor("scout")[0].run!({ id: "p50" })), /There's no background process p50 in this run/);
  assert.equal(P.dismissLeft("p50"), true);
  assert.deepEqual([onRecord(), P.stillLeft(), P.dismissLeft("p50")], [[], [], false]);
});

test("one that can't be told from a stranger is left alone and stays on record, through every write that follows", async () => {
  await P.resetProcsForTests();
  const it = await standIn();
  try {
    // Last seen a minute before what has its number now was started, and its own start was never read.
    putOnRecord([entryOf("p60", { pid: it.pid, seen: Date.now() - 60_000 })]);
    assert.equal(await P.sweepOrphans(200), 0);
    assert.equal(groupAlive(it.pid), true, "not signalled");
    const { proc } = await start("sleep 30");
    assert.equal(proc.id, "p101", "ids are counted in the file");
    assert.deepEqual(onRecord().map((k) => k.id), ["p60", proc.id], "a start keeps it");
    await P.stopProc(proc.id, "done", 300);
    assert.equal(await P.sweepOrphans(200), 0);
    assert.deepEqual(onRecord().map((k) => k.id), ["p60"], "a stop and a second sweep do too");
    assert.match(String(await procToolsFor("artificer")[0].run!({ id: "p60" })), /it may still be running.*left alone/);
    it.end();
    assert.ok(await gone(it.pid));
    await P.sweepOrphans(200);
    assert.deepEqual([onRecord(), P.stillLeft()], [[], []], "it comes off once nothing has its number");
  } finally { it.end(); }
});

test("a write while the sweep is half-way loses nothing", async () => {
  await P.resetProcsForTests();
  const it = await standIn();
  let letIt!: () => void;
  const held = new Promise<void>((ok) => { letIt = ok; });
  P.setGroupStopForTests(async (pid) => { await held; it.end(); return gone(pid); });
  try {
    putOnRecord([entryOf("p70", { pid: it.pid, start: processStart(it.pid) ?? undefined, seen: Date.now() }), entryOf("p71", { by: { pid: 2 ** 30, start: "never", run: "another life" }, seen: Date.now() })]);
    const sweep = P.sweepOrphans();
    assert.equal(P.sweepOrphans(), sweep, "a second sweep joins the first");
    const { proc } = await start("sleep 30");
    assert.deepEqual(onRecord().map((k) => k.id).sort(), [proc.id, "p70", "p71"].sort());
    letIt();
    assert.equal(await sweep, 1);
    assert.deepEqual(onRecord().map((k) => k.id).sort(), [proc.id, "p71"].sort(), "only the one that was stopped came off");
    P.setGroupStopForTests(null);
    await P.stopProc(proc.id, "done", 300);
  } finally { letIt(); P.setGroupStopForTests(null); it.end(); }
});

test("a stop that doesn't take keeps the entry, says so, and is tried again", async () => {
  await P.resetProcsForTests();
  const it = await standIn();
  try {
    putOnRecord([entryOf("p80", { pid: it.pid, start: processStart(it.pid) ?? undefined, seen: Date.now() })]);
    P.setGroupStopForTests(async () => false);
    assert.equal(await P.sweepOrphans(), 0);
    assert.deepEqual(P.stillLeft().map((k) => [k.id, k.fate]), [["p80", "unstopped"]]);
    assert.deepEqual(onRecord().map((k) => k.id), ["p80"]);
    assert.match(String(await procToolsFor("artificer")[0].run!({ id: "p80" })), /wouldn't stop.*tried again every minute/);
    P.setGroupStopForTests(null);
    assert.equal(await P.sweepOrphans(300), 1);
    assert.deepEqual([onRecord(), groupAlive(it.pid)], [[], false]);
    // One of this outpost's own, the same.
    const { proc } = await start("sleep 30");
    P.setGroupStopForTests(async () => false);
    assert.equal((await P.stopProc(proc.id, "done here"))!.unstopped, true);
    assert.deepEqual(onRecord().map((k) => k.id), [proc.id]);
    const stop = procToolsFor("artificer")[3];
    assert.match(String(await withExpedition({ id: "e1" }, () => stop.run!({ id: proc.id }))), /still/);
    P.setGroupStopForTests(null);
    assert.equal((await P.stopProc(proc.id, "again", 300))!.unstopped, undefined);
    assert.deepEqual([onRecord(), groupAlive(proc.pid)], [[], false]);
  } finally { P.setGroupStopForTests(null); it.end(); }
});

// Two outposts' processes on one camp, each starting its own at the same moment: a script of its own
// that starts three, says so, and waits.
async function another(run: string): Promise<{ pid: number; ids: string[]; pids: number[]; kill: () => Promise<void> }> {
  const script = join(process.cwd(), `writer-${run}.mts`);
  writeFileSync(script, [
    `const P = await import(${JSON.stringify(new URL("./procs.service.ts", import.meta.url).href)});`,
    `const one = () => P.startProc({ command: "sleep 120", cwd: process.cwd(), port: false, owner: { expedition: ${JSON.stringify(run)}, agent: "artificer" } });`,
    `const rs = await Promise.all([one(), one(), one()]);`,
    `console.log("up " + JSON.stringify(rs.map((r) => [r.proc.id, r.proc.pid])));`,
    `setInterval(() => {}, 1000);`,
  ].join("\n"));
  const child = spawn(process.execPath, ["--import", "tsx", script], { cwd: process.cwd(), stdio: ["ignore", "pipe", "pipe"] });
  const exited = new Promise<void>((ok) => child.once("exit", () => ok()));
  let out = "", err = "";
  child.stderr.on("data", (d: Buffer) => { err += d; });
  await new Promise<void>((ok) => { child.stdout.on("data", (d: Buffer) => { out += d; if (/^up .*\n/m.test(out)) ok(); }); void exited.then(ok); });
  const said = out.match(/^up (.*)$/m)?.[1];
  assert.ok(said, `it started them: ${err}`);
  const started = JSON.parse(said) as [string, number][];
  return { pid: child.pid!, ids: started.map(([id]) => id), pids: started.map(([, pid]) => pid), kill: async () => { child.kill("SIGKILL"); await exited; } };
}

test("two outpost processes on one camp keep each other's entries; the sweep leaves a live one's alone, and stops them once it was killed", async () => {
  await P.resetProcsForTests();
  putOnRecord([]);
  const [a, b] = await Promise.all([another("run-a"), another("run-b")]);
  const all = [...a.pids, ...b.pids];
  try {
    assert.equal(new Set([...a.ids, ...b.ids]).size, 6, "no id twice");
    assert.deepEqual(onRecord().map((k) => k.pid).sort(), [...all].sort(), "all six are on record");
    assert.equal(await P.sweepOrphans(300), 0, "both are still going");
    assert.ok(all.every((pid) => groupAlive(pid)));
    assert.match(String(await procToolsFor("artificer")[0].run!({ id: a.ids[0] })), /started by another outpost process on this same folder.*still going/);
    await a.kill();
    assert.equal(await P.sweepOrphans(300), 3);
    assert.ok(a.pids.every((pid) => !groupAlive(pid)), "the killed one's are stopped");
    assert.ok(b.pids.every((pid) => groupAlive(pid)), "the other's go on");
    assert.deepEqual(onRecord().map((k) => k.id).sort(), [...b.ids].sort());
  } finally {
    await a.kill(); await b.kill();
    for (const pid of all) try { process.kill(-pid, "SIGKILL"); } catch { /* gone */ }
  }
  await P.sweepOrphans(300);
  assert.deepEqual(onRecord(), []);
});

test("bash with background: true asks as any command does, says so on the card, and the process tools work with what it started", async () => {
  await P.resetProcsForTests();
  const titles: string[] = [];
  setAsker(async (q) => { titles.push(q.title); return "y"; });
  const bash = bashFor("artificer").run!;
  const [output, input, wait, stop, list] = procToolsFor("artificer");
  await withExpedition({ id: "e-bash" }, () => withQuest("q-bash", async () => {
    const said = String(await bash({ command: "echo 'listening on 4000'; echo \"port=$PORT\"; while read l; do echo \"echo $l\"; done", background: true }));
    assert.match(said, /^Started (p\d+) in the background \(pid \d+\)\. It's stopped when your .+ ends/);
    assert.match(said, /listening on 4000/);
    const port = said.match(/Its PORT is (\d+): a server that reads \$PORT listens there/)?.[1];
    assert.ok(port, said);
    assert.match(said, new RegExp(`\nport=${port}$`, "m"), "PORT reaches it through bash, as any command's environment does");
    assert.match(titles[0], /in the background:$/);
    const id = said.match(/^Started (p\d+)/)![1];
    assert.match(String(await output.run!({ id })), /\(nothing new since you last looked\)/, "the first 2 seconds were already shown… and read");
    assert.match(String(await input.run!({ id, text: "ping\n" })), /^Sent 5 characters/);
    assert.match(String(await wait.run!({ id, line: "echo ping", timeoutSec: 5 })), /printed: echo ping/);
    assert.match(String(await list.run!({})), new RegExp(`${id} \\(echo 'listening on 4000'.*yours, until its quest ends: running`));
    assert.match(String(await stop.run!({ id })), new RegExp(`^Stopped ${id}`));
    assert.match(String(await stop.run!({ id })), /had already been stopped/);
  }));
  // Another run's processes aren't anyone else's to see.
  await withExpedition({ id: "e-other" }, async () => assert.match(String(await list.run!({})), /^No background processes/));
});

test("a plain command that leaves something running with & comes back at once, instead of waiting for its pipes", async () => {
  const at = Date.now();
  const out = await runShell("sleep 30 & echo $!", { timeoutMs: 20_000 });
  assert.ok(Date.now() - at < 5_000, `came back in ${Date.now() - at}ms`);
  const pid = Number(out.split("\n")[0]);
  assert.ok(pid > 0, out);
  assert.match(out, /left something running in the background/);
  try { process.kill(pid, "SIGKILL"); } catch { /* gone */ }
  // A command whose output is just slow to drain is not one of those.
  assert.equal(await runShell("echo done", { timeoutMs: 20_000 }), "done");
});

// ---------- ports (BG3) ----------

const NODE = JSON.stringify(process.execPath);
// A real HTTP server, on $PORT unless given another (0: one the system picks), printing nothing.
const server = (port = "process.env.PORT") => `${NODE} -e "require('http').createServer((q, s) => s.end('ok')).listen(${port}, '127.0.0.1')"`;

test("two quests side by side are handed different ports, in PORT, from the pool, and never one the crew is kept out of", async () => {
  await P.resetProcsForTests();
  const [a, b] = await Promise.all([
    start("echo \"port $PORT\"; sleep 30", { quest: "q-a" }),
    start("echo \"port $PORT\"; sleep 30", { quest: "q-b" }),
  ]);
  assert.ok(a.proc.port && b.proc.port && a.proc.port !== b.proc.port, `${a.proc.port} and ${b.proc.port}`);
  assert.equal(a.first, `port ${a.proc.port}\n`);
  assert.equal(b.first, `port ${b.proc.port}\n`);
  const { offLimits } = await import("../browser/address.service.ts");
  for (const port of [a.proc.port!, b.proc.port!]) {
    assert.ok(port >= P.PORT_POOL.from && port <= P.PORT_POOL.to);
    assert.ok(!offLimits().ports.has(port));
  }
  await Promise.all([a, b].map((x) => P.stopProc(x.proc.id, "done", 300)));
});

test("a port something already listens on isn't handed out", async () => {
  await P.resetProcsForTests({ from: P.PORT_POOL.from }); // (the pool's first port is the one tried first)
  const net = await import("node:net");
  const holder = net.createServer();
  const held = await new Promise<boolean>((ok) => { holder.once("error", () => ok(false)); holder.listen(P.PORT_POOL.from, "127.0.0.1", () => ok(true)); });
  try {
    const { proc } = await start("sleep 30");
    assert.ok(proc.port !== undefined);
    if (held) assert.notEqual(proc.port, P.PORT_POOL.from);
    await P.stopProc(proc.id, "done", 300);
  } finally { holder.close(); }
});

test("a port wait: found once the process group listens, on its PORT, with the address to open", async () => {
  const { proc } = await start(server());
  const got = (await P.waitFor(proc.id, { port: "any", timeoutSec: 20 }))!;
  assert.equal(got.port, proc.port, JSON.stringify(got));
  assert.equal(got.url, `http://localhost:${proc.port}/`);
  assert.equal(await (await fetch(got.url!)).text(), "ok");
  assert.equal((await P.waitFor(proc.id, { port: proc.port, timeoutSec: 5 }))!.port, proc.port);
  assert.equal(P.getProc(proc.id)!.listening, proc.port);
  await P.stopProc(proc.id, "done", 300);
});

test("a server that picks its own port: \"any\" reports that one, and a wait for its PORT times out saying where it does listen", async () => {
  const { proc } = await start(server("0"));
  const got = (await P.waitFor(proc.id, { port: "any", timeoutSec: 20 }))!;
  assert.ok(got.port && got.port !== proc.port, JSON.stringify(got));
  const missed = (await P.waitFor(proc.id, { port: proc.port, timeoutSec: 2 }))!;
  assert.equal(missed.timedOut, true);
  assert.deepEqual(missed.elsewhere, [got.port]);
  await P.stopProc(proc.id, "done", 300);
});

test("a local address in the output counts as the port", async () => {
  const { proc } = await start("echo building; sleep 0.3; echo '  ➜  Local:   http://localhost:4321/'; sleep 30");
  const got = (await P.waitFor(proc.id, { port: 4321, timeoutSec: 5 }))!;
  assert.deepEqual(got, { found: "➜  Local:   http://localhost:4321/", port: 4321, url: "http://localhost:4321/" });
  assert.equal((await P.waitFor(proc.id, { port: "any", timeoutSec: 5 }))!.port, 4321);
  await P.stopProc(proc.id, "done", 300);
  // What counts: a local address with a port. 0.0.0.0 and :: are opened at localhost.
  assert.deepEqual(P.addressIn("Listening on http://0.0.0.0:8000"), { port: 8000, url: "http://localhost:8000/" });
  assert.deepEqual(P.addressIn("open http://127.0.0.1:3000/app?x=1, or"), { port: 3000, url: "http://127.0.0.1:3000/app?x=1" });
  assert.deepEqual(P.addressIn("[http://[::]:5000]"), { port: 5000, url: "http://localhost:5000/" });
  assert.equal(P.addressIn("fetching https://registry.npmjs.org:443/react"), undefined);
  assert.equal(P.addressIn("see http://localhost/docs"), undefined);
});

test("process_wait with a port: where it's serving, a timeout that says it's still waiting, and a port it can't use", async () => {
  await P.resetProcsForTests();
  const [, , wait, , list] = procToolsFor("artificer");
  await withExpedition({ id: "e-ports" }, async () => {
    const quiet = (await start("sleep 30", { expedition: "e-ports" })).proc;
    assert.match(String(await wait.run!({ id: quiet.id, port: "any", timeoutSec: 1 })),
      new RegExp(`^Still waiting: ${quiet.id} is running and hasn't started serving on a port in 1s\\. Call process_wait again`));
    assert.match(String(await wait.run!({ id: quiet.id, port: "http" })), /^port is a port number/);
    const web = (await start(server(), { expedition: "e-ports" })).proc;
    assert.equal(String(await wait.run!({ id: web.id, port: "any", timeoutSec: 20 })), `${web.id} is serving on port ${web.port}: open http://localhost:${web.port}/`);
    assert.match(String(await list.run!({})), new RegExp(`${web.id} .*PORT ${web.port}, serving on ${web.port}\\)`));
    const own = (await start(server("0"), { expedition: "e-ports" })).proc;
    assert.match(String(await wait.run!({ id: own.id, port: "any", timeoutSec: 20 })), new RegExp(`^${own.id} is serving on port \\d+ \\(not the PORT it was handed, ${own.port}: it picked its own\\)`));
  });
  await P.resetProcsForTests();
});

test("on exit, one whose stop is still under way is killed too, and nothing is killed twice", async () => {
  const { proc } = await start("trap '' TERM; while true; do sleep 0.1; done");
  const { proc: quiet } = await start("sleep 30");
  assert.ok(P.exitHooked(), "starting one hooked the process's exit");
  const stopping = P.stopProc(proc.id, "stopping when the camp closed", 10_000); // (it ignores SIGTERM: 10s of grace to come)
  assert.equal(P.getProc(proc.id)!.state, "stopped", "it already counts as stopped");
  const at = Date.now();
  const killed: number[] = [];
  P.killProcsNow((pid) => { killed.push(pid); process.kill(-pid, "SIGKILL"); });
  assert.deepEqual(killed.sort(), [proc.pid, quiet.pid].sort());
  await stopping;
  assert.ok(Date.now() - at < 5_000, "it didn't wait out the grace");
  assert.equal(groupAlive(proc.pid), false);
  P.killProcsNow((pid) => killed.push(pid));
  assert.equal(killed.length, 2, "nothing is killed twice");
});

test("a stop that has finished isn't killed again on exit (its pid may belong to something else by then)", async () => {
  const { proc } = await start("sleep 30");
  await P.stopProc(proc.id, "done", 300);
  const killed: number[] = [];
  P.killProcsNow((pid) => killed.push(pid));
  assert.deepEqual(killed, []);
});

// One whose shell has exited, leaving something running in its group (its output elsewhere, so that
// starting it needn't wait). What a look at its group finds is stood in for; the signals are counted.
async function leaderless(expedition: string) {
  const { proc } = await start("sleep 300 >/dev/null 2>&1 & exit 0", { expedition });
  assert.deepEqual([proc.state, groupAlive(proc.pid)], ["running", true], "it goes on while its group does");
  return proc;
}
// What has its number now started long after it was last known to be its own.
const strangers = async (pgids: number[]) => new Map(pgids.map((g) => [g, [{ pid: g + 1, started: Date.now() + 3_600_000 }]]));
const endOwn = (pid: number) => { try { process.kill(-pid, "SIGKILL"); } catch { /* gone */ } };
const until = async (what: () => boolean) => { const end = Date.now() + 20_000; while (!what() && Date.now() < end) await new Promise((ok) => setTimeout(ok, 20)); assert.ok(what(), "it came to that"); };

test("once its shell has exited, a group that can't be told from a stranger's is never signalled: not by a stop, the run's end, the minute's retry or the exit hook", async () => {
  await P.resetProcsForTests();
  const proc = await leaderless("e-stranger");
  const signalled: number[] = [];
  try {
    P.setGroupStopForTests(async (pid) => { signalled.push(pid); return true; });
    P.setGroupLookForTests(strangers);
    await P.stopProcs({ expedition: "e-stranger" });
    const p = P.getProc(proc.id)!;
    assert.deepEqual([p.state, p.unstopped, p.unsure], ["stopped", true, true]);
    assert.match(P.describeEnd(p), /can't be told from something else, so it has been left alone, and it's looked at again every minute/);
    await P.stopProc(proc.id); // (as the minute's look does)
    P.killProcsNow((pid) => signalled.push(pid));
    assert.deepEqual(signalled, []);
    assert.deepEqual(onRecord().map((k) => k.id), [proc.id], "it stays on record for the next start");
    // Once what's there is known to be its own again, it's stopped and comes off.
    P.setGroupLookForTests(null);
    P.setGroupStopForTests(null);
    assert.equal((await P.stopProc(proc.id, "stopped", 300))!.unsure, undefined);
    assert.deepEqual([onRecord(), groupAlive(proc.pid)], [[], false]);
  } finally { P.setGroupLookForTests(null); P.setGroupStopForTests(null); endOwn(proc.pid); }
});

test("a running one whose number has gone to a stranger's group is ended, left alone and kept on record; ps not answering ends nothing", async () => {
  await P.resetProcsForTests();
  const proc = await leaderless("e-taken");
  const signalled: number[] = [];
  try {
    P.setGroupStopForTests(async (pid) => { signalled.push(pid); return true; });
    let asked = 0;
    P.setGroupLookForTests(async () => { asked++; return null; });
    await until(() => asked >= 2);
    assert.equal(P.getProc(proc.id)!.state, "running");
    P.setGroupLookForTests(strangers);
    await until(() => P.getProc(proc.id)!.unsure === true);
    assert.match(P.describeEnd(P.getProc(proc.id)!), /^exited with code 0, but something may be left of it/);
    assert.deepEqual([signalled, onRecord().map((k) => k.id)], [[], [proc.id]]);
    endOwn(proc.pid);
    assert.ok(await gone(proc.pid));
    await P.stopProc(proc.id); // (the minute's look)
    assert.deepEqual([signalled, onRecord()], [[], []], "it comes off once the number is nobody's");
  } finally { P.setGroupLookForTests(null); P.setGroupStopForTests(null); endOwn(proc.pid); }
});

test("the record says a group was seen only when it was proven its own, and the exit hook goes by a proof no older than a few seconds", async () => {
  await P.resetProcsForTests();
  const proc = await leaderless("e-proof");
  try {
    P.setGroupLookForTests(async () => null); // (ps says nothing from here on)
    P.stillRunning();
    const proven = onRecord()[0]!.seen!;
    P.stillRunning(proven + 3_600_000);
    assert.equal(onRecord()[0]!.seen, proven, "there being a group isn't proof");
    const killed: number[] = [];
    P.killProcsNow((pid) => { killed.push(pid); }, proven + 60_000);
    assert.equal(killed.length, 0, "too long ago: left on record for the next start");
    assert.equal(onRecord().length, 1);
    P.killProcsNow((pid) => killed.push(pid), proven + 1_000);
    assert.deepEqual(killed, [proc.pid], "proven a moment ago");
  } finally { P.setGroupLookForTests(null); endOwn(proc.pid); }
});

// The terminal, a headless run and the watch hook nothing of their own: what starts a process hooks
// the process's exit. Each way a process like theirs ends, in a process of its own.
for (const [how, end] of [
  ["process.exit (the end of a headless run, /exit)", "process.exit(0);"],
  ["SIGTERM (kill, a closed terminal)", "process.kill(process.pid, 'SIGTERM');"],
  ["an uncaught error", "setTimeout(() => { throw new Error('boom'); }, 0);"],
] as const) {
  test(`what the crew left running ends with the process: ${how}`, async () => {
    const script = join(process.cwd(), `exits-${Math.random().toString(36).slice(2)}.mts`);
    writeFileSync(script, [
      `const P = await import(${JSON.stringify(new URL("./procs.service.ts", import.meta.url).href)});`,
      `const r = await P.startProc({ command: "sleep 60", cwd: process.cwd(), owner: { expedition: "e9", agent: "artificer" } });`,
      `console.log("pid " + r.proc.pid);`,
      end,
      `setInterval(() => {}, 1000);`,
    ].join("\n"));
    const child = spawn(process.execPath, ["--import", "tsx", script], { cwd: process.cwd(), stdio: ["ignore", "pipe", "pipe"] });
    let out = "";
    child.stdout.on("data", (d: Buffer) => { out += d; });
    child.stderr.resume();
    const code = await new Promise<number | null>((ok) => child.on("exit", ok));
    const pid = Number(out.match(/pid (\d+)/)?.[1]);
    assert.ok(pid > 0, `it started one: ${out}`);
    try {
      const until = Date.now() + 2_000;
      while (groupAlive(pid) && Date.now() < until) await new Promise((ok) => setTimeout(ok, 20));
      assert.equal(groupAlive(pid), false, "nothing of it is left");
      assert.notEqual(code, null, "the process ended by exiting, so its exit hooks ran");
    } finally { try { process.kill(-pid, "SIGKILL"); } catch { /* gone, as it should be */ } }
  });
}

test("entries that can't be right are set aside and said once; what's good in the file is kept, and nothing is signalled by a number that names no process", async () => {
  await P.resetProcsForTests();
  const it = await standIn();
  const said: string[] = [], was = console.error;
  console.error = (...a: unknown[]) => { said.push(a.join(" ")); };
  const copies = () => readdirSync("camp").filter((n) => n.startsWith("procs.json.damaged-"));
  const before = copies().length;
  try {
    const dead = { pid: 2 ** 30, start: "never", run: "another life" };
    const odd = [null, "p1", 7, {}, { id: 5, pid: it.pid }, ...[0, 1, -1, 1.5, "12", null, -it.pid].map((pid, i) => ({ ...entryOf(`p7${i}`), pid })),
      { ...entryOf("p80", { pid: it.pid }), by: { pid: 0, start: "x", run: "r" } }, { ...entryOf("p81", { pid: it.pid }), by: "me" }];
    const bare = { id: "p90", pid: it.pid, owner: { agent: "artificer" } }; // (no command, no times: kept, and proven by nothing)
    const noNumber = { ...entryOf("p91", { by: dead }), pid: -1 };
    writeFileSync(P.PROCS_FILE, JSON.stringify({ next: 95, procs: [...odd, bare, noNumber] }));
    const signalled: number[] = [], kill = process.kill;
    process.kill = ((pid: number, sig?: string | number) => { if (sig !== 0) signalled.push(pid); return sig === 0 ? kill.call(process, pid, sig) : true; }) as typeof process.kill;
    try { assert.equal(await P.sweepOrphans(100), 0); } finally { process.kill = kill; }
    assert.deepEqual(signalled, []);
    assert.deepEqual(P.stillLeft().map((k) => [k.id, k.fate, typeof k.command]), [["p90", "unknown", "string"], ["p91", "unknown", "string"]]);
    assert.deepEqual(onRecord().map((k) => k.id), ["p90", "p91"]);
    await P.sweepOrphans(100);
    assert.equal(copies().length, before + 1, "one copy of the file as it was");
    assert.equal(said.length, 1);
    assert.match(said[0]!, new RegExp(`${odd.length} of the background processes on record can't be made out, so if they're still running, they won't be found and stopped.*kept at`));
    const { proc } = await start("sleep 30");
    assert.equal(proc.id, "p96");
    await P.stopProc(proc.id, "done", 300);
  } finally {
    console.error = was;
    it.end();
    for (const n of copies().slice(before)) rmSync(join("camp", n));
  }
  assert.ok(await gone(it.pid));
  P.dismissLeft("p91");
  await P.sweepOrphans(100);
  assert.deepEqual(onRecord(), []);
});

test("an owner on record with no start is told by its pid: one that's going keeps its processes", async () => {
  await P.resetProcsForTests();
  const [it, by] = [await standIn(), await standIn()];
  try {
    putOnRecord([entryOf("p30", { pid: it.pid, start: processStart(it.pid)!, by: { pid: by.pid, run: "another" } })]);
    assert.equal(await P.sweepOrphans(200), 0);
    assert.ok(groupAlive(it.pid), "its owner is still going");
    by.end();
    assert.ok(await gone(by.pid));
    assert.equal(await P.sweepOrphans(200), 1);
    assert.ok(await gone(it.pid));
  } finally { it.end(); by.end(); }
});

test("ids go on past every one there's a trace of when the record is damaged or gone, so none names two processes", async () => {
  const mine = join("camp", "procs", "ids-run"), aside = join("camp", "procs.json.damaged-2026-01-01");
  const was = console.error;
  console.error = () => {};
  try {
    await P.resetProcsForTests();
    mkdirSync(mine, { recursive: true });
    writeFileSync(join(mine, "p700.log"), "an earlier one's output");
    writeFileSync(P.PROCS_FILE, '{"next": 650, "procs": [{"id": "p6');
    const one = await start("sleep 30");
    assert.equal(one.proc.id, "p701", "past the logs");
    await P.stopProc(one.proc.id, "done", 300);
    await P.resetProcsForTests();
    rmSync(P.PROCS_FILE, { force: true });
    writeFileSync(aside, '{"next": 800, "procs": [{"id": "p6');
    const two = await start("sleep 30");
    assert.equal(two.proc.id, "p801", "and past what was set aside");
    await P.stopProc(two.proc.id, "done", 300);
  } finally {
    console.error = was;
    for (const n of readdirSync("camp")) if (n.startsWith("procs.json.damaged-")) rmSync(join("camp", n));
    rmSync(mine, { recursive: true, force: true });
    await P.resetProcsForTests();
    putOnRecord([]);
  }
});

for (const [what, clears] of [["a terminal's or a headless run's own come off the record as it exits, others' stay", true], ["the server's stay for its next start to say", false]] as const) {
  test(`at a camp with no server: ${what}`, async () => {
    await P.resetProcsForTests();
    putOnRecord([entryOf("p20", { by: { pid: 2 ** 30, start: "never", run: "another life" } })]);
    const script = join(process.cwd(), `leaver-${clears}.mts`);
    writeFileSync(script, [
      `const P = await import(${JSON.stringify(new URL("./procs.service.ts", import.meta.url).href)});`,
      clears ? "P.clearRecordOnExit();" : "",
      `const r = await P.startProc({ command: "sleep 120", cwd: process.cwd(), port: false, owner: { expedition: "leaver", agent: "artificer" } });`,
      `console.log("pid " + r.proc.pid);`,
      `process.exit(0);`,
    ].join("\n"));
    const child = spawn(process.execPath, ["--import", "tsx", script], { cwd: process.cwd(), stdio: ["ignore", "pipe", "inherit"] });
    let out = "";
    child.stdout.on("data", (d: Buffer) => { out += d; });
    await new Promise<void>((ok) => child.once("close", () => ok()));
    const pid = Number(out.match(/pid (\d+)/)?.[1]);
    assert.ok(pid > 0, out);
    try {
      assert.ok(await gone(pid));
      assert.deepEqual(onRecord().map((k) => k.pid), clears ? [undefined] : [undefined, pid]);
    } finally { try { process.kill(-pid, "SIGKILL"); } catch { /* gone */ } }
    putOnRecord([]);
  });
}

test("the logs of a run untouched for a week are pruned", () => {
  // A run's logs of its own.
  mkdirSync(join(P.PROCS_DIR, "old-run"), { recursive: true });
  writeFileSync(join(P.PROCS_DIR, "old-run", "p1.log"), "done\n");
  const later = Date.now() + 8 * 86_400_000;
  assert.ok(P.pruneProcLogs(later, true) >= 1);
});

// ---------- what's kept of ended ones (G4) ----------

// One that prints line and ends, read to its end.
async function ran(command: string, o: { expedition?: string | null } = {}) {
  const r = await P.startProc({ command, cwd: process.cwd(), owner: o.expedition === null ? { agent: "artificer" } : owner(o.expedition ?? "e1") });
  assert.ok(!("refused" in r), "refused" in r ? r.refused : "");
  const { proc } = r as { proc: import("./procs.service.ts").Proc };
  await P.waitFor(proc.id, { timeoutSec: 10 });
  return proc;
}

test("an ended one is kept while its run goes on and for a while after it ends; one outside a run, for a while after it ended", async () => {
  await P.resetProcsForTests();
  const inRun = await ran("echo built", { expedition: "e-keep" });
  const solo = await ran("echo alone", { expedition: null });
  const later = Date.now() + 2 * P.KEEP_SOLO_MS;
  assert.equal(P.forgetEnded(Date.now() + P.KEEP_AFTER_RUN_MS), 0, "a run that goes on keeps it, however long");
  assert.ok(P.getProc(inRun.id), "kept while its run goes on");
  assert.equal(P.forgetEnded(later), 1, "one outside any run goes after its time");
  assert.equal(P.getProc(solo.id), undefined);
  assert.equal(P.forgottenProc(solo.id)?.exitCode, 0, "a note of it stays");
  await P.stopProcs({ expedition: "e-keep" });
  assert.equal(P.forgetEnded(Date.now() + P.KEEP_AFTER_RUN_MS - 1_000), 0, "kept a while after its run ends");
  assert.equal(P.forgetEnded(Date.now() + P.KEEP_AFTER_RUN_MS), 1);
  assert.equal(P.getProc(inRun.id), undefined);
  assert.equal(P.readOutput(inRun.id, "x"), null);
  assert.equal(P.forgottenProc(inRun.id)?.log, inRun.log, "its note says where its log is");
  assert.match(readFileSync(inRun.log, "utf8"), /built/, "and the log still has it all");
});

test("no more than a dozen ended ones are kept, nor 4 MB of their output: the longest-ended go first; a running one always stays", async () => {
  await P.resetProcsForTests();
  const live = await start("echo up; sleep 30", { expedition: "e-live" });
  const ids: string[] = [];
  for (let i = 0; i < P.KEEP_ENDED + 2; i++) ids.push((await ran(`echo ${i}`, { expedition: `e-cap${i % 4}` })).id);
  const ended = P.listProcs((p) => p.state !== "running");
  assert.equal(ended.length, P.KEEP_ENDED);
  assert.deepEqual(ended.map((p) => p.id), ids.slice(2), "the first two went");
  assert.ok(P.forgottenProc(ids[0]) && P.forgottenProc(ids[1]));
  assert.equal(P.getProc(live.proc.id)?.state, "running");
  // Four that each printed nearly a megabyte, and a fifth: only four megabytes of them stay.
  const big: string[] = [];
  for (let i = 0; i < 5; i++) big.push((await ran(`head -c 990000 /dev/zero | tr '\\0' x`, { expedition: `e-big${i % 3}` })).id);
  const keptNow = P.listProcs((p) => p.state !== "running");
  assert.ok(!keptNow.some((p) => p.id === big[0]), "the first big one went");
  assert.ok(big.slice(1).every((id) => keptNow.some((p) => p.id === id)), "the newest four stayed");
  assert.ok(keptNow.reduce((n, p) => n + P.readOutput(p.id, "x", { since: "all" })!.text.length, 0) <= P.KEEP_ENDED_BYTES);
  await P.stopProc(live.proc.id, "done", 300);
});

// Something its command started that detached itself and holds its output, as a daemon does (pg_ctl start without -l).
writeFileSync("holder.cjs", `const c = require("node:child_process").spawn(process.execPath, ["-e", "setTimeout(() => {}, 30000)"], { detached: true, stdio: ["ignore", "inherit", "inherit"] }); c.unref(); console.log("holder " + c.pid);`);
const holders: number[] = [];
after(() => { for (const pid of holders) try { process.kill(pid, "SIGKILL"); } catch { /* gone */ } });
const holderIn = (id: string) => { const pid = Number(P.readOutput(id, "test", { since: "all" })?.text.match(/holder (\d+)/)?.[1]); if (pid) holders.push(pid); return pid; };

test("its port goes back once it has gone, even while something it detached still holds its output", async () => {
  await P.resetProcsForTests();
  const { proc } = await start(`${NODE} holder.cjs`, { expedition: "e-held" });
  assert.ok(proc.port, "it was handed one");
  assert.ok(holderIn(proc.id) > 0);
  const until = Date.now() + 5_000;
  while (P.getProc(proc.id)!.state === "running" && Date.now() < until) await new Promise((ok) => setTimeout(ok, 50));
  const p = P.getProc(proc.id)!;
  assert.equal(p.state, "exited", "it has ended: its group is gone");
  assert.match(P.describeEnd(p), /^exited with code 0, leaving something running that detached itself/);
  assert.ok(!P.handedOutPorts().includes(proc.port), "its port went back");
  // And one that's stopped while such a thing holds its output.
  const { proc: two } = await start(`${NODE} holder.cjs; sleep 30`, { expedition: "e-held" });
  assert.ok(holderIn(two.id) > 0);
  assert.ok(P.handedOutPorts().includes(two.port!), "held while it runs");
  await P.stopProc(two.id, "done", 300);
  assert.ok(!P.handedOutPorts().includes(two.port!), "its port went back when it was stopped");
});

test("the process tools say a let-go one has ended and where its output is, rather than that there's no such process", async () => {
  await P.resetProcsForTests();
  const [output, input, wait, stop, list] = procToolsFor("artificer");
  await withExpedition({ id: "e-gone" }, async () => {
    const proc = await ran("echo finished", { expedition: "e-gone" });
    await P.stopProcs({ expedition: "e-gone" });
    P.forgetEnded(Date.now() + P.KEEP_AFTER_RUN_MS);
    for (const tool of [output, input, wait, stop]) {
      const said = String(await tool.run!({ id: proc.id, text: "x" }));
      assert.match(said, new RegExp(`^${proc.id} \\(echo finished\\) has ended \\(exited with code 0\\) and its output is no longer kept; all of it is in .*${proc.id}\\.log`), said);
    }
    assert.match(String(await list.run!({})), new RegExp(`${proc.id} \\(echo finished\\): exited with code 0; its output is no longer kept`));
  });
  await withExpedition({ id: "e-else" }, async () => assert.match(String(await output.run!({ id: "p1" })), /There's no background process p1 in this run/, "another run's isn't anyone else's to hear of"));
});

test("reading from an offset: what's kept from there on, without moving a reader's place", async () => {
  await P.resetProcsForTests();
  const proc = await ran("printf 'one\\ntwo\\n'");
  assert.deepEqual(P.readOutput(proc.id, "page", { from: 4 }), { text: "two\n", lost: 0, total: 8, start: 4 });
  assert.deepEqual(P.readOutput(proc.id, "page", { from: 8 }), { text: "", lost: 0, total: 8, start: 8 });
  assert.equal(P.readOutput(proc.id, "page", { from: 99 })!.text, "one\ntwo\n", "an offset past its end reads it all");
  assert.equal(P.readOutput(proc.id, "page")!.text, "one\ntwo\n", "a reader's place is its own");
});
