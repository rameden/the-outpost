// A send that's answered as taken is on disk (camp/queue.json), so a crash right after the answer
// doesn't lose it. Here the queue's file can't be written (a folder sits where it goes, which fails
// the rename for any user, root included): the send must not be answered as accepted, or what it
// asked for must be on disk all the same. sendMessage refuses it (503) and takes nothing on.
// (The start-up half, a queue file that can't be read, is tests/server/queue-durability-start.test.ts.)
import { after, afterEach, before, test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { enterSandbox } from "../../../tests/helpers/sandbox.ts";
import { startFakeApi } from "../../../tests/helpers/fake-api.ts";

const camp = enterSandbox("queue-durability");
const api = await startFakeApi(() => ({ text: "ok" }));
process.env.ANTHROPIC_BASE_URL = api.url;

const { sendMessage, SENT } = await import("./send.service.ts");
const pauses = await import("../../stores/pause.store.ts");
const q = await import("./queue.service.ts");
const { fields } = await import("../../utils/body.ts");
const { setAsker } = await import("./ask.service.ts");
const { rl } = await import("../../tools/tools.tool.ts");

const QUEUE = join(camp, "camp", "queue.json");
// The ids the queue's file has waiting, as a start would find them. Nothing it can read: none.
const waitingOnDisk = (): string[] => {
  try { return (JSON.parse(readFileSync(QUEUE, "utf8")).queued as { id: string }[]).map((w) => w.id); } catch { return []; }
};
const say = (o: object) => sendMessage(fields(SENT)(o));

before(() => {
  setAsker(async () => "");
  pauses.pause("a test"); // what's sent waits in the queue: nothing is started, so the file is all there is of it
  q.restoreQueue(); // (as a start does: the queue's file is kept from here on)
});
afterEach(() => { for (const w of [...q.queuedWork()]) q.stopWork(w.id); });
after(async () => { q.stopWork(); rl.close(); await api.close(); });

test("control: a send that's accepted while the queue's file can be written is in that file", async () => {
  const a = await say({ text: "Count the boxes" });
  const body = a.body as { ok?: boolean; id: string };
  assert.equal(a.status, 200);
  assert.equal(body.ok, true);
  assert.deepEqual(q.queuedWork().map((w) => w.id), [body.id], "waiting, not started");
  assert.deepEqual(waitingOnDisk(), [body.id]);
});

test("the queue's file can't be written: a send isn't answered as accepted, or what it asked is on disk anyway", async (t) => {
  // A folder where the file goes: the save's rename onto it fails (EISDIR), whoever runs the test.
  rmSync(QUEUE, { force: true });
  mkdirSync(QUEUE);
  t.after(() => rmSync(QUEUE, { recursive: true, force: true }));
  const said: string[] = [];
  t.mock.method(console, "error", (...a: unknown[]) => { said.push(a.join(" ")); });

  const a = await say({ text: "Then tidy the shelf" });
  const body = a.body as { ok?: boolean; id?: string; error?: string };
  const accepted = a.status === 200 && body.ok === true;
  assert.equal(api.seen.length, 0, "nothing was started meanwhile (paused): the file is the only record there could be");

  // The path is usable again, as it would be for the next start. Nothing saves in between: this is
  // what a start would find if the outpost went down right after it answered.
  rmSync(QUEUE, { recursive: true, force: true });
  const kept = !!body.id && waitingOnDisk().includes(body.id);
  assert.ok(!accepted || kept,
    `answered ${a.status} ${JSON.stringify(body)} with no record of it on disk; all that was said: ${JSON.stringify(said)}`);
  if (!accepted) assert.ok(!q.queuedWork().some((w) => w.id === body.id), "refused, so it isn't waiting to run either");
});
