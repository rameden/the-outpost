// A quest that worked in its own worktree, sent for the same work again (questtrees.service.ts, "Sent again").
// Two writing quests go out in one turn into one git repository, so each works in a worktree. One
// lands; the other is cut off (you stop the run, its model fails) and its edits are kept on its
// branch. Sent again (Resume, a reply that picks the run up, the same step sent a second time in the
// run), it gets its worktree back as it left it: its transcript, its journal and its folder agree,
// its earlier edits end up in the folder exactly once, and no branch is left behind.
// Against a fake API, in a real repository.
import { test, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { enterSandbox } from "../../../tests/helpers/sandbox.ts";
import { startFakeApi, isFirstTurn, lastToolResults, systemText, whoAsks, type Reply } from "../../../tests/helpers/fake-api.ts";

enterSandbox("questtrees-resume");
let script: (body: any) => Reply | Promise<Reply> = () => ({ text: "ok" });
const api = await startFakeApi((body) => script(body));
process.env.ANTHROPIC_BASE_URL = api.url; // must be set before src/services/run/agent.service.ts loads

const scratch = realpathSync.native(mkdtempSync(join(tmpdir(), "outpost-qresume-")));
function newRepo(name: string, files: Record<string, string>) {
  const dir = join(scratch, name);
  mkdirSync(dir);
  const git = (...args: string[]) => execFileSync("git", args, { cwd: dir, encoding: "utf8" }).trim();
  git("init", "-q", "-b", "main");
  git("config", "user.email", "test@example.com");
  git("config", "user.name", "Test");
  for (const [f, text] of Object.entries(files)) writeFileSync(join(dir, f), text);
  git("add", "-A");
  git("commit", "-qm", "first");
  return { dir, git };
}

const { runExpedition } = await import("../run/quartermaster.service.ts");
const { youStopped } = await import("../run/kept.service.ts");
// Stop, as the queue presses it: said to be you, then the signal (a bare abort is a break: kept.service.ts).
const press = (c: AbortController) => { youStopped(c.signal); c.abort(); };
const { cutQuestTree, closeQuestTree, takeUpTree, treesLeftFor, wantFolders, questBranch, questTreesForTests } = await import("./questtrees.service.ts");
const { noteTree, treesLeft, QUEST_TREES_DIR } = await import("../../stores/questtrees.store.ts");
const { folderLocksForTests } = await import("./folderlock.service.ts");
const { questSlotsForTests } = await import("../run/questslots.service.ts");
const { addLink } = await import("./links.service.ts");
const { setAsker } = await import("../run/ask.service.ts");
const { onEvent } = await import("../run/events.service.ts");
const { setRetryWaitsForTests } = await import("../run/retry.service.ts");
const { RUNS_DIR, runsSettled } = await import("../../stores/runstore.store.ts");
const { rl } = await import("../../tools/tools.tool.ts");

setAsker(async () => ""); // every plan is approved as it stands
setRetryWaitsForTests([]); // a reply that fails here fails for good
const events: any[] = [];
onEvent((e) => events.push(e));
after(async () => { setRetryWaitsForTests(null); rl.close(); await api.close(); });
beforeEach(() => { events.length = 0; api.seen.length = 0; });

const sleep = (ms: number) => new Promise((ok) => setTimeout(ok, ms));
const until = async (what: () => boolean) => { for (let i = 0; i < 1000 && !what(); i++) await sleep(10); return what(); };
const worktrees = (repo: { git: (...a: string[]) => string }) => repo.git("worktree", "list", "--porcelain").split("\n").filter((l) => l.startsWith("worktree ")).length;
const branches = (repo: { git: (...a: string[]) => string }) => repo.git("branch", "--list", "outpost/*", "--format=%(refname:short)");
const read = (dir: string, file: string) => (existsSync(join(dir, file)) ? readFileSync(join(dir, file), "utf8") : null);
const nothingHeld = () => {
  assert.deepEqual(folderLocksForTests.now(), { held: {}, waiting: 0 });
  assert.deepEqual(questTreesForTests.wanting(), []);
  assert.deepEqual(questSlotsForTests.now(), { running: 0, waiting: 0 });
};

const PLAN = "1. Scribe writes its file\n2. Artificer writes its file";
const BOTH = [
  { name: "dispatch", input: { adventurer: "scribe", brief: "write your file", step: 1 } },
  { name: "dispatch", input: { adventurer: "artificer", brief: "write your file", step: 2 } },
];
const AGAIN = [{ name: "dispatch", input: { adventurer: "artificer", brief: "write your file", step: 2 } }];
// The Quartermaster's turns, one after another.
const quartermaster = (turns: ((res: string) => Reply)[]) => { let i = 0; return (b: any): Reply => turns[i++]?.(lastToolResults(b)) ?? { text: "Done." }; };
// Scribe writes its file and is done. The Artificer's turns are each test's own, by how many times it has asked.
function crew(L: string, artificer: (n: number, b: any) => Reply | Promise<Reply>, qm: (b: any) => Reply) {
  let n = 0;
  return async (b: any): Promise<Reply> => {
    const who = whoAsks(b);
    if (who === "Scribe") return isFirstTurn(b) ? { tools: [{ name: "write_file", input: { path: `${L}/Scribe.txt`, content: "Scribe was here\n" } }] } : { text: "Scribe wrote its file." };
    if (who === "Artificer") return artificer(++n, b);
    return qm(b);
  };
}
// Each test has a repository of its own, and its runs work in that one alone.
const linked = (repo: { dir: string }) => { const link = addLink(repo.dir, "write"); return { L: `links/${link.name}`, links: [link.name] }; };
const merged = (who: string) => events.some((e) => e.type === "quest_tree" && e.who === who && e.state === "merged");
const WRITE_ONE = (L: string) => ({ name: "write_file", input: { path: `${L}/Artificer.txt`, content: "one\n" } });
const ADD_TWO = (L: string) => ({ name: "edit_file", input: { path: `${L}/Artificer.txt`, old_string: "one\n", new_string: "one\ntwo\n" } });
const ADD_THREE = (L: string) => ({ name: "edit_file", input: { path: `${L}/Artificer.txt`, old_string: "two\n", new_string: "two\nthree\n" } });

// ---------- Stop, then Resume ----------

test("stopped in its worktree, then Resume: it carries on in that worktree from its own transcript, and its edits land once", async () => {
  const web = newRepo("stop", { "app.txt": "v1\n" });
  const { L, links } = linked(web);
  const stop = new AbortController();
  script = crew(L, async (n) => {
    if (n === 1) return { tools: [WRITE_ONE(L)] };
    if (n === 2) return { tools: [ADD_TWO(L)] };
    await until(() => merged("Scribe")); // the other quest is back and in the folder: this one will be alone when it's sent again
    press(stop); // you press Stop while its next reply is on its way
    return { delayMs: 40, text: "never heard" };
  }, quartermaster([() => ({ tools: [{ name: "submit_plan", input: { plan: PLAN } }] }), () => ({ tools: BOTH })]));
  assert.equal((await runExpedition("Two changes in one repository", { id: "stop-a", links, signal: stop.signal })).status, "stopped");
  await runsSettled();
  const trees = events.filter((e) => e.type === "quest_tree");
  assert.deepEqual(trees.map((e) => `${e.who} ${e.state}`).sort(), ["Artificer kept", "Artificer working", "Scribe merged", "Scribe working"], "each worked in a worktree of its own");
  const keptOn = trees.find((e) => e.who === "Artificer" && e.state === "kept").branch;
  assert.equal(web.git("show", `${keptOn}:Artificer.txt`), "one\ntwo", "what it did is on its branch");
  assert.equal(read(web.dir, "Artificer.txt"), null, "and not in the folder");
  assert.equal(read(web.dir, "Scribe.txt"), "Scribe was here\n");

  // Resume. The Artificer goes on from what its transcript says it did: an edit to the file it wrote, and one more file.
  events.length = 0; api.seen.length = 0;
  let answered = "";
  script = crew(L, (n, b) => {
    if (n === 1) return { tools: [ADD_THREE(L), { name: "write_file", input: { path: `${L}/more.txt`, content: "more\n" } }] };
    answered = lastToolResults(b);
    return { text: "Artificer wrote its files." };
  }, quartermaster([() => ({ tools: AGAIN })]));
  assert.equal((await runExpedition("Pick up where this left off and finish the job.", { id: "stop-b", links, replyTo: "stop-a", resume: true })).status, "done");
  const first = api.seen.find((s) => s.who === "Artificer")!;
  assert.match(JSON.stringify(first.body.messages), /Outpost note: this task broke off part-way/, "it carries on from its own transcript");
  assert.doesNotMatch(answered, /Error|not found|No such file/i, `the file it wrote before the stop is there to edit: ${answered}`);
  assert.equal(read(web.dir, "Artificer.txt"), "one\ntwo\nthree\n", "what it did before the stop is in the folder, once, with what it did after");
  assert.equal(read(web.dir, "more.txt"), "more\n");
  assert.match(systemText(first.body), /as you left it/, "and is told its worktree is as it left it");
  assert.deepEqual(events.filter((e) => e.type === "quest_tree").map((e) => `${e.who} ${e.state}`), ["Artificer working", "Artificer merged"], "alone in the folder now, and still in a worktree: the one it left");
  assert.equal(branches(web), "", "the branch that kept its work is gone, and so is the one it finished on");
  assert.equal(worktrees(web), 1);
  assert.deepEqual(treesLeft("stop-a"), [], "nothing is on record as left");
  nothingHeld();
});

test("a new message after Stop, not Resume: it starts clean, and the branch stays for you", async () => {
  const web = newRepo("clean", { "app.txt": "v1\n" });
  const { L, links } = linked(web);
  const stop = new AbortController();
  script = crew(L, async (n) => {
    if (n === 1) return { tools: [WRITE_ONE(L)] };
    await until(() => merged("Scribe"));
    press(stop);
    return { delayMs: 40, text: "never heard" };
  }, quartermaster([() => ({ tools: [{ name: "submit_plan", input: { plan: PLAN } }] }), () => ({ tools: BOTH })]));
  assert.equal((await runExpedition("Two changes in one repository", { id: "clean-a", links, signal: stop.signal })).status, "stopped");
  await runsSettled();
  const keptOn = events.find((e) => e.type === "quest_tree" && e.who === "Artificer" && e.state === "kept").branch;
  events.length = 0; api.seen.length = 0;
  script = crew(L, (n) => (n === 1 ? { tools: [{ name: "write_file", input: { path: `${L}/Artificer.txt`, content: "from scratch\n" } }] } : { text: "Artificer wrote its file." }),
    quartermaster([() => ({ tools: [{ name: "submit_plan", input: { plan: "1. Artificer writes its file" } }] }), () => ({ tools: [{ name: "dispatch", input: { adventurer: "artificer", brief: "write your file", step: 1 } }] })]));
  assert.equal((await runExpedition("Never mind that. Write it from scratch.", { id: "clean-b", links, replyTo: "clean-a" })).status, "done");
  assert.equal(events.filter((e) => e.type === "quest_tree").length, 0, "it works in the folder itself");
  assert.equal(read(web.dir, "Artificer.txt"), "from scratch\n");
  assert.equal(branches(web), keptOn, "what the stopped quest did is still on its branch");
  nothingHeld();
});

// ---------- Failed, then sent again ----------

test("its model failed and the run with it, then a reply picks the run up with no transcript saved: the calls its journal answers from the record are true in the worktree it's given", async () => {
  const web = newRepo("fail", { "app.txt": "v1\n" });
  const { L, links } = linked(web);
  let down = false;
  script = crew(L, async (n) => {
    if (n === 1) return { tools: [WRITE_ONE(L)] };
    if (n === 2) return { tools: [ADD_TWO(L)] };
    await until(() => merged("Scribe"));
    down = true;
    return { status: 400 };
  }, (() => { const qm = quartermaster([() => ({ tools: [{ name: "submit_plan", input: { plan: PLAN } }] }), () => ({ tools: BOTH })]); return (b: any) => (down ? { status: 400 } : qm(b)); })());
  const r = await runExpedition("Two changes in one repository", { id: "fail-a", links }).catch((e: Error) => ({ status: `threw ${e.message}` }));
  assert.notEqual(r.status, "done");
  await runsSettled();
  const kept = events.find((e) => e.type === "quest_tree" && e.who === "Artificer" && e.state === "kept");
  assert.ok(kept, `its work is kept on its branch: ${JSON.stringify(events.filter((e) => e.type === "quest_tree"))}`);
  assert.equal(read(web.dir, "Artificer.txt"), null);

  // Its transcript never reached the disk (the outpost went down first), so it starts from its brief
  // and makes the same calls again: the journal has them, and answers without running them.
  for (const name of readdirSync(RUNS_DIR)) if (name.startsWith("fail-a_artificer")) rmSync(join(RUNS_DIR, name));
  events.length = 0; api.seen.length = 0;
  const answered: string[] = [];
  script = crew(L, (n, b) => {
    if (n > 1) answered.push(lastToolResults(b));
    return n === 1 ? { tools: [WRITE_ONE(L)] } : n === 2 ? { tools: [ADD_TWO(L)] } : n === 3 ? { tools: [ADD_THREE(L)] } : { text: "Artificer wrote its file." };
  }, quartermaster([() => ({ tools: [{ name: "submit_plan", input: { plan: PLAN } }] }), () => ({ tools: AGAIN })])); // (after a failure the plan is put to you again)
  assert.equal((await runExpedition("Carry on", { id: "fail-b", links, replyTo: "fail-a" })).status, "done");
  assert.match(answered[0], /Recorded result reused/, "the write it made before isn't run again");
  assert.match(answered[1], /Recorded result reused/, "nor the edit");
  assert.doesNotMatch(answered[2], /Recorded result reused|Error|not found/i, `the next edit runs, on the file as those calls left it: ${answered[2]}`);
  assert.equal(read(web.dir, "Artificer.txt"), "one\ntwo\nthree\n", "its edits are in the folder, once");
  assert.equal(branches(web), "");
  assert.equal(worktrees(web), 1);
  nothingHeld();
});

test("its model failed and the same step is sent again in the same run: it starts from what it had changed, and no branch is left", async () => {
  const web = newRepo("again", { "app.txt": "v1\n" });
  const { L, links } = linked(web);
  let heard = "";
  script = crew(L, async (n, b) => {
    if (n === 1) return { tools: [WRITE_ONE(L)] };
    if (n === 2) { await until(() => merged("Scribe")); return { status: 400 }; }
    // Sent again: a run of its own, from the brief (nothing was restored), in the worktree as it left it.
    if (n === 3) return { tools: [ADD_TWO(L)] };
    return { text: "Artificer wrote its file." };
  }, quartermaster([() => ({ tools: [{ name: "submit_plan", input: { plan: PLAN } }] }), () => ({ tools: BOTH }), (res) => { heard = res; return { tools: AGAIN }; }]));
  assert.equal((await runExpedition("Two changes in one repository", { id: "again-a", links })).status, "done");
  assert.match(heard, /Error: 400/, "the Quartermaster heard the first try failed");
  assert.deepEqual(events.filter((e) => e.type === "quest_tree" && e.who === "Artificer").map((e) => e.state), ["working", "kept", "working", "merged"], "the first try was kept on its branch, the second landed");
  const third = api.seen.filter((s) => s.who === "Artificer")[2];
  assert.ok(isFirstTurn(third.body), "the second try starts from its brief");
  assert.match(systemText(third.body), /as you left it/, "and is told what it changed before is there");
  assert.equal(read(web.dir, "Artificer.txt"), "one\ntwo\n", "the edit found the file the first try wrote");
  assert.equal(branches(web), "", "the first try's branch didn't stay");
  assert.equal(worktrees(web), 1);
  nothingHeld();
});

// ---------- The worktree itself ----------

const cut = (repo: { dir: string }, id: string, from?: any) => cutQuestTree({ id, link: "x", root: repo.dir, lockKey: repo.dir, who: id, ...(from ? { from } : {}) });

test("cut from what a quest left: the same work, the base it was cut from, a branch of its own; the folder's later changes meet it when it lands", async () => {
  const repo = newRepo("from", { "a.txt": "one\n", "b.txt": "one\n" });
  const a = (await cut(repo, "aaaaaaaa-1"))!;
  writeFileSync(join(a.path, "a.txt"), "half done\n");
  const kept = await closeQuestTree(a, "A", { keep: "it was stopped before it finished" });
  writeFileSync(join(repo.dir, "b.txt"), "changed by you meanwhile\n"); // the folder moves on
  const from = await takeUpTree({ id: a.id, link: "x", branch: a.branch, base: a.base, final: kept.final, path: a.path }, repo.dir, "A");
  assert.deepEqual(from, { base: a.base, final: kept.final, branch: a.branch });
  const b = (await cut(repo, "bbbbbbbb-1", from))!;
  assert.equal(b.base, a.base, "it stands where the first stood: what it changed is still measured from there");
  assert.equal(b.branch, questBranch("bbbbbbbb-1"));
  assert.equal(readFileSync(join(b.path, "a.txt"), "utf8"), "half done\n");
  assert.equal(readFileSync(join(b.path, "b.txt"), "utf8"), "one\n", "as it left it: not the folder as it is now");
  assert.equal(branches(repo), b.branch, "the branch that kept it is gone");
  writeFileSync(join(b.path, "a.txt"), "done\n");
  const end = await closeQuestTree(b, "A");
  assert.equal(end.state, "merged");
  assert.equal(read(repo.dir, "a.txt"), "done\n");
  assert.equal(read(repo.dir, "b.txt"), "changed by you meanwhile\n", "your change is kept");
  assert.equal(branches(repo), "");
  assert.equal(worktrees(repo), 1);
});

test("a branch you moved since is yours: it's left alone, and so is work that isn't in the repository any more", async () => {
  const repo = newRepo("moved", { "a.txt": "one\n" });
  const a = (await cut(repo, "aaaaaaaa-2"))!;
  writeFileSync(join(a.path, "a.txt"), "half done\n");
  const kept = await closeQuestTree(a, "A", { keep: "it ended with an error" });
  repo.git("branch", "-f", a.branch, "main"); // you did something with it
  const from = await takeUpTree({ id: a.id, link: "x", branch: a.branch, base: a.base, final: kept.final, path: a.path }, repo.dir, "A");
  const b = (await cut(repo, "bbbbbbbb-2", from))!;
  assert.equal(readFileSync(join(b.path, "a.txt"), "utf8"), "half done\n", "the work is still found, by the quest's own ref");
  assert.deepEqual(branches(repo).split("\n").sort(), [a.branch, b.branch].sort(), "your branch stays");
  await closeQuestTree(b, "A", { keep: "done here" });
  const gone = await takeUpTree({ id: "x", link: "x", branch: "outpost/quest-nowhere", base: "0".repeat(40), final: "1".repeat(40), path: join(scratch, "nowhere") }, repo.dir, "A");
  assert.equal(gone, null, "nothing to start from: a worktree is cut the usual way");
});

test("a worktree the outpost was killed in: its edits were never committed, and the quest sent again finds them", async () => {
  const repo = newRepo("killed", { "a.txt": "one\n" });
  const a = (await cut(repo, "aaaaaaaa-3"))!;
  writeFileSync(join(a.path, "a.txt"), "half done\n");
  writeFileSync(join(a.path, "new.txt"), "new\n");
  const left = { id: a.id, link: "x", branch: a.branch, base: a.base, path: a.path };
  assert.equal(await takeUpTree(left, repo.dir, "A"), null, "while a quest is working in it here, it is nobody else's");
  questTreesForTests.killed(a.path); // the process that cut it is gone
  const from = await takeUpTree(left, repo.dir, "A");
  assert.ok(from?.final, "what was in it is committed");
  assert.equal(existsSync(a.path), false, "and the worktree it was left in is gone");
  const b = (await cut(repo, "bbbbbbbb-3", from))!;
  assert.equal(readFileSync(join(b.path, "a.txt"), "utf8"), "half done\n");
  assert.equal(readFileSync(join(b.path, "new.txt"), "utf8"), "new\n");
  assert.equal((await closeQuestTree(b, "A")).state, "merged");
  assert.equal(read(repo.dir, "new.txt"), "new\n");
  assert.equal(branches(repo), "");
});

// Not as root, who can open any file.
const asRoot = process.getuid?.() === 0 && "root can open any file";
test("the record of its worktrees can't be opened: the quest goes without, told so as you are with the file's name, and what was left stays", { skip: asRoot }, async () => {
  const web = newRepo("unreadable", { "app.txt": "v1\n" });
  const { L, links } = linked(web);
  const a = await cutQuestTree({ id: "aaaaaaaa-r", link: links[0], root: web.dir, lockKey: web.dir, who: "Artificer" });
  noteTree("shut", { id: a!.id, agent: "artificer", exp: "shut", work: "step:2", link: a!.link, branch: a!.branch, base: a!.base, path: a!.path, at: Date.now() });
  writeFileSync(join(a!.path, "early.txt"), "from before\n");
  const file = join(QUEST_TREES_DIR, "shut.json"), was = readFileSync(file, "utf8");
  chmodSync(file, 0o000);
  try {
    script = crew(L, (n) => (n === 1 ? { tools: [WRITE_ONE(L)] } : { text: "Artificer wrote its file." }),
      quartermaster([() => ({ tools: [{ name: "submit_plan", input: { plan: PLAN } }] }), () => ({ tools: AGAIN })]));
    assert.equal((await runExpedition("One change", { id: "shut", links })).status, "done");
  } finally { chmodSync(file, 0o644); }
  assert.equal(read(web.dir, "Artificer.txt"), "one\n", "the quest did its work");
  const said = events.filter((e) => e.type === "notice" && e.text.includes("shut.json"));
  assert.equal(said.length, 1);
  assert.match(said[0].text, /couldn't be read .* left as they are/);
  assert.match(systemText(api.seen.find((s) => s.who === "Artificer")!.body), /Changes you made before may not be here[\s\S]*\(outpost\/quest-…\)/);
  assert.equal(readFileSync(file, "utf8"), was, "the record isn't saved over");
  assert.equal(read(a!.path, "early.txt"), "from before\n", "nor the worktree touched");
  nothingHeld();
});

test("the record can't be opened as a killed outpost's worktree is taken up: its work, committed by then, is still what the quest starts from", { skip: asRoot }, async () => {
  const web = newRepo("unreadable-midway", { "app.txt": "v1\n" });
  const a = await cutQuestTree({ id: "bbbbbbbb-r", link: "web", root: web.dir, lockKey: web.dir, who: "Artificer" });
  const left = { id: a!.id, agent: "artificer", exp: "e1", work: "step:2", link: "web", branch: a!.branch, base: a!.base, path: a!.path, at: Date.now() };
  noteTree("midway", left);
  writeFileSync(join(a!.path, "early.txt"), "from before\n");
  questTreesForTests.killed(a!.path);
  const file = join(QUEST_TREES_DIR, "midway.json");
  chmodSync(file, 0o000);
  try {
    const from = await takeUpTree(left, web.dir, "Artificer", "midway");
    assert.equal(web.git("show", `${from?.final}:early.txt`), "from before");
  } finally { chmodSync(file, 0o644); }
});

test("which worktree a quest takes up: the one left for the same work by the run it carries on, or by its own run with the same brief", () => {
  const rec = (id: string, exp: string, work: string, brief: string, more: object = {}) =>
    ({ id, agent: "artificer", exp, work, brief, link: "web", branch: questBranch(id), base: "b", final: "f", path: `/t/${id}`, at: Date.now(), ...more });
  noteTree("t-match", rec("q1", "e1", "step:2", "aaa"));
  noteTree("t-match", rec("q2", "e1", "step:3", "bbb"));
  noteTree("t-match", rec("q3", "e1", "step:2", "aaa", { agent: "scribe" }));
  const of = (work: string, brief: string, run: string, carries: string[], agent = "artificer") =>
    [...treesLeftFor({ thread: "t-match", agent, work: { key: work, brief }, run, carries })].map(([link, t]) => `${link}:${t.id}`);
  assert.deepEqual(of("step:2", "aaa", "e2", ["e1"]), ["web:q1"], "the run it carries on left it, for this step");
  assert.deepEqual(of("step:2", "reworded", "e2", ["e1"]), ["web:q1"], "the step's brief reworded after a break: still that step's (as its transcript is)");
  assert.deepEqual(of("step:3", "bbb", "e2", ["e1"]), ["web:q2"]);
  assert.deepEqual(of("step:2", "aaa", "e2", ["e1"], "scribe"), ["web:q3"], "each crew member's own");
  assert.deepEqual(of("step:2", "aaa", "e2", []), [], "a run that carries nothing on takes nothing up");
  assert.deepEqual(of("step:4", "aaa", "e2", ["e1"]), [], "other work");
  assert.deepEqual(of("step:2", "aaa", "e1", []), ["web:q1"], "sent again in the same run, word for word");
  assert.deepEqual(of("step:2", "reworded", "e1", []), [], "in the same run, a different brief is different work");
  assert.deepEqual(treesLeftFor({ thread: undefined, agent: "artificer", work: { key: "step:2", brief: "aaa" }, run: "e1", carries: [] }).size, 0, "no conversation, nothing kept");
});

test("who gets a worktree: a quest with one to take up does, alone in the folder or not", () => {
  const yes = () => true;
  const alone = wantFolders(["/r"]);
  assert.deepEqual([...alone.decide(yes, yes)], [["/r", "tree"]], "alone, with a worktree to take up");
  alone.leave();
  const inPlace = wantFolders(["/r"]);
  inPlace.decide(yes);
  const back = wantFolders(["/r", "/plain"]);
  assert.deepEqual([...back.decide((k) => k === "/r", yes)], [["/r", "tree"], ["/plain", "place"]], "beside one working in the folder itself; never where a worktree can't be");
  inPlace.leave(); back.leave();
  assert.deepEqual(questTreesForTests.wanting(), []);
});
