// Cleaning up the camp: what's found, that nothing goes without your yes, and what's never touched.
import { gzipSync } from "node:zlib";
import { test, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, renameSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { enterSandbox } from "../../../tests/helpers/sandbox.ts";
import { hangingGit, shortLimits } from "../../../tests/helpers/hanging-git.ts";

enterSandbox("housekeeping");
const hung = hangingGit();
const git = (cwd: string, ...args: string[]) => execFileSync("git", args, { cwd, encoding: "utf8" }).trim();
const repo = join(realpathSync.native(mkdtempSync(join(tmpdir(), "outpost-hk-"))), "webapp");
mkdirSync(repo);
git(repo, "init", "-q", "-b", "main");
git(repo, "config", "user.email", "test@example.com");
git(repo, "config", "user.name", "Test");
writeFileSync(join(repo, "README.md"), "# Web app\n");
git(repo, "add", "-A");
git(repo, "commit", "-qm", "first");

const { addLink } = await import("../projects/links.service.ts");
const repos = await import("../projects/repos.service.ts");
const hk = await import("./housekeeping.service.ts");
const { saveUpload } = await import("../run/attachments.service.ts");
const { recordTurn, allTurns } = await import("../../stores/threads.store.ts");
const { saveToFeed, FEED_PATH } = await import("../../stores/feed.store.ts");
const { writeMemory, fullMemory } = await import("../memory/memory.service.ts");
const { withExpedition } = await import("../run/context.service.ts");
const { setAsker } = await import("../run/ask.service.ts");
const { onEvent } = await import("../run/events.service.ts");
const { quartermasterSpec } = await import("../run/quartermaster.service.ts");
const { rl } = await import("../../tools/tools.tool.ts");
const quests = await import("../projects/questtrees.service.ts");
after(() => rl.close());

const link = addLink(repo, "write");
let asks: { kind: string; title: string; body: string }[] = [];
let answer = "y";
setAsker(async (q) => { asks.push({ kind: q.kind, title: q.title, body: q.body }); return answer; });
const events: any[] = [];
onEvent((e) => events.push(e));
beforeEach(() => { asks = []; answer = "y"; events.length = 0; });

const tool = (input: object) => hk.housekeeping.run!(input).then(String);
const DAY = 86_400_000;
const aged = (path: string, days: number) => { const t = new Date(Date.now() - days * DAY); utimesSync(path, t, t); };

test("a clean camp has nothing to clean, and the Quartermaster carries the tool", async () => {
  assert.deepEqual(await hk.findings(), []);
  assert.match(await tool({ action: "report" }), /^Nothing to clean up/);
  assert.match(await tool({ action: "clean", step: "uploads" }), /Nothing to clean for "uploads"/);
  assert.equal(asks.length, 0, "nothing to approve, so nothing is asked");
  assert.ok(quartermasterSpec().tools.some((t) => "name" in t.def && t.def.name === "housekeeping"));
});

// Everything the camp piles up, set up once for the tests below.
let landed: string, landedBranch: string, dirty: string, unmerged: string, inUse: string, squashed: string, idle: string, questLeft: string, held: string;
test("the report lists every step with something to clean, with what's given up, and changes nothing", async () => {
  // An unused upload from last month.
  const up = saveUpload({ name: "old-shot.png", data: Buffer.alloc(5000, 1).toString("base64"), batch: "2026-01-02-bbbbbb" });
  aged(up.path, 40); aged(join("camp", "uploads", "2026-01-02-bbbbbb"), 40);
  // Worktrees the camp made: one merged, one with unmerged commits, one with uncommitted work, one a run is still in.
  const made = async (task: string) => Object.values(await repos.prepareWorkspaces({ [link.name]: { mode: "new" } }, task, task))[0];
  const a = await made("landed work"), b = await made("unmerged work"), c = await made("dirty work"), d = await made("busy work");
  [landed, unmerged, dirty, inUse] = [a.path, b.path, c.path, d.path];
  landedBranch = a.branch;
  writeFileSync(join(a.path, "a.txt"), "a"); git(a.path, "add", "-A"); git(a.path, "commit", "-qm", "a"); git(repo, "merge", "-q", a.branch);
  writeFileSync(join(b.path, "b.txt"), "b"); git(b.path, "add", "-A"); git(b.path, "commit", "-qm", "b");
  writeFileSync(join(c.path, "c.txt"), "not committed");
  // One whose pull request was squash-merged and its branch deleted: neither an ancestor nor pushed.
  const e = await made("squashed work"); squashed = e.path;
  writeFileSync(join(e.path, "e.txt"), "e"); git(e.path, "add", "-A"); git(e.path, "commit", "-qm", "e1");
  writeFileSync(join(e.path, "e.txt"), "e, finished"); git(e.path, "commit", "-qam", "e2");
  git(repo, "merge", "-q", "--squash", e.branch); git(repo, "commit", "-qm", "squashed e");
  // One with commits of its own that nobody has touched for a month: its branch keeps them.
  const old = { ...process.env, GIT_AUTHOR_DATE: new Date(Date.now() - 30 * DAY).toISOString(), GIT_COMMITTER_DATE: new Date(Date.now() - 30 * DAY).toISOString() };
  const f = await made("idle work"); idle = f.path;
  writeFileSync(join(f.path, "f.txt"), "f"); git(f.path, "add", "-A"); execFileSync("git", ["commit", "-qm", "f"], { cwd: f.path, env: old });
  // The same, but with work never committed: never offered, only mentioned.
  const g = await made("held work"); held = g.path;
  writeFileSync(join(g.path, "g.txt"), "g"); git(g.path, "add", "-A"); execFileSync("git", ["commit", "-qm", "g"], { cwd: g.path, env: old });
  writeFileSync(join(g.path, "g.txt"), "g, half done");
  // A quest's worktree left when the camp stopped mid-quest, and one a quest is working in now.
  questLeft = join(repo + "-outpost-quests", "deadbeef");
  git(repo, "worktree", "add", "-q", "-b", "outpost/quest-deadbeef", questLeft, "HEAD");
  writeFileSync(join(questLeft, "q.txt"), "q"); git(questLeft, "add", "-A"); git(questLeft, "commit", "-qm", "quest work");
  const working = await quests.cutQuestTree({ id: "cafef00d-working", link: link.name, root: repo, lockKey: repo, who: "Artificer" });
  assert.ok(working && quests.questTreeOpen(working.path));
  recordTurn({ thread: "t-busy", expedition: "run-busy", agent: "artificer", direct: true, task: "busy", reply: "", status: "running", workspaces: { [link.name]: d } });
  // A damaged copy, a leftover from a crash (old) and one from a write that's happening now (fresh).
  writeFileSync("camp/settings.json.damaged-2026-01-05T10-00-00-000Z", '{"shell": {"deny": [');
  writeFileSync("camp/jobs.json.tmp-4242-ab12cd", "half"); aged("camp/jobs.json.tmp-4242-ab12cd", 2);
  writeFileSync("camp/settings.json.tmp-4243-ef34ab", "being written now");
  // A conversation record with dead lines: each run's "started" line, superseded by its ending.
  for (let i = 0; i < 25; i++) {
    recordTurn({ thread: `t${i}`, expedition: `r${i}`, agent: "scout", direct: true, task: `ask ${i}`, reply: "", status: "running" });
    recordTurn({ thread: `t${i}`, expedition: `r${i}`, agent: "scout", direct: true, task: `ask ${i}`, reply: `answer ${i}`, status: "done" });
  }
  // What those runs were sent is in the feed's archive, where its older lines go: nothing of it is the upload.
  mkdirSync("camp/archive/feed", { recursive: true });
  writeFileSync("camp/archive/feed/2026-01.jsonl.gz", gzipSync(["run-busy", ...Array.from({ length: 25 }, (_, i) => `r${i}`)].map((id) => JSON.stringify({ type: "expedition_start", id, expeditionId: id, thread: id }) + "\n").join("")));
  // A memory that's nearly full: mentioned, never cleaned here.
  writeMemory("scribe", Array.from({ length: 50 }, (_, i) => `- 2026-02-01 Lesson ${i} ${"x".repeat(80)}`).join("\n"));

  const before = { threads: readFileSync("camp/threads.jsonl", "utf8"), memory: fullMemory("scribe") };
  const found = await hk.findings();
  assert.deepEqual(found.map((f) => f.step), ["uploads", "worktrees", "damaged", "leftovers", "threads"]);
  const by = Object.fromEntries(found.map((f) => [f.step, f]));
  assert.equal(by.uploads.count, 1); assert.equal(by.uploads.bytes, 5000);
  assert.equal(by.worktrees.count, 4, "landed, squash-merged, idle and a quest's left behind; not unmerged, uncommitted, in use or a quest still working");
  const said = (path: string) => by.worktrees.items.find((i) => i.endsWith(` at ${realpathSync.native(path)}`)) ?? "";
  assert.match(said(landed), /already in main/);
  assert.match(said(squashed), /already in main/, "a squash-merged branch has landed too");
  assert.match(said(idle), /unused since \d{4}-\d{2}-\d{2}/);
  assert.match(said(questLeft), /left by an? \w+ that has ended/);
  assert.ok(!by.worktrees.items.some((i) => i.includes(working!.path)), "a quest still working keeps its worktree");
  // The quest finishes: its worktree comes down by itself and is never housekeeping's.
  assert.equal((await quests.closeQuestTree(working!, "Artificer")).state, "unchanged");
  assert.ok(!quests.questTreeOpen(working!.path) && !existsSync(working!.path));
  assert.equal(by.damaged.count, 1);
  assert.equal(by.leftovers.count, 1, "a temp file from a write happening now is left alone");
  assert.equal(by.threads.count, 25);

  const report = await tool({ action: "report" });
  assert.match(report, /^5 things could be cleaned up \(nothing has been changed\)/);
  assert.match(report, /uploads: delete 1 uploaded file nothing uses any more \(frees about 5 KB\)/);
  assert.match(report, /What's given up: Deleted for good/);
  assert.match(report, /Worth knowing[\s\S]*1 worktree the \w+ made has uncommitted work and nothing has happened there for 14\+ days/);
  assert.ok(report.includes(realpathSync.native(held)));
  assert.match(report, /Worth knowing[\s\S]*Memory nearly full: Scribe/);
  // Looking changed nothing.
  assert.equal(asks.length, 0);
  assert.ok(existsSync(up.path) && existsSync(landed) && existsSync("camp/jobs.json.tmp-4242-ab12cd"));
  assert.equal(readFileSync("camp/threads.jsonl", "utf8"), before.threads);
});

test("each step waits for your yes, shows exactly what goes, and a no leaves everything as it was", async () => {
  answer = "n";
  assert.match(await tool({ action: "clean", step: "uploads" }), /The user declined to delete 1 uploaded file/);
  assert.ok(existsSync("camp/uploads/2026-01-02-bbbbbb/old-shot.png"));
  assert.deepEqual(asks.map((a) => a.kind), ["tool"]);
  assert.match(asks[0].title, /^🧹 Clean up: delete 1 uploaded file nothing uses any more\?$/);
  assert.match(asks[0].body, /2026-01-02-bbbbbb \(1 file, 5 KB/);
  assert.ok(!/uploads\/2026-01-02-bbbbbb/.test(asks[0].body), "named without its path: a card is kept in the feed, where a path would read as a use of it");
  assert.match(asks[0].body, /Deleted for good/);
  answer = ""; // an empty answer isn't a yes either
  assert.match(await tool({ action: "clean", step: "damaged" }), /declined/);
  assert.ok(existsSync("camp/settings.json.damaged-2026-01-05T10-00-00-000Z"));

  // A scheduled job has nobody to approve: it can look, not clean.
  asks = [];
  await withExpedition({ id: "job-run", unattended: true }, async () => {
    assert.match(await tool({ action: "clean", step: "uploads" }), /Not done: this run was started by a scheduled job or a trigger/);
    assert.match(await tool({ action: "report" }), /5 things could be cleaned up/);
  });
  assert.equal(asks.length, 0);
  assert.match(await tool({ action: "clean", step: "everything" }), /Give the step to clean: one of uploads, worktrees/);
  assert.match(await tool({ action: "purge" }), /Unknown action/);
});

test("with your yes each step does its one thing: what's in use, unmerged, uncommitted or being written stays", async () => {
  answer = "y";
  assert.equal(await tool({ action: "clean", step: "uploads" }), "Deleted 1 uploaded file (5 KB).");
  assert.ok(!existsSync("camp/uploads/2026-01-02-bbbbbb"));

  const removed = await tool({ action: "clean", step: "worktrees" });
  assert.match(removed, /^Removed 4 worktrees \(\d+(\.\d)? [KM]B\): .*\. Their branches are still there\.$/);
  assert.ok(removed.includes(`${landedBranch} (links/webapp)`) && removed.includes("outpost/quest-deadbeef (links/webapp)"));
  assert.ok(![landed, squashed, idle, questLeft].some(existsSync), "the unused ones are gone");
  assert.ok(!existsSync(repo + "-outpost-quests"), "and the quests' folder, left empty, with them");
  assert.ok(existsSync(unmerged) && existsSync(dirty) && existsSync(inUse) && existsSync(held), "work that hasn't landed, isn't committed, or is still going is left alone");
  assert.ok(git(repo, "branch", "--list", landedBranch).includes(landedBranch), "the branch stays");
  assert.ok(git(repo, "branch", "--list", "outpost/quest-deadbeef").includes("quest-deadbeef"), "a quest's branch stays too");
  assert.ok(!git(repo, "worktree", "list", "--porcelain").includes("prunable"), "git forgets the folders that went");
  assert.ok(existsSync(repo) && existsSync(join(repo, "a.txt")), "the linked folder itself is never touched");

  assert.equal(await tool({ action: "clean", step: "damaged" }), "Deleted 1 file (20 B).");
  assert.equal(await tool({ action: "clean", step: "leftovers" }), "Deleted 1 file (4 B).");
  assert.ok(existsSync("camp/settings.json.tmp-4243-ef34ab"), "the fresh temp file was left");

  const turns = allTurns().map((t) => `${t.expedition}:${t.status}:${t.reply}`);
  assert.equal(await tool({ action: "clean", step: "threads" }), "Dropped 25 lines from the conversation record.");
  assert.deepEqual(allTurns().map((t) => `${t.expedition}:${t.status}:${t.reply}`), turns, "every conversation reads exactly as it did");
  assert.ok(allTurns().some((t) => t.expedition === "run-busy" && t.status === "running"), "a run still going keeps its line");

  assert.equal(asks.length, 5, "one approval per step");
  assert.equal(events.filter((e) => e.type === "notice" && e.who === "Housekeeping").length, 5, "and the feed says what was done");
  // Nothing left, and what it never touches is as it was.
  assert.deepEqual(await hk.findings(), []);
  assert.ok(fullMemory("scribe").length > 4000);
});

test("a worktree with files git ignores isn't offered: the report names them, and it goes once they're gone", async () => {
  const w = Object.values(await repos.prepareWorkspaces({ [link.name]: { mode: "new" } }, "ignored files", "feed0001"))[0];
  writeFileSync(join(w.path, ".gitignore"), ".env.local\ndist/\n");
  git(w.path, "add", "-A"); git(w.path, "commit", "-qm", "ignore"); git(repo, "merge", "-q", w.branch);
  mkdirSync(join(w.path, "dist")); writeFileSync(join(w.path, "dist/app.js"), "built");
  writeFileSync(join(w.path, ".env.local"), "K=1\n");
  const others = (await hk.findings("worktrees"))[0]?.items.length ?? 0;
  const path = realpathSync.native(w.path);
  assert.ok(!(await hk.findings("worktrees")).some((f) => f.items.some((i) => i.includes(path))));
  const said = (await hk.notes()).find((n) => n.includes(path)) ?? "";
  assert.match(said, /files git doesn't keep, which would be deleted with it, so it's left alone: .*\.env\.local/);
  assert.ok(!said.includes("dist"));
  await hk.clean("worktrees");
  assert.ok(existsSync(join(w.path, ".env.local")));
  rmSync(join(w.path, ".env.local"));
  assert.equal((await hk.findings("worktrees"))[0].items.length, others + 1, "with only a build in it, it's offered");
  await hk.clean("worktrees");
  assert.ok(!existsSync(w.path));
});

test("a pushed worktree isn't offered while its pull request is open, until it's idle", async () => {
  const remote = join(repo + "-remote.git");
  execFileSync("git", ["init", "-q", "--bare", remote]);
  git(repo, "remote", "add", "review", remote);
  const w = Object.values(await repos.prepareWorkspaces({ [link.name]: { mode: "new" } }, "in review", "feed0002"))[0];
  writeFileSync(join(w.path, "r.txt"), "r"); git(w.path, "add", "-A"); git(w.path, "commit", "-qm", "r");
  git(w.path, "push", "-q", "-u", "review", w.branch);
  const path = realpathSync.native(w.path);
  const why = async (now?: number) => (await hk.findings("worktrees", now)).flatMap((f) => f.items).find((i) => i.includes(path)) ?? "";
  const pr = (state: string) => writeFileSync("camp/prwatch.json", JSON.stringify({ prs: { [w.path]: { conversation: "t-review", link: link.name, path: w.path, branch: w.branch, number: 3, url: "https://github.com/o/r/pull/3",
    title: "In review", state, failing: 0, pending: 0, comments: 0, review: null, conflicts: false, checked: new Date().toISOString() } } }));
  pr("OPEN");
  assert.equal(await why(), "");
  assert.match(await why(Date.now() + 15 * DAY), /pushed to review\//, "nobody has come back to it");
  // One the worktree has moved on from holds it too: it's on a line of its own, whose path is no folder.
  const { prs } = JSON.parse(readFileSync("camp/prwatch.json", "utf8")), its = prs[w.path];
  writeFileSync("camp/prwatch.json", JSON.stringify({ prs: { [`${w.path}#3`]: { ...its, path: `${w.path}#3`, from: w.path }, [w.path]: { ...its, number: 4, url: "https://github.com/o/r/pull/4", state: "MERGED" } } }));
  assert.equal(await why(), "");
  pr("CLOSED");
  assert.match(await why(), /pushed to review\//);
  rmSync("camp/prwatch.json");
  assert.match(await why(), /pushed to review\//);
  await repos.removeWorkspace(w);
});

test("a large feed is offered for trimming, with where the cut falls; a small one never is", async () => {
  assert.equal((await hk.findings("feed")).length, 0);
  for (let i = 1; i <= 60; i++) saveToFeed({ type: "notice", who: "Camp", emoji: "🏕️", depth: 0, text: "x".repeat(200_000), seq: i, time: `2026-0${i <= 30 ? 1 : 2}-10T00:00:00Z` } as any);
  const [f] = await hk.findings("feed");
  assert.match(f.title, /trim the feed file to its newer half \(it's 1\d\.\d MB\)/);
  assert.match(f.lost, /Conversations from before 2026-02-10 keep their question and final answer/);
  answer = "n";
  await tool({ action: "clean", step: "feed" });
  assert.equal(readFileSync(FEED_PATH, "utf8").split("\n").filter(Boolean).length, 60);
  answer = "y";
  // The archive can't be written (a file is where its folder goes): nothing is cut, and it says so
  // instead of "small enough". Asked again once it can be, it's trimmed then, not ten minutes on.
  const { ARCHIVE_DIR } = await import("../../stores/archive.store.ts");
  const aside = `${ARCHIVE_DIR}.aside`;
  if (existsSync(ARCHIVE_DIR)) renameSync(ARCHIVE_DIR, aside);
  writeFileSync(ARCHIVE_DIR, "not a folder\n");
  const realError = console.error;
  console.error = () => { /* the trim's own word about it */ };
  try {
    assert.match(await tool({ action: "clean", step: "feed" }), /^The feed file wasn't trimmed: its older lines couldn't be put in the archive/);
  } finally {
    console.error = realError;
    rmSync(ARCHIVE_DIR, { force: true });
    if (existsSync(aside)) renameSync(aside, ARCHIVE_DIR);
  }
  assert.equal(readFileSync(FEED_PATH, "utf8").split("\n").filter(Boolean).length, 60, "all sixty lines are still there");
  assert.match(await tool({ action: "clean", step: "feed" }), /^Trimmed the feed file from 1\d\.\d MB to \d\.\d MB\.$/);
  assert.deepEqual(readFileSync(FEED_PATH, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l).seq), Array.from({ length: 30 }, (_, i) => i + 31));
});

test("a worktree git gives no answer about isn't offered, nor is one a run is working in", async () => {
  const w = Object.values(await repos.prepareWorkspaces({ [link.name]: { mode: "new" } }, "hung work", "hung work"))[0], path = realpathSync.native(w.path);
  const offered = async () => (await hk.findings("worktrees")).some((f) => f.items.some((i) => i.includes(path)));
  assert.equal(await offered(), true);
  await withExpedition({ id: "exp-hk", workspaces: { [link.name]: w } }, async () => assert.equal(await offered(), false, "a run is in it"));
  const restore = shortLimits(1500);
  try {
    for (const at of ["status", "worktree list"]) {
      hung.at(at);
      assert.equal(await offered().catch(() => false), false, at);
      await hk.clean("worktrees").catch(() => "");
      assert.ok(existsSync(join(path, "README.md")), at);
    }
  } finally { hung.off(); restore(); }
  assert.equal(await offered(), true, "and offered again once git answers");
});

// Run traces were only ever gzipped: every month's stayed for good, and nothing offered to let any go.
test("run traces from more than three months back are offered a month at a time with their size, and go only with your yes", async () => {
  const month = (back: number) => { const d = new Date(); return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() - back, 1)).toISOString().slice(0, 7); };
  const put = (m: string, name: string, bytes: number, days = 2) => { mkdirSync(join("camp/traces", m), { recursive: true }); writeFileSync(join("camp/traces", m, name), Buffer.alloc(bytes)); aged(join("camp/traces", m, name), days); };
  put(month(0), "now.jsonl", 100); put(month(3), "kept.jsonl.gz", 100);
  put(month(4), "a.jsonl.gz", 2048); put(month(4), "b.jsonl.gz", 1024); put("2025-01", "c.jsonl.gz", 4096, 700);
  const all = [month(0), month(3), month(4), "2025-01"].map((m) => join("camp/traces", m));

  const [found] = await hk.findings("traces");
  assert.equal(found?.title, "delete the run traces of 2 months from more than 3 months back");
  assert.deepEqual([found.count, found.bytes], [3, 7168]);
  assert.deepEqual(found.items, ["camp/traces/2025-01: 1 file, 4 KB", `camp/traces/${month(4)}: 2 files, 3 KB`], "by month, oldest first: never this month or the three before it");
  // A month counts as old only once it's wholly more than three months back.
  assert.deepEqual((await hk.findings("traces", Date.UTC(2025, 4, 15))).flatMap((f) => f.items), ["camp/traces/2025-01: 1 file, 4 KB"]);
  assert.deepEqual(await hk.findings("traces", Date.UTC(2025, 3, 30)), []);
  assert.match(await tool({ action: "report" }), /traces: delete the run traces of 2 months .*\(frees about 7 KB\)/);

  // Nothing goes without a yes, and nothing by itself.
  answer = "n";
  assert.match(await tool({ action: "clean", step: "traces" }), /The user declined to delete the run traces of 2 months/);
  assert.match(asks[0].body, /camp\/traces\/2025-01: 1 file, 4 KB\n.*: 2 files, 3 KB\n\nDeleted for good/);
  assert.match(asks[0].body, /Frees about 7 KB\./);
  await withExpedition({ id: "job-run", unattended: true }, async () => assert.match(await tool({ action: "clean", step: "traces" }), /Not done: this run was started by a scheduled job/));
  assert.ok(all.every(existsSync));

  // Something that can't be measured, anywhere in the traces: nothing is offered and nothing is deleted, and the report says why.
  mkdirSync(join("camp/traces", month(0), "odd"));
  answer = "y"; asks = [];
  assert.deepEqual(await hk.findings("traces"), []);
  assert.match(await tool({ action: "clean", step: "traces" }), /Nothing to clean for "traces"/);
  assert.match(await hk.clean("traces"), /^No run traces were deleted: .*odd isn't a file/);
  assert.ok((await hk.notes()).some((n) => /Run traces from months ago aren't offered.*odd isn't a file/.test(n)));
  assert.ok(all.every(existsSync) && asks.length === 0);
  rmSync(join("camp/traces", month(0), "odd"), { recursive: true });
  // A month something was written in within the day is left for another time.
  put(month(4), "late.jsonl", 10, 0);
  assert.deepEqual((await hk.findings("traces")).flatMap((f) => f.items), ["camp/traces/2025-01: 1 file, 4 KB"]);
  rmSync(join("camp/traces", month(4), "late.jsonl"));

  assert.equal(await tool({ action: "clean", step: "traces" }), `Deleted the run traces of 2 months (2025-01, ${month(4)}): 3 files, 7 KB.`);
  assert.deepEqual(all.map(existsSync), [true, true, false, false], "this month and the three before it stay");
  assert.equal(asks.length, 1);
  assert.deepEqual(await hk.findings("traces"), []);
});
