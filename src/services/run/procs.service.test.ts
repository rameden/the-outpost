// The crew's background processes: starting one, reading its output from where each reader left
// off, writing to it, waiting for a line, stopping it (and what ignores the polite ask), the limits,
// what ends with a quest or a run, and the sweep of what a killed camp left behind.
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { enterSandbox, NEEDS_POSIX } from "../../../tests/helpers/sandbox.ts";

enterSandbox("procs");
const P = await import("./procs.service.ts");
const { groupAlive } = await import("../../utils/platform.ts");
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

test("a process starts in the background: its first output comes back, colour codes are stripped, and the log keeps it all", { skip: NEEDS_POSIX }, async () => {
  const { proc, first } = await start("printf '\\033[32mready\\033[0m on 5173\\n'; sleep 30");
  assert.equal(proc.state, "running");
  assert.match(proc.id, /^p\d+$/);
  assert.equal(first, "ready on 5173\n");
  assert.ok(groupAlive(proc.pid), "it leads a process group of its own");
  const done = await P.stopProc(proc.id, "done here", 300);
  assert.equal(done!.state, "stopped");
  assert.equal(readFileSync(proc.log, "utf8"), "ready on 5173\n");
  assert.deepEqual(JSON.parse(readFileSync(P.PROCS_FILE, "utf8")).procs, [], "procs.json lists only what's running");
});

test("each reader gets what it hasn't seen yet; since all, tail and grep", { skip: NEEDS_POSIX }, async () => {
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

test("input reaches it, and eof closes it", { skip: NEEDS_POSIX }, async () => {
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

test("stopping asks the whole group, then makes it: a process that ignores SIGTERM is killed, and so is what it started", { skip: NEEDS_POSIX }, async () => {
  const { proc } = await start("trap '' TERM; (trap '' TERM; sleep 60) & while true; do sleep 0.1; done");
  const at = Date.now();
  await P.stopProc(proc.id, "stopped by the test", 400);
  assert.ok(Date.now() - at >= 400, "it was given its grace first");
  assert.equal(groupAlive(proc.pid), false, "nothing of it is left");
  assert.equal(P.getProc(proc.id)!.why, "stopped by the test");
});

test("a regex wait: what was printed already counts, a later line is waited for, and a timeout says so", { skip: NEEDS_POSIX }, async () => {
  const { proc } = await start("echo booting; sleep 0.4; echo 'Local: http://localhost:5173/'; sleep 30");
  assert.equal((await P.waitFor(proc.id, { line: /boot/, timeoutSec: 5 }))!.found, "booting");
  const at = Date.now();
  assert.equal((await P.waitFor(proc.id, { line: /localhost:(\d+)/, timeoutSec: 5 }))!.found, "Local: http://localhost:5173/");
  assert.ok(Date.now() - at < 3_000);
  assert.deepEqual(await P.waitFor(proc.id, { line: /never/, timeoutSec: 1 }), { timedOut: true });
  await P.stopProc(proc.id, "done", 300);
  assert.deepEqual(await P.waitFor(proc.id, { line: /never/, timeoutSec: 1 }), { ended: true });
});

test("limits: 3 a run and 10 across the outpost by default, or what settings say", { skip: NEEDS_POSIX }, async () => {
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

test("a quest's processes end with the quest, unless kept for the run; the run's end stops the rest", { skip: NEEDS_POSIX }, async () => {
  const mine = (await start("sleep 30", { expedition: "e9", quest: "q1" })).proc;
  const kept = (await start("sleep 30", { expedition: "e9", quest: "q1", scope: "expedition" })).proc;
  assert.equal(mine.scope, "quest", "inside a quest, the quest is the default");
  assert.equal(await P.stopProcs({ quest: "q1" }, undefined, 300), 1);
  assert.equal(P.getProc(mine.id)!.state, "stopped");
  assert.equal(P.getProc(kept.id)!.state, "running");
  assert.equal(await P.stopProcs({ expedition: "e9" }, undefined, 300), 1);
  assert.equal(P.getProc(kept.id)!.why, "stopped when its run ended");
});

test("Stop ends it with the run", { skip: NEEDS_POSIX }, async () => {
  const stop = new AbortController();
  const r = await P.startProc({ command: "sleep 30", cwd: process.cwd(), owner: owner("e-stop"), signal: stop.signal });
  assert.ok(!("refused" in r));
  stop.abort();
  await new Promise((ok) => setTimeout(ok, 50));
  await P.stopProc(r.proc.id); // (waits for the stop already under way)
  assert.equal(P.getProc(r.proc.id)!.why, "stopped with the run");
  assert.equal(groupAlive(r.proc.pid), false);
});

test("at boot, what a killed camp left running is stopped, checked by pid and start time; and its ids aren't used again", { skip: NEEDS_POSIX }, async () => {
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

test("bash with background: true asks as any command does, says so on the card, and the process tools work with what it started", { skip: NEEDS_POSIX }, async () => {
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

test("a plain command that leaves something running with & comes back at once, instead of waiting for its pipes", { skip: NEEDS_POSIX }, async () => {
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

test("two quests side by side are handed different ports, in PORT, from the pool, and never one the crew is kept out of", { skip: NEEDS_POSIX }, async () => {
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

test("a port something already listens on isn't handed out", { skip: NEEDS_POSIX }, async () => {
  await P.resetProcsForTests(); // (the pool starts from its first port again)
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

test("a port wait: found once the process group listens, on its PORT, with the address to open", { skip: NEEDS_POSIX }, async () => {
  const { proc } = await start(server());
  const got = (await P.waitFor(proc.id, { port: "any", timeoutSec: 20 }))!;
  assert.equal(got.port, proc.port, JSON.stringify(got));
  assert.equal(got.url, `http://localhost:${proc.port}/`);
  assert.equal(await (await fetch(got.url!)).text(), "ok");
  assert.equal((await P.waitFor(proc.id, { port: proc.port, timeoutSec: 5 }))!.port, proc.port);
  assert.equal(P.getProc(proc.id)!.listening, proc.port);
  await P.stopProc(proc.id, "done", 300);
});

test("a server that picks its own port: \"any\" reports that one, and a wait for its PORT times out saying where it does listen", { skip: NEEDS_POSIX }, async () => {
  const { proc } = await start(server("0"));
  const got = (await P.waitFor(proc.id, { port: "any", timeoutSec: 20 }))!;
  assert.ok(got.port && got.port !== proc.port, JSON.stringify(got));
  const missed = (await P.waitFor(proc.id, { port: proc.port, timeoutSec: 2 }))!;
  assert.equal(missed.timedOut, true);
  assert.deepEqual(missed.elsewhere, [got.port]);
  await P.stopProc(proc.id, "done", 300);
});

test("a local address in the output counts as the port", { skip: NEEDS_POSIX }, async () => {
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

test("process_wait with a port: where it's serving, a timeout that says it's still waiting, and a port it can't use", { skip: NEEDS_POSIX }, async () => {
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

test("on exit, one whose stop is still under way is killed too, and nothing is killed twice", { skip: NEEDS_POSIX }, async () => {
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

test("a stop that has finished isn't killed again on exit (its pid may belong to something else by then)", { skip: NEEDS_POSIX }, async () => {
  const { proc } = await start("sleep 30");
  await P.stopProc(proc.id, "done", 300);
  const killed: number[] = [];
  P.killProcsNow((pid) => killed.push(pid));
  assert.deepEqual(killed, []);
});

// The terminal, a headless run and the watch hook nothing of their own: what starts a process hooks
// the process's exit. Each way a process like theirs ends, in a process of its own.
for (const [how, end] of [
  ["process.exit (the end of a headless run, /exit)", "process.exit(0);"],
  ["SIGTERM (kill, a closed terminal)", "process.kill(process.pid, 'SIGTERM');"],
  ["an uncaught error", "setTimeout(() => { throw new Error('boom'); }, 0);"],
] as const) {
  test(`what the crew left running ends with the process: ${how}`, { skip: NEEDS_POSIX }, async () => {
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

test("the logs of a run untouched for a week are pruned", () => {
  // A run's logs of its own, so this holds where the tests that start processes are skipped (Windows).
  mkdirSync(join(P.PROCS_DIR, "old-run"), { recursive: true });
  writeFileSync(join(P.PROCS_DIR, "old-run", "p1.log"), "done\n");
  const later = Date.now() + 8 * 86_400_000;
  assert.ok(P.pruneProcLogs(later, true) >= 1);
});
