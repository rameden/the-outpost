import test from "node:test";
import assert from "node:assert/strict";
import { commitStart, draftFromReply, scribeAsk } from "./drafts.ts";

test("a commit message starts from the conversation's title, led by its ticket once", () => {
  assert.equal(commitStart("Open button on citations", "MP-544"), "MP-544: Open button on citations");
  assert.equal(commitStart("Work on MP-544: Open button on file citations", "MP-544"), "MP-544: Open button on file citations");
  assert.equal(commitStart("A long title cut sh…"), "A long title cut sh");
});

test("the Scribe is sent by name, told where to look and not to commit", () => {
  const ask = scribeAsk("commit", { branch: "fix-nav", link: "web", path: "/w/fix-nav", draft: { message: "Fix the nav" } });
  assert.match(ask, /^@scribe /);
  assert.match(ask, /fix-nav/);
  assert.match(ask, /commit-message skill/);
  assert.match(ask, /Don't commit/);
  const pr = scribeAsk("pr", { branch: "b", link: "web", path: "/w", draft: { title: "T", body: "## Checks\n- Passed" }, existing: 12 });
  assert.match(pr, /pull request #12/);
  assert.match(pr, /pr-description skill/);
  assert.match(pr, /## Checks/);
});

test("the draft is read from between the marker lines, the last set winning", () => {
  const reply = "I read the diff.\n\n=== commit message ===\nold\n=== end ===\n\nBetter:\n=== Commit message ===\n```\nFix the nav\n\nIt jumped on scroll.\n```\n=== end ===\n";
  assert.deepEqual(draftFromReply("commit", reply), { message: "Fix the nav\n\nIt jumped on scroll." });
  const pr = "Notes.\n=== title ===\nThe nav stays put\n=== description ===\nThe nav no longer jumps.\n\n```ts\ncode\n```\n=== end ===";
  assert.deepEqual(draftFromReply("pr", pr), { title: "The nav stays put", body: "The nav no longer jumps.\n\n```ts\ncode\n```" });
});

test("a reply without the markers gives no draft", () => {
  assert.equal(draftFromReply("commit", "Here's a message: Fix the nav"), null);
  assert.equal(draftFromReply("pr", "=== title ===\nOnly a title"), null);
  assert.equal(draftFromReply("commit", "=== commit message ===\n\n=== end ==="), null);
});
