// A write is whole or the old file stands, and what couldn't be read isn't saved over.
//
// State is private: what's written here is 0600 in 0700 folders, and an outpost from before that
// has its camp/ tightened once at start, without following a link or touching what's outside it.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, lstatSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { appendLine, noteUnread, readJsonFile, readJsonl, tightenStateFolder, unreadFiles, UnreadableFile, writeAtomic, writeJsonAtomic } from "./atomic.ts";

const modeOf = (path: string) => statSync(path).mode & 0o7777;
const temp = () => mkdtempSync(join(tmpdir(), "atomic-modes-"));

test("a new state file is 0600, and the folders made for it 0700", () => {
  const root = temp();
  try {
    const file = join(root, "camp", "runs", "r1", "state.json");
    writeJsonAtomic(file, { ok: true });
    assert.equal(modeOf(file), 0o600);
    assert.equal(modeOf(join(root, "camp")), 0o700);
    assert.equal(modeOf(join(root, "camp", "runs")), 0o700);
    assert.equal(modeOf(join(root, "camp", "runs", "r1")), 0o700);

    const log = join(root, "camp", "logs", "feed.jsonl");
    appendLine(log, "{}");
    assert.equal(modeOf(log), 0o600);
    assert.equal(modeOf(join(root, "camp", "logs")), 0o700);

    // A rewrite of an old 0644 file comes out 0600; a mode asked for is still the one given.
    const old = join(root, "camp", "old.json");
    writeFileSync(old, "{}", { mode: 0o644 });
    chmodSync(old, 0o644);
    writeAtomic(old, "{}\n");
    assert.equal(modeOf(old), 0o600);
    writeAtomic(old, "{}\n", { mode: 0o400 });
    assert.equal(modeOf(old), 0o400);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("start-up tightens an old outpost's camp/ once, keeps stricter modes and never follows a link out", () => {
  const outpost = temp();
  try {
    const camp = join(outpost, "camp");
    mkdirSync(join(camp, "runs"), { recursive: true });
    const put = (path: string, mode: number) => { writeFileSync(path, "x"); chmodSync(path, mode); };
    put(join(camp, "feed.jsonl"), 0o644);
    put(join(camp, "runs", "deep.json"), 0o644);
    put(join(camp, ".token"), 0o600);
    put(join(camp, "readonly.json"), 0o400);
    put(join(camp, "tool.sh"), 0o755);
    chmodSync(join(camp, "runs"), 0o755);
    chmodSync(camp, 0o755);
    // Outside the state folder: a linked repository's file, reached from camp/ by a symlink, and the outpost's own folder.
    const repo = join(outpost, "repo");
    mkdirSync(repo);
    put(join(repo, "README.md"), 0o644);
    symlinkSync(repo, join(camp, "linked"));
    symlinkSync(join(repo, "README.md"), join(camp, "readme-link"));
    chmodSync(outpost, 0o755);

    assert.equal(tightenStateFolder(camp), true);
    assert.equal(modeOf(camp), 0o700);
    assert.equal(modeOf(join(camp, "runs")), 0o700);
    assert.equal(modeOf(join(camp, "feed.jsonl")), 0o600);
    assert.equal(modeOf(join(camp, ".token")), 0o600);
    assert.equal(modeOf(join(camp, "readonly.json")), 0o400, "a stricter mode is kept");
    assert.equal(modeOf(join(camp, "tool.sh")), 0o700, "owner's execute bit is kept");
    // Not walked: camp/ at 0700 already keeps everyone else out of it.
    assert.equal(modeOf(join(camp, "runs", "deep.json")), 0o644);
    // Nothing outside camp/ changed, through a link or otherwise.
    assert.equal(modeOf(repo), 0o755);
    assert.equal(modeOf(join(repo, "README.md")), 0o644);
    assert.equal(modeOf(outpost), 0o755);
    assert.ok(lstatSync(join(camp, "linked")).isSymbolicLink());

    // Once done, a later start finds camp/ private and does nothing more.
    chmodSync(join(camp, "feed.jsonl"), 0o644);
    assert.equal(tightenStateFolder(camp), false);
    assert.equal(modeOf(join(camp, "feed.jsonl")), 0o644);
  } finally { rmSync(outpost, { recursive: true, force: true }); }
});

test("no camp/ yet, or a camp/ that is a link, is left alone", () => {
  const outpost = temp();
  try {
    assert.equal(tightenStateFolder(join(outpost, "camp")), false);
    const elsewhere = join(outpost, "elsewhere");
    mkdirSync(elsewhere);
    chmodSync(elsewhere, 0o755);
    symlinkSync(elsewhere, join(outpost, "camp"));
    assert.equal(tightenStateFolder(join(outpost, "camp")), false);
    assert.equal(modeOf(elsewhere), 0o755);
  } finally { rmSync(outpost, { recursive: true, force: true }); }
});

// What a full disk does, forced with a limit on how big a file the process may write: the first write
// puts down what fits and says so without failing, and only the next one fails.
test("a write that only partly fits throws, and the old file stays whole", () => {
  const root = temp();
  try {
    const file = join(root, "threads.json");
    const old = JSON.stringify({ kept: "o".repeat(300_000) });
    writeFileSync(file, old);
    const script = join(root, "write.mts");
    writeFileSync(script, `
      import { writeAtomic } from ${JSON.stringify(join(import.meta.dirname, "atomic.ts"))};
      process.on("SIGXFSZ", () => {});
      try { writeAtomic(${JSON.stringify(file)}, "n".repeat(900_000)); console.log("SAVED"); }
      catch (err) { console.log("THREW " + err.code); }`);
    const ran = spawnSync("sh", ["-c", `ulimit -f 400; exec "$0" --import tsx "$1"`, process.execPath, script], { encoding: "utf8", cwd: join(import.meta.dirname, "..", "..") });
    assert.match(ran.stdout, /^THREW EFBIG/, ran.stderr);
    assert.equal(readFileSync(file, "utf8"), old);
    assert.deepEqual(readdirSync(root).filter((n) => n.includes(".tmp-")), [], "no half-written file is left beside it");
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("only a missing file is an empty one: one that can't be opened throws, and isn't saved over until it's read", () => {
  const root = temp();
  try {
    const file = join(root, "notes.json");
    assert.deepEqual(readJsonFile(file, []), []);
    const notes = Array.from({ length: 20 }, (_, n) => ({ n }));
    writeJsonAtomic(file, notes);
    chmodSync(file, 0o000);
    assert.throws(() => readJsonFile(file, []), { code: "EACCES" });
    assert.throws(() => writeJsonAtomic(file, [{ n: 99 }]), /couldn't be read .* wasn't saved over/);
    chmodSync(file, 0o600);
    assert.throws(() => writeJsonAtomic(file, [{ n: 99 }]), /wasn't saved over/, "what's being saved was still made without what's in the file");
    assert.deepEqual(readJsonFile(file, []), notes);
    writeJsonAtomic(file, [...notes, { n: 20 }]);
    assert.equal((readJsonFile(file, []) as unknown[]).length, 21);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("a file that can't be opened is listed with why until it can be, and listing it doesn't let anything be saved over it", () => {
  const root = temp();
  try {
    const file = join(root, "notes.json"), log = join(root, "log.jsonl");
    const listed = () => unreadFiles().filter((f) => f.path.startsWith(root)).map((f) => f.path).sort();
    writeJsonAtomic(file, [1]);
    writeFileSync(log, "{}\n");
    chmodSync(file, 0o000); chmodSync(log, 0o000);
    assert.throws(() => readJsonFile(file, []), (e: unknown) => e instanceof UnreadableFile && e.path === file && e.message.startsWith(`${file} couldn't be read (EACCES`));
    // (A log isn't guarded, being only added to: whoever carries on without it has it listed.)
    assert.throws(() => readJsonl(log), (e: unknown) => { noteUnread(log, e); return e instanceof UnreadableFile; });
    assert.deepEqual(listed(), [log, file].sort());
    assert.match(unreadFiles().find((f) => f.path === file)!.why, /EACCES/);
    chmodSync(file, 0o600);
    assert.deepEqual(listed(), [log], "one that's mended is off the list at the next look");
    assert.throws(() => writeJsonAtomic(file, [2]), /wasn't saved over/, "but what was made without it still isn't saved over it");
    rmSync(log, { force: true });
    assert.deepEqual(listed(), [], "nor is one that's gone");
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("a damaged file that can't be copied aside isn't saved over: it's the only one there is", () => {
  const root = temp();
  try {
    const file = join(root, "jobs.json");
    writeFileSync(file, "[{,]");
    chmodSync(root, 0o500);
    assert.deepEqual(readJsonFile(file, []), []);
    chmodSync(root, 0o700);
    assert.throws(() => writeJsonAtomic(file, []), /wasn't saved over/);
    assert.equal(readFileSync(file, "utf8"), "[{,]");
    assert.deepEqual(readJsonFile(file, []), []); // the copy can be made now
    writeJsonAtomic(file, []);
    assert.equal(readdirSync(root).filter((n) => n.startsWith("jobs.json.damaged-")).length, 1);
  } finally { chmodSync(root, 0o700); rmSync(root, { recursive: true, force: true }); }
});

test("a line torn by another process after this one has appended doesn't take the next one with it", () => {
  const root = temp();
  try {
    const log = join(root, "feed.jsonl");
    appendLine(log, '{"n":1}');
    writeFileSync(log, '{"n":2,"text":"cut off he', { flag: "a" });
    appendLine(log, '{"n":3}');
    appendLine(log, '{"n":4}');
    assert.deepEqual(readJsonl<{ n: number }>(log).map((l) => l.n), [1, 3, 4]);
  } finally { rmSync(root, { recursive: true, force: true }); }
});
