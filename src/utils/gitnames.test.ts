// Names as git prints them, checked against git itself.
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { diffNames, gitName, plainHeaders } from "./gitnames.ts";

const dir = mkdtempSync(join(tmpdir(), "outpost-gitnames-"));
const git = (...args: string[]) => execFileSync("git", args, { cwd: dir, encoding: "utf8" });
const NAMES = ["plain.md", "two words.md", "caf\u00e9.md", "\u65e5\u672c.md", "\u{1f3d5}.md", 'a "b" c.md', "back\\slash.md", "tab\tnew\nline.md", "cl\u00e9s/.env"];
git("init", "-q");
mkdirSync(join(dir, "cl\u00e9s"));
for (const n of NAMES) writeFileSync(join(dir, n), "-- \"text\"\n");
git("add", "-A");

test("a quoted name is read back as the file's own", () => {
  assert.deepEqual(git("-c", "core.quotePath=true", "ls-files").split("\n").filter(Boolean).map(gitName).sort(), [...NAMES].sort());
  assert.equal(gitName('"'), '"');
});

test("a diff's headers give the names, and its text is left as it is", () => {
  const diff = git("-c", "core.quotePath=true", "diff", "--cached", "--src-prefix=a/", "--dst-prefix=b/");
  assert.deepEqual(diff.split(/^(?=diff --git )/m).map((p) => diffNames(p)?.[1]).sort(), [...NAMES].sort());
  const plain = plainHeaders(diff);
  for (const n of NAMES) assert.ok(plain.includes(`\n+++ b/${n}\n`), n);
  git("-c", "user.name=t", "-c", "user.email=t@t", "commit", "-qm", "x");
  writeFileSync(join(dir, "plain.md"), "");
  assert.ok(plainHeaders(git("diff")).includes('\n--- "text"\n'), "a removed line that looks like a header");
  writeFileSync(join(dir, "caf\u00e9.md"), "\0");
  assert.ok(plainHeaders(git("-c", "core.quotePath=true", "diff", "--src-prefix=a/", "--dst-prefix=b/")).includes("\nBinary files a/caf\u00e9.md and b/caf\u00e9.md differ\n"));
});
