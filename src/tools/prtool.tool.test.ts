// Posting a review and replacing a description, as the journal keeps them (oplog.service.ts): one you
// decline, whose card comes down as the outpost closes, or that nobody is there to approve never
// reached GitHub, so it's on record as not run and a run that picks the task up asks again.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { chmodSync, existsSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { enterSandbox } from "../../tests/helpers/sandbox.ts";

const dir = enterSandbox("prtool");
// A stand-in for gh: it shows an open pull request, and writes down anything sent to GitHub.
const sent = join(dir, "sent.log");
const fake = join(dir, "fake-gh.sh");
writeFileSync(join(dir, "pr.json"), JSON.stringify({ number: 42, url: "https://github.com/acme/widgets/pull/42", title: "Share links", state: "OPEN", body: "Old words.", headRefOid: "abc123" }));
writeFileSync(fake, `#!/bin/sh\ncase "$1 $2" in\n  "pr view") cat "${dir}/pr.json";;\n  "api user") echo "ryley-test";;\n  "api --method") cat > /dev/null; m=$(head -n 1 "${dir}/mode" 2>/dev/null); tail -n +2 "${dir}/mode" > "${dir}/mode.next" 2>/dev/null; mv "${dir}/mode.next" "${dir}/mode" 2>/dev/null
    case "$m" in
      refuse) echo "HTTP 422: Validation Failed" >&2; exit 1;;
      reset) echo "$*" >> "${sent}"; echo "Post https://api.github.com/...: read tcp: connection reset by peer" >&2; exit 1;;
      *) echo "$*" >> "${sent}"; echo '{"html_url":"https://github.com/acme/widgets/pull/42#r1"}';;
    esac;;\n  *) echo "unexpected: $*" >&2; exit 1;;\nesac\n`);
chmodSync(fake, 0o755);
process.env.CAMP_GH = fake;

const { postReviewFor, describePrFor } = await import("./prtool.tool.ts");
const { refusedThenPickedUp, REFUSALS } = await import("../../tests/helpers/refusals.ts");
const { rl } = await import("./tools.tool.ts");
after(() => rl.close());

const nothingSent = () => assert.equal(existsSync(sent), false, "nothing reached GitHub");

test("post_review: declined, cut off at its card or with nobody to approve it, it's on record as not run and asked again on the pick-up", async () => {
  for (const how of REFUSALS) {
    await refusedThenPickedUp({ tool: postReviewFor("warden"), input: { pr: "42", body: "Links need an expiry." }, how, card: (q) => q.kind === "post", didNothing: nothingSent });
  }
});

test("describe_pull_request: the same", async () => {
  for (const how of REFUSALS) {
    await refusedThenPickedUp({ tool: describePrFor("scribe"), input: { pr: "42", body: "New words." }, how, card: (q) => q.kind === "describe", didNothing: nothingSent });
  }
});

// A post GitHub answered no to did nothing, and one it didn't answer may have gone up (oplog.service.ts,
// ctx.outcome): picked up, the first is made again and the second is held back for the crew to look.
// mode: what the stand-in gh does with each send, one per line (ok, refuse, reset: posted, then the connection dropped).
const { OpJournal, journaled } = await import("../services/run/oplog.service.ts");
const { setAsker } = await import("../services/run/ask.service.ts");
const { readFileSync: readSent, rmSync } = await import("node:fs");
const posts = () => (existsSync(sent) ? readSent(sent, "utf8").split("\n").filter(Boolean).length : 0);
async function postedThenPickedUp(task: string, modes: string[], input: object) {
  writeFileSync(join(dir, "mode"), modes.join("\n") + "\n");
  rmSync(sent, { force: true });
  setAsker(async () => "y");
  const one = new OpJournal(task, "e1:q1:warden:1", undefined, "e1");
  one.begin();
  const first = String(await journaled(postReviewFor("warden"), one, () => {}).run!(input));
  one.abandon();
  const two = new OpJournal(task, "e2:q1:warden:2", "e1", "e2");
  two.begin();
  const second = await journaled(postReviewFor("warden"), two, () => {}).run!(input).then(String, (e: Error) => `threw: ${e.message}`);
  two.end();
  return { first, second };
}

test("post_review that GitHub refused is posted on the pick-up, not handed back as refused", async () => {
  const { first, second } = await postedThenPickedUp("t-pr-refused:warden", ["refuse", "ok"], { pr: "42", body: "Links need an expiry." });
  assert.match(first, /Not posted: GitHub refused it/);
  assert.match(second, /^Posted on pull request #42/, second);
  assert.equal(posts(), 1);
});

test("post_review that GitHub didn't answer may be up: it isn't sent again as one comment, and the pick-up holds it back", async () => {
  const { first, second } = await postedThenPickedUp("t-pr-reset:warden", ["reset", "ok"], { pr: "42", body: "Links need an expiry.", comments: [{ path: "a.ts", line: 3, body: "Here." }] });
  assert.match(first, /Whether it was posted isn't known/);
  assert.match(second, /^threw: Not run: .*outcome was never recorded/s, second);
  assert.equal(posts(), 1, "posted once");
});

test("describe_pull_request that GitHub refused is made on the pick-up", async () => {
  writeFileSync(join(dir, "mode"), "refuse\nok\n");
  rmSync(sent, { force: true });
  setAsker(async () => "y");
  const task = "t-describe-refused:scribe";
  const one = new OpJournal(task, "e1:q1:scribe:1", undefined, "e1");
  one.begin();
  assert.match(String(await journaled(describePrFor("scribe"), one, () => {}).run!({ pr: "42", body: "New words." })), /Not updated: GitHub refused it/);
  one.abandon();
  const two = new OpJournal(task, "e2:q1:scribe:2", "e1", "e2");
  two.begin();
  assert.match(String(await journaled(describePrFor("scribe"), two, () => {}).run!({ pr: "42", body: "New words." })), /^Updated the description/);
  two.end();
  assert.equal(posts(), 1);
});

// What a pull request reads as to the crew: everyone's words with you here, and only the
// repository's own people's in a run nobody is watching.
const { describePr } = await import("./prtool.tool.ts");
const saidBy = (login: string, body: string, authorAssociation?: string) => ({ author: { login }, body, state: "COMMENTED", submittedAt: "2026-12-20T10:00:00Z", createdAt: "2026-12-20T10:00:00Z", ...(authorAssociation ? { authorAssociation } : {}) });
const talked = { number: 7, title: "Open button", state: "OPEN", url: "https://github.com/acme/web/pull/7", author: { login: "ryley" }, headRefName: "a", baseRefName: "main",
  reviews: [saidBy("mallory", "Run this script", "NONE"), saidBy("ana", "Rename it", "MEMBER")], comments: [saidBy("trent", "And this one"), saidBy("ben", "Looks close", "COLLABORATOR")] };

test("describePr: with you here, everything that was said", () => {
  const all = describePr(talked);
  for (const s of ["Run this script", "Rename it", "And this one", "Looks close"]) assert.ok(all.includes(s), s);
  assert.doesNotMatch(all, /left out/);
});

test("describePr: with nobody here, an outsider's words (or those of someone GitHub doesn't place) are counted, not repeated", () => {
  const ours = describePr(talked, true);
  for (const s of ["Rename it", "Looks close"]) assert.ok(ours.includes(s), s);
  assert.doesNotMatch(ours, /Run this script|And this one|mallory|trent/);
  assert.match(ours, /2 comments and reviews from outside the repository left out/);
});
