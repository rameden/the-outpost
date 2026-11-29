// Making an eval case from a real run (src/services/reports/promote.service.ts): what was asked, how it ended, what you
// thought of it and the files as they were before, written under camp/evals/<id>/ and nowhere
// else. The camp here is made by hand, one record at a time, so each test says what is on record.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { appendFileSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { enterSandbox, NEEDS_POSIX, REPO } from "../../../tests/helpers/sandbox.ts";

const camp = enterSandbox("promote");
process.env.OUTPOST_COMMIT = "abc123def456"; // the build that "makes" the cases, so it doesn't depend on the checkout

const { promoteRun, capturedCases, capturedCase, CAPTURED_DIR } = await import("./promote.service.ts");
const { rl } = await import("../../tools/tools.tool.ts");
after(() => rl.close());

// ---- a camp's records, written as the camp writes them ----
const line = (file: string, value: object) => appendFileSync(join("camp", file), JSON.stringify(value) + "\n");
const DAY = "2026-11-20";
let seq = 0;
const feed = (e: object, at = `${DAY}T10:00:00.000Z`) => line("feed.jsonl", { ...e, time: at, seq: ++seq });
const turn = (id: string, task: string, more: object = {}) =>
  line("threads.jsonl", { thread: id, expedition: id, agent: "quartermaster", direct: false, time: `${DAY}T10:00:00.000Z`, task, reply: "Done: the notes are tidied.", status: "done", ...more });
const quest = (id: string, more: object = {}) =>
  line("quest-log.jsonl", { time: `${DAY}T10:00:01.000Z`, kind: "quest", character: "Scribe", expedition: id, task: "Tidy the notes", result: "Tidied.", status: "done",
    model: "claude-sonnet-5-5", turns: 3, seconds: 20, usage: { input: 1000, output: 200, cacheRead: 0, cacheWrite: 0 }, costUsd: 0.05, ...more });
// A checkpoint: each file as it was before the run (before: undefined means the run made it).
type Before = { path: string; before?: string | Buffer; more?: object };
function checkpoint(id: string, files: Before[], root = "camp/checkpoints", more: object = {}) {
  const dir = join(root, id);
  mkdirSync(dir, { recursive: true });
  const entries = files.map((f, i) => {
    const blob = f.before === undefined ? undefined : `${i}.orig`;
    if (blob) writeFileSync(join(dir, blob), f.before!);
    return { path: f.path, abs: join(camp, f.path), existed: f.before !== undefined, ...(blob ? { blob } : {}), ...f.more };
  });
  writeFileSync(join(dir, "manifest.json"), JSON.stringify({ id, started: `${DAY}T10:00:00.000Z`, files: entries, ...more }));
}
const read = (id: string) => JSON.parse(readFileSync(join(CAPTURED_DIR, id, "case.json"), "utf8"));
const saved = (id: string, path: string) => readFileSync(join(CAPTURED_DIR, id, "files", path), "utf8");
// Shaped like a GitHub token, and put together here so nothing that scans for real ones stops on this file.
const TOKEN = "ghp_" + "a1B2c3D4".repeat(5);

test("a run with everything on record becomes a case: the request, how it ended, your rating, and the files as they were", async () => {
  const id = "11111111-aaaa-4bbb-8ccc-000000000001";
  turn(id, "Tidy the notes in notes.md and file them by topic", { model: "claude-opus-5-5" });
  feed({ type: "expedition_start", id, task: "Tidy the notes in notes.md and file them by topic", source: "user", thread: id, commit: "0ldc0mm1t000" });
  feed({ type: "ask", id: "ask-1", kind: "plan", title: "Plan", body: "1. Scribe tidies the notes", expeditionId: id });
  feed({ type: "answered", id: "ask-1", answer: "y", expeditionId: id });
  feed({ type: "ask", id: "ask-2", kind: "question", title: "By topic or by date?", body: "", expeditionId: id });
  feed({ type: "answered", id: "ask-2", answer: "By topic", expeditionId: id });
  feed({ type: "expedition_end", id, status: "done", text: "Done: the notes are tidied.", changed: 2 }, `${DAY}T10:01:05.000Z`);
  feed({ type: "expedition_start", id: "someone-else", task: "Another run entirely", source: "user" });
  quest(id, { quest: "q1", run: `${id}:q1:scribe:1`, commit: "0ldc0mm1t000", prompt: "aaaa1111", tools: "bbbb2222", skills: "cccc3333", trace: "camp/traces/2026-11/x/scribe.jsonl" });
  line("quest-log.jsonl", { time: `${DAY}T10:00:00.000Z`, kind: "expedition", character: "Quartermaster", expedition: id, project: "wiki", task: "Tidy the notes", result: "Done.", status: "done",
    model: "claude-opus-5-5", effort: "high", turns: 4, seconds: 65, usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }, costUsd: 0.2, commit: "0ldc0mm1t000", prompt: "dddd4444", trace: "camp/traces/2026-11/x/quartermaster.jsonl" });
  quest("someone-else", { costUsd: 9 });
  line("feedback.jsonl", { time: `${DAY}T11:00:00.000Z`, expedition: id, thread: id, agent: "quartermaster", rating: "down", note: "It lost two of the notes", task: "Tidy the notes" });
  line("signals.jsonl", { time: `${DAY}T10:05:00.000Z`, kind: "asked-again", expedition: id, thread: id, detail: "within 2 minutes" });
  line("signals.jsonl", { time: `${DAY}T10:06:00.000Z`, kind: "copied", expedition: "someone-else" });
  checkpoint(id, [
    { path: "notes.md", before: "# Notes\n- milk\n- the roof\n" },
    { path: "links/wiki/topics/home.md", before: "Home\n" },
    { path: "links/wiki/topics/new.md" }, // the run made this one
    { path: "logo.bin", before: Buffer.from([0, 1, 2, 255]) },
  ]);

  const made = await promoteRun(id);
  assert.match(made.id, /^2026-11-20-tidy-the-notes-in-notes-md-and-file-them-[0-9a-f]{6}$/);
  assert.equal(made.dir, `camp/evals/${made.id}`);
  assert.equal(made.files, 3);
  assert.deepEqual(made.warnings, []);

  const c = read(made.id);
  assert.equal(c.id, made.id);
  assert.equal(c.expedition, id);
  assert.equal(c.thread, id);
  assert.equal(c.project, "wiki");
  assert.equal(c.request, "Tidy the notes in notes.md and file them by topic");
  assert.equal(c.requestedAt, `${DAY}T10:00:00.000Z`);
  assert.equal(c.agent, "quartermaster");
  assert.equal(c.direct, false);
  assert.equal(c.pickedModel, "claude-opus-5-5");
  // With nothing said about what should have happened, the note on the thumbs-down is it.
  assert.equal(c.expect, "It lost two of the notes");
  assert.equal(c.expectFrom, "rating");
  assert.deepEqual(c.rating, { rating: "down", note: "It lost two of the notes", time: `${DAY}T11:00:00.000Z` });
  assert.deepEqual(c.signals, [{ time: `${DAY}T10:05:00.000Z`, kind: "asked-again", detail: "within 2 minutes" }]);
  assert.deepEqual(c.asks, [
    { kind: "plan", title: "Plan", body: "1. Scribe tidies the notes", answer: "y" },
    { kind: "question", title: "By topic or by date?", body: "", answer: "By topic" },
  ]);
  // How it ended: everyone's turns and cost added up, the lead's time (it covers the whole run), each model once.
  assert.equal(c.original.status, "done");
  assert.equal(c.original.turns, 7);
  assert.equal(c.original.seconds, 65);
  assert.equal(c.original.costUsd, 0.25);
  assert.deepEqual([...c.original.models].sort(), ["claude-opus-5-5", "claude-sonnet-5-5"]);
  assert.equal(c.original.commit, "0ldc0mm1t000");
  assert.equal(c.original.prompt, "dddd4444");
  assert.deepEqual([...c.original.traces].sort(), ["camp/traces/2026-11/x/quartermaster.jsonl", "camp/traces/2026-11/x/scribe.jsonl"]);
  assert.equal(c.original.changed, 2);
  assert.equal(c.original.reply, "Done: the notes are tidied.");
  const scribe = c.original.runs.find((r: any) => r.who === "Scribe");
  assert.deepEqual(scribe, { who: "Scribe", kind: "quest", status: "done", model: "claude-sonnet-5-5", turns: 3, seconds: 20, costUsd: 0.05,
    quest: "q1", run: `${id}:q1:scribe:1`, commit: "0ldc0mm1t000", prompt: "aaaa1111", tools: "bbbb2222", skills: "cccc3333", trace: "camp/traces/2026-11/x/scribe.jsonl" });
  assert.equal(c.capturedOn, "abc123def456");
  assert.ok(Date.parse(c.capturedAt) > 0);

  // The files: as they were before, where the crew saw them; one the run made is listed as absent.
  assert.deepEqual(c.files, [
    { path: "notes.md", existed: true, saved: true, bytes: 26 },
    { path: "links/wiki/topics/home.md", existed: true, saved: true, bytes: 5 },
    { path: "links/wiki/topics/new.md", existed: false, saved: false },
    { path: "logo.bin", existed: true, saved: true, bytes: 4, binary: true },
  ]);
  assert.equal(saved(made.id, "notes.md"), "# Notes\n- milk\n- the roof\n");
  assert.equal(saved(made.id, "links/wiki/topics/home.md"), "Home\n");
  assert.ok(!existsSync(join(CAPTURED_DIR, made.id, "files", "links/wiki/topics/new.md")));
  assert.deepEqual([...readFileSync(join(CAPTURED_DIR, made.id, "files", "logo.bin"))], [0, 1, 2, 255]);

  // It is read back the same, for the runner and the review that counts cases.
  assert.deepEqual(capturedCase(made.id), c);
  assert.deepEqual(capturedCases().map((x) => x.id), [made.id]);
});

test("the case is written under camp/evals, never in the repo's own evals folder", async () => {
  const id = "11111111-aaaa-4bbb-8ccc-000000000002";
  turn(id, "Where does the case go?");
  const before = readdirSync(join(REPO, "evals")).sort();
  const made = await promoteRun(id);
  assert.ok(existsSync(join(camp, "camp", "evals", made.id, "case.json")));
  assert.ok(!existsSync(join(camp, "evals")), "nothing is written to an evals folder beside camp/");
  assert.deepEqual(readdirSync(join(REPO, "evals")).sort(), before);
});

test("a run with no checkpoint is still kept, with a warning that says so", async () => {
  const id = "11111111-aaaa-4bbb-8ccc-000000000003";
  turn(id, "Who looks after the roof?", { reply: "The Warden." });
  quest(id, { character: "Quartermaster", kind: "expedition", seconds: 4, turns: 1, costUsd: 0.01 });
  const made = await promoteRun(id, { expect: "  It should name the Warden and say why.  " });
  assert.equal(made.files, 0);
  assert.equal(made.warnings.length, 1);
  assert.match(made.warnings[0], /no checkpoint/);
  assert.match(made.warnings[0], /no files/);
  const c = read(made.id);
  assert.equal(c.request, "Who looks after the roof?");
  assert.equal(c.expect, "It should name the Warden and say why.");
  assert.equal(c.expectFrom, "you");
  assert.equal(c.rating, undefined);
  assert.deepEqual(c.files, []);
  assert.deepEqual(c.signals, []); // (a camp with no line for it, and one with no signals file at all, are the same)
  assert.equal(c.original.status, "done");
  assert.equal(c.original.reply, "The Warden.");
  assert.ok(!existsSync(join(CAPTURED_DIR, made.id, "files")));
});

test("a run nobody has heard of is a clear error, and nothing is written", async () => {
  const cases = () => (existsSync(CAPTURED_DIR) ? readdirSync(CAPTURED_DIR).length : 0);
  const before = cases();
  await assert.rejects(promoteRun("99999999-none-4bbb-8ccc-000000000000"), /No run with the id 99999999-none-4bbb-8ccc-000000000000 is on record/);
  await assert.rejects(promoteRun("../../etc"), /isn't a run's id/);
  await assert.rejects(promoteRun(""), /isn't a run's id/);
  assert.equal(cases(), before);
});

test("making a case from the same run twice leaves one case: updated, with what you said kept and its replays kept", async () => {
  const id = "11111111-aaaa-4bbb-8ccc-000000000004";
  turn(id, "Sort the list in list.txt");
  checkpoint(id, [{ path: "list.txt", before: "b\na\n" }]);
  const first = await promoteRun(id, { expect: "The list ends up in alphabetical order." });
  const count = capturedCases().length;
  // A replay was made in between, and you rated the run.
  mkdirSync(join(CAPTURED_DIR, first.id, "replays"), { recursive: true });
  writeFileSync(join(CAPTURED_DIR, first.id, "replays", "2026-11-21T00-00-00-000Z.json"), "{}");
  line("feedback.jsonl", { time: `${DAY}T12:00:00.000Z`, expedition: id, thread: id, agent: "quartermaster", rating: "down", note: "It sorted it backwards", task: "Sort the list" });

  const second = await promoteRun(id);
  assert.equal(second.id, first.id);
  assert.equal(capturedCases().length, count);
  assert.equal(capturedCases().filter((c) => c.expedition === id).length, 1);
  const c = read(second.id);
  assert.equal(c.expect, "The list ends up in alphabetical order.", "what you wrote for the case outranks a rating's note");
  assert.equal(c.expectFrom, "you");
  assert.equal(c.rating.note, "It sorted it backwards");
  assert.equal(saved(second.id, "list.txt"), "b\na\n");
  assert.ok(existsSync(join(CAPTURED_DIR, first.id, "replays", "2026-11-21T00-00-00-000Z.json")));

  // Saying it again replaces it.
  const third = await promoteRun(id, { expect: "Alphabetical, and no line lost." });
  assert.equal(third.id, first.id);
  assert.equal(read(third.id).expect, "Alphabetical, and no line lost.");

  // The checkpoint is pruned later: the files saved the first time stay with the case.
  rmSync(join("camp/checkpoints", id), { recursive: true });
  const fourth = await promoteRun(id);
  assert.equal(fourth.id, first.id);
  assert.equal(fourth.files, 1);
  assert.match(fourth.warnings.join(" "), /no longer on disk/);
  assert.equal(saved(fourth.id, "list.txt"), "b\na\n");
});

test("secrets are not copied: not a .env, not a key file, not a credential inside a file or the request", async () => {
  const id = "11111111-aaaa-4bbb-8ccc-000000000005";
  turn(id, `Deploy with the token ${TOKEN} and tell me how it went`, { reply: `Deployed with ${TOKEN}.` });
  line("feedback.jsonl", { time: `${DAY}T12:00:00.000Z`, expedition: id, thread: id, agent: "quartermaster", rating: "down", note: `It printed ${TOKEN} in the answer`, task: "Deploy" });
  checkpoint(id, [
    { path: ".env", before: "API_KEY=hunter2hunter2\n" },
    { path: "links/web/.env.local", before: "API_KEY=hunter2hunter2\n" },
    { path: "links/web/deploy/server.pem", before: "not really a key\n" },
    { path: "links/web/.ssh/config", before: "Host *\n" },
    { path: "links/web/.git/config", before: "[remote]\n" },
    { path: "links/web/config.yml", before: `name: web\ntoken: ${TOKEN}\n` },
    { path: "links/web/readme.md", before: "Hello\n" },
  ]);
  const made = await promoteRun(id);
  const dir = join(CAPTURED_DIR, made.id);
  assert.equal(made.files, 2);
  for (const gone of [".env", "links/web/.env.local", "links/web/deploy/server.pem", "links/web/.ssh/config", "links/web/.git/config"]) {
    assert.ok(!existsSync(join(dir, "files", gone)), `${gone} was copied`);
  }
  assert.equal(saved(made.id, "links/web/readme.md"), "Hello\n");
  assert.equal(saved(made.id, "links/web/config.yml"), "name: web\ntoken: [redacted:github-token]\n");
  // Nothing anywhere in the case's folder has the token or the .env's contents.
  const everything = (at: string): string => readdirSync(at, { withFileTypes: true }).map((e) => (e.isDirectory() ? everything(join(at, e.name)) : readFileSync(join(at, e.name), "utf8"))).join("\n");
  const all = everything(dir);
  assert.ok(!all.includes(TOKEN));
  assert.ok(!all.includes("hunter2"));
  const c = read(made.id);
  assert.equal(c.request, "Deploy with the token [redacted:github-token] and tell me how it went");
  assert.equal(c.expect, "It printed [redacted:github-token] in the answer");
  assert.equal(c.original.reply, "Deployed with [redacted:github-token].");
  assert.ok(!made.id.includes("ghp"), "the token isn't in the folder's name either");
  // You are told, in plain words, what was left out and what was replaced.
  const told = made.warnings.join("\n");
  assert.match(told, /4 files look like secrets .* and were not copied: \.env, links\/web\/\.env\.local, links\/web\/deploy\/server\.pem, links\/web\/\.ssh\/config\./);
  assert.match(told, /1 file is part of git's own records and was not copied: links\/web\/\.git\/config\./);
  assert.match(told, /A credential was replaced in 1 file: links\/web\/config\.yml\./);
  assert.match(told, /A credential in the request was replaced/);
  assert.deepEqual(c.files.find((f: any) => f.path === ".env"), { path: ".env", existed: true, saved: false, why: "it looks like a secret" });
  assert.deepEqual(c.warnings, made.warnings);
});

test("a path outside the working folder is never followed, and what can't be captured is skipped with a warning", { skip: NEEDS_POSIX }, async () => {
  const id = "11111111-aaaa-4bbb-8ccc-000000000006";
  turn(id, "Change a few things");
  writeFileSync(join(camp, "outside.txt"), "the real file, outside the checkpoint\n");
  checkpoint(id, [
    { path: "/etc/hosts", before: "127.0.0.1 localhost\n" },
    { path: "links/web/../../../escape.txt", before: "out\n" },
    { path: "huge.bin", before: "x", more: { tooBig: true } },
    { path: "links/web/worktree-file.ts", before: "old\n", more: { gone: true } },
    { path: "ok.txt", before: "fine\n" },
    { path: "lost.txt", before: "its copy goes missing\n" },
    { path: "sneaky.txt", before: "replaced by a link below\n" },
    { path: "odd.txt", before: "named oddly\n", more: { blob: "../../../outside.txt" } },
  ], "camp/checkpoints", { snapshots: [{ root: "/somewhere/web", shown: "links/web", before: "abc" }] });
  const dir = join("camp/checkpoints", id);
  rmSync(join(dir, "5.orig"));
  rmSync(join(dir, "6.orig"));
  symlinkSync(join(camp, "outside.txt"), join(dir, "6.orig")); // a copy that is really a link to somewhere else
  const made = await promoteRun(id);
  assert.equal(made.files, 1);
  const c = read(made.id);
  assert.deepEqual(c.files.filter((f: any) => f.saved).map((f: any) => f.path), ["ok.txt"]);
  const kept = (at: string): string[] => readdirSync(at, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? kept(join(at, e.name)) : [join(at, e.name)]));
  assert.deepEqual(kept(join(CAPTURED_DIR, made.id, "files")), [join(CAPTURED_DIR, made.id, "files", "ok.txt")]);
  assert.ok(!existsSync(join(camp, "escape.txt")) && !existsSync(join(camp, "camp", "escape.txt")));
  const told = made.warnings.join("\n");
  assert.match(told, /2 files are outside the working folder and were not copied: \/etc\/hosts, links\/web\/\.\.\/\.\.\/\.\.\/escape\.txt\./);
  assert.match(told, /1 file was too big to keep \(over 5 MB\): huge\.bin\./);
  assert.match(told, /1 file was changed in a worktree that has since been taken down, so it isn't in the case: links\/web\/worktree-file\.ts\./);
  assert.match(told, /The copies of 3 files from before the run couldn't be read: lost\.txt, sneaky\.txt, odd\.txt\./);
  assert.match(told, /also ran shell commands in links\/web: what those changed is not in the case/);
});

test("an older run's checkpoint is found in the archive", async () => {
  const id = "11111111-aaaa-4bbb-8ccc-000000000007";
  turn(id, "An old run");
  quest(id);
  checkpoint(id, [{ path: "old.txt", before: "as it was\n" }], "camp/archive/checkpoints");
  const made = await promoteRun(id);
  assert.equal(made.files, 1);
  assert.deepEqual(made.warnings, []);
  assert.equal(saved(made.id, "old.txt"), "as it was\n");
});

test("a reply is kept with the conversation before it, and a crew member asked directly is remembered as that", async () => {
  const first = "11111111-aaaa-4bbb-8ccc-000000000008", reply = "11111111-aaaa-4bbb-8ccc-000000000009";
  turn(first, "Draft a note about the roof", { agent: "scribe", direct: true, reply: "Here is a draft: the roof leaks." });
  line("threads.jsonl", { thread: first, expedition: reply, agent: "scribe", direct: true, time: `${DAY}T10:10:00.000Z`, task: "Make that shorter", reply: "The roof leaks.", status: "done", jira: "OPS-12" });
  feed({ type: "expedition_start", id: reply, task: "@scribe Make that shorter", source: "direct", replyTo: first, thread: first, attachments: [{ kind: "image", name: "roof.png" }] }, `${DAY}T10:10:00.000Z`);
  quest(reply);
  const made = await promoteRun(reply);
  const c = read(made.id);
  assert.match(made.id, /^2026-11-20-make-that-shorter-[0-9a-f]{6}$/);
  assert.equal(c.thread, first);
  assert.equal(c.agent, "scribe");
  assert.equal(c.direct, true);
  assert.equal(c.source, "direct");
  assert.equal(c.request, "Make that shorter");
  assert.deepEqual(c.earlier, [{ time: `${DAY}T10:00:00.000Z`, agent: "scribe", direct: true, task: "Draft a note about the roof", reply: "Here is a draft: the roof leaks.", status: "done" }]);
  assert.deepEqual(c.context, { jira: "OPS-12", attachments: ["roof.png"] });
  assert.match(made.warnings.join("\n"), /1 attachment \(roof\.png\): attachments are not part of the case/);
  // A direct run has no lead: its one quest is the whole of it.
  assert.equal(c.original.seconds, 20);
  assert.equal(c.original.turns, 3);
});

test("a run that is only in the feed, or only in the quest log, can still be kept", async () => {
  const fed = "11111111-aaaa-4bbb-8ccc-00000000000a", logged = "11111111-aaaa-4bbb-8ccc-00000000000b";
  feed({ type: "expedition_start", id: fed, task: "@scout Find the wiki page on roofs", source: "direct", thread: fed }, `${DAY}T09:00:00.000Z`);
  feed({ type: "expedition_end", id: fed, status: "done", text: "It's wiki/roofs.md." }, `${DAY}T09:00:30.000Z`);
  const a = read((await promoteRun(fed)).id);
  assert.equal(a.request, "Find the wiki page on roofs");
  assert.equal(a.agent, "scout");
  assert.equal(a.direct, true);
  assert.equal(a.original.status, "done");
  assert.equal(a.original.seconds, 30);
  assert.equal(a.original.reply, "It's wiki/roofs.md.");
  assert.equal(a.project, "general");

  quest(logged, { kind: "job", character: "Quartermaster", job: "morning-brief", task: "Write the morning brief" });
  const made = await promoteRun(logged);
  const b = read(made.id);
  assert.equal(b.request, "Write the morning brief");
  assert.equal(b.job, "morning-brief");
  assert.match(made.warnings.join("\n"), /Only the first 200 characters of the request are still on record/);
});

test("cases that can't be read are left out of the list, not thrown", async () => {
  const good = capturedCases().length;
  mkdirSync(join(CAPTURED_DIR, "half-written"), { recursive: true });
  writeFileSync(join(CAPTURED_DIR, "half-written", "case.json"), "{ \"id\": \"half-wr");
  mkdirSync(join(CAPTURED_DIR, "empty-folder"), { recursive: true });
  mkdirSync(join(CAPTURED_DIR, "moved"), { recursive: true });
  writeFileSync(join(CAPTURED_DIR, "moved", "case.json"), JSON.stringify({ id: "another-name", expedition: "x", request: "y" })); // a folder renamed by hand
  assert.equal(capturedCases().length, good);
  assert.equal(capturedCase("half-written"), null);
  assert.equal(capturedCase("../feedback"), null);
  assert.equal(dirname(CAPTURED_DIR), "camp");
});
