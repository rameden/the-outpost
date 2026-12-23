// How a plan step can end, and what each end is handed on as: to the step after it, on the plan's
// board, in the run's last word, and to a run that picks the plan up. The other audit's findings 16
// (a step whose checks failed was handed on as finished) and 18 (a step kept on its own branch was
// taken as merged after a restart). Against a fake API, in a real linked repository, through the
// real loop. Ordered by what happens, never by the clock.
import { test, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { enterSandbox } from "../helpers/sandbox.ts";
import { startFakeApi, isFirstTurn, lastToolResults, whoAsks, type Reply } from "../helpers/fake-api.ts";

enterSandbox("step-hand-on");
process.env.OUTPOST_STEP_SETTLE_MS = "40";
let script: (body: any) => Reply | Promise<Reply> = () => ({ text: "ok" });
const api = await startFakeApi((body) => script(body));
process.env.ANTHROPIC_BASE_URL = api.url;

const scratch = realpathSync.native(mkdtempSync(join(tmpdir(), "outpost-hand-on-")));
const repo = join(scratch, "web");
mkdirSync(repo);
const git = (...args: string[]) => execFileSync("git", args, { cwd: repo, encoding: "utf8" }).trim();
git("init", "-q", "-b", "main");
git("config", "user.email", "test@example.com");
git("config", "user.name", "Test");
writeFileSync(join(repo, "app.txt"), "v1\n");
git("add", "-A");
git("commit", "-qm", "first");
const FIRST = git("rev-parse", "HEAD");

const { runExpedition } = await import("../../src/services/run/quartermaster.service.ts");
const { addLink, setLinkVerify } = await import("../../src/services/projects/links.service.ts");
const { setFixAttempts } = await import("../../src/services/outposts/settings.service.ts");
const { setAsker } = await import("../../src/services/run/ask.service.ts");
const { onEvent } = await import("../../src/services/run/events.service.ts");
const { setRetryWaitsForTests } = await import("../../src/services/run/retry.service.ts");
const { RUNS_DIR, runsSettled } = await import("../../src/stores/runstore.store.ts");
const { youStopped } = await import("../../src/services/run/kept.service.ts");
const { rl } = await import("../../src/tools/tools.tool.ts");
after(async () => { setRetryWaitsForTests(null); rl.close(); await api.close(); });

const link = addLink(repo, "write");
const L = `links/${link.name}`;
// The folder's one check: it fails while a file whose name starts with "broken" is there. (Each case
// writes one of its own: a path one run wrote and another's clean-up removed isn't written over unread.)
const CHECK = 'test -z "$(ls | grep ^broken)"';
const CK = CHECK.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"); // as it stands in a pattern
setLinkVerify(link.name, [CHECK]);
setFixAttempts(1); // a failing check sends its author back once
setRetryWaitsForTests([]);
setAsker(async () => ""); // every plan is approved as it stands
const events: any[] = [];
onEvent((e) => events.push(e));
beforeEach(() => {
  events.length = 0; api.seen.length = 0;
  // The folder as it began: what one case left doesn't decide the next.
  git("checkout", "-q", "main"); git("reset", "-q", "--hard", FIRST); git("clean", "-qfd");
  for (const b of git("for-each-ref", "--format=%(refname:short)", "refs/heads/outpost/").split("\n").filter(Boolean)) git("branch", "-D", b);
});

const firstAsk = (b: any): string => { const c = b.messages[0].content; return typeof c === "string" ? c : c.map((x: any) => x.text ?? "").join("\n"); };
const went = (who: string, brief?: RegExp) => api.seen.filter((s) => s.who === who && isFirstTurn(s.body) && (!brief || brief.test(firstAsk(s.body)))).length;
const briefOf = (who: string, brief: RegExp) => firstAsk(api.seen.find((s) => s.who === who && isFirstTurn(s.body) && brief.test(firstAsk(s.body)))!.body);
const sentBack = () => events.filter((e) => e.type === "notice" && /A check failed: sending .* back to fix it/.test(e.text)).length;
const boardOn = (thread: string) => { const p = `${RUNS_DIR}/${thread}_plan-board.json`; return existsSync(p) ? JSON.parse(readFileSync(p, "utf8")) : null; };
const PLAN = "1. Artificer changes the app\n2. (after 1) Scribe writes it up\n3. Scout reads the docs";
const dispatch = (adventurer: string, brief: string, step: number, more: object = {}) => ({ name: "dispatch", input: { adventurer, brief, step, ...more } });
// The Quartermaster: submits the plan, then one scripted turn after another; what each turn's tools returned is kept.
function quartermaster(turns: ((res: string) => Reply)[], plan = PLAN) {
  const answers: string[] = [];
  let i = -1;
  return { answers, reply: (b: any): Reply => {
    const res = lastToolResults(b);
    if (i < 0) { if (/approved the plan|This plan already stands/.test(res)) i = 0; else return { tools: [{ name: "submit_plan", input: { plan } }] }; }
    else answers.push(res);
    const next = turns[i++];
    return next ? next(res) : { text: "All of the plan is done." };
  } };
}
// A crew member who writes one file, then reports.
const writes = (b: any, path: string, content: string, report: string): Reply =>
  isFirstTurn(b) ? { tools: [{ name: "write_file", input: { path: `${L}/${path}`, content } }] } : { text: report };
const others = (b: any): Reply | null => (whoAsks(b) === "Scribe" ? { text: "Scribe: written up." } : whoAsks(b) === "Scout" ? { text: "Scout: read them." } : null);

// ---------- 1. Back done, its checks passing, its work in the folder ----------
test("done, checks passed: the step after it starts by itself and is told where the work is and that the check passed; nothing is added to the summary", async () => {
  const qm = quartermaster([() => ({ tools: [dispatch("artificer", "change the app", 1), dispatch("scribe", "write it up", 2)] })]);
  script = (b) => others(b) ?? (whoAsks(b) === "Artificer" ? writes(b, "feature.txt", "new\n", "Artificer: changed it.") : qm.reply(b));
  const r = await runExpedition("Change the app", { review: false });
  assert.equal(r.status, "done");
  const brief = briefOf("Scribe", /write it up/);
  assert.match(brief, new RegExp(`### Step 1 \\(Artificer\\)\\n\\(Where its work is: what it changed in ${L} is in the folder\\. Its checks: ✓ ${CK} in ${L}\\.\\)\\nArtificer: changed it\\.`));
  assert.doesNotMatch(r.text, /Not finished/);
  assert.equal(events.find((e) => e.type === "return" && e.who === "Artificer").unfinished, undefined);
});

// ---------- 2. A check fails, its author is sent back, and fixes it ----------
test("checks failed, sent back, fixed: the step is finished, and is handed on as that", async () => {
  const qm = quartermaster([() => ({ tools: [dispatch("artificer", "change the app", 1), dispatch("scribe", "write it up", 2)] })]);
  script = (b) => {
    if (whoAsks(b) !== "Artificer") return others(b) ?? qm.reply(b);
    // Sent back with the failing check: it takes the stray file out (here, by the test's own hand) and says so.
    if (/at least one failed/.test(JSON.stringify(b.messages.at(-1)))) { rmSync(join(repo, "broken-1.txt")); return { text: "Artificer: removed the stray file." }; }
    return writes(b, "broken-1.txt", "oops\n", "Artificer: changed it.");
  };
  const r = await runExpedition("Change the app", { review: false });
  assert.equal(r.status, "done");
  assert.equal(sentBack(), 1);
  assert.equal(went("Scribe", /write it up/), 1);
  assert.match(briefOf("Scribe", /write it up/), /Its checks: ✓ test -z "\$\(ls \| grep \^broken\)"/);
  assert.doesNotMatch(r.text, /Not finished/);
});

// ---------- 3. The check still fails after the fixes allowed, with the work in the folder (finding 16) ----------
test("checks still failing after the fixes allowed, work in the folder: not finished on the board, the step after it doesn't start by itself, and the summary says so", async () => {
  const qm = quartermaster([
    () => ({ tools: [dispatch("artificer", "change the app", 1), dispatch("scribe", "write it up", 2), dispatch("scout", "read the docs", 3)] }),
    () => ({ text: "Everything went well: the app is changed and written up." }),
  ]);
  script = (b) => others(b) ?? (whoAsks(b) === "Artificer" ? writes(b, "broken-2.txt", "oops\n", "Artificer: changed it, the check is someone else's problem.") : qm.reply(b));
  const r = await runExpedition("Change the app", { id: "fail-1", review: false });
  assert.equal(r.status, "done");
  assert.equal(sentBack(), 1, "sent back once, as the setting allows");
  assert.equal(went("Scribe"), 0, "the step that comes after it never started on the broken work");
  assert.equal(went("Scout"), 1, "a step the plan doesn't put after it went as always");
  const [turn] = qm.answers;
  assert.match(turn, /Artificer's report:[\s\S]*✗ test -z "\$\(ls \| grep \^broken\)"/);
  assert.match(turn, new RegExp(`\\(Added by the camp: step 1 is NOT finished: its checks still fail \\(✗ ${CK} in ${L}\\); what it changed in ${L} is in the folder\\.`));
  assert.match(turn, /Not sent: step 2 of the plan starts after step 1 \(came back without finishing: its checks still fail/);
  assert.match(turn, /dispatch step 2 again by itself: it is sent then, and its brief is told which checks fail/);
  // The page's list: the quest came back "done", and the step is not finished.
  assert.match(events.find((e) => e.type === "return" && e.who === "Artificer").unfinished, /^its checks still fail/);
  // The run's last word, whatever the Quartermaster wrote.
  assert.match(r.text, /^Everything went well[\s\S]*\n\n## Not finished\nThe camp adds this, whatever is said above: not every step of the plan is finished\.\n- Step 1 \(Artificer\) is not finished: its checks still fail \(✗ test -z "\$\(ls \| grep \^broken\)" in/);
  assert.match(r.text, /- Step 2 wasn't started: it comes after step 1\./);
});

test("the Quartermaster, told why, sends the step after it anyway: it goes, and its brief says which check fails and carries the report", async () => {
  const qm = quartermaster([
    () => ({ tools: [dispatch("artificer", "change the app", 1), dispatch("scribe", "write it up", 2)] }),
    () => ({ tools: [dispatch("scribe", "write it up", 2)] }),
  ]);
  script = (b) => others(b) ?? (whoAsks(b) === "Artificer" ? writes(b, "broken-3.txt", "oops\n", "Artificer: changed it.") : qm.reply(b));
  const r = await runExpedition("Change the app", { review: false });
  assert.equal(went("Scribe"), 1);
  const brief = briefOf("Scribe", /write it up/);
  assert.match(brief, /\(Added by the camp: not everything the plan did before this is finished\.\)\n- Step 1 \(Artificer\) is NOT finished: its checks still fail \(✗ test -z "\$\(ls \| grep \^broken\)" in/);
  assert.match(brief, /What it reported:\n  Artificer: changed it\./);
  assert.doesNotMatch(brief, /Where its work is: what it changed/, "not handed on as a finished step's report");
  assert.match(r.text, /## Not finished\n[\s\S]*- Step 1 \(Artificer\) is not finished/, "sending step 2 anyway doesn't finish step 1");
  assert.doesNotMatch(r.text, /Step 2 wasn't started/);
  // The Quartermaster is told, with the report, that it went on unfinished work; so is the feed.
  assert.match(qm.answers[1], /Scribe's report:[\s\S]*\(Added by the camp: step 2 went ahead of step 1, which is NOT finished \(its checks still fail [^\n]*\)\. It was sent because you asked for it a second time, and its brief said so\. Say in your summary that it was done on unfinished work\.\)/);
  assert.ok(events.some((e) => e.type === "notice" && /^Asked for a second time, step 2 went ahead of step 1, which is NOT finished/.test(e.text)));
});

// ---------- 3b. The unfinished step is sent again (the review of #907) ----------
test("sent again, its crew member changes nothing and reports done: the step is still not finished, the step sent beside it doesn't start, and the summary still says so", async () => {
  const qm = quartermaster([
    () => ({ tools: [dispatch("artificer", "change the app", 1), dispatch("scribe", "write it up", 2)] }),
    () => ({ tools: [dispatch("artificer", "look at the failing check", 1, { follows: 1 }), dispatch("scribe", "write it up", 2)] }),
    () => ({ text: "All of the plan is done." }),
  ]);
  script = (b) => {
    if (whoAsks(b) !== "Artificer") return others(b) ?? qm.reply(b);
    // Sent again, it writes nothing (so the camp runs no checks) and reports.
    if (/look at the failing check/.test(JSON.stringify(b.messages))) return { text: "Artificer: I looked. That check is not something I can fix from here." };
    return writes(b, "broken-3b.txt", "oops\n", "Artificer: changed it.");
  };
  const r = await runExpedition("Change the app", { review: false });
  assert.equal(r.status, "done");
  assert.ok(existsSync(join(repo, "broken-3b.txt")), "the broken work is still in the folder");
  const back = events.filter((e) => e.type === "return" && e.who === "Artificer");
  assert.deepEqual(back.map((e) => [e.status, /^its checks still fail/.test(e.unfinished ?? "")]), [["done", true], ["done", true]], "the page's list has it as not finished both times it came back");
  assert.equal(went("Scribe"), 0, "the step after it never started as if step 1 had finished");
  assert.match(qm.answers[1], new RegExp(`Artificer's report:\\nArtificer: I looked[\\s\\S]*\\(Added by the camp: step 1 is NOT finished: its checks still fail \\(✗ ${CK} in ${L}\\); what it changed in ${L} is in the folder\\.[^\\n]* It has come back unfinished 2 times now; after 3 it isn't sent again\\.\\)`));
  assert.match(qm.answers[1], /Not sent: step 2 of the plan starts after step 1 \(came back without finishing: its checks still fail/);
  assert.match(r.text, /^All of the plan is done\.\n\n## Not finished\n[^\n]*\n- Step 1 \(Artificer\) is not finished: its checks still fail[^\n]*\n- Step 2 wasn't started: it comes after step 1\./);
});

test("refused once, then sent beside the fix, and the fix still fails: the step after it is refused again; a step that keeps failing stops being sent, and the user is told", async () => {
  const qm = quartermaster([
    () => ({ tools: [dispatch("artificer", "change the app", 1), dispatch("scribe", "write it up", 2)] }),
    () => ({ tools: [dispatch("artificer", "second try: fix the check", 1, { follows: 1 }), dispatch("scribe", "write it up", 2)] }),
    () => ({ tools: [dispatch("artificer", "third try: fix the check", 1, { follows: 1 })] }),
    () => ({ tools: [dispatch("artificer", "fourth try: fix the check", 1, { follows: 1 })] }),
    () => ({ text: "Step 1 could not be finished." }),
  ]);
  const tried = new Set<string>();
  script = (b) => {
    if (whoAsks(b) !== "Artificer") return others(b) ?? qm.reply(b);
    const all = JSON.stringify(b.messages);
    const brief = ["fourth try", "third try", "second try"].find((t) => all.includes(t)) ?? "first try";
    // Each time it is sent it writes one more file, the check still fails, and it says so (sent back by the check too).
    if (!tried.has(brief)) { tried.add(brief); return { tools: [{ name: "write_file", input: { path: `${L}/${brief === "first try" ? "broken-3c.txt" : `${brief.replace(" ", "-")}.txt`}`, content: "x\n" } }] }; }
    return { text: `Artificer: ${brief}, it still fails.` };
  };
  const r = await runExpedition("Change the app", { review: false });
  assert.equal(r.status, "done");
  assert.deepEqual([...tried].sort(), ["first try", "second try", "third try"], "it went three times, and not a fourth");
  assert.equal(went("Scribe"), 0, "the pass it was offered was for step 1 as it stood: it didn't start by itself when the fix came back still failing");
  assert.match(qm.answers[1], /Not sent: step 2 of the plan starts after step 1 \(came back without finishing: its checks still fail[\s\S]*Sent in the same turn as step 1, it waits instead, and is refused again if that comes back unfinished/);
  assert.match(qm.answers[2], /It has come back unfinished 3 times now, and isn't sent again here: tell the user plainly that it is not finished, what still fails and what you would try next\.\)/);
  assert.match(qm.answers[3], /^Not sent: step 1 of the plan has come back unfinished 3 times in this \w+ \(its checks still fail [^\n]*\), and it isn't sent again here\. Stop sending it\. Tell the user plainly that step 1 is not finished/);
  assert.ok(events.some((e) => e.type === "notice" && /^Step 1 has come back unfinished 3 times: it isn't sent again without you\. You can send it again from its row\.$/.test(e.text)), "said in the feed, with what the user can do");
  assert.match(r.text, /^Step 1 could not be finished\.\n\n## Not finished\n[\s\S]*- Step 1 \(Artificer\) is not finished/);
});

test("the step is sent again and its check passes: it is finished, the step after it goes, and the summary has nothing to add", async () => {
  const qm = quartermaster([
    () => ({ tools: [dispatch("artificer", "change the app", 1), dispatch("scribe", "write it up", 2)] }),
    () => ({ tools: [dispatch("artificer", "remove broken.txt", 1, { follows: 1 }), dispatch("scribe", "write it up", 2)] }),
  ]);
  let fixing = false;
  script = (b) => {
    if (whoAsks(b) !== "Artificer") return others(b) ?? qm.reply(b);
    if (/remove broken\.txt/.test(JSON.stringify(b.messages))) {
      if (!fixing) { fixing = true; rmSync(join(repo, "broken-4.txt")); return { tools: [{ name: "write_file", input: { path: `${L}/fixed.txt`, content: "ok\n" } }] }; }
      return { text: "Artificer: removed it." };
    }
    return writes(b, "broken-4.txt", "oops\n", "Artificer: changed it.");
  };
  const r = await runExpedition("Change the app", { review: false });
  assert.equal(went("Scribe"), 1, "it waited for the fix, and started by itself when that was back finished");
  assert.match(briefOf("Scribe", /write it up/), /### Step 1 \(Artificer\)\n\(Where its work is: what it changed in .* is in the folder\. Its checks: ✓ test -z "\$\(ls \| grep \^broken\)"/);
  assert.doesNotMatch(r.text, /Not finished/);
});

test("someone else's later work in the folder makes the failing check pass: the step is finished, the page's list is told, and the summary has nothing to add", async () => {
  const qm = quartermaster([
    () => ({ tools: [dispatch("artificer", "change the app", 1)] }),
    () => ({ tools: [dispatch("scribe", "tidy the folder", 3)] }),
  ], "1. Artificer changes the app\n2. (after 1) Scout reads it\n3. Scribe tidies the folder");
  script = (b) => {
    if (whoAsks(b) === "Scribe") { if (isFirstTurn(b)) { rmSync(join(repo, "broken-3d.txt")); return { tools: [{ name: "write_file", input: { path: `${L}/tidy.txt`, content: "tidy\n" } }] }; } return { text: "Scribe: tidied." }; }
    return whoAsks(b) === "Artificer" ? writes(b, "broken-3d.txt", "oops\n", "Artificer: changed it.") : qm.reply(b);
  };
  const r = await runExpedition("Change the app", { review: false });
  assert.match(events.find((e) => e.type === "return" && e.who === "Artificer").unfinished, /^its checks still fail/);
  assert.deepEqual(events.filter((e) => e.type === "step_finished").map((e) => e.steps), [[1]], "the page is told the step it showed as not finished is finished");
  assert.ok(events.some((e) => e.type === "notice" && /^Step 1 is finished now: the checks that failed after it pass, after Scribe's work in the same folder\.$/.test(e.text)));
  assert.doesNotMatch(r.text, /Not finished/);
});

// ---------- 4. Out of turns, and a crew member that fails ----------
test("a step whose crew member didn't finish holds the step after it, and what it had changed is said to be in the folder", async () => {
  const qm = quartermaster([() => ({ tools: [dispatch("artificer", "change the app", 1), dispatch("scribe", "write it up", 2)] })]);
  script = (b) => {
    if (whoAsks(b) !== "Artificer") return others(b) ?? qm.reply(b);
    // It writes one file, then its next reply is cut off by the model's limit.
    return isFirstTurn(b) ? { tools: [{ name: "write_file", input: { path: `${L}/half.txt`, content: "half\n" } }] } : { text: "Artificer: I had just started on", stop: "max_tokens" };
  };
  const r = await runExpedition("Change the app", { id: "cut-1", review: false });
  const status = events.find((e) => e.type === "return" && e.who === "Artificer").status;
  assert.notEqual(status, "done");
  assert.equal(went("Scribe"), 0);
  assert.match(qm.answers[0], new RegExp(`Not sent: step 2 of the plan starts after step 1 \\(came back without finishing: ${status.replace(/_/g, " ")} \\(what it changed in ${L} is in the folder\\)\\)`));
  assert.match(r.text, /## Not finished\n[\s\S]*- Step 1 \(Artificer\) is not finished: /);
  assert.ok(existsSync(join(repo, "half.txt")), "what it had changed is in the folder, as the board says");
});

// ---------- 5. Picked up after a break (finding 18's neighbour: the failed check) ----------
test("checks failed, then the run breaks off and is picked up: the step is still not finished, isn't sent out cold, and the step after it still doesn't start", async () => {
  let qm = quartermaster([
    () => ({ tools: [dispatch("artificer", "change the app", 1), dispatch("scribe", "write it up", 2)] }),
    () => ({ status: 400 }), // the Quartermaster's own turn fails: the run breaks off
  ]);
  script = (b) => others(b) ?? (whoAsks(b) === "Artificer" ? writes(b, "broken-5.txt", "oops\n", "Artificer: changed it.") : qm.reply(b));
  await assert.rejects(runExpedition("Change the app", { id: "brk-1", review: false }));
  await runsSettled();
  const board = boardOn("brk-1");
  assert.deepEqual(board.done, [], "nothing is finished on the board on disk");
  assert.equal(board.unfinished[0].n, 1);
  assert.deepEqual(board.unfinished[0].work, { status: "done", places: [{ link: link.name, at: "folder" }], checks: { [link.name]: [{ mark: "✗", command: CHECK }] } });
  // The reply that picks it up: asks for step 1 as it was, then for step 2.
  events.length = 0; api.seen.length = 0;
  qm = quartermaster([
    () => ({ tools: [dispatch("artificer", "change the app", 1)] }),
    () => ({ tools: [dispatch("scribe", "write it up", 2)] }),
  ]);
  const r = await runExpedition("Carry on", { id: "brk-2", replyTo: "brk-1", review: false });
  assert.equal(r.status, "done");
  assert.deepEqual(events.find((e) => e.type === "plan")?.unfinished?.map((u: any) => u.n), [1], "the plan's list has step 1 as back and not finished");
  assert.equal(events.find((e) => e.type === "plan")?.done, undefined);
  assert.match(qm.answers[0], /^Not sent yet: step 1 of the plan came back before this expedition was picked up again \(Artificer\), and it is NOT finished: its checks still fail/);
  assert.match(qm.answers[0], /Its checks then: ✗ test -z "\$\(ls \| grep \^broken\)" \(FAILED\) in/);
  assert.equal(went("Artificer"), 0, "not sent out cold to do it all again");
  assert.match(qm.answers[1], /Not sent: step 2 of the plan starts after step 1 \(came back without finishing: its checks still fail/);
  assert.equal(went("Scribe"), 0);
  assert.match(r.text, /## Not finished\n[\s\S]*- Step 1 \(Artificer\) is not finished: its checks still fail/);
});

// ---------- 6. Kept on its own branch, then a break, then Stop and Resume (finding 18) ----------
// Two writers at once each get a worktree; the Artificer's check fails there, so its work stays on its branch.
function twoWriters() {
  const out = new Set<string>();
  let letGo!: () => void;
  const both = new Promise<void>((ok) => (letGo = ok));
  return { asked: async (name: string) => { out.add(name); if (out.size === 2) letGo(); await both; }, done: () => letGo() };
}
const KEPT_PLAN = "1. Artificer changes the app\n2. Scribe changes the notes\n3. (after 1) Scout reads what changed";
async function keptThenLeft(id: string, how: "break" | "stop") {
  const watch = twoWriters();
  const stop = new AbortController();
  const qm = quartermaster([
    () => ({ tools: [dispatch("artificer", "change the app", 1), dispatch("scribe", "change the notes", 2), dispatch("scout", "read what changed", 3)] }),
    () => { if (how === "stop") { youStopped(stop.signal, id, id); stop.abort(); return { text: "" }; } return { status: 400 }; },
  ], KEPT_PLAN);
  script = async (b) => {
    const who = whoAsks(b);
    if (who === "Scout") return { text: "Scout: read it." };
    if (who === "Artificer" || who === "Scribe") {
      if (isFirstTurn(b)) { await watch.asked(who); return { tools: [{ name: "write_file", input: { path: `${L}/${who === "Artificer" ? `broken-${id}.txt` : `notes-${id}.txt`}`, content: `${who}\n` } }] }; }
      return { text: `${who}: changed it.` };
    }
    return qm.reply(b);
  };
  const run = runExpedition("Change the app", { id, review: false, signal: stop.signal }).finally(watch.done);
  if (how === "break") await assert.rejects(run); else assert.equal((await run).status, "stopped");
  await runsSettled();
  return qm;
}

for (const how of ["break", "stop"] as const) {
  test(`kept on its own branch, then ${how === "break" ? "the run breaks off and a reply picks it up" : "Stop and Resume"}: the step is not taken as merged, the step after it doesn't start, and the branch is named`, async () => {
    const id = `kept-${how}`;
    const first = await keptThenLeft(id, how);
    assert.deepEqual(events.filter((e) => e.type === "quest_tree" && e.state !== "working").map((e) => `${e.who} ${e.state}`).sort(), ["Artificer kept", "Scribe merged"]);
    assert.match(first.answers[0], /Not sent: step 3 of the plan starts after step 1 \(came back without finishing: what it changed in links\/\w+ is NOT in the folder: it is kept on the branch outpost\/quest-\w+ \(\w{10}\) of that repository \(its checks failed\)\)/, "in the run itself, the step after it was held");
    assert.doesNotMatch(first.answers[0], /dispatch step 3 again by itself: it is sent then/, "and can't be sent anyway: the work isn't in the folder to build on");
    const board = boardOn(id);
    assert.deepEqual(board.done.map((d: any) => [d.n, d.work.places[0].at]), [[2, "folder"]], "only the step that landed is done on disk");
    const place = board.unfinished[0].work.places[0];
    assert.deepEqual([board.unfinished[0].n, place.at, place.why], [1, "branch", "its checks failed"]);
    const branch: string = place.branch;
    assert.equal(git("rev-parse", branch), place.tip, "the branch on record is the one in the repository, at the commit on record");
    assert.ok(!existsSync(join(repo, `broken-${id}.txt`)) && existsSync(join(repo, `notes-${id}.txt`)), "and the folder has the Scribe's work, not the Artificer's");

    events.length = 0; api.seen.length = 0;
    const qm = quartermaster([
      () => ({ tools: [dispatch("artificer", "change the app", 1)] }),
      () => ({ tools: [dispatch("scout", "read what changed", 3)] }),
    ], KEPT_PLAN);
    script = (b) => (whoAsks(b) === "Scout" ? { text: "Scout: read it." } : whoAsks(b) === "Artificer" ? { text: "Artificer: ?" } : qm.reply(b));
    const r = await runExpedition("Carry on", { id: `${id}-2`, replyTo: id, review: false, ...(how === "stop" ? { resume: true } : {}) });
    assert.equal(r.status, "done");
    const plan = events.find((e) => e.type === "plan");
    if (plan) assert.deepEqual([plan.done, plan.unfinished?.map((u: any) => u.n)], [[2], [1]]);
    const record = qm.answers.find((a) => /^Not sent yet: step 1/.test(a)) ?? "";
    assert.match(record, new RegExp(`it is NOT finished: what it changed in ${L} is NOT in the folder: it is kept on the branch ${branch.replace("/", "\\/")}`));
    assert.match(record, /To finish step 1: get that work into the folder/);
    assert.equal(went("Artificer"), 0);
    assert.ok(qm.answers.some((a) => /^Not sent: step 3 of the plan starts after step 1 \(came back without finishing/.test(a)), "the step after it is still held after the pick-up");
    assert.equal(went("Scout"), 0, "it didn't start as if step 1 were merged");
    assert.match(r.text, new RegExp(`## Not finished\\n[\\s\\S]*- Step 1 \\(Artificer\\) is not finished: [^\\n]*kept on the branch ${branch.replace("/", "\\/")}`));
    assert.match(r.text, /- Step 3 wasn't started: it comes after step 1\./);
  });
}

test("kept on its own branch, picked up, and sent again: its crew member brings nothing in and reports done, and the step is still kept on its branch", async () => {
  await keptThenLeft("kept-again", "break");
  const branch: string = boardOn("kept-again").unfinished[0].work.places[0].branch;
  events.length = 0; api.seen.length = 0;
  const qm = quartermaster([
    () => ({ tools: [dispatch("artificer", "change the app", 1)] }),                         // answered with its record
    () => ({ tools: [dispatch("artificer", "bring the kept work in", 1, { follows: 1 })] }), // sent
    () => ({ tools: [dispatch("scout", "read what changed", 3)] }),
  ], KEPT_PLAN);
  script = (b) => (whoAsks(b) === "Scout" ? { text: "Scout: read it." } : whoAsks(b) === "Artificer" ? { text: "Artificer: it looks fine to me." } : qm.reply(b));
  const r = await runExpedition("Carry on", { id: "kept-again-2", replyTo: "kept-again", review: false });
  assert.equal(r.status, "done");
  assert.equal(events.filter((e) => e.type === "dispatch" && e.who === "Artificer").length, 1, "sent once, on the second ask (with what it did before still in front of it)");
  const back = events.find((e) => e.type === "return" && e.who === "Artificer");
  assert.match(back.unfinished, new RegExp(`is NOT in the folder: it is kept on the branch ${branch.replace("/", "\\/")}`), "coming back done with nothing landed doesn't lose where the work is");
  assert.match(qm.answers[1], new RegExp(`\\(Added by the camp: step 1 is NOT finished: what it changed in ${L} is NOT in the folder: it is kept on the branch ${branch.replace("/", "\\/")}`));
  assert.match(qm.answers[2], /^Not sent: step 3 of the plan starts after step 1 \(came back without finishing/);
  assert.equal(went("Scout"), 0);
  assert.ok(!existsSync(join(repo, "broken-kept-again.txt")), "and the folder still doesn't have it");
  assert.match(r.text, new RegExp(`## Not finished\\n[\\s\\S]*- Step 1 \\(Artificer\\) is not finished: [^\\n]*kept on the branch ${branch.replace("/", "\\/")}`));
});

test("kept on its own branch, and merged by hand before the reply: the pick-up finds it in the folder, and the step after it goes", async () => {
  // (The check that failed is taken out of the way first, or the merged work would still be a step whose checks fail.)
  await keptThenLeft("kept-merged", "break");
  const place = boardOn("kept-merged").unfinished[0].work.places[0];
  // Kept for a failed check: bringing the branch in doesn't make the check pass, so the step stays unfinished, with its work now in the folder.
  git("add", "-A"); git("commit", "-qm", "the Scribe's notes");
  git("merge", "-q", "--no-ff", "-m", "bring the kept work in", place.branch);
  events.length = 0; api.seen.length = 0;
  const qm = quartermaster([() => ({ tools: [dispatch("scout", "read what changed", 3)] }), () => ({ tools: [dispatch("scout", "read what changed", 3)] })], KEPT_PLAN);
  script = (b) => (whoAsks(b) === "Scout" ? { text: "Scout: read it." } : qm.reply(b));
  const r = await runExpedition("Carry on", { id: "kept-merged-2", replyTo: "kept-merged", review: false });
  assert.ok(events.some((e) => e.type === "notice" && /Step 1: what it changed in .* was kept on the branch .*, and is in the folder now\./.test(e.text)), "said in the feed");
  assert.match(qm.answers[0], /Not sent: step 3 of the plan starts after step 1 \(came back without finishing: its checks still fail .* is in the folder\)/, "in the folder now, and its check still failed when it last ran");
  assert.match(qm.answers[0], /dispatch step 3 again by itself: it is sent then/, "so it can be built on, knowing that");
  assert.equal(went("Scout"), 1, "asked for again, it went");
  assert.match(briefOf("Scout", /read what changed/), /Step 1 \(Artificer\) is NOT finished: its checks still fail/);
  assert.match(r.text, /## Not finished/);
});

test("kept on its own branch, and the branch deleted before the reply: lost is said, with the commit that still holds the work", async () => {
  await keptThenLeft("kept-gone", "break");
  const place = boardOn("kept-gone").unfinished[0].work.places[0];
  git("branch", "-D", place.branch);
  events.length = 0; api.seen.length = 0;
  const qm = quartermaster([() => ({ tools: [dispatch("scout", "read what changed", 3)] })], KEPT_PLAN);
  script = (b) => (whoAsks(b) === "Scout" ? { text: "Scout: read it." } : qm.reply(b));
  const r = await runExpedition("Carry on", { id: "kept-gone-2", replyTo: "kept-gone", review: false });
  assert.ok(events.some((e) => e.type === "notice" && /was kept on the branch .*, which is gone, and the folder's files don't read as that work left them/.test(e.text)));
  assert.match(qm.answers[0], /the branch that kept it \(outpost\/quest-\w+\) is gone \(its work is still there as the commit \w{10}: `git branch outpost\/quest-\w+ \w{10}` in that repository brings the branch back\)/);
  assert.equal(went("Scout"), 0);
  assert.match(r.text, /- Step 1 \(Artificer\) is not finished: [^\n]*is gone/);
});
