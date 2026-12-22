// What's said to a run while it goes, and who has read it (context.service.ts, listener): the lead
// reads for the run, what it takes is read, what it never took is still there to carry on, and
// the last look ends the looking in the same breath.
import { test } from "node:test";
import assert from "node:assert/strict";
import { hold, listener, markRead, newSteering, steer, steeringOver, unreadIn } from "./context.service.ts";

test("the lead reads what was said before it began; anyone else hears from their start on", () => {
  const s = newSteering();
  steer(s, "only app.ts");
  const quest = listener(s, "warden", false);
  const lead = listener(s, "artificer", true);
  assert.deepEqual(quest.take(), [], "said before the quest was sent: the lead's to read, not theirs");
  assert.deepEqual(unreadIn(s), ["only app.ts"]);
  assert.deepEqual(lead.take(), ["only app.ts"]);
  assert.deepEqual(unreadIn(s), [], "taken by the lead: read");
  assert.deepEqual(lead.take(), [], "and not taken twice");
  steer(s, "and bump the version");
  assert.ok(quest.waiting() && lead.waiting());
  assert.deepEqual(quest.take(), ["and bump the version"]);
  assert.deepEqual(unreadIn(s), ["and bump the version"], "a quest hearing it doesn't make it read");
  assert.deepEqual(lead.take(), ["and bump the version"]);
});

test("a lead that comes back (sent back by its checks) doesn't read again what the first run of it read", () => {
  const s = newSteering();
  const first = listener(s, "artificer", true);
  steer(s, "one");
  assert.deepEqual(first.take(), ["one"]);
  first.heard();
  first.end(false);
  assert.ok(steeringOver(s));
  const again = listener(s, "artificer", true);
  assert.ok(!steeringOver(s), "a lead is at work again");
  steer(s, "two");
  assert.deepEqual(again.take(), ["two"]);
});

test("taken and never answered: unread again when the transcript goes, kept as read when it's kept", () => {
  for (const kept of [false, true]) {
    const s = newSteering();
    const lead = listener(s, "quartermaster", true);
    steer(s, "answered");
    lead.take();
    lead.heard(); // the model replied after it
    steer(s, "never answered");
    lead.take(); // rode along with the last tool results, and the run ran out of turns there
    lead.end(kept);
    assert.deepEqual(unreadIn(s), kept ? [] : ["never answered"], kept ? "it's in the kept transcript" : "the model never saw it");
    assert.ok(steeringOver(s));
  }
});

test("the last look: not while something is unread or out, and it ends the looking as it says yes", () => {
  const s = newSteering();
  const lead = listener(s, "quartermaster", true);
  steer(s, "wait");
  assert.equal(lead.last(), false, "something to take");
  assert.ok(!steeringOver(s));
  lead.take();
  hold(s, "quartermaster", 1); // a step sent again from the page
  assert.equal(lead.last(), false, "something is out that will speak to them");
  hold(s, "quartermaster", -1);
  assert.equal(lead.last(), true);
  assert.ok(steeringOver(s), "over in the same breath");
  steer(s, "too late");
  assert.deepEqual(unreadIn(s), ["too late"], "what's said from here stays unread, to be carried on");
});

test("a message for one of them alone is theirs, and never among what's carried on", () => {
  const s = newSteering();
  const lead = listener(s, "quartermaster", true);
  const quest = listener(s, "scout", false);
  steer(s, "step 1 came back", "quartermaster");
  assert.deepEqual(quest.take(), []);
  assert.deepEqual(unreadIn(s), [], "a report to the Quartermaster isn't something you said");
  assert.deepEqual(lead.take(), ["step 1 came back"]);
});

test("nothing is taken once the run is stopped, so it stays unread", () => {
  const s = newSteering();
  let stopped = false;
  const lead = listener(s, "artificer", true, () => stopped);
  steer(s, "said just before Stop");
  stopped = true;
  assert.deepEqual(lead.take(), []);
  lead.end(true);
  assert.deepEqual(unreadIn(s), ["said just before Stop"]);
  markRead(s);
  assert.deepEqual(unreadIn(s), []);
});

test("what's unread is written as it's said and as it's read", () => {
  const s = newSteering();
  const wrote: string[] = [];
  s.changed = (what) => wrote.push(what);
  steer(s, "one");
  steer(s, "for him alone", "quartermaster");
  const lead = listener(s, "quartermaster", true);
  lead.take();
  assert.deepEqual(wrote, ["said", "read"]);
  lead.end(false); // never answered: unread again
  assert.deepEqual(wrote, ["said", "read", "said"]);
});

test("a run with no steering hears nothing and is always at its last look", () => {
  const deaf = listener(undefined, "scout", true);
  assert.deepEqual(deaf.take(), []);
  assert.equal(deaf.last(), true);
  assert.ok(steeringOver(undefined));
});
