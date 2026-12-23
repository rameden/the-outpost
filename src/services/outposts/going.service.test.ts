// What's going in the outposts, read from their folders (going.service.ts), and the words for it (shared/going.ts).
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { goingFrom, goingLine } from "../../shared/going.ts";
import { releaseClaim, tryClaim } from "./claim.service.ts";
import { queueIn, workGoing } from "./going.service.ts";

const outpost = (name: string, queue?: unknown) => {
  const dir = mkdtempSync(join(tmpdir(), "going-"));
  mkdirSync(join(dir, "camp"));
  if (queue !== undefined) writeFileSync(join(dir, "camp", "queue.json"), typeof queue === "string" ? queue : JSON.stringify(queue));
  return { name, dir };
};
const work = (running: number, queued: number) => ({ running: Array.from({ length: running }, (_, i) => ({ id: `r${i}` })), queued: Array.from({ length: queued }, (_, i) => ({ id: `q${i}` })) });

test("the runs going and the requests waiting are named by outpost, and an idle one isn't", () => {
  const all = [outpost("Mae", work(1, 0)), outpost("Work", work(0, 2)), outpost("Idle", work(0, 0)), outpost("New")];
  assert.deepEqual(workGoing(all, () => true), [{ name: "Mae", running: 1, queued: 0 }, { name: "Work", running: 0, queued: 2 }]);
});

test("an outpost whose queue can't be read is named as unsure, not taken for idle, and its file is left alone", () => {
  const torn = outpost("Torn", "{ not json"), odd = outpost("Odd", { running: 3 }), shut = outpost("Shut");
  mkdirSync(join(shut.dir, "camp", "queue.json")); // there, and can't be read as a file
  for (const o of [torn, odd, shut]) assert.equal(queueIn(o.dir), null, o.name);
  assert.deepEqual(workGoing([torn], () => true), [{ name: "Torn", running: 0, queued: 0, unsure: true }]);
  assert.deepEqual(readdirSync(join(torn.dir, "camp")), ["queue.json"]);
});

test("one that's down isn't asked about, whatever its queue has left, and one started elsewhere is found by its claim", () => {
  const o = outpost("Mae", work(1, 1)), claim = join(o.dir, "camp", ".server.json");
  assert.deepEqual(workGoing([o]), []);
  assert.equal(tryClaim(claim, { port: 1, host: "127.0.0.1" }), null);
  assert.deepEqual(workGoing([o]), [{ name: "Mae", running: 1, queued: 1 }]);
  releaseClaim(claim);
  assert.deepEqual(workGoing([o]), []);
});

test("it's said in one line, whatever mix of it there is", () => {
  assert.equal(goingLine([]), "");
  assert.equal(goingLine([{ name: "Mae", running: 1, queued: 0 }]), "A run is going in Mae");
  assert.equal(goingLine([{ name: "Mae", running: 1, queued: 0 }, { name: "Work", running: 1, queued: 1 }, { name: "Lab", running: 0, queued: 0, unsure: true }]),
    "2 runs are going in Mae and Work. 1 request is waiting in Work. What's going in Lab can't be read");
});

test("what came with a refusal is kept only where it's a list of outposts", () => {
  assert.deepEqual(goingFrom({ going: [{ name: "Mae", running: 1, queued: "2", more: 1 }, { running: 1 }, null, { name: "Lab", unsure: true }] }),
    [{ name: "Mae", running: 1, queued: 0 }, { name: "Lab", running: 0, queued: 0, unsure: true }]);
  for (const no of [undefined, null, {}, { going: "Mae" }, { going: [] }, { going: [7] }]) assert.equal(goingFrom(no), null);
});
