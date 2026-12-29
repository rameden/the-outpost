// jira_write, against a small stand-in for Jira on this machine (never a real one): a new ticket,
// a description replaced and a comment added, each only after its card is answered yes, with the
// card showing what Jira is then sent; and as the journal keeps them (oplog.service.ts), as
// post_review's are (prtool.tool.test.ts).
import { test, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { enterSandbox } from "../../tests/helpers/sandbox.ts";
import { listenLocally } from "../../tests/helpers/stand-in.ts";

enterSandbox("jirawrite");
process.env.OUTPOST_SECRETS = "file"; // never your real keychain
const p = (text: string) => ({ type: "paragraph", content: [{ type: "text", text }] });
const OLD = { type: "doc", version: 1, content: [p("Old words, for @"), { type: "paragraph", content: [{ type: "mention", attrs: { text: "@Sam" } }] }, { type: "mediaSingle", content: [{ type: "media", attrs: { id: "m1", alt: "shot.png" } }] }] };
// What the stand-in holds and how it answers the next write: ok, refuse (a 400), or drop (it takes
// the write, then closes the connection without answering).
let description: object = OLD;
let mode: "ok" | "refuse" | "drop" = "ok";
const seen: { method: string; url: string; body: any }[] = [];
const writes = () => seen.filter((s) => s.method !== "GET");
const jira = http.createServer((req, res) => {
  let raw = "";
  req.on("data", (c) => (raw += c));
  req.on("end", () => {
    const body = raw ? JSON.parse(raw) : undefined, url = req.url!;
    const json = (status: number, data?: unknown) => { res.writeHead(status, { "content-type": "application/json" }); res.end(data === undefined ? "" : JSON.stringify(data)); };
    if (req.method === "GET") {
      seen.push({ method: "GET", url, body });
      if (url === "/rest/api/3/myself") return json(200, { accountId: "abc", displayName: "Ryley A" });
      if (url === "/rest/api/3/project/MP") return json(200, { key: "MP", name: "Mission Planner", issueTypes: [{ name: "Task" }, { name: "Bug" }, { name: "Sub-task", subtask: true }] });
      if (url.startsWith("/rest/api/3/issue/MP-558?")) return json(200, { key: "MP-558", fields: { summary: "Poll every minute", description } });
      return json(404, { errorMessages: ["Issue does not exist or you do not have permission to see it."] });
    }
    if (mode === "refuse") { mode = "ok"; return json(400, { errors: { customfield_10010: "Team is required." } }); }
    seen.push({ method: req.method!, url, body });
    if (mode === "drop") { mode = "ok"; return void req.socket.destroy(); }
    if (req.method === "POST" && url === "/rest/api/3/issue") return json(201, { id: "10912", key: "MP-912" });
    if (req.method === "POST" && url === "/rest/api/3/issue/MP-558/comment") return json(201, { id: "7" });
    if (req.method === "PUT" && url === "/rest/api/3/issue/MP-558") { description = body.fields.description; return json(204); }
    json(404, {});
  });
});
const SITE = await listenLocally(jira);
Object.assign(process.env, { JIRA_ALLOW_ANY_HOST: "1", JIRA_BASE_URL: SITE, JIRA_EMAIL: "me@example.com", JIRA_API_TOKEN: "fake-jira-token" });

const { jiraWriteFor, jiraDraftFrom } = await import("./jirawrite.tool.ts");
const { refusedThenPickedUp, REFUSALS } = await import("../../tests/helpers/refusals.ts");
const { OpJournal, journaled, JOURNALED } = await import("../services/run/oplog.service.ts");
const { setAsker } = await import("../services/run/ask.service.ts");
const { withExpedition } = await import("../services/run/context.service.ts");
const { adfToText } = await import("../services/integrations/jira.service.ts");
const { REACH } = await import("../services/run/webaccess.service.ts");
const { LEAF_BLOCKED } = await import("../services/run/quartermaster.service.ts");
const { rl, offeredNow } = await import("./tools.tool.ts");
const { jiraCrewWrite, setJiraCrewWrite } = await import("../services/outposts/settings.service.ts");
const { PERSONA } = await import("../services/run/qmpersona.service.ts");
const { ROSTER } = await import("../config/roster.ts");
after(async () => { rl.close(); await new Promise((ok) => jira.close(ok)); });
// Writing is off until it's turned on in the outpost's settings: on for every test but the ones about off.
beforeEach(() => { seen.length = 0; description = OLD; mode = "ok"; setJiraCrewWrite(true); });

const tool = jiraWriteFor("quartermaster");
const CREATE = { action: "create", project: "mp", summary: "Poll Jira every minute", body: "## Why\nWebhooks need a public address.\n\n- Poll each **minute**\n- See [the plan](https://example.com/plan)" };
const DESCRIBE = { action: "describe", key: "mp-558", body: "New words.\n\n- one\n- two" };
const COMMENT = { action: "comment", key: "MP-558", body: "Moved to `main` in https://example.com/pr/1." };
// One call with somebody here, its card answered as told. cards: what went up.
type Card = { kind?: string; title?: string; body?: string; jira?: string };
async function call(input: object, answer: string | ((q: Card) => string | Promise<string>) = "y") {
  const cards: Card[] = [];
  setAsker(async (q) => { cards.push(q); return typeof answer === "string" ? answer : answer(q); });
  const said = String(await withExpedition({ id: "e-jw" }, () => tool.run!(input)));
  return { said, cards };
}

test("it's journaled, counted as a service for Web access, and kept from helpers", () => {
  assert.ok(JOURNALED.has("jira_write"));
  assert.equal(REACH.jira_write, "service");
  assert.ok(LEAF_BLOCKED.has("jira_write"));
});

test("off unless it's turned on: the crew isn't sent the tool, and their prompts don't speak of it", () => {
  setJiraCrewWrite(false);
  assert.equal(jiraCrewWrite(), false);
  assert.deepEqual(offeredNow([tool]), []);
  const scribe = ROSTER.scribe.tools.filter((t) => "name" in t.def && t.def.name === "jira_write");
  assert.equal(scribe.length, 1, "the Scribe's kit has it");
  assert.deepEqual(offeredNow(scribe), [], "and a run isn't sent it");
  for (const on of ["yes", 1, "true", null, undefined]) { setJiraCrewWrite(on); assert.equal(jiraCrewWrite(), false, `${on} isn't on`); }
  setJiraCrewWrite(true);
  assert.equal(jiraCrewWrite(), true);
  assert.deepEqual(offeredNow([tool]), [tool]);
  // Nothing a run is sent with the tool off names it: only the tool's own description does.
  assert.doesNotMatch(PERSONA + ROSTER.scribe.persona, /jira_write/);
  for (const t of [...ROSTER.scribe.tools]) if ("name" in t.def && t.def.name !== "jira_write") assert.doesNotMatch(JSON.stringify(t.def), /jira_write/, t.def.name);
});

test("turned on but with Jira not linked, it isn't sent either", () => {
  const kept = { JIRA_BASE_URL: process.env.JIRA_BASE_URL };
  delete process.env.JIRA_BASE_URL;
  try { assert.deepEqual(offeredNow([tool]), []); } finally { Object.assign(process.env, kept); }
  assert.deepEqual(offeredNow([tool]), [tool]);
});

test("called all the same while it's off, it's refused before Jira is asked anything, on record as not run", async () => {
  setJiraCrewWrite(false);
  setAsker(async () => { throw new Error("no card should go up"); });
  for (const input of [CREATE, DESCRIBE, COMMENT]) {
    assert.match(String(await withExpedition({ id: "e-off" }, () => tool.run!(input))), /^Not written: writing to Jira is turned off in this outpost \(Settings → Connectors → Jira\)\. Give the user the text to paste instead/);
  }
  const journal = new OpJournal("t-jw-off:quartermaster", "e1:q1:quartermaster:1", undefined, "e1");
  let refused = 0;
  await withExpedition({ id: "e1" }, async () => { journal.begin(); await tool.run!(CREATE, { refused: () => { refused++; } }); });
  journal.end();
  assert.equal(refused, 1);
  assert.deepEqual(seen, [], "not even a read");
});

test("declined, cut off at its card or with nobody to approve it, nothing reaches Jira and it's asked again on the pick-up", async () => {
  for (const [input, kind] of [[CREATE, "post"], [DESCRIBE, "describe"], [COMMENT, "post"]] as const) {
    for (const how of REFUSALS) {
      seen.length = 0;
      await refusedThenPickedUp({ tool, input, how, card: (q) => q.kind === kind, didNothing: () => assert.deepEqual(writes(), [], `${input.action}, ${how}`) });
    }
  }
});

test("a run nobody is watching, or a call from outside any run, never calls Jira at all", async () => {
  setAsker(async () => { throw new Error("no card should go up"); });
  for (const input of [CREATE, DESCRIBE, COMMENT]) {
    assert.match(String(await withExpedition({ id: "e-alone", unattended: true }, () => tool.run!(input))), /^Not written: .*nobody is here/);
    assert.match(String(await tool.run!(input)), /^Not written: /);
  }
  assert.deepEqual(seen, [], "not even a read");
});

test("create: the card names the project, the kind and the words, and a yes makes exactly that ticket", async () => {
  const { said, cards } = await call(CREATE);
  assert.equal(cards.length, 1);
  assert.equal(cards[0].kind, "post");
  assert.equal(cards[0].jira, "create", "the card says it's for Jira, so the page doesn't word it as a post on GitHub");
  assert.equal(cards[0].title, "The Quartermaster wants to create this ticket in Jira, as Ryley A:");
  assert.equal(cards[0].body, "New Task in MP (Mission Planner)\n\nTitle: Poll Jira every minute\n\n## Why\n\nWebhooks need a public address.\n\n- Poll each minute\n- See the plan (https://example.com/plan)");
  assert.equal(said, `Created MP-912 as Ryley A. ${SITE}/browse/MP-912`);
  const [sent] = writes();
  assert.equal(writes().length, 1);
  assert.equal(`${sent.method} ${sent.url}`, "POST /rest/api/3/issue");
  assert.deepEqual({ ...sent.body.fields, description: undefined }, { project: { key: "MP" }, issuetype: { name: "Task" }, summary: "Poll Jira every minute", description: undefined });
  assert.ok(cards[0].body!.endsWith(adfToText(sent.body.fields.description)), "the card's words are what Jira was sent, read back");
});

test("create: a kind the project doesn't have is said before any card, with the ones it has; a sub-task isn't one", async () => {
  for (const type of ["Epic", "Sub-task"]) {
    const { said, cards } = await call({ ...CREATE, type });
    assert.match(said, new RegExp(`^Not created: MP has no kind of ticket called "${type}"\\. It has: Task, Bug\\.`));
    assert.equal(cards.length, 0);
  }
  const { cards } = await call({ ...CREATE, type: "bug", body: "" });
  assert.equal(cards[0].body, "New Bug in MP (Mission Planner)\n\nTitle: Poll Jira every minute\n\n(no description)");
  assert.deepEqual(writes()[0].body.fields, { project: { key: "MP" }, issuetype: { name: "Bug" }, summary: "Poll Jira every minute" });
});

test("describe: the card says what the old description had that the new can't carry, and a yes replaces it", async () => {
  const { said, cards } = await call(DESCRIBE);
  assert.equal(cards[0].kind, "describe");
  assert.equal(cards[0].jira, "describe");
  assert.equal(cards[0].title, "The Quartermaster wants to replace the description of Jira ticket MP-558, as Ryley A:");
  assert.equal(cards[0].body, `MP-558 Poll every minute\n${SITE}/browse/MP-558\n\n(The description there now has 1 picture or file set in the text and 1 mention, which the new text can't carry: attachments stay on the ticket but leave the description, and a mention becomes a plain name.)\n\nNew words.\n\n- one\n- two`);
  assert.equal(said, `Updated the description of MP-558 as Ryley A. ${SITE}/browse/MP-558`);
  assert.deepEqual(writes().map((s) => `${s.method} ${s.url}`), ["PUT /rest/api/3/issue/MP-558"]);
  assert.equal(adfToText(writes()[0].body.fields.description), "New words.\n\n- one\n- two");
  assert.deepEqual(Object.keys(writes()[0].body.fields), ["description"], "nothing else about the ticket is sent");
  // The same words again: nothing to do, and no card.
  const again = await call(DESCRIBE);
  assert.match(again.said, /^Nothing to update/);
  assert.equal(again.cards.length, 0);
});

test("describe: a description someone edited while the card was up isn't written over", async () => {
  const { said } = await call(DESCRIBE, () => { description = { type: "doc", version: 1, content: [p("Sam's edit.")] }; return "y"; });
  assert.match(said, /^Not updated: MP-558's description was edited in Jira while the card was waiting/);
  assert.deepEqual(writes(), []);
});

test("comment: the card is the comment, and a yes adds it", async () => {
  const { said, cards } = await call(COMMENT);
  assert.equal(cards[0].kind, "post");
  assert.equal(cards[0].jira, "comment");
  assert.equal(cards[0].title, "The Quartermaster wants to add this comment to Jira ticket MP-558, as Ryley A:");
  assert.equal(cards[0].body, `MP-558 Poll every minute\n${SITE}/browse/MP-558\n\nMoved to \`main\` in https://example.com/pr/1.`);
  assert.equal(said, `Commented on MP-558 as Ryley A. ${SITE}/browse/MP-558`);
  assert.deepEqual(writes().map((s) => `${s.method} ${s.url}`), ["POST /rest/api/3/issue/MP-558/comment"]);
  assert.equal(adfToText(writes()[0].body.body), "Moved to `main` in https://example.com/pr/1.");
});

test("changes typed on the card go back to be redrafted, and nothing is written", async () => {
  const { said } = await call(COMMENT, "shorter");
  assert.match(said, /^Not posted\. The user wants changes first: shorter\nRedraft with that and call jira_write again/);
  assert.deepEqual(writes(), []);
});

test("what can't be a write is said before Jira is asked anything", async () => {
  for (const [input, why] of [
    [{ action: "delete", key: "MP-558" }, /action is "create"/], [{ action: "comment", key: "558", body: "x" }, /isn't a Jira ticket key/], [{ action: "comment", key: "MP-558", body: " " }, /no comment to add/],
    [{ action: "describe", key: "MP-558" }, /Emptying a description isn't/], [{ action: "create", project: "M P", summary: "x" }, /isn't a Jira project key/], [{ action: "create", project: "MP", summary: " " }, /needs a title/],
    [{ action: "create", project: "MP", summary: "x".repeat(256) }, /Jira takes up to 255/], [{ action: "comment", key: "MP-558", body: "x".repeat(30_001) }, /keep it under 30,000/],
  ] as const) {
    assert.throws(() => jiraDraftFrom(input), why);
    assert.match((await call(input)).said, /^Not written: /);
  }
  assert.deepEqual(seen, []);
  // A ticket Jira can't find: said, and no card.
  const gone = await call({ action: "comment", key: "MP-1", body: "x" });
  assert.match(gone.said, /^Not posted: Jira couldn't find that/);
  assert.equal(gone.cards.length, 0);
});

// A write Jira answered no to did nothing, and one it didn't answer may have happened (ctx.outcome):
// picked up, the first is made again and the second is held back for the crew to look.
async function writtenThenPickedUp(task: string, first: "refuse" | "drop", input: object) {
  setAsker(async () => "y");
  mode = first;
  const one = new OpJournal(task, "e1:q1:quartermaster:1", undefined, "e1");
  const before = await withExpedition({ id: "e1" }, async () => { one.begin(); return String(await journaled(tool, one, () => {}).run!(input)); });
  one.abandon();
  const two = new OpJournal(task, "e2:q1:quartermaster:2", "e1", "e2");
  const then = await withExpedition({ id: "e2" }, async () => { two.begin(); return journaled(tool, two, () => {}).run!(input).then(String, (e: Error) => `threw: ${e.message}`); });
  two.end();
  return { before, then };
}

test("a ticket Jira refused is made on the pick-up, with what Jira said passed on", async () => {
  const { before, then } = await writtenThenPickedUp("t-jw-refused:quartermaster", "refuse", CREATE);
  assert.match(before, /^Not created: Jira refused the request\. Team is required\./);
  assert.match(then, /^Created MP-912/, then);
  assert.equal(writes().length, 1);
});

test("a ticket Jira never answered for may exist: the pick-up holds it back, so it isn't made twice", async () => {
  const { before, then } = await writtenThenPickedUp("t-jw-drop:quartermaster", "drop", CREATE);
  assert.match(before, /^Whether the ticket was created isn't known: Jira didn't answer in time .*Look at project MP in Jira for a new ticket titled "Poll Jira every minute" before trying again\./s);
  assert.match(then, /^threw: Not run: .*outcome was never recorded/s, then);
  assert.equal(writes().length, 1, "sent once");
});

test("a comment and a description Jira never answered for are held back the same way", async () => {
  for (const [input, said] of [[COMMENT, /^Whether the comment was added isn't known/], [DESCRIBE, /^Whether the description changed isn't known/]] as const) {
    seen.length = 0; description = OLD;
    const { before, then } = await writtenThenPickedUp(`t-jw-drop-${input.action}:quartermaster`, "drop", input);
    assert.match(before, said);
    assert.match(then, /^threw: Not run: .*outcome was never recorded/s, then);
    assert.equal(writes().length, 1);
  }
});
