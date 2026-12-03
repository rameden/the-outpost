// The registry of ticket trackers: which tracker a key or a link belongs to, which are linked, and
// that Jira and Linear both stand behind the one interface. Nothing here calls either service's API.
import { test, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { enterSandbox } from "../../../tests/helpers/sandbox.ts";

enterSandbox("trackers");
const LINKS = ["JIRA_BASE_URL", "JIRA_EMAIL", "JIRA_API_TOKEN", "LINEAR_API_KEY"];
const unlink = () => { for (const k of LINKS) delete process.env[k]; };
unlink();
// Linked from the environment, as a camp without a keychain is: nothing is asked of either tracker.
const linkJira = (site = "https://mine.atlassian.net") => Object.assign(process.env, { JIRA_BASE_URL: site, JIRA_EMAIL: "me@example.com", JIRA_API_TOKEN: "not-a-real-token" });
const linkLinear = () => { process.env.LINEAR_API_KEY = "lin_api_not_a_real_key"; };

const { TRACKERS, connectedTrackers, oneTicket, trackerNamed, trackerOf, trackerOfKey, trackerOfLink, trackerTools } = await import("./trackers.service.ts");
const { rl } = await import("../../tools/tools.tool.ts");
after(() => { unlink(); rl.close(); });
beforeEach(unlink);

const found = (link: string) => { const t = trackerOfLink(link); return t ? `${t.tracker.id} ${t.key}` : null; };

test("a key only one tracker could own is that tracker's", () => {
  assert.equal(trackerOfKey("MY_APP-12")?.id, "jira", "an underscore is only ever Jira's");
  assert.equal(trackerOfKey("PLATFORMTEAMS-7")?.id, "jira", "so is a project key longer than a Linear team's");
  assert.equal(trackerOfKey("E-12")?.id, "linear", "a one-letter team is only ever Linear's");
  assert.equal(trackerOfKey(" e-12 ")?.id, "linear", "however it was typed");
  for (const not of ["", "ENG", "ENG-", "12-ENG", "eng 12", "https://linear.app/acme/issue/ENG-1"]) assert.equal(trackerOfKey(not), null, not);
});

test("a key either could own is the linked tracker's, and Jira's when both or neither are linked", () => {
  assert.deepEqual(connectedTrackers(), []);
  assert.equal(trackerOfKey("ENG-12")?.id, "jira", "neither linked");
  linkLinear();
  assert.deepEqual(connectedTrackers().map((t) => t.id), ["linear"]);
  assert.equal(trackerOfKey("ENG-12")?.id, "linear", "only Linear is linked");
  assert.equal(trackerOfKey("MY_APP-12")?.id, "jira", "a key that says so stays Jira's, linked or not");
  linkJira();
  assert.deepEqual(connectedTrackers().map((t) => t.id), ["jira", "linear"]);
  assert.equal(trackerOfKey("ENG-12")?.id, "jira", "both linked");
  delete process.env.LINEAR_API_KEY;
  assert.equal(trackerOfKey("ENG-12")?.id, "jira", "only Jira is linked");
});

test("a link says which tracker it points into, and at which ticket", () => {
  assert.equal(found("https://acme.atlassian.net/browse/APP-123"), "jira APP-123");
  assert.equal(found("https://acme.jira.com/browse/app-7/"), "jira APP-7");
  assert.equal(found("https://acme.atlassian.net/jira/software/projects/APP/boards/3?selectedIssue=APP-9"), "jira APP-9", "a board with a ticket open");
  assert.equal(found("https://linear.app/acme/issue/ENG-12/dark-mode-flickers"), "linear ENG-12");
  assert.equal(found(" https://linear.app/acme/issue/eng-12 "), "linear ENG-12");
  for (const not of [
    "https://acme.atlassian.net/wiki/spaces/APP", "https://acme.atlassian.net/jira/software/projects/APP/boards/3", "https://acme.atlassian.net/browse/not-a-key",
    "http://acme.atlassian.net/browse/APP-1", "https://example.com/browse/APP-1", "https://atlassian.net.example.com/browse/APP-1",
    "https://linear.app/acme/project/themes", "https://linear.app/acme/team/ENG/active", "https://example.com/acme/issue/ENG-12", "ENG-12", "",
  ]) assert.equal(found(not), null, not);
});

test("with Jira linked, only its own site's links are its tickets", () => {
  linkJira("https://mine.atlassian.net/");
  assert.equal(found("https://mine.atlassian.net/browse/APP-1"), "jira APP-1");
  assert.equal(found("https://other.atlassian.net/browse/APP-1"), null, "another site's APP-1 isn't yours");
  assert.equal(found("https://linear.app/acme/issue/ENG-12"), "linear ENG-12", "and Linear's links are still Linear's");
});

test("a conversation's ticket names its tracker, and a message names one ticket", () => {
  assert.equal(trackerOf(undefined), null);
  assert.equal(trackerOf({}), null);
  const linear = trackerOf({ linear: "ENG-4" });
  assert.deepEqual([linear?.tracker.id, linear?.key], ["linear", "ENG-4"]);
  const both = trackerOf({ jira: "APP-1", linear: "ENG-4" });
  assert.deepEqual([both?.tracker.id, both?.key], ["jira", "APP-1"], "Jira's, if somehow both");

  assert.deepEqual(oneTicket({}), {});
  assert.deepEqual(oneTicket({ jira: "app-1" }), { jira: "APP-1" }, "in capitals");
  assert.deepEqual(oneTicket({ linear: "eng-12" }), { linear: "ENG-12" });
  assert.deepEqual(oneTicket({ jira: "APP-1", linear: "ENG-12" }), { jira: "APP-1" }, "one ticket: Jira's wins");
  assert.deepEqual(oneTicket({ jira: "not a key", linear: "ENG-12" }), { linear: "ENG-12" }, "a key that isn't one is no ticket");
  assert.deepEqual(oneTicket({ jira: "", linear: "E_1-2" }), {});
});

test("both trackers stand behind the one interface", async () => {
  assert.deepEqual(TRACKERS.map((t) => [t.id, t.name, t.noun]), [["jira", "Jira", "ticket"], ["linear", "Linear", "issue"]]);
  assert.deepEqual(trackerTools().map((t) => (t.def as { name: string }).name), ["jira", "linear"]);
  for (const t of TRACKERS) {
    assert.equal(trackerNamed(t.id), t);
    assert.equal(t.connected(), false);
    assert.match(t.note, new RegExp(`^\\(From ${t.name}\\.`));
    assert.equal(t.writeSettings().on, false, "write-back is off until you turn it on");
    assert.equal(t.writesAt("start"), false);
    assert.equal(await t.writeBack("merged", "ENG-1", { url: "https://github.com/o/r/pull/1" }), null, "so nothing is written");
    assert.equal(t.fixable(new Error("x")), false, "an error that isn't its own");
    // Not linked: each says so as one of its own errors, which you can put right.
    for (const ask of [() => t.pulled(), () => t.find(""), () => t.detail("ENG-1"), () => t.read("ENG-1")]) {
      await assert.rejects(ask(), (e: unknown) => t.fixable(e) && new RegExp(`${t.name} isn't connected`).test((e as Error).message));
    }
  }
});
