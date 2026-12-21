// Undo and Go back put back what a run changed, and never what you did after it: a file you
// edited, deleted or added since is left as it is and named, whether the run changed it with a
// file tool or a command, and whether the run ended or the outpost went down under it.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { enterSandbox } from "../../../tests/helpers/sandbox.ts";

enterSandbox("checkpoints");
const base = realpathSync.native(mkdtempSync(join(tmpdir(), "outpost-undo-")));
after(() => rmSync(base, { recursive: true, force: true }));

const C = await import("./checkpoints.service.ts");
const { withExpedition } = await import("./context.service.ts");
const { recordTurn } = await import("../../stores/threads.store.ts");
const { forkConversation } = await import("../projects/conversations.service.ts");
const { rl } = await import("../../tools/tools.tool.ts");
rl.close();

const L = "links/web";
const CHANGED = "(changed again since)", NO_RECORD = "(no record of how the run left it)";
const wait = (ms: number) => new Promise((ok) => setTimeout(ok, ms));

// A throwaway repository, as a linked folder would be, with these files committed.
let made = 0;
function repoWith(files: Record<string, string>) {
  const repo = join(base, `r${++made}`, "web");
  mkdirSync(repo, { recursive: true });
  const git = (...args: string[]) => execFileSync("git", args, { cwd: repo, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], env: { ...process.env, GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@example.com", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@example.com" } });
  const put = (rel: string, text: string) => writeFileSync(join(repo, rel), text);
  git("init", "-q", "-b", "main");
  for (const [rel, text] of Object.entries(files)) put(rel, text);
  git("add", "-A");
  git("commit", "-q", "-m", "start");
  return {
    repo, put,
    drop: (rel: string) => rmSync(join(repo, rel)),
    at: (rel: string) => (existsSync(join(repo, rel)) ? readFileSync(join(repo, rel), "utf8") : null),
    // As write_file and edit_file change a file: the original saved first, the write recorded after.
    tool: (rel: string, text: string) => { const abs = join(repo, rel); C.beforeWrite(abs, `${L}/${rel}`); mkdirSync(dirname(abs), { recursive: true }); writeFileSync(abs, text); C.afterWrite(abs); },
    // As bash does before a command runs there.
    beforeCommand: () => C.snapshotBeforeShell(repo, () => L),
  };
}
const run = (id: string, work: () => void | Promise<void>) => withExpedition({ id }, async () => { await work(); });
const sorted = (r: { restored: string[]; skipped: string[] }) => ({ restored: [...r.restored].sort(), skipped: [...r.skipped].sort() });

test("file tools: a file you edited, deleted or added after the run is left as it is, and named", async () => {
  const r = repoWith({ "edited.txt": "original\n", "removed.txt": "original\n", "same.txt": "original\n" });
  await run("ft-1", () => {
    for (const f of ["edited.txt", "removed.txt", "same.txt"]) r.tool(f, "by the run\n");
    for (const f of ["made.txt", "made-edited.txt", "made-removed.txt"]) r.tool(f, "made by the run\n");
  });
  await C.sealSnapshots("ft-1");
  r.put("edited.txt", "by the run\nand your work after it\n");
  r.drop("removed.txt");
  r.put("made-edited.txt", "made by the run\nand your work after it\n");
  r.drop("made-removed.txt");
  r.put("yours.txt", "a new file of yours\n");

  assert.deepEqual(sorted(C.undoCheckpoint("ft-1")), {
    restored: [`${L}/made.txt`, `${L}/same.txt`],
    skipped: [`${L}/edited.txt ${CHANGED}`, `${L}/made-edited.txt ${CHANGED}`, `${L}/removed.txt ${CHANGED}`],
  });
  assert.equal(r.at("same.txt"), "original\n", "what nobody touched since is put back");
  assert.equal(r.at("made.txt"), null, "and a file the run made is taken away");
  assert.equal(r.at("edited.txt"), "by the run\nand your work after it\n", "your edit is kept");
  assert.equal(r.at("removed.txt"), null, "a file you deleted isn't brought back");
  assert.equal(r.at("made-edited.txt"), "made by the run\nand your work after it\n", "a file the run made that you worked on is kept");
  assert.equal(r.at("yours.txt"), "a new file of yours\n", "a file you added is kept");
});

test("file tools: a file a command of the run changed after the tool did is still the run's", async () => {
  const r = repoWith({ "app.txt": "original\n" });
  await run("ft-2", () => {
    r.tool("app.txt", "by the run\n");
    r.put("app.txt", "by the run, reformatted\n"); // a formatter the run ran
  });
  await C.sealSnapshots("ft-2");
  assert.deepEqual(C.undoCheckpoint("ft-2"), { restored: [`${L}/app.txt`], skipped: [] });
  assert.equal(r.at("app.txt"), "original\n");
});

test("file tools: a run the outpost went down under has each write on record already", async () => {
  const r = repoWith({ "app.txt": "original\n", "other.txt": "original\n" });
  await run("ft-3", () => { r.tool("app.txt", "by the run\n"); r.tool("other.txt", "by the run\n"); });
  // (No end of run: the outpost was killed.)
  r.put("app.txt", "by the run\nand your work after it\n");
  assert.deepEqual(C.undoCheckpoint("ft-3"), { restored: [`${L}/other.txt`], skipped: [`${L}/app.txt ${CHANGED}`] });
  assert.equal(r.at("app.txt"), "by the run\nand your work after it\n");
  assert.equal(r.at("other.txt"), "original\n");
});

test("file tools: a checkpoint from before the record was kept is left alone, and says so", () => {
  const r = repoWith({ "app.txt": "by an old run\n" });
  const dir = join(resolve(C.CHECKPOINTS_DIR), "old-1");
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "0.orig"), "original\n");
  writeFileSync(join(dir, "manifest.json"), JSON.stringify({ id: "old-1", started: new Date().toISOString(), files: [{ path: `${L}/app.txt`, abs: join(r.repo, "app.txt"), existed: true, blob: "0.orig" }] }));
  assert.deepEqual(C.undoCheckpoint("old-1"), { restored: [], skipped: [`${L}/app.txt ${NO_RECORD}`] });
  assert.equal(r.at("app.txt"), "by an old run\n");
});

test("commands: what you changed or added after the run ended is left alone", async () => {
  const r = repoWith({ "app.txt": "original\n", "other.txt": "original\n", "yours.txt": "original\n" });
  await run("sh-1", async () => {
    await r.beforeCommand();
    r.put("app.txt", "by the run's command\n");
    r.put("other.txt", "by the run's command\n");
    r.put("made.txt", "made by the run's command\n");
  });
  await C.sealSnapshots("sh-1");
  r.put("app.txt", "by the run's command\nand your work after it\n");
  r.put("yours.txt", "only you ever touched this\n");
  r.put("new-of-yours.txt", "a new file of yours\n");

  assert.deepEqual(sorted(C.undoCheckpoint("sh-1")), { restored: [`${L}/made.txt`, `${L}/other.txt`], skipped: [`${L}/app.txt ${CHANGED}`] });
  assert.equal(r.at("other.txt"), "original\n");
  assert.equal(r.at("made.txt"), null);
  assert.equal(r.at("app.txt"), "by the run's command\nand your work after it\n");
  assert.equal(r.at("yours.txt"), "only you ever touched this\n");
  assert.equal(r.at("new-of-yours.txt"), "a new file of yours\n");
});

test("commands: a run that was cut off and never sealed is left alone whole, and Undo says so", async () => {
  const r = repoWith({ "app.txt": "original\n", "yours.txt": "original\n" });
  await run("sh-2", async () => { await r.beforeCommand(); r.put("app.txt", "by the run's command\n"); });
  // (No end of run, and nothing sealed it at a start: nobody knows when it was last heard from.)
  assert.equal(C.sealCutOff("sh-2", undefined), 0);
  r.put("yours.txt", "only you ever touched this\n");
  r.put("new-of-yours.txt", "a new file of yours\n");

  assert.deepEqual(C.undoCheckpoint("sh-2"), { restored: [], skipped: [`what commands changed in ${L} ${NO_RECORD}`] });
  assert.equal(r.at("yours.txt"), "only you ever touched this\n", "a file the run never touched isn't put back");
  assert.equal(r.at("new-of-yours.txt"), "a new file of yours\n", "and a file you added isn't deleted");
  assert.equal(r.at("app.txt"), "by the run's command\n");
});

test("commands: a cut-off run is sealed at the next start, and Undo then tells its work from yours", async () => {
  const r = repoWith({ "app.txt": "original\n", "down.txt": "original\n", "later.txt": "original\n" });
  await run("sh-3", async () => {
    await r.beforeCommand();
    r.put("app.txt", "by the run's command\n");
    r.put("made.txt", "made by the run's command\n");
  });
  const lastHeard = Date.now();
  await wait(40); // (a file's time can lag the clock by a few milliseconds)
  // The outpost is down: nothing of it is running, and you work on in the folder.
  r.put("down.txt", "your work while the outpost was down\n");
  r.put("while-down.txt", "a file you added while it was down\n");
  // The next start, before the run is picked up.
  assert.equal(C.sealCutOff("sh-3", lastHeard), 1);
  assert.equal(C.sealCutOff("sh-3", lastHeard), 0, "sealed once");
  assert.ok(C.leftAt("sh-3", r.repo));
  r.put("later.txt", "your work after the start\n");
  r.put("later-new.txt", "a file you added after the start\n");

  assert.deepEqual(sorted(C.undoCheckpoint("sh-3")), { restored: [`${L}/app.txt`, `${L}/made.txt`], skipped: [`${L}/down.txt ${CHANGED}`, `${L}/while-down.txt ${CHANGED}`] });
  assert.equal(r.at("app.txt"), "original\n", "what the cut-off run's command changed is put back");
  assert.equal(r.at("made.txt"), null);
  assert.equal(r.at("down.txt"), "your work while the outpost was down\n");
  assert.equal(r.at("while-down.txt"), "a file you added while it was down\n");
  assert.equal(r.at("later.txt"), "your work after the start\n");
  assert.equal(r.at("later-new.txt"), "a file you added after the start\n");
});

// "Go back to here…", as the page asks for it: every later run in the conversation is undone.
const turn = (thread: string, expedition: string, status: string) => recordTurn({ thread, expedition, agent: "artificer", direct: true, task: expedition, reply: status === "done" ? "ok" : "", status } as any);
const went = (f: ReturnType<typeof forkConversation>) => { assert.ok(!("error" in f), JSON.stringify(f)); return sorted(f as { restored: string[]; skipped: string[] }); };

test("Go back: your edits to a file a later run's tools changed are kept", async () => {
  const r = repoWith({ "app.txt": "original\n", "other.txt": "original\n" });
  turn("gb-a", "gb-a1", "done");
  await run("gb-a2", () => { r.tool("app.txt", "by edit_file\n"); r.tool("other.txt", "by edit_file\n"); });
  await C.sealSnapshots("gb-a2");
  turn("gb-a", "gb-a2", "done");
  r.put("app.txt", "by edit_file\nyour work after the run\n");

  assert.deepEqual(went(forkConversation("gb-a1", { rewind: true })), { restored: [`${L}/other.txt`], skipped: [`${L}/app.txt ${CHANGED}`] });
  assert.equal(r.at("app.txt"), "by edit_file\nyour work after the run\n");
  assert.equal(r.at("other.txt"), "original\n");
});

test("Go back past a run the outpost went down under: the folder isn't put back, and your files stay", async () => {
  const r = repoWith({ "app.txt": "original\n", "yours.txt": "original\n" });
  turn("gb-b", "gb-b1", "done");
  await run("gb-b2", async () => { await r.beforeCommand(); r.put("app.txt", "by the run's command\n"); });
  turn("gb-b", "gb-b2", "interrupted"); // what the next start writes for a run the outpost was killed under
  const lastHeard = Date.now();
  await wait(40);
  C.sealCutOff("gb-b2", lastHeard); // that start
  // The run is picked up, as a run of its own, and finishes; then you work on.
  await run("gb-b3", async () => { await r.beforeCommand(); r.put("more.txt", "made by the run that picked it up\n"); });
  await C.sealSnapshots("gb-b3");
  turn("gb-b", "gb-b3", "done");
  r.put("yours.txt", "only you ever touched this\n");
  r.put("new.txt", "a new file of yours\n");

  assert.deepEqual(went(forkConversation("gb-b1", { rewind: true })), { restored: [`${L}/app.txt`, `${L}/more.txt`], skipped: [] });
  assert.equal(r.at("app.txt"), "original\n", "both runs' own changes are put back");
  assert.equal(r.at("more.txt"), null);
  assert.equal(r.at("yours.txt"), "only you ever touched this\n");
  assert.equal(r.at("new.txt"), "a new file of yours\n");
});

test("Go back past a cut-off run nothing sealed: left alone, and said", async () => {
  const r = repoWith({ "app.txt": "original\n", "yours.txt": "original\n" });
  turn("gb-c", "gb-c1", "done");
  await run("gb-c2", async () => { await r.beforeCommand(); r.put("app.txt", "by the run's command\n"); });
  turn("gb-c", "gb-c2", "interrupted");
  r.put("yours.txt", "only you ever touched this\n");
  r.put("new.txt", "a new file of yours\n");

  assert.deepEqual(went(forkConversation("gb-c1", { rewind: true })), { restored: [], skipped: [`what commands changed in ${L} ${NO_RECORD}`] });
  assert.equal(r.at("yours.txt"), "only you ever touched this\n");
  assert.equal(r.at("new.txt"), "a new file of yours\n");
});
