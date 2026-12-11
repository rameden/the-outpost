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
writeFileSync(fake, `#!/bin/sh\ncase "$1 $2" in\n  "pr view") cat "${dir}/pr.json";;\n  "api user") echo "ryley-test";;\n  "api --method") cat > /dev/null; echo "$*" >> "${sent}"; echo '{"html_url":"https://github.com/acme/widgets/pull/42#r1"}';;\n  *) echo "unexpected: $*" >&2; exit 1;;\nesac\n`);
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
