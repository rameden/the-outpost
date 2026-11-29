// Playing a real run again (evals/replay.ts, evals/captured.ts). The comparison is arithmetic over
// two sets of numbers, so it's tested as that; reading a case and seeding its files are tested on
// cases written here by hand; and the whole trip (a case made by src/services/reports/promote.service.ts, played by
// evals/replay.ts) runs against a scripted stand-in for the API. No paid model anywhere.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { enterSandbox, NEEDS_POSIX, REPO } from "../helpers/sandbox.ts";
import { startFakeApi, isFirstTurn, lastToolResults, systemText, type Reply } from "../helpers/fake-api.ts";

const camp = enterSandbox("replay");
process.env.OUTPOST_COMMIT = "abc123def456"; // the build that "plays" the cases, so it doesn't depend on the checkout

const { promoteRun, CAPTURED_DIR } = await import("../../src/services/reports/promote.service.ts");
const { rl } = await import("../../src/tools/tools.tool.ts");
after(() => rl.close());
const { CAPTURED, NOT_REPRODUCED, compareReplay, evidenceOf, formatReplay, listCaptured, loadCaptured, plant, replayed, replaySettings, rubricOf } = await import("../../evals/captured.ts");

// ---- the comparison ----
const original = (more: object = {}) => ({ status: "done", turns: 12, seconds: 95, costUsd: 0.31, models: ["claude-opus-5-5"], traces: [], reply: "Done.", runs: [], ...more });
const before = (...paths: string[]) => paths.map((path) => ({ path, existed: true, saved: true }));
const row = (rows: { what: string; original: string; replay: string; change: string }[], what: string) => rows.find((r) => r.what === what) ?? assert.fail(`no row for ${what}`);

test("a replay that ends the same way with fewer turns and less cost says so, row by row and in a sentence", () => {
  const c = compareReplay({ original: original(), files: before("notes.md", "b.md") }, { status: "done", turns: 9, seconds: 60, costUsd: 0.12, changed: ["notes.md", "b.md"] });
  assert.deepEqual(c.rows, [
    { what: "status", original: "done", replay: "done", change: "same" },
    { what: "turns", original: "12", replay: "9", change: "3 fewer" },
    { what: "seconds", original: "95s", replay: "60s", change: "37% less" },
    { what: "cost", original: "$0.31", replay: "$0.12", change: "61% less" },
    { what: "files changed", original: "2", replay: "2", change: "the same ones" },
  ]);
  assert.equal(c.status, "same");
  assert.equal(c.turns, -3);
  assert.ok(c.cost !== null && Math.abs(c.cost - (0.12 - 0.31) / 0.31) < 1e-9);
  assert.equal(c.expected, undefined);
  assert.equal(c.line, "Ended the same way (done), cost 61% less, took 3 fewer turns.");
});

test("a few seconds or a cent either way is called about the same, and stays out of the sentence", () => {
  const c = compareReplay({ original: original(), files: [] }, { status: "done", turns: 12, seconds: 97, costUsd: 0.315 });
  assert.equal(row(c.rows, "turns").change, "same");
  assert.equal(row(c.rows, "seconds").change, "about the same");
  assert.equal(row(c.rows, "cost").change, "about the same");
  assert.equal(c.line, "Ended the same way (done).");
  // No list of what the replay changed (it crashed before that, say): no row for it.
  assert.ok(!c.rows.some((r) => r.what === "files changed"));
  // More of everything is said as plainly as less.
  const dearer = compareReplay({ original: original(), files: [] }, { status: "done", turns: 13, seconds: 200, costUsd: 0.62 });
  assert.equal(row(dearer.rows, "seconds").change, "111% more");
  assert.equal(dearer.line, "Ended the same way (done), cost 100% more, took 1 more turn.");
});

test("an original with nothing on record for its work shows as unknown, not as free", () => {
  const c = compareReplay({ original: original({ turns: 0, seconds: 0, costUsd: 0 }), files: [] }, { status: "done", turns: 4, seconds: 30, costUsd: 0.004 });
  assert.deepEqual(c.rows.slice(1).map((r) => [r.original, r.replay, r.change]), [["?", "4", ""], ["?", "30s", ""], ["?", "<$0.01", ""]]);
  assert.equal(c.turns, null);
  assert.equal(c.seconds, null);
  assert.equal(c.cost, null);
  assert.equal(c.line, "Ended the same way (done).");
});

test("how it ended: finishing now, no longer finishing, and ending differently are told apart", () => {
  const ends = (was: string, now: string) => compareReplay({ original: original({ status: was }), files: [] }, { status: now, turns: 12, seconds: 95, costUsd: 0.31 });
  assert.equal(ends("out_of_turns", "done").status, "finishes now");
  assert.equal(ends("out_of_turns", "done").line, 'Finishes now (it ended "out_of_turns" before).');
  assert.equal(ends("done", "over_budget").status, "no longer finishes");
  assert.equal(ends("done", "over_budget").line, 'No longer finishes (it ended "over_budget").');
  assert.equal(ends("error", "refused").status, "different");
  assert.equal(ends("error", "refused").line, 'Ended "refused" (it was "error" before).');
});

test("a case that says what should have happened gets the judge's verdict beside your rating, or says it wasn't asked", () => {
  const c = { original: original(), files: before("notes.md"), expect: "Every note is kept", rating: { rating: "down" as const, note: "It lost two", time: "2026-11-20T11:00:00.000Z" } };
  const run = { status: "done", turns: 12, seconds: 95, costUsd: 0.31 };
  const met = compareReplay(c, { ...run, verdict: { pass: true, reason: "All four notes\n are still there." } });
  assert.deepEqual(row(met.rows, "as expected"), { what: "as expected", original: "thumbs down", replay: "met", change: "All four notes are still there." });
  assert.equal(met.expected, "met");
  assert.equal(met.line, "Ended the same way (done); the judge says it does what was expected.");
  const not = compareReplay(c, { ...run, verdict: { pass: false, reason: "Two notes are gone." } });
  assert.equal(row(not.rows, "as expected").replay, "not met");
  assert.equal(not.line, "Ended the same way (done); the judge says it does not do what was expected.");
  const unasked = compareReplay({ ...c, rating: undefined }, run);
  assert.deepEqual(row(unasked.rows, "as expected"), { what: "as expected", original: "not rated", replay: "not judged", change: "(add --judge to ask)" });
  assert.equal(unasked.expected, undefined);
  // Nothing expected: nothing to judge, and no row pretending otherwise (a verdict from nowhere is ignored).
  const none = compareReplay({ original: original(), files: [] }, { ...run, verdict: { pass: true, reason: "?" } });
  assert.ok(!none.rows.some((r) => r.what === "as expected"));
  assert.equal(none.expected, undefined);
});

test("the files a replay changed are set beside the ones the run changed", () => {
  const run = { status: "done", turns: 12, seconds: 95, costUsd: 0.31 };
  const some = compareReplay({ original: original(), files: before("a.md", "b.md", "c.md") }, { ...run, changed: ["a.md", "z.md"] });
  assert.deepEqual(row(some.rows, "files changed"), { what: "files changed", original: "3", replay: "2", change: "1 the same" });
  const none = compareReplay({ original: original(), files: [] }, { ...run, changed: [] });
  assert.deepEqual(row(none.rows, "files changed"), { what: "files changed", original: "0", replay: "0", change: "" });
});

test("the table lines its columns up under 'original' and 'replay'", () => {
  const c = compareReplay({ original: original(), files: [] }, { status: "done", turns: 9, seconds: 60, costUsd: 0.12 });
  assert.equal(formatReplay(c.rows), [
    "           original  replay",
    "  status   done      done    same",
    "  turns    12        9       3 fewer",
    "  seconds  95s       60s     37% less",
    "  cost     $0.31     $0.12   61% less",
  ].join("\n"));
});

test("a replay's numbers are the crew's: the judge's cost is taken off, and the last verdict is the one that counts", () => {
  assert.deepEqual(replayed({ status: "done", seconds: 60, cost: 0.15, judgeCost: 0.03, turns: 9, judged: [{ pass: false, reason: "a" }, { pass: true, reason: "b" }], changed: ["x"] }),
    { status: "done", turns: 9, seconds: 60, costUsd: 0.12, verdict: { pass: true, reason: "b" }, changed: ["x"] });
  // What a run that crashed prints has none of it.
  assert.deepEqual(replayed({ status: "crashed" }), { status: "crashed", turns: 0, seconds: 0, costUsd: 0 });
});

test("the note on what a replay isn't is one line", () => {
  assert.ok(!NOT_REPRODUCED.includes("\n") && NOT_REPRODUCED.length < 320);
  for (const word of ["memory", "web", "date", "Jira", "approval"]) assert.ok(NOT_REPRODUCED.includes(word), word);
});

// ---- reading a case ----
// A case folder written by hand: case.json, and the files it says were saved.
function caseDir(c: object, files: Record<string, string | Buffer> = {}): string {
  const dir = mkdtempSync(join(tmpdir(), "mae-replay-case-"));
  writeFileSync(join(dir, "case.json"), JSON.stringify(c));
  for (const [path, body] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, "files", path)), { recursive: true });
    writeFileSync(join(dir, "files", path), body);
  }
  return dir;
}
const aCase = (more: object = {}) => ({
  id: "2026-11-20-tidy-the-notes-abc123", expedition: "x", thread: "x", project: "general", request: "Tidy the notes", requestedAt: "2026-11-20T10:00:00.000Z",
  agent: "quartermaster", direct: false, signals: [], asks: [], original: original(), files: [], warnings: [], capturedAt: "2026-11-21T09:00:00.000Z", ...more,
});

test("a case is read into what to seed: the working folder's files, each linked folder's, and what it must start without", () => {
  const dir = caseDir(aCase({
    pickedModel: "claude-opus-5-5",
    asks: [{ kind: "plan", title: "Plan", body: "1. …", answer: "y" }, { kind: "question", title: "By topic or by date?", body: "", answer: "By topic" }, { kind: "question", title: "Unanswered", body: "" }, { kind: "question", title: "And then?", body: "", answer: "Then stop" }],
    earlier: [{ time: "2026-11-20T09:00:00.000Z", agent: "quartermaster", direct: false, task: "What notes are there?", reply: "Four.", status: "done" }],
    files: [
      { path: "notes.md", existed: true, saved: true, bytes: 8 },
      { path: "camp/agents/scribe/outputs/draft.md", existed: true, saved: true },
      { path: "links/wiki/topics/home.md", existed: true, saved: true },
      { path: "links/wiki/topics/new.md", existed: false, saved: false },      // the run made it
      { path: "links/site/made.md", existed: false, saved: false },            // a folder with nothing to seed is still linked
      { path: "logo.bin", existed: true, saved: true, binary: true },
      { path: "big.csv", existed: true, saved: false, why: "too big to keep" },
      { path: "camp/settings.json", existed: true, saved: true },              // the replay's own to write
      { path: "gone.md", existed: true, saved: true },                         // listed, but its copy isn't there
      { path: "../outside.md", existed: true, saved: true },
      { path: "/etc/hosts", existed: true, saved: true },
      { path: "a//b.md", existed: true, saved: true },
    ],
  }), { "notes.md": "# Notes\n", "camp/agents/scribe/outputs/draft.md": "draft", "links/wiki/topics/home.md": "Home\n", "logo.bin": Buffer.from([0, 1, 255]), "camp/settings.json": "{}" });
  const s = loadCaptured(dir);
  assert.deepEqual(Object.keys(s.files).sort(), ["camp/agents/scribe/outputs/draft.md", "logo.bin", "notes.md"]);
  assert.equal(s.files["notes.md"].toString(), "# Notes\n");
  assert.deepEqual([...s.files["logo.bin"]], [0, 1, 255]);
  assert.deepEqual(Object.keys(s.links).sort(), ["site", "wiki"]);
  assert.deepEqual(Object.keys(s.links.wiki), ["topics/home.md"]);
  assert.deepEqual(s.links.site, {});
  assert.deepEqual(s.left, [
    "big.csv (too big to keep)",
    "camp/settings.json (one of the camp's own records)",
    "gone.md (its copy is missing from the case)",
    "../outside.md (not a path inside the working folder)",
    "/etc/hosts (not a path inside the working folder)",
    "a//b.md (not a path inside the working folder)",
  ]);
  assert.deepEqual(s.problems, []);
  assert.equal(s.chat, false);
  assert.equal(s.model, "claude-opus-5-5");
  assert.deepEqual(s.answers, ["By topic", "Then stop"]);
  assert.equal(s.earlier.length, 1);
  // What evals/case.ts runs: the request, to the Quartermaster (no agent), and whether it finished.
  assert.equal(s.run.id, "2026-11-20-tidy-the-notes-abc123");
  assert.equal(s.run.request, "Tidy the notes");
  assert.equal(s.run.agent, undefined);
  assert.deepEqual(s.run.checks.map((x) => x.name), ["finished"]);
  // Listing a case doesn't read its files (a case can be 50 MB), but still knows which are there.
  const listed = loadCaptured(dir, { bodies: false });
  assert.equal(listed.files["notes.md"].length, 0);
  assert.deepEqual(listed.left, s.left);
});

test("who it goes to: one of the built-in crew, a plain chat, or nobody a throwaway camp has", () => {
  const direct = loadCaptured(caseDir(aCase({ agent: "scribe", direct: true })));
  assert.equal(direct.run.agent, "scribe");
  assert.deepEqual(direct.problems, []);
  const chat = loadCaptured(caseDir(aCase({ agent: "chat", direct: false })));
  assert.equal(chat.chat, true);
  assert.equal(chat.run.agent, undefined);
  const toLead = loadCaptured(caseDir(aCase({ agent: "quartermaster", direct: true })));
  assert.equal(toLead.run.agent, undefined);
  const custom = loadCaptured(caseDir(aCase({ agent: "lawyer", direct: true })));
  assert.equal(custom.run.agent, undefined);
  assert.equal(custom.problems.length, 1);
  assert.match(custom.problems[0], /@lawyer, a crew member you added/);
});

test("the judged check is there only when the case says what should have happened and judging was asked for", async () => {
  const c = aCase({ expect: "Every note is kept", expectFrom: "you", files: [{ path: "notes.md", existed: true, saved: true }, { path: "made.md", existed: false, saved: false }] });
  assert.deepEqual(loadCaptured(caseDir(c)).run.checks.map((x) => x.name), ["finished"]);
  assert.deepEqual(loadCaptured(caseDir(aCase()), { judged: true }).run.checks.map((x) => x.name), ["finished"]);
  const s = loadCaptured(caseDir(c), { judged: true });
  assert.deepEqual(s.run.checks.map((x) => [x.name, x.required]), [["finished", true], ["does what was expected", true]]);

  // The checks, on a run written out here: what the judge is asked, and what it is shown.
  const asked: { rubric: string; evidence: string }[] = [];
  const ctx = (status: string, verdict: { pass: boolean; reason: string }) => ({
    result: { status, text: "All tidied." }, tools: [{ who: "Scribe", tool: "write_file", input: "notes.md" }], dispatches: [], asked: [], trail: [], spent: 0,
    read: (path: string) => (path === "notes.md" ? "# Notes, tidied\n" : path === "extra.md" ? "bin\0ary" : null), ok: () => true,
    judge: async (rubric: string, evidence: string) => { asked.push({ rubric, evidence }); return verdict; },
    changed: ["notes.md", "extra.md"],
  });
  const [finished, expected] = s.run.checks;
  assert.equal(await finished.run(ctx("done", { pass: true, reason: "" })), true);
  assert.equal(await finished.run(ctx("out_of_turns", { pass: true, reason: "" })), 'it ended "out_of_turns"');
  assert.equal(await expected.run(ctx("done", { pass: true, reason: "kept" })), true);
  assert.equal(await expected.run(ctx("done", { pass: false, reason: "Two notes are gone." })), "Two notes are gone.");
  assert.match(asked[0].rubric, /What should have happened, in the user's words: "Every note is kept"/);
  const shown = asked[0].evidence;
  assert.match(shown, /REQUEST:\nTidy the notes/);
  assert.match(shown, /FINAL ANSWER \(the run ended "done"\):\nAll tidied\./);
  assert.match(shown, /Scribe: write_file notes\.md/);
  assert.match(shown, /--- notes\.md \(was there before\)\n# Notes, tidied/);
  assert.match(shown, /--- made\.md \(was not there before\)\n\(not there\)/);
  assert.match(shown, /--- extra\.md \(new in this run\)\n\(not text\)/);
  // A thumbs-down note says what went wrong, not what right looks like: the judge is asked accordingly.
  assert.match(rubricOf({ expect: "It lost two of the notes", expectFrom: "rating" }), /marked an earlier answer to this request as bad, with this note: "It lost two of the notes"\. PASS if .* does not have that problem/);
  assert.equal(evidenceOf({ request: "r", files: [] }, { result: { status: "done", text: "" }, tools: [], read: () => null }).includes("(no tools used)"), true);
});

test("a folder with no case in it, or one with no request, is said plainly", () => {
  assert.throws(() => loadCaptured(mkdtempSync(join(tmpdir(), "mae-replay-none-"))), /no case that can be read at .*no case\.json there/);
  assert.throws(() => loadCaptured(caseDir(aCase({ request: "  " }))), /has no id or no request/);
  assert.throws(() => loadCaptured(caseDir(aCase({ id: "../up" }))), /has no id or no request/);
});

test("the cases in a folder are listed oldest first, and one that can't be read is named, not fatal", () => {
  const root = mkdtempSync(join(tmpdir(), "mae-replay-list-"));
  const put = (name: string, c: object | string) => { mkdirSync(join(root, name), { recursive: true }); writeFileSync(join(root, name, "case.json"), typeof c === "string" ? c : JSON.stringify(c)); };
  put("2026-11-22-newer-aaaaaa", aCase({ id: "2026-11-22-newer-aaaaaa", capturedAt: "2026-11-23T00:00:00.000Z" }));
  put("2026-11-23-older-bbbbbb", aCase({ id: "2026-11-23-older-bbbbbb", capturedAt: "2026-11-21T00:00:00.000Z" }));
  put("2026-11-24-broken-cccccc", "{ not json");
  put("2026-11-25-renamed-dddddd", aCase({ id: "2026-11-25-something-else-dddddd" }));
  mkdirSync(join(root, "Not A Case"));
  writeFileSync(join(root, "notes.txt"), "stray");
  const { seeds, unreadable } = listCaptured(root);
  assert.deepEqual(seeds.map((s) => s.case.id), ["2026-11-23-older-bbbbbb", "2026-11-22-newer-aaaaaa"]);
  assert.equal(unreadable.length, 2);
  assert.match(unreadable.join("\n"), /2026-11-24-broken-cccccc/);
  assert.match(unreadable.join("\n"), /the folder was renamed/);
  assert.deepEqual(listCaptured(join(root, "nowhere")), { seeds: [], unreadable: [] });
});

test("the runner looks for cases where promote.ts writes them", () => {
  assert.equal(CAPTURED.split("\\").join("/"), CAPTURED_DIR);
});

// ---- seeding ----
test("files are put back where they were, folders and all", () => {
  const root = mkdtempSync(join(tmpdir(), "mae-replay-plant-"));
  writeFileSync(join(root, "old.md"), "old");
  const refused = plant(root, { "notes.md": "n", "a/b/c.md": Buffer.from("deep"), "old.md": "new", "../up.md": "x", "/abs.md": "x", "a/../b.md": "x" });
  assert.deepEqual(refused, ["../up.md", "/abs.md", "a/../b.md"]);
  assert.equal(readFileSync(join(root, "a/b/c.md"), "utf8"), "deep");
  assert.equal(readFileSync(join(root, "old.md"), "utf8"), "new");
  assert.ok(!existsSync(join(dirname(root), "up.md")));
});

test("nothing is written through a link that leads out of the folder (a throwaway camp's node_modules is the app's own)", { skip: NEEDS_POSIX }, () => {
  const root = mkdtempSync(join(tmpdir(), "mae-replay-plant-"));
  const outside = mkdtempSync(join(tmpdir(), "mae-replay-outside-"));
  writeFileSync(join(outside, "real.js"), "real");
  symlinkSync(outside, join(root, "node_modules"));
  symlinkSync(join(outside, "real.js"), join(root, "linked.js"));
  mkdirSync(join(root, "dir.md"));
  const refused = plant(root, { "node_modules/pkg/index.js": "changed", "node_modules/real.js": "changed", "linked.js": "changed", "dir.md": "a folder is in the way", "fine.md": "ok" });
  assert.deepEqual(refused, ["node_modules/pkg/index.js", "node_modules/real.js", "linked.js", "dir.md"]);
  assert.deepEqual(readdirSync(outside), ["real.js"]);
  assert.equal(readFileSync(join(outside, "real.js"), "utf8"), "real");
  assert.equal(readFileSync(join(root, "fine.md"), "utf8"), "ok");
});

test("a replay's settings are yours without anything that lets a shell command out", () => {
  const yours = {
    agents: { scout: { model: "claude-haiku-5-5" } }, pack: "winter", budgetUsd: 50, runtime: "api", phone: { topic: "t" }, jiraWrite: "on", selfEdit: true, reviewChanges: true,
    shell: { god: true, allow: ["git push*"], exact: ["npm publish"], allowHosts: ["api.github.com"], reviewer: true, deny: ["rm -rf *"], ask: ["git commit*"] },
  };
  const kept = JSON.parse(JSON.stringify(yours));
  assert.deepEqual(replaySettings(yours), {
    agents: { scout: { model: "claude-haiku-5-5" } }, runtime: "api", reviewChanges: true,
    // "Every command runs" becomes "runs in the sandbox": no asking, but nothing reaches outside.
    shell: { sandbox: true, deny: ["rm -rf *"], ask: ["git commit*"] },
  });
  assert.deepEqual(yours, kept, "your own settings are left as they were");
  // Each level stays itself or gets stricter: sandbox, the default (read-only commands run, the rest ask), ask about everything.
  assert.deepEqual(replaySettings({ shell: { sandbox: true, allowHosts: ["x.dev"] } }).shell, { sandbox: true });
  assert.deepEqual(replaySettings({ shell: { allow: ["npm test"] } }).shell, { sandbox: false });
  assert.deepEqual(replaySettings({ shell: { autoApprove: false, sandbox: false, god: true } }).shell, { autoApprove: false, sandbox: false });
  assert.deepEqual(replaySettings({ agents: {} }), { agents: {} });
  assert.deepEqual(replaySettings(undefined), {});
});

// ---- the whole trip, against a stand-in for the API ----
const TSX = join(REPO, "node_modules", "tsx", "dist", "cli.mjs");
function replay(args: string[], env: Record<string, string> = {}): Promise<{ code: number | null; out: string }> {
  return new Promise((ok) => {
    const child = spawn(process.execPath, [TSX, join(REPO, "evals/replay.ts"), ...args], {
      cwd: camp, stdio: ["ignore", "pipe", "pipe"], timeout: 120_000,
      // EVAL_PLAIN: none of your settings. A key that isn't one, and the runtime that would use it.
      env: { ...process.env, ANTHROPIC_API_KEY: "test-key-not-real", CAMP_RUNTIME: "api", EVAL_PLAIN: "1", EVAL_CASE_BUDGET: "", ...env },
    });
    let out = "";
    child.stdout.on("data", (d) => (out += d));
    child.stderr.on("data", (d) => (out += d));
    child.on("close", (code) => ok({ code, out }));
  });
}
const line = (file: string, value: object) => appendFileSync(join("camp", file), JSON.stringify(value) + "\n");
const TOKEN = "ghp_" + "a1B2c3D4".repeat(5); // shaped like a GitHub token, put together here so no scanner stops on this file

test("with no cases, the list says how to make one; an id nobody has is an error, and no model is called for either", async () => {
  const none = await replay([]);
  assert.equal(none.code, 0);
  assert.match(none.out, /No cases here yet .*Make one from a run/);
  const unknown = await replay(["no-such-case"]);
  assert.equal(unknown.code, 1);
  assert.match(unknown.out, /No case called "no-such-case"/);
  const option = await replay(["all", "--modle", "x"]);
  assert.equal(option.code, 1);
  assert.match(option.out, /There is no option --modle/);
});

test("a case made from a run is played again: seeded with the files as they were, on the model asked for, judged, compared, and saved beside the case", async () => {
  // The run on record: the Quartermaster had the Scribe tidy notes.md, asked one question on the way, and got a thumbs-down.
  const id = "22222222-aaaa-4bbb-8ccc-000000000001";
  const request = "Tidy the notes in notes.md and keep every one";
  line("threads.jsonl", { thread: id, expedition: id, agent: "quartermaster", direct: false, time: "2026-11-20T10:00:00.000Z", task: request, reply: "Done: the notes are tidied.", status: "done" });
  line("feed.jsonl", { type: "expedition_start", id, task: request, source: "user", thread: id, time: "2026-11-20T10:00:00.000Z", seq: 1 });
  line("feed.jsonl", { type: "ask", id: "ask-1", kind: "question", title: "By topic or by date?", body: "", expeditionId: id, time: "2026-11-20T10:00:10.000Z", seq: 2 });
  line("feed.jsonl", { type: "answered", id: "ask-1", answer: "By topic", expeditionId: id, time: "2026-11-20T10:00:20.000Z", seq: 3 });
  line("feed.jsonl", { type: "expedition_end", id, status: "done", text: "Done: the notes are tidied.", changed: 2, time: "2026-11-20T10:01:05.000Z", seq: 4 });
  line("quest-log.jsonl", { time: "2026-11-20T10:00:00.000Z", kind: "expedition", character: "Quartermaster", expedition: id, task: request, result: "Done.", status: "done",
    model: "claude-opus-5-5", turns: 4, seconds: 65, usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }, costUsd: 0.2, commit: "0ldc0mm1t000" });
  line("quest-log.jsonl", { time: "2026-11-20T10:00:01.000Z", kind: "quest", character: "Scribe", expedition: id, task: "Tidy", result: "Tidied.", status: "done",
    model: "claude-sonnet-5-5", turns: 3, seconds: 20, usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }, costUsd: 0.05 });
  line("feedback.jsonl", { time: "2026-11-20T11:00:00.000Z", expedition: id, thread: id, agent: "quartermaster", rating: "down", note: "It lost two of the notes", task: request });
  const ckpt = join("camp", "checkpoints", id);
  mkdirSync(ckpt, { recursive: true });
  writeFileSync(join(ckpt, "0.orig"), "# Notes\n- milk\n- the roof\n");
  writeFileSync(join(ckpt, "manifest.json"), JSON.stringify({ id, started: "2026-11-20T10:00:00.000Z", files: [
    { path: "notes.md", abs: join(camp, "notes.md"), existed: true, blob: "0.orig" },
    { path: "tidied.md", abs: join(camp, "tidied.md"), existed: false },
  ] }));
  // The outpost's folder as it is today: the notes after that run. A replay must not start from these, or touch them.
  writeFileSync("notes.md", "# Notes as the first run left them\n");

  const made = await promoteRun(id, { expect: "Every note is kept" });
  assert.deepEqual(made.warnings, []);
  const tracked = readdirSync(join(REPO, "evals")).sort();
  const results = existsSync(join(REPO, "evals", "results")) ? readdirSync(join(REPO, "evals", "results")).length : 0;

  // The stand-in: the Quartermaster asks its question, sends the Scribe, and reports; the Scribe
  // reads the notes and writes them back; the judge passes it.
  let lead = 0, scribe = 0;
  const api = await startFakeApi((b): Reply => {
    const system = systemText(b);
    if (/You grade an AI assistant's work/.test(system)) return { text: "PASS: all the notes are still there.", whole: true };
    if (/You are the Quartermaster/.test(system)) {
      return [
        { tools: [{ name: "ask_user", input: { question: "By topic or by date?" } }] },
        { tools: [{ name: "dispatch", input: { adventurer: "scribe", brief: "Tidy notes.md, keeping every note." } }] },
        { text: `The notes are tidied, by topic. (Signed in with ${TOKEN}.)` },
      ][Math.min(lead++, 2)];
    }
    if (/You are the Scribe/.test(system)) {
      return [
        { tools: [{ name: "read_file", input: { path: "notes.md" } }] },
        { tools: [{ name: "write_file", input: { path: "notes.md", content: "# Notes\n\n## Home\n- the roof\n\n## Shopping\n- milk\n" } }] },
        { text: "Tidied, nothing dropped." },
      ][Math.min(scribe++, 2)];
    }
    return isFirstTurn(b) ? { text: "ok", whole: !b.stream } : { text: "ok" };
  });
  let done: { code: number | null; out: string };
  try {
    done = await replay([made.id.slice(-6), "--model", "claude-haiku-5-5", "--judge"], { ANTHROPIC_BASE_URL: api.url });
  } finally { await api.close(); }
  assert.equal(done.code, 0, done.out);

  // What was printed: the table, the sentence, and the one line on what a replay isn't.
  assert.match(done.out, /Playing 1 real run again on abc123def456, everyone on claude-haiku-5-5, judged/);
  assert.match(done.out, /\n\s+original\s+replay\n/);
  assert.match(done.out, /\n\s+status\s+done\s+done\s+same\n/);
  assert.match(done.out, /\n\s+turns\s+7\s+\d+\s/);
  assert.match(done.out, /\n\s+cost\s+\$0\.25\s/);
  assert.match(done.out, /\n\s+files changed\s+2\s+1\s+1 the same\n/);
  assert.match(done.out, /\n\s+as expected\s+thumbs down\s+met\s+all the notes are still there\.\n/);
  assert.match(done.out, /the judge says it does what was expected\./);
  assert.ok(done.out.includes(NOT_REPRODUCED));
  assert.ok(!done.out.includes(TOKEN), "a credential in the answer is not printed back");

  // The crew worked from the notes as they were before the run, not as the outpost has them now,
  // and the question got the answer you gave the first time.
  const asked = api.seen.filter((s) => /You are the (Quartermaster|Scribe)/.test(systemText(s.body)));
  assert.ok(asked.some((s) => /- milk\n- the roof/.test(lastToolResults(s.body))), "the Scribe read the seeded notes");
  assert.ok(!api.seen.some((s) => JSON.stringify(s.body).includes("as the first run left them")));
  assert.ok(asked.some((s) => /By topic/.test(lastToolResults(s.body))), "the question was answered as it was the first time");
  assert.ok(asked.length >= 6);
  assert.deepEqual([...new Set(asked.map((s) => s.body.model))], ["claude-haiku-5-5"]);
  assert.equal(readFileSync("notes.md", "utf8"), "# Notes as the first run left them\n", "the outpost's own file is untouched");

  // What was saved: beside the case, with the commit it ran on and the model.
  const dir = join(CAPTURED_DIR, made.id, "replays");
  const files = readdirSync(dir);
  assert.equal(files.length, 1);
  assert.match(files[0], /^\d{4}-\d\d-\d\dT\d\d-\d\d-\d\d-\d{3}Z\.json$/);
  const saved = JSON.parse(readFileSync(join(dir, files[0]), "utf8"));
  assert.equal(saved.case, made.id);
  assert.equal(saved.commit, "abc123def456");
  assert.equal(saved.model, "claude-haiku-5-5");
  assert.equal(saved.set.scribe.model, "claude-haiku-5-5");
  assert.equal(saved.runtime, "api");
  assert.equal(saved.judged, true);
  assert.equal(saved.budgetUsd, 0.5);
  assert.deepEqual(saved.original, { status: "done", turns: 7, seconds: 65, costUsd: 0.25, models: saved.original.models, commit: "0ldc0mm1t000" });
  assert.equal(saved.replay.status, "done");
  assert.ok(saved.replay.turns >= 6);
  assert.deepEqual(saved.replay.changed, ["notes.md"]);
  assert.deepEqual(saved.replay.verdict, { pass: true, reason: "all the notes are still there." });
  assert.match(saved.replay.reply, /The notes are tidied, by topic\. \(Signed in with \[redacted:[^\]]+\]\.\)/);
  assert.deepEqual(saved.replay.checks.map((x: any) => [x.name, x.pass]), [["finished", true], ["does what was expected", true]]);
  assert.deepEqual(saved.replay.notSeeded, []);
  assert.equal(saved.comparison.status, "same");
  assert.equal(saved.comparison.expected, "met");
  assert.equal(saved.notReproduced, NOT_REPRODUCED);
  assert.ok(saved.models.every((m: string) => m.includes("haiku-5-5")), saved.models.join(", "));
  // What the replay left behind is in a folder of its own, with the Scribe's tidied notes in it.
  assert.ok(saved.replay.folder && saved.replay.folder !== camp);
  assert.match(readFileSync(join(saved.replay.folder, "notes.md"), "utf8"), /## Shopping\n- milk/);

  // And nothing went into the repo's own evals folder, or an evals folder beside camp/.
  assert.deepEqual(readdirSync(join(REPO, "evals")).sort(), tracked);
  assert.equal(existsSync(join(REPO, "evals", "results")) ? readdirSync(join(REPO, "evals", "results")).length : 0, results);
  assert.ok(!existsSync(join(camp, "evals")));

  // The list now says it has been played once.
  const list = await replay([]);
  assert.match(list.out, new RegExp(`${made.id}\\n\\s+Tidy the notes in notes\\.md and keep every one\\n.*to the Quartermaster · ended "done" · says what should have happened · played again 1 time\\b`));
});

// A case written straight into this outpost's camp/evals, for the ways a request can have gone.
function putCase(c: { id: string }, files: Record<string, string> = {}): void {
  const dir = join(CAPTURED_DIR, c.id);
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "case.json"), JSON.stringify(c));
  for (const [path, body] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, "files", path)), { recursive: true });
    writeFileSync(join(dir, "files", path), body);
  }
}
const savedReplay = (id: string) => {
  const dir = join(CAPTURED_DIR, id, "replays");
  const files = readdirSync(dir);
  assert.equal(files.length, 1);
  return JSON.parse(readFileSync(join(dir, files[0]), "utf8"));
};

test("a reply sent straight to one of the crew about a linked folder goes the same way: to them, after the same conversation, with the folder as it was", async () => {
  const id = "2026-11-21-add-the-roof-to-the-wiki-d1rec7";
  putCase(aCase({
    id, request: "Add a line about the roof to the wiki's home page", requestedAt: "2026-11-21T10:00:00.000Z",
    agent: "scribe", direct: true, pickedModel: "claude-sonnet-5-5", expect: "The home page mentions the roof",
    earlier: [{ time: "2026-11-21T09:00:00.000Z", agent: "scribe", direct: true, task: "What is in the wiki?", reply: "One page, home.md, about the house.", status: "done" }],
    original: original({ turns: 0, seconds: 0, costUsd: 0, models: [] }), // nothing on record for the work
    files: [
      { path: "links/wiki/home.md", existed: true, saved: true },
      { path: "links/wiki/roof.md", existed: false, saved: false },
      { path: "big.csv", existed: true, saved: false, why: "too big to keep" },
    ],
  }), { "links/wiki/home.md": "# Home, as it was\n" });

  let turn = 0;
  const api = await startFakeApi((b): Reply => {
    if (!/You are the Scribe/.test(systemText(b))) return b.stream ? { text: "ok" } : { text: "ok", whole: true };
    return [
      { tools: [{ name: "read_file", input: { path: "links/wiki/home.md" } }] },
      { tools: [{ name: "write_file", input: { path: "links/wiki/home.md", content: "# Home, as it was\n\nThe roof was mended in May.\n" } }] },
      { text: "Added a line about the roof." },
    ][Math.min(turn++, 2)];
  });
  let done: { code: number | null; out: string };
  try {
    done = await replay([id], { ANTHROPIC_BASE_URL: api.url });
  } finally { await api.close(); }
  assert.equal(done.code, 0, done.out);

  assert.match(done.out, /Playing 1 real run again on abc123def456, with the crew as it's set up now…/);
  assert.match(done.out, /\(2026-11-21, to @scribe, a reply in a conversation of 2\)/);
  assert.match(done.out, /capped at \$2\.00/);
  assert.match(done.out, /\n\s+turns\s+\?\s+3\s*\n/);
  assert.match(done.out, /\n\s+as expected\s+not rated\s+not judged\s+\(add --judge to ask\)\n/);
  assert.match(done.out, /It started without 1 file the run had: big\.csv \(too big to keep\)/);

  // Only the Scribe was asked, on the model picked for that conversation, and it had the conversation so far.
  const scribe = api.seen.filter((s) => /You are the Scribe/.test(systemText(s.body)));
  assert.equal(scribe.length, 3);
  assert.ok(!api.seen.some((s) => /You are the Quartermaster/.test(systemText(s.body))), "nobody else was brought in");
  assert.deepEqual([...new Set(scribe.map((s) => s.body.model))], ["claude-sonnet-5-5"]);
  assert.ok(JSON.stringify(scribe[0].body).includes("What is in the wiki?"));
  assert.ok(JSON.stringify(scribe[0].body).includes("One page, home.md, about the house."));
  assert.ok(scribe.some((s) => /# Home, as it was/.test(lastToolResults(s.body))), "it read the page as it was before the run");

  const saved = savedReplay(id);
  assert.equal(saved.model, "as configured");
  assert.deepEqual(saved.set, {});
  assert.equal(saved.judged, false);
  assert.equal(saved.budgetUsd, 2);
  assert.equal(saved.replay.status, "done");
  assert.equal(saved.replay.verdict, undefined);
  assert.deepEqual(saved.replay.changed, ["links/wiki/home.md"]);
  assert.deepEqual(saved.replay.notSeeded, ["big.csv (too big to keep)"]);
  assert.equal(saved.comparison.turns, null);
  // The linked folder was a stand-in of its own, and that is where the change went.
  assert.deepEqual(Object.keys(saved.replay.links), ["wiki"]);
  assert.match(readFileSync(join(saved.replay.links.wiki, "home.md"), "utf8"), /The roof was mended in May\./);
  assert.ok(done.out.includes(`links/wiki in ${saved.replay.links.wiki}`));
});

test("a plain chat is played again as a plain chat, on the model asked for", async () => {
  const id = "2026-11-22-how-many-notes-are-there-c4a7aa";
  putCase(aCase({ id, request: "How many notes are there?", requestedAt: "2026-11-22T10:00:00.000Z", agent: "chat", direct: false, original: original({ turns: 1, seconds: 4, costUsd: 0.01, models: ["claude-opus-5-5"] }) }));
  const api = await startFakeApi((b): Reply => (b.stream ? { text: "Four, by my count." } : { text: "Four, by my count.", whole: true }));
  let done: { code: number | null; out: string };
  try {
    done = await replay([id, "--model", "claude-haiku-5-5:low"], { ANTHROPIC_BASE_URL: api.url });
  } finally { await api.close(); }
  assert.equal(done.code, 0, done.out);
  assert.match(done.out, /everyone on claude-haiku-5-5:low…/);
  assert.match(done.out, /\(2026-11-22, to a plain chat\)/);
  assert.match(done.out, /capped at \$0\.50/);
  assert.match(done.out, /\n\s+status\s+done\s+done\s+same\n/);
  const asked = api.seen.filter((s) => JSON.stringify(s.body).includes("How many notes are there?"));
  assert.ok(asked.length >= 1);
  assert.deepEqual([...new Set(asked.map((s) => s.body.model))], ["claude-haiku-5-5"]);
  assert.ok(!api.seen.some((s) => /You are the (Quartermaster|Scribe)/.test(systemText(s.body))), "no crew for a chat");
  const saved = savedReplay(id);
  assert.equal(saved.model, "claude-haiku-5-5:low");
  assert.deepEqual(saved.set.scout, { model: "claude-haiku-5-5", effort: "low" });
  assert.equal(saved.replay.status, "done");
  assert.equal(saved.replay.reply, "Four, by my count.");
  assert.deepEqual(saved.replay.changed, []);
});

test("a request that went to a crew member you added is not played, and says why; 'all' carries on with the rest", async () => {
  const id = "2026-11-23-check-the-contract-cu5t0m";
  putCase(aCase({ id, request: "Check the contract", requestedAt: "2026-11-23T10:00:00.000Z", agent: "lawyer", direct: true }));
  // No stand-in for the API at all: nothing here may reach for a model.
  const done = await replay([id], { ANTHROPIC_BASE_URL: "http://127.0.0.1:9" });
  assert.equal(done.code, 0, done.out);
  assert.match(done.out, /Not played: it was run by @lawyer, a crew member you added/);
  assert.ok(!existsSync(join(CAPTURED_DIR, id, "replays")));
  // Part of an id is enough when only one case has it; when two do, it asks for more.
  const two = await replay(["2026-11-2"]);
  assert.equal(two.code, 1);
  assert.match(two.out, /"2026-11-2" could be .* or .*\. Give more of the id\./);
});

test("a replay runs with this outpost's crew settings, minus whatever would let a command out or change the app", async () => {
  const id = "2026-11-24-list-the-notes-5e7714";
  putCase(aCase({ id, request: "List the notes", requestedAt: "2026-11-24T10:00:00.000Z", agent: "scribe", direct: true }));
  // This outpost: the Scribe on a small model, and a shell that runs everything unasked.
  const yours = {
    agents: { scribe: { model: "claude-haiku-5-5", effort: "low" } }, pack: "winter", selfEdit: true, phone: { topic: "t" },
    shell: { god: true, allow: ["git push*"], exact: ["npm publish"], allowHosts: ["api.github.com"], reviewer: true, deny: ["rm -rf *"] },
  };
  writeFileSync(join("camp", "settings.json"), JSON.stringify(yours));
  const api = await startFakeApi((b): Reply => (b.stream ? { text: "There are four." } : { text: "There are four.", whole: true }));
  let done: { code: number | null; out: string };
  try {
    done = await replay([id], { ANTHROPIC_BASE_URL: api.url, EVAL_PLAIN: "" });
  } finally { await api.close(); }
  try {
    assert.equal(done.code, 0, done.out);
    const saved = savedReplay(id);
    assert.equal(saved.replay.status, "done");
    const scribe = api.seen.filter((s) => /You are the Scribe/.test(systemText(s.body)));
    assert.ok(scribe.length >= 1);
    assert.deepEqual([...new Set(scribe.map((s) => s.body.model))], ["claude-haiku-5-5"], "the crew as this outpost has it set up");
    const used = JSON.parse(readFileSync(join(saved.replay.folder, "camp", "settings.json"), "utf8"));
    assert.deepEqual(used.agents.scribe, { model: "claude-haiku-5-5", effort: "low" });
    assert.deepEqual(used.shell, { sandbox: true, deny: ["rm -rf *"] });
    for (const gone of ["pack", "selfEdit", "phone"]) assert.equal(used[gone], undefined, gone);
    // Your own settings are read, never written.
    assert.deepEqual(JSON.parse(readFileSync(join("camp", "settings.json"), "utf8")), yours);
  } finally { rmSync(join("camp", "settings.json"), { force: true }); }
});
