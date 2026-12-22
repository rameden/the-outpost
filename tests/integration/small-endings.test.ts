// What each of the camp's small jobs does with a reply that was declined, cut off or empty: it goes
// back to what it has with no model at all, and nothing such a reply says is kept anywhere. Every job
// asks a stand-in for the Anthropic API here, through the same small.provider.ts it always does.
import { test, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { appendFileSync, existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { join } from "node:path";
import { enterSandbox } from "../helpers/sandbox.ts";
import { startFakeApi, type Reply } from "../helpers/fake-api.ts";

enterSandbox("small-endings");
let answer: Reply = { whole: true, text: "" };
const api = await startFakeApi(() => answer);
process.env.ANTHROPIC_BASE_URL = api.url;
process.env.ANTHROPIC_API_KEY = "test-key";
process.env.CAMP_RUNTIME = "api";

const { SmallJobEnded, askSmall } = await import("../../src/providers/small.provider.ts");
const { titleConversation } = await import("../../src/services/run/titles.service.ts");
const { explain } = await import("../../src/services/run/explain.service.ts");
const { adhdVersion } = await import("../../src/services/run/adhdversion.service.ts");
const { judgeGoal } = await import("../../src/services/run/goals.service.ts");
const { reviewCommand } = await import("../../src/services/run/reviewer.service.ts");
const { notesAfterEdits } = await import("../../src/services/projects/handedits.service.ts");
const { writeUp } = await import("../../src/services/projects/prvoice.service.ts");
const { writeReleaseNotes } = await import("../../src/services/outposts/releases.service.ts");
const { suggestIdeas } = await import("../../src/services/projects/ideas.service.ts");
const { createTicket, draftTickets } = await import("../../src/services/projects/tickets.service.ts");
const { addProject, fileConversation } = await import("../../src/services/projects/conversations.service.ts");
const k = await import("../../src/services/memory/keeping.service.ts");
const { appendMemory, fullMemory } = await import("../../src/services/memory/memory.service.ts");
const { runDebrief, runRetro } = await import("../../src/services/reports/reports.service.ts");
const { askWithWeb } = await import("../../src/services/reports/briefnews.service.ts");
const { reviewRun, forgetReviews } = await import("../../src/services/memory/autorate.service.ts");
const { compact, SECTIONS, SUMMARY_CUT, tokensOf } = await import("../../src/services/run/compaction.service.ts");
const { setAutoTitles } = await import("../../src/services/outposts/settings.service.ts");
const { allQuests } = await import("../../src/stores/questlog.store.ts");
const { rl } = await import("../../src/tools/tools.tool.ts");
after(async () => { rl.close(); await api.close(); });
beforeEach(() => { api.seen.length = 0; });

const project = addProject({ name: "web" });
const ticket = createTicket({ title: "Add an Open button", project: project.id });
appendFileSync("camp/threads.jsonl", JSON.stringify({ thread: "t1", expedition: "r1", agent: "quartermaster", direct: false, time: new Date().toISOString(), task: `Work on ${ticket.key}`, reply: "Done.", status: "done", ticket: ticket.key }) + "\n");
for (let i = 0; i < 12; i++) appendFileSync("camp/threads.jsonl", JSON.stringify({ thread: `w${i}`, expedition: `w${i}`, agent: "quartermaster", direct: false, time: new Date().toISOString(), task: `Page ${i} needs a heading`, reply: "Done.", status: "done" }) + "\n");
for (let i = 0; i < 12; i++) fileConversation(`w${i}`, project.id); // (enough of a week for a retro)
setAutoTitles(true);
const NOTES = ["Run the tests with npm test", "The build needs Node 22 or later", "Never push to the main branch", "Dates are written month first"];
for (const n of NOTES) appendMemory("scribe", n, "feedback", "r1");

// What the stand-in says in each: words that would do as an answer, so that it's how the reply ended
// that keeps them out and not that they couldn't be read.
const WORDS = "SENTINELWORDS";
const endings: { name: string; reply: Reply }[] = [
  { name: "declined", reply: { whole: true, text: WORDS, stop: "refusal" } },
  { name: "cut off", reply: { whole: true, text: WORDS, stop: "max_tokens" } },
  { name: "empty", reply: { whole: true, text: "" } },
  { name: "past the model's context", reply: { whole: true, text: WORDS, stop: "model_context_window_exceeded" } },
];
const says = (text: string) => { answer = { ...answer, ...(answer.text ? { text: `${text} ${WORDS}` } : {}) }; };

function kept(dir: string): string[] {
  return readdirSync(dir).flatMap((f) => {
    const p = join(dir, f);
    if (statSync(p).isDirectory()) return kept(p);
    return readFileSync(p, "utf8").includes(WORDS) ? [p] : [];
  });
}

for (const { name, reply } of endings) {
  const ended = (e: unknown) => e instanceof SmallJobEnded && !String((e as Error).message).includes(WORDS);
  const each = (what: string, run: () => Promise<void>) => test(`${what}: a reply that was ${name}`, async () => {
    answer = reply;
    await run();
    assert.ok(api.seen.length > 0, "the model was asked");
    assert.deepEqual(kept("camp"), [], "nothing it said is kept");
  });

  each("a conversation's title stays the one it had", async () => {
    says("Fix the login page");
    assert.equal(await titleConversation(`thread-${name}`, "Fix the login page", "Done."), null);
  });
  each("a pull request opens as it would with no model", async () => {
    says("The login page keeps you signed in.");
    assert.equal(await writeUp({ asked: "Fix the login", notes: "I fixed the login page so it keeps you signed in, and added a test for it.", files: ["a.ts"], commits: [] }), null);
  });
  each("a run's notes stay, marked as from before the hand edits", async () => {
    const dir = "repo";
    const git = (...a: string[]) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.com", ...a], { cwd: dir, encoding: "utf8" }).trim();
    if (!existsSync(dir)) {
      execFileSync("git", ["init", "-q", dir]);
      git("commit", "-q", "--allow-empty", "-m", "one");
      appendFileSync(join(dir, "a.txt"), "by hand\n");
      git("add", "."); git("commit", "-q", "-m", "two");
    }
    says("Adds a.txt.");
    const r = await notesAfterEdits(dir, "Adds a file.", { files: [{ path: "a.txt", change: "added" as any }], since: git("rev-parse", "HEAD~1") });
    assert.equal(r.rewritten, false);
    assert.match(r.notes, /^Adds a file\.\n\n\(Written when the run ended/);
  });
  each("release notes are the pull requests' own titles", async () => {
    const pr = { number: 7, title: "Show the date", url: "https://example.com/7", merged: new Date().toISOString(), author: "a", body: "", files: ["ui/src/a.tsx"], lines: 3 };
    says(JSON.stringify({ frontend: [{ title: "x", detail: "y", major: false, prs: [7] }], backend: [] }));
    const r = await writeReleaseNotes({ lister: async () => ({ repo: "a/b", pulls: [{ ...pr, merged: new Date(Date.now() + api.seen.length + endings.findIndex((e) => e.name === name) * 1000).toISOString() }] }) });
    assert.equal(r.releases[0].byModel, false);
    assert.equal(r.releases[0].frontend[0].title, "Show the date");
  });
  each("a goal isn't taken as reached", async () => {
    says('{"verdict":"done","reason":"all there"}');
    const r = await judgeGoal("Ship it", "Shipped.");
    assert.deepEqual([r.verdict, r.missed], ["continue", true]);
    assert.ok(!r.reason.includes(WORDS));
  });
  each("a command isn't cleared to run", async () => {
    says('{"verdict":"clear","reason":"only tests"}');
    const r = await reviewCommand("npm run lint", "web", "Artificer");
    assert.equal(r.cleared, false);
    assert.match(r.reason, /^The reviewer gave no verdict\. The small model/);
  });
  each("an approval card has no plain words, rather than half of them", async () => { says("Runs the tests."); await assert.rejects(explain("shell", "Run", `npm test # ${name}`), ended); });
  each("a reply's other version isn't kept", async () => { says("Short."); await assert.rejects(adhdVersion(`A long reply about ${name}.`), ended); });
  each("tickets aren't drafted from it", async () => { says('[{"title":"A ticket","criteria":[]}]'); await assert.rejects(draftTickets("Make the thing", { kind: "note" }), ended); });
  each("ideas you were offered before stay", async () => { says('[{"title":"An idea","why":"x"}]'); await assert.rejects(suggestIdeas(project, { replace: true }), ended); });
  each("notes aren't merged", async () => { says("- One note"); await assert.rejects(k.proposeMerge("agent:scribe", NOTES.slice(0, 2)), ended); });
  each("notes aren't tidied", async () => { says("- One note"); await assert.rejects(k.proposeTidy("agent:scribe"), ended); });
  each("a rule from a note is the note as written", async () => {
    says('{"rule":"Something else entirely"}');
    const line = NOTES[2];
    const p = await k.proposeRuleFromNote("agent:scribe", line).catch((e) => e);
    assert.ok(!JSON.stringify(p instanceof Error ? p.message : p).includes(WORDS));
  });
  each("nothing is suggested from a run", async () => {
    says('[{"where":"me","text":"Always do it this way"}]');
    await assert.rejects(k.suggestKeeps({ run: "r1", who: "scribe", task: "Check the build", reply: "The build passes, and here is a long enough answer about it." }), ended);
    assert.deepEqual(k.proposals().filter((p) => p.kind === "keep"), []);
  });
  each("a debrief isn't written", async () => { says("Went well."); await assert.rejects(runDebrief(ticket.key), ended); });
  each("a retro isn't written", async () => { says("A good week."); await assert.rejects(runRetro(project.id), ended); });
  each("the morning brief has no news of it", async () => { says('[{"title":"News","url":"https://example.com"}]'); await assert.rejects(askWithWeb("What's new?"), ended); });
  each("a run is left for you to rate, and isn't asked about twice", async () => {
    forgetReviews();
    says("<rating>up</rating><why>good</why>");
    const run = { expedition: `r-${name}`, task: "Do it", reply: "Did it.", crew: [], project: project.id } as any;
    assert.equal(await reviewRun(run), null);
    const asked = api.seen.length;
    assert.equal(await reviewRun(run), null);
    assert.equal(api.seen.length, asked);
  });
}

test("the memory the jobs were asked about is as it was", () => {
  for (const n of NOTES) assert.ok(fullMemory("scribe").includes(n), n);
});

// The summary a long run carries on from.
const use = (i: number) => ({ role: "assistant" as const, content: [{ type: "tool_use" as const, id: `t${i}`, name: "read_file", input: { path: `f${i}` } }] });
const res = (i: number) => ({ role: "user" as const, content: [{ type: "tool_result" as const, tool_use_id: `t${i}`, content: `file ${i} `.repeat(400) }] });
const long = [{ role: "user" as const, content: "Fix the login page" }, ...Array.from({ length: 30 }, (_, i) => [use(i), res(i)]).flat()] as any[];
const whole = SECTIONS.map((h) => `## ${h}\n${WORDS}`).join("\n\n");
const summarised = async (reply: Reply) => {
  answer = reply;
  const r = await compact(long, { limit: Math.floor(tokensOf(long) / 3), summarise: (s: string, p: string, signal?: AbortSignal) => askSmall(s, p, 2_000, { signal, ifCut: SUMMARY_CUT }) });
  return { fallback: r!.fallback, text: JSON.stringify(r!.messages) };
};

test("a long run's summary that was cut off says so, and one that never reached its last section isn't used", async () => {
  const cut = await summarised({ whole: true, text: whole, stop: "max_tokens" });
  assert.equal(cut.fallback, false);
  assert.match(cut.text, /These notes were cut off here/);
  const half = await summarised({ whole: true, text: whole.slice(0, whole.indexOf("## Next steps")), stop: "max_tokens" });
  assert.equal(half.fallback, true);
  assert.ok(!half.text.includes(WORDS));
});
test("a long run's summary that was declined or empty is put together from the transcript instead", async () => {
  for (const reply of [{ whole: true, text: whole, stop: "refusal" }, { whole: true, text: "" }]) {
    const r = await summarised(reply);
    assert.equal(r.fallback, true);
    assert.ok(!r.text.includes(WORDS));
  }
});

test("what a job that came to nothing cost is on the log all the same", () => {
  const rows = allQuests().filter((q) => q.kind === "small");
  for (const status of ["refused", "cut_off", "error"]) assert.ok(rows.some((q) => q.status === status && q.costUsd! > 0), status);
});
