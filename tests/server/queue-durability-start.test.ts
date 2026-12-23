// The queue's file can't be read as the outpost starts (here a folder sits where camp/queue.json
// goes, which fails the read for any user, root included). Either the start refuses to go on, or
// what's sent afterwards is still kept on disk once the path can be used again. It goes on (an
// outpost with state it can't read still starts, so the page can say so: unreadable-state.test.ts),
// refuses what's sent while the file can't be read, and keeps what's sent once it can.
// (The other half, a save that fails on an accepted send, is src/services/run/queue-durability.test.ts.)
import { test, after } from "node:test";
import assert from "node:assert/strict";
import type { ChildProcess } from "node:child_process";
import { mkdirSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { enterSandbox } from "../helpers/sandbox.ts";
import { startServerOnHeldPort } from "../helpers/server.ts";

let camp = enterSandbox("queue-durability-start");

type Camp = { child: ChildProcess; port: number; token: string; out: () => string; exited: Promise<number | null> };
const started: ChildProcess[] = [];
after(() => { for (const c of started) if (c.exitCode === null) c.kill("SIGKILL"); });
// The server, started in the camp. { refused }: it wouldn't go on (it exited before it was up), with what it said.
async function start(api: string): Promise<Camp | { refused: string }> {
  const { child, port } = await startServerOnHeldPort(camp, { ...process.env, CAMP_SIGN_IN_LINK: "1", CAMP_RUNTIME: "api", ANTHROPIC_API_KEY: "test-key-not-real", ANTHROPIC_BASE_URL: api });
  started.push(child);
  let text = "";
  child.stdout!.on("data", (d) => (text += d));
  child.stderr!.on("data", (d) => (text += d));
  const exited = new Promise<number | null>((ok) => child.on("exit", (code) => ok(code)));
  const code = await new Promise<string | null>((ok, no) => {
    const giveUp = setTimeout(() => no(new Error(`the camp neither started nor exited:\n${text}`)), 30_000);
    const look = () => { const m = text.match(/\/#k=([0-9a-f]+)/); if (m) { clearTimeout(giveUp); ok(m[1]); } };
    child.stdout!.on("data", look);
    void exited.then(() => { clearTimeout(giveUp); ok(null); });
  });
  if (code === null) return { refused: text };
  const login = await fetch(`http://127.0.0.1:${port}/api/login`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ code }) });
  return { child, port, token: ((await login.json()) as { token: string }).token, out: () => text, exited };
}
const stop = async (c: Camp, signal: NodeJS.Signals = "SIGTERM") => { c.child.kill(signal); await c.exited; };
const post = async (c: Camp, path: string, body: object) => {
  const r = await fetch(`http://127.0.0.1:${c.port}${path}`, { method: "POST", headers: { "x-camp-token": c.token, "content-type": "application/json" }, body: JSON.stringify(body) });
  return { status: r.status, json: await r.json() as any };
};
const state = async (c: Camp) => (await (await fetch(`http://127.0.0.1:${c.port}/api/state`, { headers: { "x-camp-token": c.token } })).json()) as { queued: { id: string }[] };
const queueFile = () => join(camp, "camp", "queue.json");
const waitingOnDisk = (): string[] => {
  try { return (JSON.parse(readFileSync(queueFile(), "utf8")).queued as { id: string }[]).map((w) => w.id); } catch { return []; }
};

test("control: started with no queue file, a send that waits is in the file, and is back after a kill", async (t) => {
  const { startFakeApi } = await import("../helpers/fake-api.ts");
  const fake = await startFakeApi(() => ({ text: "All done." }));
  t.after(() => fake.close());
  const c = await start(fake.url);
  assert.ok(!("refused" in c), "it starts");
  assert.equal((await post(c, "/api/pause", { on: true, reason: "a test" })).status, 200);
  const sent = await post(c, "/api/send", { text: "Count the boxes" });
  assert.equal(sent.status, 200);
  assert.deepEqual(waitingOnDisk(), [sent.json.id]);
  await stop(c, "SIGKILL");
  const again = await start(fake.url);
  assert.ok(!("refused" in again));
  assert.deepEqual((await state(again)).queued.map((w) => w.id), [sent.json.id]);
  await stop(again);
});

test("the queue's file can't be read at start: the start refuses to go on, or later sends are kept once the path is usable", async (t) => {
  camp = enterSandbox("queue-durability-unread");
  const { startFakeApi } = await import("../helpers/fake-api.ts");
  const fake = await startFakeApi(() => ({ text: "All done." }));
  t.after(() => fake.close());
  mkdirSync(queueFile()); // a folder where the file goes: reading it fails (EISDIR), whoever runs the test
  t.after(() => rmSync(queueFile(), { recursive: true, force: true }));

  const up = await start(fake.url);
  if ("refused" in up) return; // it refused to go on: nothing can be sent into a queue that isn't kept
  // While the file still can't be read, a send is refused with the reason, and nothing waits.
  const early = await post(up, "/api/send", { text: "Count the boxes" });
  assert.equal(early.status, 503);
  assert.match(early.json.error, /wasn't sent.*queue\.json couldn't be read/);
  assert.deepEqual((await state(up)).queued, []);
  // It's up. The path is put right (nothing where the file goes, as on a first start), and work is sent.
  rmSync(queueFile(), { recursive: true, force: true });
  assert.equal((await post(up, "/api/pause", { on: true, reason: "a test" })).status, 200);
  const sent = await post(up, "/api/send", { text: "Then tidy the shelf" });
  const accepted = sent.status === 200 && sent.json.ok === true;
  const waiting = (await state(up)).queued.map((w) => w.id);
  const kept = waitingOnDisk();
  const startLog = up.out().split("\n").filter((l) => /queue/i.test(l)).join(" | ");
  await stop(up, "SIGKILL"); // down right after it answered
  assert.ok(!accepted || kept.includes(sent.json.id),
    `the start went on (it said: ${JSON.stringify(startLog)}), the send was answered ${sent.status} ${JSON.stringify(sent.json)} and the page had it waiting (${JSON.stringify(waiting)}), but the queue's file has ${JSON.stringify(kept)}`);

  // And what was accepted is there after the kill.
  const again = await start(fake.url);
  assert.ok(!("refused" in again));
  const back = (await state(again)).queued.map((w) => w.id);
  await stop(again);
  if (accepted) assert.deepEqual(back, [sent.json.id], "back in the queue after the restart");
});
