// Moving a conversation to another outpost on this machine (src/services/outposts/handover.service.ts): it's copied into the
// other outpost's camp/incoming, checked, and only then taken off here; the other outpost takes it
// in itself, whether it was running at the time or started later. Every outpost here is a temp folder.
import { after, beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { enterSandbox, REPO } from "../../../tests/helpers/sandbox.ts";

const SOURCE = enterSandbox("handover");
const { rl } = await import("../../tools/tools.tool.ts");
const h = await import("./handover.service.ts");
const { addProject, history, moveConversation } = await import("../projects/conversations.service.ts");
after(() => rl.close());

// The other outposts: the code's own folder (Mae) and two in a home of their own. None of them is
// ever started; the "running" one is a child process that does what a running server does.
const temp = (name: string) => realpathSync.native(mkdtempSync(join(tmpdir(), `outpost-handover-${name}-`)));
const ROOT = temp("checkout");
const HOME = temp("home");
const outpost = (dir: string, o?: { name: string; port: number }) => {
  mkdirSync(join(dir, "camp"), { recursive: true });
  if (o) writeFileSync(join(dir, "camp", "outpost.json"), JSON.stringify(o));
  symlinkSync(join(REPO, "node_modules"), join(dir, "node_modules"), "junction");
  return dir;
};
outpost(ROOT);
const WORK = outpost(join(HOME, "work"), { name: "Work", port: 47911 });
const HOBBY = outpost(join(HOME, "hobby"), { name: "Hobby", port: 47912 });
const where = { root: ROOT, home: HOME };

const read = (p: string) => (existsSync(p) ? readFileSync(p, "utf8") : "");
const jsonl = (p: string) => read(p).split("\n").filter(Boolean).map((l) => JSON.parse(l));
const appendTo = (p: string, rows: object[]) => writeFileSync(p, read(p) + rows.map((r) => JSON.stringify(r)).join("\n") + "\n");
const time = "2026-11-01T10:00:00.000Z";

// A conversation of two runs, with an attachment, a picture, a rating and a transcript to resume from.
function seed(thread: string) {
  const [one, two] = [`${thread}-e1`, `${thread}-e2`];
  const batch = `up${thread}`.slice(0, 30).padEnd(8, "x");
  mkdirSync(`camp/uploads/${batch}`, { recursive: true });
  writeFileSync(`camp/uploads/${batch}/notes.txt`, `notes for ${thread}`);
  mkdirSync("camp/agents/scout/outputs", { recursive: true });
  writeFileSync(`camp/agents/scout/outputs/${thread}.png`, Buffer.from([137, 80, 78, 71, 1, 2, 3]));
  mkdirSync("camp/runs", { recursive: true });
  writeFileSync(`camp/runs/${thread}_scout.json`, JSON.stringify({ messages: [] }));
  appendTo("camp/threads.jsonl", [
    { thread, expedition: one, agent: "quartermaster", direct: false, time, task: `Read uploads/${batch}/notes.txt`, reply: "", status: "running", links: ["repo"] },
    { thread, expedition: one, agent: "quartermaster", direct: false, time, task: `Read uploads/${batch}/notes.txt`, reply: "Read it.", status: "done", links: ["repo"] },
    { thread, expedition: two, agent: "scout", direct: true, time, task: "Draw a chart", reply: "Here it is.", status: "done" },
  ]);
  appendTo("camp/feed.jsonl", [
    { type: "expedition_start", id: one, task: "Read it", thread, attachments: [{ kind: "file", name: "notes.txt", path: `camp/uploads/${batch}/notes.txt` }], time, seq: 1 },
    { type: "text", who: "quartermaster", text: "Read it.", expeditionId: one, time, seq: 2 },
    { type: "expedition_end", id: one, status: "done", text: "Read it.", time, seq: 3 },
    { type: "expedition_start", id: two, task: "Draw a chart", thread, time, seq: 4 },
    { type: "file", who: "scout", path: `camp/agents/scout/outputs/${thread}.png`, change: "created", bytes: 7, expeditionId: two, time, seq: 5 },
    { type: "expedition_end", id: two, status: "done", text: "Here it is.", time, seq: 6 },
  ]);
  appendTo("camp/feedback.jsonl", [{ expedition: two, rating: "up", task: "Draw a chart", time }]);
  return { one, two, batch };
}
const STAYS = "stays";
const listed = () => history().conversations.map((c) => c.id);
const incoming = (dir: string) => (existsSync(join(dir, "camp", "incoming")) ? readdirSync(join(dir, "camp", "incoming")) : []);

// Another outpost taking hand-overs in, as its server does ("once": at start; "poll": while running).
function child(dir: string, mode: "once" | "poll") {
  const p = spawn(process.execPath, ["--import", "tsx", join(REPO, "tests", "helpers", "outpost-child.ts"), mode], { cwd: dir, env: { ...process.env, CAMP_RUNTIME: "api" }, stdio: ["ignore", "pipe", "pipe"] });
  let out = "", err = "";
  const ready = new Promise<void>((ok) => p.stdout.on("data", (d) => { out += d; if (out.includes("ready")) ok(); }));
  p.stderr.on("data", (d) => (err += d));
  const done = new Promise<{ arrived: string[]; conversations: { id: string; title: string; project: string; expeditions: string[] }[] }>((ok, no) =>
    // "close", not "exit": "exit" can come before the last of stdout has been read.
    p.on("close", (code) => { const last = out.trim().split("\n").pop() ?? ""; try { ok(JSON.parse(last)); } catch { no(new Error(`child exited ${code}: ${out}\n${err}`)); } }));
  return { ready, done };
}

beforeEach(() => {
  for (const f of ["threads.jsonl", "feed.jsonl", "feedback.jsonl", "conversations.json", "goals.json", "prwatch.json"]) rmSync(join(SOURCE, "camp", f), { force: true });
  seed(STAYS);
});

test("the other outposts on this machine are offered by id, never this one, and only those can be picked", async () => {
  const mine = h.outpostsOnMachine({ ...where, here: WORK });
  assert.deepEqual(mine.map((k) => [k.id, k.name]), [[h.CHECKOUT_ID, "Tosche Station"], ["hobby", "Hobby"]]);
  seed("pick");
  const choices = await h.moveChoices("pick", { ...where, probe: async (port) => port === 47911 });
  assert.deepEqual(choices.outposts, [{ id: h.CHECKOUT_ID, name: "Tosche Station", running: false }, { id: "hobby", name: "Hobby", running: false }, { id: "work", name: "Work", running: true }]);
  assert.equal(choices.refusal, undefined);
  for (const to of [WORK, "../home/work", "nowhere", undefined]) {
    const r = await h.moveOut("pick", to, where);
    assert.equal(r.ok, false);
    assert.match((r as { error: string }).error, /isn't one on this machine/);
  }
  assert.ok(listed().includes("pick"));
});

test("moved to an outpost that isn't running: it waits in its incoming folder and arrives when it starts", async () => {
  const { one, two, batch } = seed("away");
  writeFileSync("camp/quest-log.jsonl", JSON.stringify({ expedition: one, costUsd: 0.42 }) + "\n");
  const questLog = read("camp/quest-log.jsonl");
  const staying = jsonl("camp/feed.jsonl").filter((e) => (e.expeditionId ?? e.id).startsWith(STAYS));

  const r = await h.moveOut("away", "work", where);
  assert.equal(r.ok, true);
  assert.equal(r.ok && r.finished, true);

  // Gone from here, and from every file here, while the other conversation keeps all of its own.
  assert.deepEqual(listed(), [STAYS]);
  assert.ok(!read("camp/threads.jsonl").includes("away"));
  assert.ok(!read("camp/feed.jsonl").includes("away-e"));
  assert.ok(!read("camp/feedback.jsonl").includes(two));
  assert.deepEqual(jsonl("camp/feed.jsonl"), staying);
  assert.ok(!existsSync(`camp/uploads/${batch}`), "its attachments go with it");
  assert.ok(existsSync("camp/uploads/upstaysx"), "another conversation's attachments stay");
  assert.ok(!existsSync("camp/runs/away_scout.json"));
  assert.ok(existsSync("camp/agents/scout/outputs/away.png"), "the crew's outputs folder keeps its files");
  assert.equal(read("camp/quest-log.jsonl"), questLog, "usage and cost stay where they were spent");

  // Nothing was written into the other outpost's records: just the hand-over.
  assert.deepEqual(incoming(WORK), ["away"]);
  assert.deepEqual(readdirSync(join(WORK, "camp")).sort(), ["incoming", "outpost.json"]);

  const got = await child(WORK, "once").done;
  assert.deepEqual(got.arrived, ["away"]);
  assert.deepEqual(got.conversations.map((c) => [c.id, c.project, c.expeditions]), [["away", "general", [one, two]]]);
  assert.deepEqual(incoming(WORK), [], "the hand-over is cleared once it's in");
  const turns = jsonl(join(WORK, "camp", "threads.jsonl"));
  assert.deepEqual(turns.map((t) => [t.expedition, t.status, t.reply]), [[one, "done", "Read it."], [two, "done", "Here it is."]]);
  assert.ok(turns.every((t) => !("links" in t)), "this outpost's folders don't go with it");
  assert.deepEqual(jsonl(join(WORK, "camp", "feed.jsonl")).map((e) => e.seq), [1, 2, 3, 4, 5, 6]);
  assert.equal(jsonl(join(WORK, "camp", "feedback.jsonl"))[0].expedition, two);
  assert.equal(read(join(WORK, "camp", "uploads", batch, "notes.txt")), "notes for away");
  assert.ok(existsSync(join(WORK, "camp", "agents", "scout", "outputs", "away.png")));
  assert.ok(existsSync(join(WORK, "camp", "runs", "away_scout.json")));
  assert.ok(!existsSync(join(WORK, "camp", "quest-log.jsonl")));
});

test("moved to an outpost that's running: it takes it in on its own poll, title and all", async () => {
  seed("live");
  const { renameConversation } = await import("../projects/conversations.service.ts");
  renameConversation("live", "The live one");
  const other = child(HOBBY, "poll");
  await other.ready;
  const r = await h.moveOut("live", "hobby", where);
  assert.equal(r.ok, true);
  const got = await other.done;
  assert.deepEqual(got.arrived, ["live"]);
  assert.deepEqual(got.conversations.map((c) => [c.id, c.title, c.project]), [["live", "The live one", "general"]]);
  assert.ok(!listed().includes("live"));
  assert.deepEqual(incoming(HOBBY), []);
});

test("a copy that fails half-way leaves everything here as it was and nothing behind there", async () => {
  seed("half");
  const before = ["threads.jsonl", "feed.jsonl", "feedback.jsonl", "conversations.json"].map((f) => read(join("camp", f)));
  for (const step of ["copy", "hand-over"] as const) {
    const r = await h.moveOut("half", "work", { ...where, fail: (s) => { if (s === step) throw new Error("the disk filled up"); } });
    assert.equal(r.ok, false);
    assert.match((r as { error: string }).error, /^Nothing was moved: .*the disk filled up/);
    assert.deepEqual(["threads.jsonl", "feed.jsonl", "feedback.jsonl", "conversations.json"].map((f) => read(join("camp", f))), before);
    assert.ok(listed().includes("half"));
    assert.ok(existsSync("camp/runs/half_scout.json") && existsSync("camp/uploads/uphalfxx"));
    assert.deepEqual(incoming(WORK), [], "no copy, finished or not, is left for it to take in");
  }
});

test("if clearing it from here fails after the hand-over, it's hidden at once and cleared on the next poll", async () => {
  const { one } = seed("stuck");
  const r = await h.moveOut("stuck", "work", { ...where, fail: (s) => { if (s === "purge") throw new Error("busy file"); } });
  assert.equal(r.ok, true);
  assert.equal(r.ok && r.finished, false);
  assert.ok(!listed().includes("stuck"), "it isn't shown in two outposts");
  assert.ok(read("camp/threads.jsonl").includes(one), "nothing is lost meanwhile");
  // While another process is at the feed (its lock is this test's parent's, which stays put), a poll
  // doesn't fail: it leaves the conversation for the next one, with every line where it was.
  writeFileSync("camp/feed.jsonl.lock", `${process.ppid} someone-else\n`);
  const realError = console.error;
  const said: string[] = [];
  console.error = (...a: unknown[]) => { said.push(a.join(" ")); };
  try { assert.deepEqual(h.settleHandOvers().finished, []); } finally { console.error = realError; rmSync("camp/feed.jsonl.lock", { force: true }); }
  assert.match(said.join("\n"), /couldn't be cleared from here yet: .*feed\.jsonl\.lock is held by pid/);
  assert.ok(read("camp/threads.jsonl").includes(one) && read("camp/feed.jsonl").includes("stuck-e"));
  assert.deepEqual(h.settleHandOvers().finished, ["stuck"]);
  assert.ok(!read("camp/threads.jsonl").includes("stuck") && !read("camp/feed.jsonl").includes("stuck-e"));
  assert.deepEqual(h.settleHandOvers().finished, []);
  assert.deepEqual((await child(WORK, "once").done).arrived, ["stuck"]);
});

test("a hand-over taken in twice adds nothing twice, and one that doesn't check out is left where it is", async () => {
  const { one } = seed("twice");
  assert.equal((await h.moveOut("twice", "work", where)).ok, true);
  const keep = join(temp("kept"), "twice");
  cpSync(join(WORK, "camp", "incoming", "twice"), keep, { recursive: true });
  const lines = () => read(join(WORK, "camp", "threads.jsonl")).split("\n").filter((l) => l.includes('"thread":"twice"')).length;
  await child(WORK, "once").done;
  const [turns, events] = [lines(), read(join(WORK, "camp", "feed.jsonl")).split(one).length];
  cpSync(keep, join(WORK, "camp", "incoming", "twice"), { recursive: true });
  const again = await child(WORK, "once").done;
  assert.deepEqual(again.arrived, ["twice"]);
  assert.equal(lines(), turns);
  assert.equal(read(join(WORK, "camp", "feed.jsonl")).split(one).length, events);
  assert.equal(again.conversations.filter((c) => c.id === "twice").length, 1);

  // Damaged on the way: kept, not taken in.
  cpSync(keep, join(WORK, "camp", "incoming", "broken"), { recursive: true });
  const manifest = join(WORK, "camp", "incoming", "broken", "manifest.json");
  writeFileSync(manifest, read(manifest).replace('"thread": "twice"', '"thread": "broken"'));
  writeFileSync(join(WORK, "camp", "incoming", "broken", "turns.jsonl"), "{}\n");
  const got = await child(WORK, "once").done;
  assert.deepEqual(got.arrived, []);
  assert.ok(incoming(WORK).includes("broken"));
  assert.ok(!got.conversations.some((c) => c.id === "broken"));
  rmSync(join(WORK, "camp", "incoming", "broken"), { recursive: true });
});

test("it isn't moved while it has work in flight, a worktree, an open pull request, or a confidential project", async () => {
  const refused = async (thread: string, pattern: RegExp, o: Parameters<typeof h.moveOut>[2] = where) => {
    const r = await h.moveOut(thread, "work", o);
    assert.equal(r.ok, false, thread);
    assert.match((r as { error: string }).error, pattern);
    assert.ok(listed().includes(thread), `${thread} stays`);
    assert.ok(!incoming(WORK).includes(thread));
  };
  seed("busy");
  await refused("busy", /work in progress/, { ...where, busy: (t) => t === "busy" });
  assert.equal(h.whyNotMove("busy", { busy: (_t, runs) => runs.includes("busy-e2") })?.startsWith("It has work in progress"), true);

  seed("held");
  appendTo("camp/threads.jsonl", [{ thread: "held", expedition: "held-e3", agent: "quartermaster", direct: false, time, task: "Plan it", reply: "Plan ready.", status: "done", parked: { text: "the plan", ask: "ask-1" } }]);
  await refused("held", /plan waiting/);

  seed("goal");
  writeFileSync("camp/goals.json", JSON.stringify([{ thread: "goal", goal: "Ship it", status: "active", rounds: 1, maxRounds: 10, set: time }]));
  await refused("goal", /goal/);

  seed("tree");
  const tree = temp("worktree");
  appendTo("camp/threads.jsonl", [{ thread: "tree", expedition: "tree-e3", agent: "artificer", direct: true, time, task: "Fix it", reply: "Fixed.", status: "done", workspaces: { repo: { link: "repo", path: tree, branch: "fix" } } }]);
  await refused("tree", /worktree/);
  rmSync(tree, { recursive: true });
  assert.equal(h.whyNotMove("tree"), null, "once the worktree is gone it can go");

  seed("pr");
  writeFileSync("camp/prwatch.json", JSON.stringify({ prs: { x: { conversation: "pr", link: "repo", path: "/x", branch: "b", number: 3, url: "https://github.com/o/r/pull/3", title: "t", state: "OPEN", failing: 0, pending: 0, comments: 0, review: null, conflicts: false, checked: time } } }));
  await refused("pr", /open pull request/);

  seed("secret");
  const p = addProject({ name: "Secret work", settings: { web: "careful" } });
  moveConversation("secret", p.id);
  await refused("secret", /confidential project \("Secret work"\)/);
  // "off" is the stricter of the two confidential settings (agent.service.ts), so it stays too.
  seed("sealed");
  const q = addProject({ name: "Sealed work", settings: { web: "off" } });
  moveConversation("sealed", q.id);
  await refused("sealed", /confidential project \("Sealed work"\)/);

  assert.match(h.whyNotMove("nope") ?? "", /no such conversation/);

  // One already on its way can't be sent again.
  seed("again");
  assert.equal((await h.moveOut("again", "work", where)).ok, true);
  rmSync("camp/conversations.json"); // (as if it were still here)
  seed("again");
  const r = await h.moveOut("again", "work", where);
  assert.match((r as { error: string }).error, /already on its way to Work/);
  assert.ok(listed().includes("again"));
  rmSync(join(WORK, "camp", "incoming", "again"), { recursive: true });
});
