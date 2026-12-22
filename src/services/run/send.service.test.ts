// Resume goes once: a run that was cut off, failed or was stopped is carried on by one later run,
// however many times it's asked for. The crew runs on the API loop against a stand-in, so what a
// second run would do again (a command that adds a line to a file) is there to count.
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { enterSandbox } from "../../../tests/helpers/sandbox.ts";
import { startFakeApi, whoAsks, type Reply } from "../../../tests/helpers/fake-api.ts";
import { hangingGit, shortLimits } from "../../../tests/helpers/hanging-git.ts";
import type { CampEvent } from "./events.service.ts";

enterSandbox("send");
const hung = hangingGit();
let script: (b: any) => Reply | Promise<Reply> = () => ({ text: "ok" });
const api = await startFakeApi((b) => script(b));
process.env.ANTHROPIC_BASE_URL = api.url;
const scratch = realpathSync.native(mkdtempSync(join(tmpdir(), "send-")));
const repo = join(scratch, "web");
const log = join(repo, "log.txt");

const { sendMessage, resumeCutOff, SENT } = await import("./send.service.ts");
const q = await import("./queue.service.ts");
const { fields } = await import("../../utils/body.ts");
const { addLink } = await import("../projects/links.service.ts");
const { setAsker } = await import("./ask.service.ts");
const { onEvent } = await import("./events.service.ts");
const { carriedOnBy, recordTurn, turnOf } = await import("../../stores/threads.store.ts");
const { addProject, conversationEvents, forkConversation, updateProject } = await import("../projects/conversations.service.ts");
const { pause, resume: unpause } = await import("../../stores/pause.store.ts");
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
  setAsker(async () => "y");
});
after(async () => { rl.close(); await api.close(); rmSync(scratch, { recursive: true, force: true }); });

const say = (o: object) => sendMessage(fields(SENT)(o));
const idOf = (a: { body: unknown }) => (a.body as { id: string }).id;
const errorOf = (a: { body: unknown }) => (a.body as { error: string }).error;
const until = async (what: string, met: () => boolean) => {
  for (let i = 0; i < 1500; i++) { if (met()) return; await new Promise((ok) => setTimeout(ok, 10)); }
  assert.fail(`never happened: ${what}`);
};
const lines = (word: string) => (existsSync(log) ? readFileSync(log, "utf8") : "").split("\n").filter((l) => l.startsWith(word));
const ended = (id: string) => until(`${id} ends`, () => !q.isRunning(id));

// The Artificer adds <word>-one, breaks off (the API fails, or you press Stop), and once resumed
// adds <word>-two, then waits at a gate before finishing: so the Resume is still going until it opens.
function job(word: string, how: "fails" | "stopped") {
  let open!: () => void, cut!: () => void;
  const gate = new Promise<void>((ok) => { open = ok; });
  const wait = new Promise<void>((ok) => { cut = ok; });
  const at = { broke: false, reached: false, open, cut };
  script = async (b) => {
    if (whoAsks(b) !== "Artificer") return { text: "ok" };
    const ran = (n: string) => JSON.stringify(b.messages).includes(`${word}-${n} >>`);
    const add = (n: string): Reply => ({ tools: [{ name: "bash", input: { command: `echo ${word}-${n} >> log.txt`, cwd: `links/${link}` } }] });
    if (!ran("one")) return add("one");
    if (!at.broke) {
      at.reached = true;
      if (how === "fails") { at.broke = true; return { status: 400, message: "boom" }; }
      await wait;
      return { text: "Too late." };
    }
    if (!ran("two")) return add("two");
    await gate;
    return { text: "Finished." };
  };
  return at;
}
async function brokeOff(word: string, how: "fails" | "stopped") {
  const at = job(word, how);
  const id = idOf(await say({ text: "@artificer add the lines", use: [link] }));
  await until("the run gets to its break", () => at.reached);
  if (how === "stopped") { q.stopWork(id); at.broke = true; at.cut(); }
  await ended(id);
  return { at, id };
}

for (const how of ["fails", "stopped"] as const) test(`a run that ${how === "fails" ? "failed" : "was stopped"} is resumed once: a second Resume is refused while the first goes, and after it`, async () => {
  const { at, id } = await brokeOff(how, how);
  const first = await say({ resume: id });
  assert.equal(first.status, 200);
  await until("the resumed run adds its line", () => lines(how).length === 2);

  const second = await say({ resume: id });
  assert.equal(second.status, 409);
  assert.match(errorOf(second), /already been picked up/);
  assert.equal(q.runningWork().size, 1, "one run is going, not two");

  at.open();
  await ended(idOf(first));
  assert.equal(turnOf(idOf(first))?.status, "done");
  const third = await say({ resume: id });
  assert.equal(third.status, 409);
  assert.match(errorOf(third), /finished by a later one/);
  assert.deepEqual(lines(how), [`${how}-one`, `${how}-two`], "nothing was done twice");

  // The run's card is told, as it happens and when the conversation is opened again.
  assert.deepEqual(events.filter((e) => e.type === "carried_on" && e.id === id).map((e) => (e as { by: string }).by), [idOf(first)]);
  const again = conversationEvents(turnOf(id)!.thread) ?? [];
  assert.ok(again.some((e) => e.type === "carried_on" && e.id === id), "and in the conversation's events");
});

test("two Resumes at the same moment start one run", async () => {
  const { at, id } = await brokeOff("race", "fails");
  const both = await Promise.all([say({ resume: id, model: null }), say({ resume: id, model: null })]);
  assert.deepEqual(both.map((a) => a.status).sort(), [200, 409]);
  at.open();
  await ended(idOf(both.find((a) => a.status === 200)!));
  assert.deepEqual(lines("race"), ["race-one", "race-two"]);
});

test("the later run broke off too: it's the one to resume, not the run before it", async () => {
  const { at, id } = await brokeOff("later", "fails");
  at.broke = false; // and fails again
  const first = idOf(await say({ resume: id }));
  await ended(first);
  assert.equal(turnOf(first)?.status, "error");
  const old = await say({ resume: id });
  assert.equal(old.status, 409);
  assert.match(errorOf(old), /Resume the later one/);
  at.open();
  const next = await say({ resume: first });
  assert.equal(next.status, 200);
  await ended(idOf(next));
  assert.deepEqual(lines("later"), ["later-one", "later-two"]);
});

test("a reply picks a failed run up as Resume does, so Resume is refused after it; after a stopped run it doesn't, and Resume still goes", async () => {
  const failed = await brokeOff("reply", "fails");
  failed.at.open();
  const reply = idOf(await say({ text: "Carry on, please.", replyTo: failed.id }));
  await ended(reply);
  assert.equal(carriedOnBy(failed.id), reply);
  assert.equal((await say({ resume: failed.id })).status, 409);

  const stopped = await brokeOff("clean", "stopped");
  stopped.at.open();
  await ended(idOf(await say({ text: "Something else.", replyTo: stopped.id })));
  assert.equal(carriedOnBy(stopped.id), undefined);
  const resumed = await say({ resume: stopped.id });
  assert.equal(resumed.status, 200);
  await ended(idOf(resumed));
});

test("a Resume waiting in the queue holds the run, and taking it off gives the run its Resume back", async () => {
  const { at, id } = await brokeOff("queued", "fails");
  at.open();
  pause("a test");
  try {
    const waiting = await say({ resume: id });
    assert.equal(waiting.status, 200);
    assert.equal(q.runningWork().size, 0, "it waits: the queue is paused");
    const second = await say({ resume: id });
    assert.equal(second.status, 409);
    assert.match(errorOf(second), /waiting its turn/);
    q.stopWork(idOf(waiting));
    assert.equal(carriedOnBy(id), undefined, "it never began, so it took nothing up");
  } finally { unpause(); }
  const again = await say({ resume: id });
  assert.equal(again.status, 200);
  await ended(idOf(again));
  assert.deepEqual(lines("queued"), ["queued-one", "queued-two"]);
});

test("a reply waiting in the queue holds a failed run too, and not one you stopped", async () => {
  const failed = await brokeOff("waits", "fails"), stopped = await brokeOff("not", "stopped");
  pause("a test");
  try {
    await say({ text: "Carry on, please.", replyTo: failed.id });
    const refused = await say({ resume: failed.id });
    assert.equal(refused.status, 409);
    assert.match(errorOf(refused), /waiting its turn/);
    await say({ text: "Something else.", replyTo: stopped.id });
    assert.equal((await say({ resume: stopped.id })).status, 200);
  } finally { q.stopWork(); unpause(); }
});

test("the outpost's own pick-up leaves a run something has carried on alone", async () => {
  const turn = { thread: "own", agent: "artificer", direct: true, task: "add", reply: "" };
  recordTurn({ ...turn, expedition: "own-1", status: "interrupted", carriedOnBy: "own-2" });
  // (The later run has to be on record itself: a mark for one that never was holds nothing.)
  assert.equal(carriedOnBy("own-1"), undefined);
  recordTurn({ ...turn, expedition: "own-2", status: "done", reply: "Done." });
  assert.equal(carriedOnBy("own-1"), "own-2");
  assert.equal((await resumeCutOff("own-1", { auto: 1 })).status, 409);
});

test("a fork taken at the run that broke off can resume it there; one that has the later run too can't", () => {
  const at = forkConversation("own-1"), past = forkConversation("own-2");
  assert.ok("expedition" in at && "expedition" in past);
  assert.equal(carriedOnBy(at.expedition), undefined);
  const copied = conversationEvents(past.thread)!.find((e) => e.type === "carried_on") as { by: string } | undefined;
  assert.equal(copied?.by, past.expedition);
});

test("a project that works in worktrees: a folder git gives no answer about fails the send, it isn't worked in itself", async () => {
  const project = addProject({ name: "Web", links: [link], settings: { workIn: "worktree" } } as never);
  const restore = shortLimits(1500), before = q.queuedWork().length + q.runningWork().size;
  try {
    for (const at of ["worktree list", "worktree add"]) {
      hung.at(at);
      const a = await say({ text: "@artificer add a line", project: project.id });
      assert.equal(a.status, 400, at);
      assert.match(errorOf(a), /worktree: .*longer than/, at);
    }
    assert.equal(q.queuedWork().length + q.runningWork().size, before);
  } finally { hung.off(); restore(); }
});

test("a project that starts in a new worktree works in your checkout when it's asked for by its path", async () => {
  script = () => ({ text: "ok" });
  const project = addProject({ name: "Trees", links: [link] }).id;
  updateProject(project, { settings: { workIn: "worktree" } });
  const trees = () => execFileSync("git", ["worktree", "list", "--porcelain"], { cwd: repo, encoding: "utf8" }).match(/^worktree /gm)!.length;
  const before = trees();
  const mine = await say({ text: "Artificer, look at app.ts", project, workspaces: { [link]: { mode: "existing", path: repo } } });
  assert.equal(mine.status, 200);
  await ended(idOf(mine));
  assert.equal(trees(), before);
  // Nothing said: the project's own way.
  const its = await say({ text: "Artificer, look at app.ts again", project });
  await ended(idOf(its));
  assert.equal(trees(), before + 1);
});
