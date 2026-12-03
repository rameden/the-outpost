// The registry of ticket trackers: which are linked, the tracker a conversation's ticket is in, the
// one ticket a message names, and that Jira and Linear both stand behind the one interface.
// Nothing here calls either service's API.
import { test, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { enterSandbox } from "../../../tests/helpers/sandbox.ts";

enterSandbox("trackers");
const LINKS = ["JIRA_BASE_URL", "JIRA_EMAIL", "JIRA_API_TOKEN", "LINEAR_API_KEY"];
const unlink = () => { for (const k of LINKS) delete process.env[k]; };
unlink();
// Linked from the environment, as a camp without a keychain is: nothing is asked of either tracker.
const linkJira = () => Object.assign(process.env, { JIRA_BASE_URL: "https://mine.atlassian.net", JIRA_EMAIL: "me@example.com", JIRA_API_TOKEN: "not-a-real-token" });
const linkLinear = () => { process.env.LINEAR_API_KEY = "lin_api_not_a_real_key"; };

const { TRACKERS, connectedTrackers, oneTicket, trackerNamed, trackerOf, trackerTools } = await import("./trackers.service.ts");
const { rl } = await import("../../tools/tools.tool.ts");
after(() => { unlink(); rl.close(); });
beforeEach(unlink);

test("the linked trackers are the ones with something to call them with, Jira first", () => {
  assert.deepEqual(connectedTrackers(), []);
  linkLinear();
  assert.deepEqual(connectedTrackers().map((t) => t.id), ["linear"]);
  linkJira();
  assert.deepEqual(connectedTrackers().map((t) => t.id), ["jira", "linear"]);
  delete process.env.LINEAR_API_KEY;
  assert.deepEqual(connectedTrackers().map((t) => t.id), ["jira"]);
});

test("each tracker's keys are its own shape", () => {
  const takes = (key: string) => TRACKERS.filter((t) => t.key.test(key)).map((t) => t.id);
  assert.deepEqual(takes("MY_APP-12"), ["jira"], "an underscore is only ever Jira's");
  assert.deepEqual(takes("PLATFORMTEAMS-7"), ["jira"], "so is a project key longer than a Linear team's");
  assert.deepEqual(takes("E-12"), ["linear"], "a one-letter team is only ever Linear's");
  assert.deepEqual(takes("ENG-12"), ["jira", "linear"], "and some could be either's, which is why a ticket carries its tracker");
  for (const not of ["", "ENG", "ENG-", "12-ENG", "eng-12", "https://linear.app/acme/issue/ENG-1"]) assert.deepEqual(takes(not), [], not);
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
