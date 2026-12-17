// The memory limit for one crew command: what the limit is, what a command's processes add up to,
// and a command over it stopped and told why, through the same door every crew command takes.
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { enterSandbox } from "../../../tests/helpers/sandbox.ts";

enterSandbox("memlimit");
const M = await import("./memlimit.service.ts");
const { bashFor, runShell, rl } = await import("../../tools/tools.tool.ts");
const P = await import("./procs.service.ts");
const { setAsker } = await import("./ask.service.ts");
const { procToolsFor } = await import("../../tools/procs.tool.ts");
const { withExpedition, withQuest } = await import("./context.service.ts");

after(async () => { delete process.env.CAMP_CMD_MEMORY; await P.resetProcsForTests(); rl.close(); });

const GB = 1024 ** 3;
// A command that holds 400 MB and keeps using it, as a build does. Memory nobody touches is what
// a machine short of it pages out first (macOS compresses it, Linux swaps it), and what's paged out
// isn't in ps's resident size: a buffer filled once and left alone can sink under 0.1 GB within a
// second there, and the watcher rightly doesn't stop it.
const HOG = `${JSON.stringify(process.execPath)} -e "const a = require('crypto').randomFillSync(Buffer.allocUnsafe(400 * 1024 * 1024)); setInterval(() => { for (let i = 0; i < a.length; i += 4096) a[i]++; }, 100); setTimeout(() => {}, 60000)"`;

test("the limit is a share of the machine's memory, a setting in GB, or none", () => {
  assert.equal(M.memoryLimit(undefined, 16 * GB), Math.round(16 * GB * 0.6));
  assert.equal(M.memoryLimit("", 16 * GB), Math.round(16 * GB * 0.6));
  assert.equal(M.memoryLimit(undefined, 2 * GB), 2 * GB, "never under 2 GB");
  assert.equal(M.memoryLimit("4", 16 * GB), 4 * GB);
  assert.equal(M.memoryLimit("0.5", 16 * GB), GB / 2);
  assert.equal(M.memoryLimit("off", 16 * GB), null);
  assert.equal(M.memoryLimit("0", 16 * GB), null);
  assert.equal(M.memoryLimit("lots", 16 * GB), Math.round(16 * GB * 0.6), "a setting that isn't a number is the default");
});

test("a command's memory is its group's and its descendants', each counted once", () => {
  const rows = M.parsePs([
    "  100     1   100   1000",   // the command: leads its group
    "  101   100   100   2000",   // its child, in the group
    "  200   101   200   4000",   // in a session of its own (the sandbox), but descended from it
    "  201   200   200   8000",
    "  300     1   100  16000",   // in its group though its parent has gone
    "  900     1   900  99999",   // someone else's
    "not a row",
  ].join("\n"));
  assert.equal(rows.length, 6);
  assert.equal(M.treeBytes(rows, 100), (1000 + 2000 + 4000 + 8000 + 16000) * 1024);
  assert.equal(M.treeBytes(rows, 900), 99999 * 1024);
  assert.equal(M.treeBytes(rows, 555), 0);
});

test("a command that holds more than the limit is stopped and told why", async () => {
  process.env.CAMP_CMD_MEMORY = "0.1";
  const started = Date.now();
  const out = await runShell(HOG, { timeoutMs: 30_000 });
  assert.match(out, /^Stopped: it was using \d+\.\d GB of memory, over the limit for one command \(0\.1 GB of this machine's/);
  assert.match(out, /CAMP_CMD_MEMORY/);
  assert.ok(Date.now() - started < 20_000, "well before the command would have ended");
  assert.deepEqual(M.watchedForTests(), []);
});

// Whoever started it is told why, whichever comes first: the watcher's look or the end of bash's
// first look at what it printed (both every 2 s).
test("a background process over the limit is stopped, and process_wait says why", async () => {
  process.env.CAMP_CMD_MEMORY = "0.1";
  setAsker(async () => "y");
  const bash = bashFor("artificer").run!;
  const [, , wait] = procToolsFor("artificer");
  await withExpedition({ id: "e-mem" }, () => withQuest("q-mem", async () => {
    const said = String(await bash({ command: HOG, background: true }));
    const id = said.match(/^(?:Started )?(p\d+)/)?.[1];
    assert.ok(id, said);
    const ended = said.startsWith("Started") ? String(await wait.run!({ id, timeoutSec: 20 })) : said;
    assert.match(ended, /Stopped: it was using \d+\.\d GB of memory, over the limit for one command/);
  }));
  assert.deepEqual(M.watchedForTests(), []);
});

test("a background process stopped in its first moments says why in bash's own answer, not only its exit code", async () => {
  process.env.CAMP_CMD_MEMORY = "0.1";
  setAsker(async () => "y");
  const bash = bashFor("artificer").run!;
  await withExpedition({ id: "e-mem-2" }, () => withQuest("q-mem-2", async () => {
    const answer = bash({ command: `${JSON.stringify(process.execPath)} -e "setTimeout(() => {}, 30000)"`, background: true });
    // While bash still waits on its first look, the watcher sees it over the limit.
    let p = P.listProcs((x) => x.owner.expedition === "e-mem-2")[0];
    for (const until = Date.now() + 5_000; !p && Date.now() < until;) {
      await new Promise((ok) => setTimeout(ok, 10));
      p = P.listProcs((x) => x.owner.expedition === "e-mem-2")[0];
    }
    assert.ok(p, "it started");
    const over = [{ pid: p.pid, ppid: 1, pgid: p.pid, rss: GB }];
    while (M.watchedForTests().includes(p.pid)) { await M.lookNow(async () => over, GB / 10); await new Promise((ok) => setTimeout(ok, 10)); }
    const said = String(await answer);
    assert.match(said, new RegExp(`^${p.id} ended at once: Stopped: it was using 1\\.0 GB of memory, over the limit for one command`), said);
    assert.doesNotMatch(said, /exit code/);
  }));
  assert.deepEqual(M.watchedForTests(), []);
});

test("a command under the limit, or with the limit off, runs as before", async () => {
  process.env.CAMP_CMD_MEMORY = "off";
  assert.equal(await runShell("echo hello"), "hello");
  assert.deepEqual(M.watchedForTests(), [], "nothing is watched with the limit off");
  delete process.env.CAMP_CMD_MEMORY;
  assert.equal(await runShell("echo hello"), "hello");
  assert.deepEqual(M.watchedForTests(), []);
});
