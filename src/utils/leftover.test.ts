// Whether a process group an outpost left behind is still the one on record, with what the system
// would say made up: no process is looked at or signalled here but the test's own.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { processStart, startsOf } from "./procstart.ts";
import { groupMembers, standingNow, standingOf, type Looks, type Member } from "./leftover.ts";

const SEEN = Date.parse("2026-12-22T12:00:00Z"), PID = 4242;
const BEFORE = SEEN - 5_000, AFTER = SEEN + 60_000;
// leader: when the process with the number started, as ps words it; false for no such process.
const system = (o: { leader?: string | null | false; members?: Member[] | null; bootedAt?: number }): Looks => ({
  alive: () => o.leader !== undefined && o.leader !== false,
  group: () => o.leader !== undefined && o.leader !== false || !!o.members?.length || o.members === null,
  startOf: () => o.leader || null,
  members: async () => o.members === undefined ? [] : o.members,
  bootedAt: () => o.bootedAt ?? SEEN - 86_400_000,
});
const kept = { pid: PID, start: "Tue Dec 22 11:59:55 2026", seen: SEEN };

test("a leader that started when the record says is ours; one that started at another time is a stranger", async () => {
  assert.equal(standingNow(kept, system({ leader: kept.start })), "ours");
  assert.equal(standingNow(kept, system({ leader: "Tue Dec 22 13:10:00 2026" })), "gone");
  assert.equal(standingNow(kept, system({})), "gone", "nothing has the number");
});

test("a leader that's gone while its group goes on: ours by a member that was there when it was last seen", async () => {
  const still = (started: number) => system({ leader: false, members: [{ pid: 4300, started }] });
  assert.equal(standingNow(kept, still(BEFORE)), null, "it takes a look at the group");
  assert.equal(await standingOf(kept, still(BEFORE)), "ours");
  assert.equal(await standingOf(kept, still(AFTER)), "unknown", "started later: its child, or a stranger's group");
  assert.equal(await standingOf(kept, still(NaN)), "unknown", "a start that can't be read proves nothing");
});

test("what can't be known is unknown, never ours and never gone", async () => {
  const unstamped = { pid: PID, seen: SEEN };
  assert.equal(await standingOf(unstamped, system({ leader: "x", members: null })), "unknown", "ps wouldn't say");
  assert.equal(await standingOf(kept, system({ leader: null, members: null })), "unknown");
  assert.equal(await standingOf(unstamped, system({ leader: "x", members: [{ pid: PID, started: AFTER }] })), "unknown");
  assert.equal(await standingOf(unstamped, system({ leader: "x", members: [{ pid: PID, started: BEFORE }] })), "ours");
  assert.equal(await standingOf({ seen: SEEN }, system({})), "unknown", "killed before its number was written");
  for (const pid of [0, 1, -5]) assert.equal(await standingOf({ pid, seen: SEEN }, system({ leader: "x", members: [{ pid, started: BEFORE }] })), "unknown", `never group ${pid}`);
});

test("nothing outlives the machine going down", async () => {
  const up = (bootedAt: number) => system({ leader: "x", members: null, bootedAt });
  assert.equal(await standingOf({ pid: PID, seen: SEEN }, up(SEEN + 3_600_000)), "gone");
  assert.equal(await standingOf({ seen: SEEN }, up(SEEN + 3_600_000)), "gone");
  assert.equal(await standingOf({ pid: PID, seen: SEEN }, up(SEEN + 30_000)), "unknown", "too close to call: the clock may have been set since");
});

test("a real group's members, with when each started", async () => {
  const from = Date.now();
  const child = spawn(process.execPath, ["-e", 'console.log("up"); setInterval(() => {}, 1000)'], { detached: true, stdio: ["ignore", "pipe", "ignore"] });
  try {
    await new Promise<void>((ok) => child.stdout!.once("data", () => ok()));
    const there = await groupMembers(child.pid!);
    assert.deepEqual(there?.map((m) => m.pid), [child.pid]);
    assert.ok(there![0]!.started >= from - 3_000 && there![0]!.started <= Date.now() + 3_000);
  } finally {
    child.kill("SIGKILL");
    await new Promise((ok) => child.once("exit", ok));
  }
  assert.deepEqual(await groupMembers(child.pid!), []);
});

test("the starts of many are read in one go, each the same as asked on its own; one that has ended reads as none", async () => {
  const a = spawn("/bin/sh", ["-c", "sleep 60"], { stdio: "ignore" }), b = spawn("/bin/sh", ["-c", "exit 0"], { stdio: "ignore" });
  await new Promise((ok) => b.once("exit", ok));
  try {
    const at = startsOf([a.pid, process.pid, b.pid, undefined, -1, 1.5, a.pid]);
    assert.ok(at(a.pid!));
    assert.equal(at(a.pid!), processStart(a.pid!));
    assert.equal(at(process.pid), processStart(process.pid));
    assert.equal(at(b.pid!), null);
    if (process.platform === "darwin") {
      const asked: number[][] = [];
      startsOf([a.pid, process.pid, b.pid], (pids) => { asked.push(pids); return ""; });
      startsOf([b.pid], (pids) => { asked.push(pids); return ""; });
      assert.deepEqual(asked, [[a.pid, process.pid]], "one ps for them all, and none for none");
    }
  } finally { a.kill("SIGKILL"); }
});
