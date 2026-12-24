// What's going in the outposts, read from their folders (going.service.ts), and the words for it (shared/going.ts).
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { goingFrom, goingLine } from "../../shared/going.ts";
import { processStart } from "../../utils/procstart.ts";
import { releaseClaim, tryClaim } from "./claim.service.ts";
import { queueIn, watcherIn, workGoing } from "./going.service.ts";

const outpost = (name: string, queue?: unknown) => {
  const dir = mkdtempSync(join(tmpdir(), "going-"));
  mkdirSync(join(dir, "camp"));
  if (queue !== undefined) writeFileSync(join(dir, "camp", "queue.json"), typeof queue === "string" ? queue : JSON.stringify(queue));
  return { name, dir, port: 0 };
};
// The job a background watcher is on (scheduler.service.ts, keepWatchSlot), as process `pid` left it.
const watching = (o: { dir: string }, pid: number, started: string | null) =>
  writeFileSync(join(o.dir, "camp", "watch-slot.json"), JSON.stringify({ pid, ...(started ? { started } : {}), slot: { name: "digest", stamp: "2026-12-23T09:00" } }));
const nobody = async () => false; // on any port
const work = (running: number, queued: number) => ({ running: Array.from({ length: running }, (_, i) => ({ id: `r${i}` })), queued: Array.from({ length: queued }, (_, i) => ({ id: `q${i}` })) });

test("the runs going and the requests waiting are named by outpost, and an idle one isn't", async () => {
  const all = [outpost("Mae", work(1, 0)), outpost("Work", work(0, 2)), outpost("Idle", work(0, 0)), outpost("New")];
  assert.deepEqual(await workGoing(all, () => true, nobody), [{ name: "Mae", running: 1, queued: 0 }, { name: "Work", running: 0, queued: 2 }]);
});

test("an outpost whose queue can't be read is named as unsure, not taken for idle, and its file is left alone", async () => {
  const torn = outpost("Torn", "{ not json"), odd = outpost("Odd", { running: 3 }), shut = outpost("Shut");
  mkdirSync(join(shut.dir, "camp", "queue.json")); // there, and can't be read as a file
  for (const o of [torn, odd, shut]) assert.equal(queueIn(o.dir), null, o.name);
  assert.deepEqual(await workGoing([torn], () => true, nobody), [{ name: "Torn", running: 0, queued: 0, unsure: true }]);
  assert.deepEqual(readdirSync(join(torn.dir, "camp")), ["queue.json"]);
});

test("one that's down isn't asked about, whatever its queue has left, and one started elsewhere is found by its claim", async () => {
  const o = outpost("Mae", work(1, 1)), claim = join(o.dir, "camp", ".server.json");
  assert.deepEqual(await workGoing([o], undefined, nobody), []);
  assert.equal(tryClaim(claim, { port: 1, host: "127.0.0.1" }), null);
  assert.deepEqual(await workGoing([o], undefined, nobody), [{ name: "Mae", running: 1, queued: 1 }]);
  releaseClaim(claim);
  assert.deepEqual(await workGoing([o], undefined, nobody), []);
});

test("one with no claim, work in its queue and something on its port is named as unsure", async () => {
  const asked: number[] = [];
  const onPort = async (port: number) => { asked.push(port); return port !== 3; };
  const all = [
    { ...outpost("Unclaimed", work(1, 0)), port: 1 },
    { ...outpost("Torn", "{ not json"), port: 2 },
    { ...outpost("Killed", work(1, 0)), port: 3 },
    { ...outpost("Idle", work(0, 0)), port: 4 },
    { ...outpost("New"), port: 5 },
  ];
  assert.deepEqual(await workGoing(all, undefined, onPort), [{ name: "Unclaimed", running: 0, queued: 0, unsure: true }, { name: "Torn", running: 0, queued: 0, unsure: true }]);
  assert.deepEqual(asked, [1, 2, 3], "an empty queue has nothing to ask about");
});

test("a job the background watcher is on counts, with the outpost's server up or down", async () => {
  const mine = processStart(process.pid);
  const down = outpost("Down"), both = outpost("Both", work(1, 1)), died = outpost("Died"), reused = outpost("Reused"), torn = outpost("Torn");
  watching(down, process.pid, mine);
  watching(both, process.pid, mine);
  watching(died, 2 ** 30, "Wed Dec 23 09:00:00 2026"); // (past any pid there is)
  watching(reused, process.pid, "some other start");
  writeFileSync(join(torn.dir, "camp", "watch-slot.json"), "{ not json");
  assert.deepEqual([down, both, died, reused, torn, outpost("None")].map((o) => watcherIn(o.dir)), [true, true, false, false, null, false]);
  assert.deepEqual(await workGoing([down, both, died, reused, torn], (o) => o.name === "Both", nobody), [
    { name: "Down", running: 1, queued: 0 },
    { name: "Both", running: 2, queued: 1 },
    { name: "Torn", running: 0, queued: 0, unsure: true },
  ]);
});

test("it's said in one line, whatever mix of it there is", () => {
  assert.equal(goingLine([]), "");
  assert.equal(goingLine([{ name: "Mae", running: 1, queued: 0 }]), "A run is going in Mae");
  assert.equal(goingLine([{ name: "Mae", running: 1, queued: 0 }, { name: "Work", running: 1, queued: 1 }, { name: "Lab", running: 0, queued: 0, unsure: true }]),
    "2 runs are going in Mae and Work. 1 request is waiting in Work. What's going in Lab can't be told");
});

test("what came with a refusal is kept only where it's a list of outposts", () => {
  assert.deepEqual(goingFrom({ going: [{ name: "Mae", running: 1, queued: "2", more: 1 }, { running: 1 }, null, { name: "Lab", unsure: true }] }),
    [{ name: "Mae", running: 1, queued: 0 }, { name: "Lab", running: 0, queued: 0, unsure: true }]);
  for (const no of [undefined, null, {}, { going: "Mae" }, { going: [] }, { going: [7] }]) assert.equal(goingFrom(no), null);
});
