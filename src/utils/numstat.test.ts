// What git's own counts read as, from a repository made here: an edited file, a moved one, a binary
// one, and names git would quote without -z.
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { numstat } from "./numstat.ts";

test("each changed file with its lines: an edit, a move with the name it had, a binary file, and a name with a tab in it", () => {
  const dir = mkdtempSync(join(tmpdir(), "numstat-"));
  const git = (...args: string[]) => execFileSync("git", ["-c", "user.name=T", "-c", "user.email=t@example.com", "-c", "commit.gpgsign=false", ...args], { cwd: dir, encoding: "utf8" });
  const write = (name: string, text: string | Buffer) => writeFileSync(join(dir, name), text);
  const lines = Array.from({ length: 20 }, (_, i) => `line ${i}`);
  try {
    git("init", "-q");
    mkdirSync(join(dir, "sub"));
    write("edited.txt", "a\nb\nc\n"); write("before.txt", lines.join("\n") + "\n"); write("two\tparts.txt", "x\n");
    git("add", "-A"); git("commit", "-qm", "one");
    write("edited.txt", "a\nB\nc\nd\n"); write("two\tparts.txt", "x\ny\n"); write("blob.bin", Buffer.from([0, 1, 2, 0]));
    renameSync(join(dir, "before.txt"), join(dir, "sub/after.txt"));
    write("sub/after.txt", [...lines, "one more"].join("\n") + "\n");
    git("add", "-A"); git("commit", "-qm", "two");
    const got = numstat(git("diff", "-M", "--numstat", "-z", "HEAD~1", "HEAD")).sort((a, b) => (a.path < b.path ? -1 : 1));
    assert.deepEqual(got, [
      { path: "blob.bin", added: 0, removed: 0, binary: true },
      { path: "edited.txt", added: 2, removed: 1, binary: false },
      { path: "sub/after.txt", was: "before.txt", added: 1, removed: 0, binary: false },
      { path: "two\tparts.txt", added: 1, removed: 0, binary: false },
    ]);
    assert.deepEqual(numstat(""), []);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
