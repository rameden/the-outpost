// What's said to a run is in the queue's file until the transcript it was read into is on disk
// (queue.service.ts, heardSteering; context.service.ts, listener.saved). Killed between the two
// writes, the file still has it and it is carried on: read twice at worst, never lost. The file
// used to be rewritten as "read" before the transcript's save had been queued. Every write of
// camp/queue.json is looked at here as it lands, against what the run's transcripts hold on disk
// at that moment.
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import { execFileSync } from "node:child_process";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { enterSandbox } from "../../../tests/helpers/sandbox.ts";
import { startFakeApi, isFirstTurn, whoAsks, type Reply } from "../../../tests/helpers/fake-api.ts";

const camp = enterSandbox("said-kept");
const onDisk = (word: string) => {
  const dir = join(camp, "camp", "runs");
  let names: string[] = [];
  try { names = fs.readdirSync(dir); } catch { return false; }
  return names.some((n) => { try { return fs.readFileSync(join(dir, n), "utf8").includes(word); } catch { return false; } });
};
// Each write of the queue's file while the run is on it: does it still have the message, and does a transcript on disk?
const writes: { unread: boolean; kept: boolean }[] = [];
let said = false;
const realRename = fs.renameSync;
(fs as any).renameSync = (from: any, to: any) => {
  if (String(to).endsWith("queue.json")) {
    const file = JSON.parse(fs.readFileSync(from, "utf8"));
    const run = (file.running ?? [])[0];
    if (run && said) writes.push({ unread: JSON.stringify(run.unread ?? []).includes("OKAPI"), kept: onDisk("OKAPI") });
  }
  return realRename(from, to);
};
syncBuiltinESMExports();

let script: (b: any) => Reply | Promise<Reply> = () => ({ text: "ok" });
const api = await startFakeApi((b) => script(b));
process.env.ANTHROPIC_BASE_URL = api.url;
const scratch = fs.realpathSync.native(fs.mkdtempSync(join(tmpdir(), "said-kept-")));
const repo = join(scratch, "web");
const { sendMessage, steerRun, SENT } = await import("./send.service.ts");
const q = await import("./queue.service.ts");
const { fields } = await import("../../utils/body.ts");
const { addLink } = await import("../projects/links.service.ts");
const { setAsker } = await import("./ask.service.ts");
const { rl } = await import("../../tools/tools.tool.ts");

let link = "";
before(() => {
  fs.mkdirSync(repo);
  const git = (...a: string[]) => execFileSync("git", a, { cwd: repo });
  git("init", "-q", "-b", "main"); git("config", "user.email", "t@example.com"); git("config", "user.name", "T");
  fs.writeFileSync(join(repo, "app.ts"), "v1\n"); git("add", "-A"); git("commit", "-qm", "first");
  link = addLink(repo, "write").name;
  setAsker(async () => "");
  q.restoreQueue();
});
after(async () => { (fs as any).renameSync = realRename; syncBuiltinESMExports(); q.stopWork(); rl.close(); await api.close(); fs.rmSync(scratch, { recursive: true, force: true }); });
const sleep = (ms: number) => new Promise((ok) => setTimeout(ok, ms));
const until = async (what: string, met: () => boolean) => { for (let i = 0; i < 1500; i++) { if (met()) return; await sleep(10); } assert.fail(`never happened: ${what}`); };

test("read with the tool results: the queue's file lets go of it only once a transcript on disk has it", async () => {
  let open!: () => void; const hold = new Promise<void>((ok) => (open = ok));
  const saw: string[] = [];
  script = async (b) => {
    if (whoAsks(b) !== "Artificer") return { text: "ok" };
    saw.push(JSON.stringify(b.messages));
    if (isFirstTurn(b)) { await hold; return { tools: [{ name: "bash", input: { command: "sleep 0.3; echo hi" } }] }; }
    await sleep(300); // (the run, and its transcript's file, are there a while after the read)
    return { text: "Done." };
  };
  const a = await sendMessage(fields(SENT)({ text: "@artificer look around", use: [link] }));
  const id = (a.body as { id: string }).id;
  await until("its first request is out", () => saw.length === 1);
  await sleep(100); // (no transcript write in flight, as in a real run, where the model takes seconds)
  said = true;
  steerRun(id, "Skip the tests OKAPI");
  open();
  await until("the run ends", () => !q.isRunning(id));
  assert.equal(saw.length, 2);
  assert.ok(saw[1].includes("OKAPI"), "it was read, with the tool results");
  assert.ok(writes.some((w) => w.unread), "the file had it while it was unread");
  assert.ok(writes.some((w) => !w.unread && w.kept), "and let go of it once it was read and kept");
  assert.deepEqual(writes.filter((w) => !w.unread && !w.kept), [], "never written as read while no transcript on disk has it");
  assert.equal(q.queuedWork().some((w) => w.request?.text.includes("OKAPI")), false, "read once: nothing is carried on");
});
