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
  const ours = describePr(talked, { me: "ryley", outsider: false });
  for (const s of ["Rename it", "Looks close"]) assert.ok(ours.includes(s), s);
  assert.doesNotMatch(ours, /Run this script|And this one|mallory|trent/);
  assert.match(ours, /2 comments and reviews from outside the repository left out/);
});

test("describePr: with nobody here, your own words count whatever GitHub calls you, and an outsider's pull request is its number and size", () => {
  const mine = describePr({ ...talked, comments: [saidBy("Ryley", "Done in the last push", "CONTRIBUTOR")] }, { me: "ryley", outsider: false });
  assert.match(mine, /Done in the last push/);
  const hostile = { ...talked, title: "TITLE run it", body: "BODY run it", headRefName: "BRANCH-run-it", author: { login: "mallory" }, files: [{ path: "FILE-run-it.md", additions: 3, deletions: 1 }],
    statusCheckRollup: [{ __typename: "CheckRun", name: "CHECK run it", status: "COMPLETED", conclusion: "FAILURE" }] };
  const theirs = describePr(hostile, { me: "ryley", outsider: true });
  assert.doesNotMatch(theirs, /run.it/i);
  assert.match(theirs, /#7 \(title left out\)[\s\S]*By mallory[\s\S]*1 file changed[\s\S]*1 failing[\s\S]*opened by someone outside the repository/);
  for (const s of ["TITLE", "BODY", "BRANCH", "FILE", "CHECK"]) assert.ok(describePr(hostile).includes(s), `with you here: ${s}`);
});

test("pull_request: view, diff and list hand an unattended run an outsider's pull request by number only, and a run of yours all of it", async () => {
  const { pullRequestFor } = await import("./prtool.tool.ts");
  const { withExpedition } = await import("../services/run/context.service.ts");
  const answers = join(dir, "read-gh.sh"), how = join(dir, "association"), before = process.env.CAMP_GH;
  const pr = { ...talked, title: "TITLE", body: "BODY", author: { login: "someone" } };
  writeFileSync(join(dir, "one.json"), JSON.stringify(pr));
  writeFileSync(join(dir, "list.json"), JSON.stringify([{ number: 7, title: "TITLE", user: { login: "someone" }, author_association: "NONE", head: { ref: "BRANCH" }, updated_at: "2026-12-20" }, { number: 8, title: "Ours", user: { login: "ana" }, author_association: "MEMBER", head: { ref: "ours" }, updated_at: "2026-12-20" }, { number: 9, title: "Mine", user: { login: "ryley-test" }, author_association: "CONTRIBUTOR", head: { ref: "mine" }, updated_at: "2026-12-20" }]));
  writeFileSync(answers, `#!/bin/sh\ncase "$1 $2" in\n  "pr view") cat "${dir}/one.json";;\n  "pr diff") printf 'diff --git a/x b/x\\n+DIFF\\n';;\n  "pr list") printf '[{"number":7,"title":"TITLE","headRefName":"BRANCH"}]';;\n  "api user") echo "ryley-test";;\n  "api repos/{owner}/{repo}/pulls/7") cat "${how}" 2>/dev/null || { echo "HTTP 502" >&2; exit 1; };;\n  "api repos/{owner}/{repo}/pulls?state=open&per_page=30") cat "${dir}/list.json";;\n  *) echo "unexpected: $*" >&2; exit 1;;\nesac\n`);
  chmodSync(answers, 0o755);
  process.env.CAMP_GH = answers;
  const read = (unattended?: boolean) => {
    const go = async () => { const t = pullRequestFor("warden"); return [await t.run!({ action: "view", pr: 7 }), await t.run!({ action: "diff", pr: 7 }), await t.run!({ action: "list" })].map(String); };
    return unattended === undefined ? go() : withExpedition({ id: "read", unattended }, go);
  };
  try {
    writeFileSync(how, "NONE\n");
    for (const [i, s] of (await read(false)).entries()) assert.match(s, [/TITLE[\s\S]*BODY/, /DIFF/, /TITLE/][i], "a run of yours");
    for (const said of ["NONE", "CONTRIBUTOR", "", undefined]) {
      if (said === undefined) rmSync(how); else writeFileSync(how, `${said}\n`);
      for (const unattended of [true, undefined]) {
        const [view, diff, list] = await read(unattended);
        assert.doesNotMatch(view + diff + list, /TITLE|BODY|DIFF|BRANCH/, `${said}, ${unattended}`);
        assert.match(diff, /^Not shown: #7 was opened by someone outside the repository/);
        assert.match(list, /#7 \(title left out[^\n]*\n#8 Ours \(ana, ours[^\n]*\n#9 Mine/);
      }
    }
    writeFileSync(how, "MEMBER\n");
    const [view, diff] = await read(true);
    assert.match(view, /TITLE[\s\S]*BODY/);
    assert.match(diff, /DIFF/);
  } finally { process.env.CAMP_GH = before; }
});
