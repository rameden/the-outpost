// State is private: what's written here is 0600 in 0700 folders, and an outpost from before that
// has its camp/ tightened once at start, without following a link or touching what's outside it.
import { test } from "node:test";
import assert from "node:assert/strict";
import { chmodSync, mkdirSync, mkdtempSync, rmSync, statSync, lstatSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { appendLine, tightenStateFolder, writeAtomic, writeJsonAtomic } from "./atomic.ts";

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
