// A bash call always comes back: when the command leaves something that detached itself from its
// process group (setsid, a daemon's double fork) holding its output, when the time limit stops it
// with such a thing running, and when Stop does. The ordinary cases are as they were.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { enterSandbox } from "../helpers/sandbox.ts";

enterSandbox("shell-settle");
const { runShell, rl } = await import("../../src/tools/tools.tool.ts");

after(() => rl.close());

// Starts a process in a session of its own that keeps the command's stdout and stderr, prints its
// pid and leaves it running: what `pg_ctl start` without -l or `ssh -f` does. It gives up on its
// own after a minute, and notes its pid in holders.txt, so a failing test can't leave one behind.
writeFileSync("holder.cjs", `
const { spawn } = require("node:child_process");
const { appendFileSync } = require("node:fs");
const c = spawn(process.execPath, ["-e", "setTimeout(() => {}, 60000)"], { detached: true, stdio: ["ignore", "inherit", "inherit"] });
c.unref();
appendFileSync("holders.txt", c.pid + "\\n");
console.log(c.pid);
`);
const NODE = JSON.stringify(process.execPath);

const holders: number[] = [];
const holderOf = (out: string): number => {
  const pid = Number(out.match(/^(\d+)$/m)?.[1]);
  assert.ok(pid > 0, out);
  holders.push(pid);
  return pid;
};
const alive = (pid: number) => { try { process.kill(pid, 0); return true; } catch { return false; } };
async function stopHolder(pid: number) {
  try { process.kill(pid, "SIGKILL"); } catch { /* gone */ }
  for (let i = 0; i < 40 && alive(pid); i++) await new Promise((ok) => setTimeout(ok, 25));
}
after(async () => {
  const noted = existsSync("holders.txt") ? readFileSync("holders.txt", "utf8").split("\n").filter(Boolean).map(Number) : [];
  for (const pid of new Set([...holders, ...noted])) await stopHolder(pid);
});

// Lets close come in, if it's going to, now that nothing holds the pipes.
const settleDown = () => new Promise((ok) => setTimeout(ok, 150));

test("a command that leaves a detached process holding its output comes back with what it printed and says so", async () => {
  let exits = 0;
  const at = Date.now();
  const out = await runShell(`${NODE} holder.cjs; echo after`, { timeoutMs: 20_000, onExit: () => { exits++; } });
  assert.ok(Date.now() - at < 2_000, `came back in ${Date.now() - at}ms`);
  const pid = holderOf(out);
  assert.ok(alive(pid), "the detached process is left running");
  assert.match(out, /\nafter\n/);
  assert.match(out, /detached itself from the command.*The output so far is what you get/s);
  assert.doesNotMatch(out, /Exit code/);
  await stopHolder(pid);
  await settleDown();
  assert.equal(exits, 1, "onExit once, though close came after");
});

test("the time limit comes back with a detached process still running, and says it may be", async () => {
  let exits = 0;
  const at = Date.now();
  const out = await runShell(`${NODE} holder.cjs; sleep 30`, { timeoutMs: 300, onExit: () => { exits++; } });
  assert.ok(Date.now() - at < 3_000, `came back in ${Date.now() - at}ms`);
  assert.match(out, /^Stopped after 0s/);
  assert.match(out, /may still be running/);
  await stopHolder(holderOf(out));
  await settleDown();
  assert.equal(exits, 1);
});

test("Stop comes back with a detached process still running", async () => {
  const stop = new AbortController();
  const at = Date.now();
  setTimeout(() => stop.abort(), 300);
  const out = await runShell(`${NODE} holder.cjs; sleep 30`, { signal: stop.signal, timeoutMs: 20_000 });
  assert.ok(Date.now() - at < 3_000, `came back in ${Date.now() - at}ms`);
  assert.match(out, /^Stopped by the user\./);
  assert.match(out, /may still be running/);
  await stopHolder(holderOf(out));
});

test("a Stop that comes while the command is being started stops it, rather than being missed", async () => {
  // (CI-1: an abort between the check for one and the listener for it was lost, and the command ran on.)
  const stop = new AbortController();
  const started = Date.now();
  const going = runShell("sleep 20", { signal: stop.signal, cwd: process.cwd() });
  stop.abort(); // before runShell has got past starting it
  assert.match(await going, /^Stopped by the user\./);
  assert.ok(Date.now() - started < 10_000, "it didn't run to its end");
});

test("the ordinary cases are as they were", async () => {
  let exits = 0;
  assert.equal(await runShell("echo plain", { onExit: () => { exits++; } }), "plain");
  assert.match(await runShell("echo nope; exit 2"), /^Exit code 2\nnope$/);
  const at = Date.now();
  const bg = await runShell("sleep 1 & echo started", { onExit: () => { exits++; } });
  assert.ok(Date.now() - at < 1_500, `came back in ${Date.now() - at}ms`);
  assert.match(bg, /^started\n\[It left something running in the background that still holds its output/);
  assert.doesNotMatch(bg, /detached itself/);
  await new Promise((ok) => setTimeout(ok, 1_100)); // the sleep ends and its pipes close
  assert.equal(exits, 2);
});
