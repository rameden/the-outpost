// The lossless check: every backticked span, flag, path and number in the lines a draft replaces is
// still in the draft (or in the skill its steps went to), and what isn't is named.
import { test } from "node:test";
import assert from "node:assert/strict";
import { lossless, specificsOf } from "./lossless.service.ts";

test("the specifics of a line: spans, flags, paths and numbers, each once", () => {
  assert.deepEqual(specificsOf("- 2026-12-04 Sign with `git commit -S`, then push --force-with-lease to your own branch"), ["git commit -S", "--force-with-lease"]);
  assert.deepEqual(specificsOf("Keep src/stores/rules.store.ts short; the outposts live in ~/Outposts (see #376)"), ["src/stores/rules.store.ts", "~/Outposts", "#376"]);
  assert.deepEqual(specificsOf("Quiet for 8 weeks, then 0.72 by meaning and 80% approval"), ["8", "0.72", "80"]);
  assert.deepEqual(specificsOf("Decided 12/05/2026: run -S, never -s"), ["-S", "-s", "12", "05", "2026"], "a date's numbers, not a path");
  assert.deepEqual(specificsOf("Check config.json and README.md"), ["config.json", "README.md"]);
  assert.deepEqual(specificsOf("Answer plainly, and lead with the answer"), [], "nothing specific to lose");
});

test("a draft that keeps them all passes, however it's worded", () => {
  const sources = ["Sign every commit: `git commit -S`", "After an amend, push with --force-with-lease (never plain --force)"];
  assert.deepEqual(lossless(sources, "Sign each commit (`git commit -S`); after amending, --force-with-lease, never --force"), { ok: true, missing: [] });
  assert.ok(lossless(sources, "Sign with git commit -S; amend then push --force-with-lease, never --force").ok, "backticks around a span don't matter");
});

test("what's missing is reported, source by source", () => {
  const r = lossless(["Run tests/lint/types before 3 o'clock", "Use -S on every commit to src/app.ts"], "Run the checks before reporting, and sign commits");
  assert.equal(r.ok, false);
  assert.deepEqual(r.missing, ["tests/lint/types", "3", "src/app.ts", "-S"]);
});

test("near misses don't count: a flag's case, a number inside a bigger one, a path cut short", () => {
  assert.deepEqual(lossless(["Sign with -S"], "Sign with -s").missing, ["-S"]);
  assert.deepEqual(lossless(["Wait 8 weeks"], "Wait 80 weeks").missing, ["8"]);
  assert.deepEqual(lossless(["Wait 8 weeks"], "Wait 8.5 weeks").missing, ["8"]);
  assert.deepEqual(lossless(["Edit src/stores/rules.store.ts"], "Edit rules.store.ts").missing, ["src/stores/rules.store.ts"]);
  assert.deepEqual(lossless(["--force-with-lease only"], "--force only").missing, ["--force-with-lease"]);
  assert.ok(lossless(["See #376"], "See 376").ok, "a pull request's number with or without its #");
});

test("a specific moved to the skill the steps went to is still kept", () => {
  const sources = ["Amend a signed commit: `git commit --amend -S --no-edit`, then `git push --force-with-lease`"];
  assert.equal(lossless(sources, "Amend signed commits with the signed-amend skill").ok, false);
  assert.deepEqual(lossless(sources, "Amend signed commits with the signed-amend skill", "1. `git commit --amend -S --no-edit`\n2. `git push --force-with-lease`"), { ok: true, missing: [] });
});

test("an update may leave out what it replaces on purpose (superseded), and only that", () => {
  const sources = ["The dev server runs on port 3000", "The dev server runs on port 8080 now"];
  assert.deepEqual(lossless(sources, "The dev server runs on port 8080", undefined, ["3000"]), { ok: true, missing: [] });
  assert.deepEqual(lossless(sources, "The dev server runs on port 8080"), { ok: false, missing: ["3000"] }, "without it, the old port is missing");
  assert.deepEqual(lossless(["Run it on port 3000 with --watch"], "Run it on port 8080", undefined, ["3000"]), { ok: false, missing: ["--watch"] }, "the rest still counts");
  assert.ok(lossless(sources, "The dev server runs on port 8080", undefined, ["`3000`"]).ok, "backticks around one don't matter");
});
