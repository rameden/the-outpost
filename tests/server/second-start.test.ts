// A second start in a folder whose outpost is already running finds the port taken and goes. It
// must go having written nothing: reloading the feed closes off what looks open in camp/feed.jsonl
// (as "interrupted", and its card as ended by the camp closing), and to the outpost that's up those runs are still going.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import type { ChildProcess } from "node:child_process";
import { existsSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:net";
import { join } from "node:path";
import { enterSandbox } from "../helpers/sandbox.ts";
import { holdPort } from "../helpers/port.ts";
import { readClaim } from "../../src/services/outposts/claim.service.ts";
import { processStart } from "../../src/utils/procstart.ts";
import { startServer } from "../helpers/server.ts";

const camp = enterSandbox("second-start");
const feed = join(camp, "camp", "feed.jsonl");

// A feed as a running outpost leaves it mid-run: one run under way, one approval waiting.
const time = new Date().toISOString();
writeFileSync(feed, [
  { type: "expedition_start", id: "run-1", task: "Still going", source: "user", time, seq: 1 },
  { type: "ask", id: "ask-1", kind: "shell", text: "ls", expeditionId: "run-1", time, seq: 2 },
].map((e) => JSON.stringify(e)).join("\n") + "\n");

// The port, held the way the running outpost holds it.
const holder: Server = createServer();
const port = await new Promise<number>((ok) => holder.listen(0, "127.0.0.1", () => ok((holder.address() as { port: number }).port)));
const started: ChildProcess[] = [];
after(() => { for (const c of started) if (c.exitCode === null) c.kill("SIGKILL"); holder.close(); });

const env = { ...process.env, CAMP_SIGN_IN_LINK: "1", CAMP_PORT: String(port), CAMP_RUNTIME: "api", ANTHROPIC_API_KEY: "test-key-not-real", ANTHROPIC_BASE_URL: "http://127.0.0.1:9" };
function start(more: NodeJS.ProcessEnv = {}) {
  const child = startServer(camp, { ...env, ...more });
  started.push(child);
  let printed = "";
  child.stdout!.on("data", (d) => (printed += d));
  child.stderr!.on("data", (d) => (printed += d));
  return { child, printed: () => printed };
}

test("a start that finds the port taken says so and leaves the feed exactly as it was", async () => {
  const before = readFileSync(feed);
  const { child, printed } = start();
  const code = await new Promise<number | null>((ok, no) => {
    const giveUp = setTimeout(() => no(new Error(`the second start never ended:\n${printed()}`)), 30_000);
    child.on("exit", (c) => { clearTimeout(giveUp); ok(c); });
  });
  assert.equal(code, 1);
  assert.match(printed(), new RegExp(`Port ${port} is taken`));
  assert.ok(readFileSync(feed).equals(before), `the feed was written to:\n${readFileSync(feed, "utf8")}`);
});

test("the start that gets the port closes off what was open, as it always did", async () => {
  await new Promise<void>((ok) => holder.close(() => ok()));
  const { child, printed } = start();
  await new Promise<void>((ok, no) => {
    const giveUp = setTimeout(() => no(new Error(`the camp didn't start:\n${printed()}`)), 30_000);
    child.stdout!.on("data", () => { if (/ is up: /.test(printed())) { clearTimeout(giveUp); ok(); } });
    child.on("exit", () => { clearTimeout(giveUp); no(new Error(`the camp exited before it was up:\n${printed()}`)); });
  });
  const events = readFileSync(feed, "utf8").trim().split("\n").map((l) => JSON.parse(l));
  assert.ok(events.some((e) => e.type === "expedition_end" && e.id === "run-1" && e.status === "interrupted"));
  assert.ok(events.some((e) => e.type === "answered" && e.id === "ask-1" && e.why === "closed"));
});

// The port alone doesn't keep two servers from one folder: the claim on it does (claim.service.ts).
const claim = join(camp, "camp", ".server.json");
const ended = (child: ChildProcess) => new Promise<number | null>((ok) => { if (child.exitCode !== null || child.signalCode) ok(child.exitCode); else child.on("exit", ok); });

test("a start on another port is turned away too, and leaves the running one its claim", async () => {
  const running = started.at(-1)!;
  assert.equal(readClaim(claim)?.pid, running.pid);
  const spare = await holdPort("127.0.0.1");
  spare.server.close();
  const before = readFileSync(feed);
  const { child, printed } = start({ CAMP_PORT: String(spare.port) });
  assert.equal(await ended(child), 1);
  assert.match(printed(), new RegExp(`already running, on port ${port} \\(pid ${running.pid}\\)`));
  assert.ok(readFileSync(feed).equals(before));
  assert.equal(readClaim(claim)?.pid, running.pid);
});

test("closed, it lets its claim go; one stopped while it waits its turn leaves the queue on file alone", async () => {
  const running = started.at(-2)!;
  running.kill("SIGTERM");
  await ended(running);
  assert.equal(existsSync(claim), false);

  // A holder that's there and answers nothing: this test, on a port nobody has.
  const s = statSync(join(camp, "camp"));
  writeFileSync(claim, JSON.stringify({ pid: process.pid, start: processStart(process.pid), folder: `${s.dev}:${s.ino}`, port: 1, host: "127.0.0.1" }));
  const queue = join(camp, "camp", "queue.json");
  writeFileSync(queue, "[the running outpost's]");
  const { child, printed } = start();
  await new Promise<void>((ok, no) => {
    child.stdout!.on("data", () => { if (/waiting to see/.test(printed())) ok(); });
    child.on("exit", () => no(new Error(`it didn't wait:\n${printed()}`)));
  });
  child.kill("SIGTERM");
  assert.equal(await ended(child), 0);
  assert.equal(readFileSync(queue, "utf8"), "[the running outpost's]");
  assert.equal(readClaim(claim)?.pid, process.pid);
});
