// A second start in a folder whose outpost is already running finds the port taken and goes. It
// must go having written nothing: reloading the feed closes off what looks open in camp/feed.jsonl
// (as "interrupted", and its card as ended by the camp closing), and to the outpost that's up those runs are still going.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import type { ChildProcess } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:net";
import { join } from "node:path";
import { enterSandbox } from "../helpers/sandbox.ts";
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
function start() {
  const child = startServer(camp, env);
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
