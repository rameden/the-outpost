// Slack's markup in a message's text, read into parts and into plain words.
import { test } from "node:test";
import assert from "node:assert/strict";
import { slackDate, slackParts, slackPlain } from "./slackmrkdwn.ts";

test("people, channels and everyone at once read as names; a mention without a name takes the one that's known", () => {
  assert.equal(slackPlain("<@U03INESVALE|Ines Vale> can you ask in <#C02LAMPR00M|lamp-room>? <!here>"), "@Ines Vale can you ask in #lamp-room? @here");
  assert.equal(slackPlain("<@U02M1L0TRNT> and <@U04OREN0AKS>", (id) => (id === "U02M1L0TRNT" ? "Milo Trent" : undefined)), "@Milo Trent and @U04OREN0AKS");
  assert.equal(slackPlain("<#C01HARB0UR> <!channel> <!everyone> <!subteam^S01KEEPERS|@keepers> <!subteam^S01KEEPERS>"), "#C01HARB0UR @channel @everyone @keepers @group");
  assert.equal(slackPlain("Back <!date^1773504415^{date_short}|Mar 14, 2026>."), "Back Mar 14, 2026.");
  assert.deepEqual(slackParts("<@U03INESVALE|Ines Vale> hi"), [{ kind: "user", id: "U03INESVALE", text: "@Ines Vale" }, { kind: "text", text: " hi" }]);
});

test("a link is its label and its address; one that is its own label is said once", () => {
  assert.equal(slackPlain("See <https://quay.example/rota?week=11&amp;view=all|this week's rota>."), "See this week's rota (https://quay.example/rota?week=11&view=all).");
  assert.equal(slackPlain("<https://quay.example/tides|https://quay.example/tides> and <https://quay.example/a>"), "https://quay.example/tides and https://quay.example/a");
  assert.equal(slackPlain("Write to <mailto:ada.finch@quay.example|Ada> or <mailto:milo.trent@quay.example>"), "Write to Ada (mailto:ada.finch@quay.example) or milo.trent@quay.example");
  assert.deepEqual(slackParts("<https://quay.example/a|the page>"), [{ kind: "link", url: "https://quay.example/a", text: "the page" }]);
});

test("the three characters Slack writes as entities are put back, once; anything else in brackets stays as it is", () => {
  assert.equal(slackPlain("fish &amp; chips &lt;soon&gt; &amp;lt; :fish:"), "fish & chips <soon> &lt; :fish:");
  assert.equal(slackPlain("a <javascript:alert(1)|link> and <not markup>"), "a <javascript:alert(1)|link> and <not markup>");
  assert.deepEqual(slackParts("a <javascript:alert(1)|link>").map((p) => p.kind), ["text"], "no link is made of an address that isn't the web's or mail's");
  assert.equal(slackPlain(""), "");
  assert.equal(slackPlain("*bold* _it_ `code`"), "*bold* _it_ `code`");
});

test("a message's ts says when it was sent", () => {
  assert.equal(slackDate("1773504415.791319")?.toISOString(), "2026-03-14T16:06:55.000Z");
  assert.equal(slackDate("1773504415791319"), null);
});
