// What you say to a run that's going is read by it, or carried to the next turn, or refused with
// why: never taken and dropped (send.service.ts, steerRun; queue.service.ts, carryOver). Each point
// a run can be at, on the API loop against a stand-in: waiting to begin, working, past its last
// look (the closing review), failed, stopped, and across a close and a start of the outpost.
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { enterSandbox } from "../../../tests/helpers/sandbox.ts";
import { startFakeApi, isFirstTurn, lastToolResults, whoAsks, type Reply } from "../../../tests/helpers/fake-api.ts";
import type { CampEvent } from "./events.service.ts";

enterSandbox("said");
let script: (b: any) => Reply | Promise<Reply> = () => ({ text: "ok" });
const api = await startFakeApi((b) => script(b));
process.env.ANTHROPIC_BASE_URL = api.url;
const scratch = realpathSync.native(mkdtempSync(join(tmpdir(), "said-")));
const repo = join(scratch, "web");

const { sendMessage, steerQueued, steerRun, SENT } = await import("./send.service.ts");
const q = await import("./queue.service.ts");
const { fields } = await import("../../utils/body.ts");
const { addLink } = await import("../projects/links.service.ts");
const { lockFolders } = await import("../projects/folderlock.service.ts");
const { setAsker } = await import("./ask.service.ts");
const { onEvent } = await import("./events.service.ts");
const { turnOf, allTurns } = await import("../../stores/threads.store.ts");
const { loadQueue, RESTARTED } = await import("../../stores/queuefile.store.ts");
const { rl } = await import("../../tools/tools.tool.ts");

const events: CampEvent[] = [];
onEvent((e) => events.push(e));
let link = "";
before(() => {
  mkdirSync(repo);
  const git = (...a: string[]) => execFileSync("git", a, { cwd: repo });
  git("init", "-q", "-b", "main"); git("config", "user.email", "t@example.com"); git("config", "user.name", "T");
  writeFileSync(join(repo, "app.ts"), "v1\n"); git("add", "-A"); git("commit", "-qm", "first");
  link = addLink(repo, "write").name;
  setAsker(async () => "");
  q.restoreQueue(); // (as a start does: the queue's file is kept from here on)
});
after(async () => { q.stopWork(); rl.close(); await api.close(); rmSync(scratch, { recursive: true, force: true }); });

const say = (o: object) => sendMessage(fields(SENT)(o));
const idOf = (a: { body: unknown }) => (a.body as { id: string }).id;
const sleep = (ms: number) => new Promise((ok) => setTimeout(ok, ms));
const until = async (what: string, met: () => boolean) => {
  for (let i = 0; i < 1500; i++) { if (met()) return; await sleep(10); }
  assert.fail(`never happened: ${what}`);
};
const ended = (id: string) => until(`${id} ends`, () => !q.isRunning(id));
const gate = () => { let open!: () => void; const p = new Promise<void>((ok) => (open = ok)); return { p, open }; };
const refusal = (fn: () => unknown): { status: number; message: string } => { try { fn(); } catch (e: any) { return { status: e.status, message: e.message }; } return assert.fail("it wasn't refused"); };
// What the model was sent as the conversation (not the history in its system prompt, where a run's feed is retold).
const sent = (b: any) => JSON.stringify(b.messages);
const count = (text: string, word: string) => text.split(word).length - 1;
const replies = (run: string) => q.queuedWork().filter((w) => w.request?.replyTo === run);

test("said while the run waits to begin (another conversation has the folder): it's read with the task", async () => {
  const taken = await lockFolders([repo], "Scribe");
  const saw: string[] = [];
  script = (b) => { if (whoAsks(b) === "Artificer") saw.push(sent(b)); return { text: "Renamed." }; };
  const id = idOf(await say({ text: "@artificer rename the helper", use: [link] }));
  await until("it waits for the folder", () => events.some((e) => e.type === "notice" && /Waiting for/.test(e.text)));
  assert.deepEqual(steerRun(id, "Only in app.ts, leave the tests alone ZEBRA"), { id });
  assert.deepEqual(loadQueue().running.find((r) => r.id === id)?.unread, ["Only in app.ts, leave the tests alone ZEBRA"], "on disk while it's unread");
  await sleep(30);
  taken!();
  await ended(id);
  assert.equal(turnOf(id)?.status, "done");
  assert.equal(count(saw[0], "ZEBRA"), 1, "in the very first request, once");
  assert.equal(replies(id).length, 0, "read, so nothing is carried on");
  assert.equal(loadQueue().running.some((r) => r.unread?.length), false);
});

test("said while it works: it rides along with the next tool results, once", async () => {
  const hold = gate();
  const saw: string[] = [];
  script = async (b) => {
    if (whoAsks(b) !== "Artificer") return { text: "ok" };
    saw.push(sent(b));
    if (isFirstTurn(b)) { await hold.p; return { tools: [{ name: "list_dir", input: { path: `links/${link}` } }] }; }
    return { text: "Done." };
  };
  const id = idOf(await say({ text: "@artificer look around", use: [link] }));
  await until("its first request is out", () => saw.length === 1);
  steerRun(id, "Skip the tests OKAPI");
  hold.open();
  await ended(id);
  assert.equal(count(saw[1], "OKAPI"), 1);
  assert.equal(replies(id).length, 0);
});

test("said after the Quartermaster's last reply, while the closing review runs: carried to the next turn, and read there once", async () => {
  const warden = gate();
  let wardenIn = false;
  const saw: { who: string; text: string }[] = [];
  script = async (b) => {
    const who = whoAsks(b);
    saw.push({ who, text: sent(b) });
    if (who === "Artificer") return isFirstTurn(b) ? { tools: [{ name: "write_file", input: { path: `links/${link}/app.ts`, content: Array.from({ length: 80 }, (_, i) => `line ${i}`).join("\n") } }] } : { text: "Artificer: changed." };
    if (who === "Warden") { wardenIn = true; await warden.p; return { text: "Looks fine." }; }
    if (sent(b).includes("NARWHAL")) return { text: "Version bumped." };
    if (isFirstTurn(b)) return { tools: [{ name: "submit_plan", input: { plan: "1. Artificer changes it" } }] };
    if (lastToolResults(b).includes("approved the plan")) return { tools: [{ name: "dispatch", input: { adventurer: "artificer", brief: "change it", step: 1 } }] };
    return { text: "Done." };
  };
  const id = idOf(await say({ text: "@quartermaster change it", use: [link], review: true }));
  await until("the closing review is under way", () => wardenIn);
  const before = saw.length;
  assert.deepEqual(steerRun(id, "Also bump the version NARWHAL"), { id, carried: true }, "taken, and said to be carried");
  const [reply] = replies(id);
  assert.ok(reply, "it waits behind the run, as a reply to it");
  assert.equal(reply.request?.text, "Also bump the version NARWHAL");
  assert.equal(reply.after, id);
  assert.ok(loadQueue().queued.some((w) => w.id === reply.id && w.request?.text.includes("NARWHAL")), "and is in the queue's file");
  assert.ok(events.some((e) => e.type === "notice" && /too late for this .* to read, so it goes next/.test(e.text)));
  warden.open();
  await ended(id);
  assert.equal(turnOf(id)?.status, "done");
  await until("the reply starts", () => q.isRunning(reply.id) || !!turnOf(reply.id));
  await ended(reply.id);
  assert.equal(turnOf(reply.id)?.thread, turnOf(id)?.thread, "in the same conversation");
  assert.equal(turnOf(reply.id)?.reply, "Version bumped.");
  const after = saw.slice(before).filter((s) => s.text.includes("NARWHAL"));
  assert.deepEqual([...new Set(after.map((s) => s.who))], ["Quartermaster"], "the Quartermaster read it, in the next turn");
  assert.ok(after.every((s) => count(s.text, "NARWHAL") === 1), "once");
});

test("several said during the closing review, with a message already queued behind the run: a line, one at a time, in the order they were said", async () => {
  const warden = gate();
  let wardenIn = false;
  const order: string[] = [];
  let going = 0, most = 0;
  script = async (b) => {
    const who = whoAsks(b);
    if (who === "Artificer") return isFirstTurn(b) ? { tools: [{ name: "write_file", input: { path: `links/${link}/rows.ts`, content: Array.from({ length: 80 }, (_, i) => `row ${i}`).join("\n") } }] } : { text: "Artificer: changed." };
    if (who === "Warden") { if (!/OCELOT|PANGOLIN|TAPIR/.test(sent(b))) { wardenIn = true; await warden.p; } return { text: "Looks fine." }; }
    const word = /TAPIR/.test(sent(b)) ? "TAPIR" : /PANGOLIN/.test(sent(b)) ? "PANGOLIN" : /OCELOT/.test(sent(b)) ? "OCELOT" : null;
    if (word) {
      // One of the three replies: how many are being answered at once is counted while it's held a moment.
      order.push(word); most = Math.max(most, ++going);
      await sleep(60);
      going--;
      return { text: `Did ${word}.` };
    }
    if (isFirstTurn(b)) return { tools: [{ name: "submit_plan", input: { plan: "1. Artificer changes it" } }] };
    if (lastToolResults(b).includes("approved the plan")) return { tools: [{ name: "dispatch", input: { adventurer: "artificer", brief: "change it", step: 1 } }] };
    return { text: "Done." };
  };
  const id = idOf(await say({ text: "@quartermaster change it again", use: [link], review: true }));
  await until("the closing review is under way", () => wardenIn);
  // You had queued one behind the run yourself; then two more things are said to the run, too late for it to read.
  const queued = idOf(await say({ text: "Then tidy the imports OCELOT", replyTo: id, after: id }));
  assert.deepEqual(steerRun(id, "Also bump the version PANGOLIN"), { id, carried: true });
  assert.deepEqual(steerRun(id, "Actually no, revert that TAPIR"), { id, carried: true });
  const line = replies(id);
  assert.deepEqual(line.map((w) => w.request?.text.split(" ").at(-1)), ["OCELOT", "PANGOLIN", "TAPIR"]);
  assert.deepEqual(line.map((w) => w.after), [id, queued, line[1].id], "each waits for the one before it, behind what was already waiting");
  warden.open();
  await ended(id);
  await until("all three have run", () => line.every((w) => turnOf(w.id)?.status === "done"));
  assert.deepEqual([...new Set(order)], ["OCELOT", "PANGOLIN", "TAPIR"], "in the order they were said");
  assert.equal(most, 1, "never two at once in the conversation");
  assert.ok(line.every((w) => turnOf(w.id)?.thread === turnOf(id)?.thread));
});

test("said in time and never read, because the run failed first: carried on, and held for your say", async () => {
  const hold = gate();
  let asked = 0;
  script = async (b) => {
    if (whoAsks(b) !== "Artificer") return { text: "ok" };
    asked++;
    await hold.p;
    return { status: 400, message: "boom" };
  };
  const id = idOf(await say({ text: "@artificer do the thing", use: [link] }));
  await until("its request is out", () => asked === 1);
  steerRun(id, "And the other thing QUOKKA");
  hold.open();
  await ended(id);
  assert.equal(turnOf(id)?.status, "error");
  const [reply] = replies(id);
  assert.equal(reply?.request?.text, "And the other thing QUOKKA");
  assert.equal(reply.held, "error", "it follows a run that didn't end cleanly: starting it is your call");
  assert.equal(q.isRunning(reply.id) && !q.runningWork().has(reply.id), true, "waiting, not started by itself");
  q.stopWork(reply.id);
});

test("read, and then the run failed: it's in the transcript that's kept, so it isn't carried on as well", async () => {
  let asked = 0;
  const saw: string[] = [];
  const hold = gate();
  script = async (b) => {
    if (whoAsks(b) !== "Artificer") return { text: "ok" };
    saw.push(sent(b));
    asked++;
    if (asked === 1) { await hold.p; return { tools: [{ name: "list_dir", input: { path: `links/${link}` } }] }; }
    if (asked === 2) return { status: 400, message: "boom" };
    return { text: "Finished." };
  };
  const id = idOf(await say({ text: "@artificer look, then stop", use: [link] }));
  await until("its first request is out", () => asked === 1);
  steerRun(id, "Mind the lockfile WOMBAT");
  hold.open();
  await ended(id);
  assert.equal(turnOf(id)?.status, "error");
  assert.equal(count(saw[1], "WOMBAT"), 1, "it rode along with the tool's result");
  assert.equal(replies(id).length, 0, "not carried on as a reply too");
  const resumed = idOf(await say({ resume: id }));
  await ended(resumed);
  assert.equal(count(saw.at(-1)!, "WOMBAT"), 1, "the run that picks it up reads it in the transcript, once");
});

test("a run that's stopping reads nothing more: refused, with why. What was said before the Stop and never read is carried on, held", async () => {
  const hold = gate();
  let asked = 0;
  script = async (b) => {
    if (whoAsks(b) !== "Artificer") return { text: "ok" };
    asked++;
    await hold.p;
    return { text: "Too late." };
  };
  const id = idOf(await say({ text: "@artificer take your time", use: [link] }));
  await until("its request is out", () => asked === 1);
  steerRun(id, "Before the stop IBEX");
  q.stopWork(id);
  const no = refusal(() => steerRun(id, "After the stop"));
  assert.equal(no.status, 409);
  assert.match(no.message, /is stopping/);
  hold.open();
  await ended(id);
  assert.equal(turnOf(id)?.status, "stopped");
  const mine = replies(id);
  assert.deepEqual(mine.map((w) => w.request?.text), ["Before the stop IBEX"], "the one that was taken, and only that");
  assert.equal(mine[0].held, "stopped");
  const gone = refusal(() => steerRun(id, "After it ended"));
  assert.equal(gone.status, 409);
  assert.match(gone.message, /isn't running any more/);
  q.stopWork(mine[0].id);
});

test("a queued message said to the run now: read once and off the queue in the same step, so a second press has nothing to say", async () => {
  const hold = gate();
  const saw: string[] = [];
  script = async (b) => {
    if (whoAsks(b) !== "Artificer") return { text: "ok" };
    saw.push(sent(b));
    if (isFirstTurn(b)) { await hold.p; return { tools: [{ name: "list_dir", input: { path: `links/${link}` } }] }; }
    return { text: "Done." };
  };
  const id = idOf(await say({ text: "@artificer look around", use: [link] }));
  await until("its first request is out", () => saw.length === 1);
  const next = idOf(await say({ text: "@artificer and check the tests IBEX", replyTo: id, after: id }));
  assert.ok(q.queuedWork().some((w) => w.id === next), "it waits behind the run");
  // A run that can't take it: refused, and the message stays where it was.
  assert.equal(refusal(() => steerQueued(next, "exp-nowhere")).status, 409);
  assert.ok(q.queuedWork().some((w) => w.id === next));
  assert.deepEqual(steerQueued(next, id), { id });
  assert.equal(q.queuedWork().some((w) => w.id === next), false, "said, so it waits no more");
  assert.deepEqual(refusal(() => steerQueued(next, id)), { status: 404, message: "That one has already started, was said or was taken off." });
  hold.open();
  await ended(id);
  await sleep(50);
  assert.equal(count(saw[1], "IBEX"), 1, "read by the run, once");
  assert.equal(saw.length, 2, "and nothing ran after it");
  assert.equal(q.isRunning(next), false);
});

test("the outpost closes with something unread: at the next start it waits behind the run as a reply, and follows the run that picks it up", async () => {
  const hold = gate();
  let asked = 0, closed = false;
  const saw: { text: string; after: boolean }[] = [];
  script = async (b) => {
    if (whoAsks(b) !== "Artificer") return { text: "ok" };
    asked++;
    saw.push({ text: sent(b), after: closed });
    if (!closed) { await hold.p; return { text: "Cut off." }; }
    return { text: sent(b).includes("AXOLOTL") ? "Read it." : "Picked up and finished." };
  };
  const id = idOf(await say({ text: "@artificer a long job", use: [link] }));
  await until("its request is out", () => asked === 1);
  steerRun(id, "Remember the changelog AXOLOTL");
  const no = (() => { q.closeQueue(); closed = true; return refusal(() => steerRun(id, "While it closes")); })();
  assert.equal(no.status, 409);
  assert.match(no.message, /is closing/);
  hold.open();
  await until("the run has wound down", () => turnOf(id)?.status !== "running");
  // (All of it: a start finds no run of the last process still settling.)
  await until("and has left the list of what's running", () => !q.runningWork().has(id));
  assert.deepEqual(loadQueue().running.find((r) => r.id === id)?.unread, ["Remember the changelog AXOLOTL"], "the file has it with the run");
  assert.equal(replies(id).length, 0, "nothing is put in a queue that's closing");

  // The next start.
  q.reopenQueueForTests();
  q.restoreQueue();
  const waiting = q.queuedWork().find((w) => w.request?.text === "Remember the changelog AXOLOTL");
  assert.ok(waiting, "back as a reply");
  assert.equal(waiting.request?.replyTo, id);
  await until("the run is picked up, and the reply follows that run", () => q.queuedWork().some((w) => w.id === waiting.id && w.held !== RESTARTED) || !q.queuedWork().includes(waiting));
  await until("the reply has run", () => turnOf(waiting.id)?.status === "done");
  const pickUp = allTurns().find((t) => t.thread === turnOf(id)!.thread && t.expedition !== id && t.expedition !== waiting.id)!;
  assert.equal(pickUp.status, "done", "the run was picked up and finished first");
  assert.equal(turnOf(waiting.id)?.reply, "Read it.");
  assert.ok(new Date(turnOf(waiting.id)!.time) >= new Date(pickUp.time), "after the run that picked it up");
  assert.equal(saw.filter((s) => s.after && s.text.includes("AXOLOTL")).length, 1, "read once, in its own turn");
  assert.equal(q.queuedWork().some((w) => w.request?.text.includes("AXOLOTL")), false, "and not a second time");
});
