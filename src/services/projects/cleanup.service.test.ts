// Deleting a conversation takes what it left behind: files its tools made that nothing else has
// claimed, uploads only it was sent, and the camp's records of its runs. What git tracks, what
// another conversation made or was sent, and the conversation itself until it's deleted, stay.
// So does a file that has changed since its run left it: that's someone's work now.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { enterSandbox } from "../../../tests/helpers/sandbox.ts";

enterSandbox("cleanup");
const repo = realpathSync.native(mkdtempSync(join(tmpdir(), "outpost-cleanup-repo-")));
const git = (...args: string[]) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...args], { cwd: repo });
git("init", "-q");

const { recordTurn } = await import("../../stores/threads.store.ts");
const { removeConversation } = await import("./conversations.service.ts");
const { footprintOf, clearFootprint } = await import("./cleanup.service.ts");
const { rl } = await import("../../tools/tools.tool.ts");
after(() => rl.close());

const turn = (thread: string, expedition: string) =>
  recordTurn({ thread, expedition, agent: "quartermaster", direct: false, task: "Write it up", reply: "Done.", status: "done" });
// A run's checkpoint as the file tools write it: each file made from nothing (or, with existed, changed), and how the run left it.
const sha = (text: string) => createHash("sha256").update(text).digest("hex");
const made = (run: string, files: string[], how: { text?: string; existed?: boolean; record?: boolean } = {}) => {
  const text = how.text ?? "x";
  mkdirSync(join("camp", "checkpoints", run), { recursive: true });
  writeFileSync(join("camp", "checkpoints", run, "manifest.json"), JSON.stringify({ id: run, started: new Date().toISOString(),
    files: files.map((abs) => ({ path: abs, abs, existed: !!how.existed, ...(how.record === false ? {} : { left: sha(text) }) })) }));
  for (const f of files) { mkdirSync(resolve(f, ".."), { recursive: true }); writeFileSync(f, text); }
};

const output = resolve("camp/agents/scribe/outputs/notes.md");
const untracked = join(repo, "draft.md");
const tracked = join(repo, "kept.md");
const theirs = resolve("camp/agents/scribe/outputs/theirs.md");

test("what a conversation left is listed, and goes only once it's deleted", async () => {
  turn("t1", "run-a");
  turn("t2", "run-b");
  made("run-a", [output, untracked, tracked]);
  made("run-b", [theirs]);
  git("add", "kept.md");
  git("commit", "-qm", "kept");
  mkdirSync("camp/runs", { recursive: true });
  mkdirSync("camp/ops", { recursive: true });
  writeFileSync("camp/runs/run-a_scribe.json", "{}");
  writeFileSync("camp/ops/run-a_scribe.jsonl", "");
  for (const b of ["batch-only", "batch-shared"]) { mkdirSync(`camp/uploads/${b}`, { recursive: true }); writeFileSync(`camp/uploads/${b}/a.png`, "png"); }
  appendFileSync("camp/feed.jsonl", JSON.stringify({ type: "expedition_start", id: "run-a", expeditionId: "run-a", task: "see camp/uploads/batch-only/a.png and camp/uploads/batch-shared/a.png" }) + "\n");
  appendFileSync("camp/feed.jsonl", JSON.stringify({ type: "expedition_start", id: "run-b", expeditionId: "run-b", task: "see camp/uploads/batch-shared/a.png" }) + "\n");

  const f = await footprintOf("t1");
  assert.deepEqual(f.files.map((x) => x.abs).sort(), [output, untracked].sort(), "the committed file is the project's now");
  assert.deepEqual(f.uploads.map((u) => u.name), ["batch-only"], "an upload the other conversation was sent too stays");
  assert.equal(f.records, 3, "its transcript, its journal and its checkpoint");

  await assert.rejects(clearFootprint("t1"), /deleted/, "nothing goes while the conversation is still in your history");
  assert.ok(existsSync(output));

  removeConversation("t1");
  await clearFootprint("t1");
  for (const p of [output, untracked, "camp/uploads/batch-only", "camp/runs/run-a_scribe.json", "camp/ops/run-a_scribe.jsonl", "camp/checkpoints/run-a"]) assert.ok(!existsSync(p), `${p} went`);
  for (const p of [tracked, theirs, "camp/uploads/batch-shared", "camp/checkpoints/run-b"]) assert.ok(existsSync(p), `${p} stayed`);
});

test("a file changed since its run left it stays, and so does one with no record of how it was left", async () => {
  const out = (name: string) => resolve("camp/agents/scribe/outputs", name);
  const [asLeft, edited, revised, unrecorded] = ["as-left.md", "edited.md", "revised.md", "unrecorded.md"].map(out);
  for (const run of ["run-c", "run-d", "run-e"]) turn("t3", run);
  made("run-c", [asLeft, edited, revised]);
  made("run-d", [revised], { text: "second draft", existed: true }); // a later run of the same conversation went on with it
  made("run-e", [unrecorded], { record: false }); // a checkpoint from before how a run left a file was kept
  appendFileSync(edited, " and my own notes");

  const f = await footprintOf("t3");
  assert.deepEqual(f.files.map((x) => x.abs).sort(), [asLeft, revised].sort(), "only what is still as the conversation's runs left it is listed");
  assert.equal(f.changed, 2, "the two that stay are counted, for the confirmation to say so");

  removeConversation("t3");
  await clearFootprint("t3");
  for (const p of [asLeft, revised]) assert.ok(!existsSync(p), `${p} went`);
  assert.equal(readFileSync(edited, "utf8"), "x and my own notes", "the edited file is kept as it is");
  assert.ok(existsSync(unrecorded), "with nothing to tell it by, the file is kept");
});
