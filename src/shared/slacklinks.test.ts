// A Slack link is read as the message, thread or channel it points at; anything else on slack.com,
// and anything that only looks like Slack, is left alone.
import { test } from "node:test";
import assert from "node:assert/strict";
import { isSlackChannel, isSlackTs, parseSlackLink, slackLines, slackLinksIn } from "./slacklinks.ts";

const MESSAGE = "https://quay.slack.com/archives/C01HARB0UR/p1712345678901234";

test("a message's link is its channel and its ts, the p number with its dot put back", () => {
  assert.deepEqual(parseSlackLink(MESSAGE), { url: MESSAGE, host: "quay.slack.com", channel: "C01HARB0UR", ts: "1712345678.901234" });
  assert.equal(parseSlackLink(`  ${MESSAGE}  `)?.ts, "1712345678.901234");
  assert.equal(parseSlackLink("https://quay.enterprise.slack.com/archives/G01PR1VATE/p1712345678901234")?.channel, "G01PR1VATE");
});

test("a reply's link names the thread it's in; a thread_ts that isn't one is left out", () => {
  const reply = `${MESSAGE}?thread_ts=1712340000.000100&cid=C01HARB0UR`;
  assert.deepEqual(parseSlackLink(reply), { url: reply, host: "quay.slack.com", channel: "C01HARB0UR", ts: "1712345678.901234", threadTs: "1712340000.000100" });
  assert.equal(parseSlackLink(`${MESSAGE}?thread_ts=yesterday`)?.threadTs, undefined);
});

test("a channel's link, and the app's own address for one, is the channel alone", () => {
  assert.deepEqual(parseSlackLink("https://quay.slack.com/archives/C01HARB0UR"), { url: "https://quay.slack.com/archives/C01HARB0UR", host: "quay.slack.com", channel: "C01HARB0UR" });
  assert.deepEqual(parseSlackLink("https://app.slack.com/client/T01QUAY00/C01HARB0UR"), { url: "https://app.slack.com/client/T01QUAY00/C01HARB0UR", host: "app.slack.com", channel: "C01HARB0UR" });
  const thread = "https://app.slack.com/client/T01QUAY00/C01HARB0UR/thread/C01HARB0UR-1712345678.901234";
  assert.deepEqual(parseSlackLink(thread), { url: thread, host: "app.slack.com", channel: "C01HARB0UR", ts: "1712345678.901234", threadTs: "1712345678.901234" });
});

test("anything else is no link of Slack's", () => {
  for (const no of [
    "", "not a link", "http://quay.slack.com/archives/C01HARB0UR/p1712345678901234", // not https
    "https://quay.slack.com.example.com/archives/C01HARB0UR/p1712345678901234", "https://slack.com/archives/C01HARB0UR", "https://notslack.com/archives/C01HARB0UR",
    "https://quay.slack.com:8443/archives/C01HARB0UR", "https://someone@quay.slack.com/archives/C01HARB0UR",
    "https://quay.slack.com/archives/C01HARB0UR/p17123456789012", "https://quay.slack.com/archives/C01HARB0UR/1712345678901234", // a p number that isn't one
    "https://quay.slack.com/archives/C01HARB0UR/p1712345678901234/more", "https://quay.slack.com/archives/general/p1712345678901234",
    "https://quay.slack.com/team/U01ADAF1NCH", "https://quay.slack.com/files/U01ADAF1NCH/F01F1LE/tides.pdf", "https://quay.slack.com/docs/T01QUAY00/F01CANVAS",
    "https://app.slack.com/client/T01QUAY00", "https://app.slack.com/client/T01QUAY00/C01HARB0UR/thread/C09OTHER00-1712345678.901234", "https://app.slack.com/huddle/T01QUAY00/C01HARB0UR",
  ]) assert.equal(parseSlackLink(no), null, no);
  assert.equal(parseSlackLink(undefined as unknown as string), null);
});

test("a ts has ten digits, a dot and six; a channel's id starts C, G or D", () => {
  assert.ok(isSlackTs("1712345678.901234"));
  for (const no of ["1712345678", "1712345678.9012", "1712345678901234", " 1712345678.901234", 1712345678.901234, null]) assert.equal(isSlackTs(no), false, String(no));
  assert.ok(isSlackChannel("C01HARB0UR") && isSlackChannel("G01PR1VATE") && isSlackChannel("D01D1RECT0"));
  for (const no of ["U01ADAF1NCH", "c01harb0ur", "C01", "C01HARB0UR/../x", undefined]) assert.equal(isSlackChannel(no), false, String(no));
});

test("the Slack links in a text, once each, and what a request says of each when someone can read it", () => {
  const reply = `${MESSAGE}?thread_ts=1712340000.000100&cid=C01HARB0UR`;
  const said = `Look at ${MESSAGE}, then ${MESSAGE}. Also (${reply}) and https://quay.slack.com/archives/C02LAMPR00M and https://quay.slack.com/files/U01/F01/x.pdf`;
  assert.deepEqual(slackLinksIn(said).map((l) => [l.channel, l.ts, l.threadTs]), [["C01HARB0UR", "1712345678.901234", undefined], ["C01HARB0UR", "1712345678.901234", "1712340000.000100"], ["C02LAMPR00M", undefined, undefined]]);
  const lines = slackLines(said, { server: "slack", who: "the Scout or the Scribe" });
  assert.equal(lines.length, 3);
  assert.equal(lines[0], `- Slack message, with the thread under it if it has one, in channel C01HARB0UR (${MESSAGE}). Not a page to fetch: the Scout or the Scribe can read it with the slack connector's slack_read_thread tool: {channel_id: "C01HARB0UR", message_ts: "1712345678.901234"}.`);
  assert.match(lines[1], /message_ts: "1712340000\.000100"\}\. The link points at the reply sent at 1712345678\.901234\.$/);
  assert.match(lines[2], /^- Slack channel C02LAMPR00M .* slack_read_channel tool: \{channel_id: "C02LAMPR00M"\}\.$/);
  assert.match(slackLines(MESSAGE, { server: "work-slack" })[0], /Not a page to fetch: Read it with the work-slack connector's slack_read_thread tool/);
  assert.deepEqual(slackLines(said, null), [], "with nobody to read it, nothing is said");
  assert.deepEqual(slackLines("no links here", { server: "slack" }), []);
  assert.deepEqual(slackLines("https://quay.slack.com/archives/D01KEEPER0/p1712345678901234", { server: "slack" }), [], "a direct message is pointed at by nothing");
});
