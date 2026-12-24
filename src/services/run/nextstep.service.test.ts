// A next step the Quartermaster offers: the button's words, and when an offered step can still be sent.
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { buttonLabel, makeOfferNextStep, redirectStep, stepToSend, type NextStep, type Offers } from "./nextstep.service.ts";
import { rl } from "./terminal.service.ts";
after(() => rl.close()); // the terminal's prompt, which this file's imports open: it holds the process otherwise

const step = (id: string): NextStep => ({ id, who: "warden", brief: "Post the review.", label: "Post" });
const none = () => false;

test("the button's words: one line, no quotes or closing stop, cut short past a few words", () => {
  assert.equal(buttonLabel(' "Post"  '), "Post");
  assert.equal(buttonLabel("Run the\nfix."), "Run the fix");
  assert.equal(buttonLabel(""), null);
  assert.equal(buttonLabel(undefined), null);
  const long = buttonLabel("Post the review with both comments on it now");
  assert.ok(long!.length <= 24 && long!.endsWith("…"), long!);
});

test("an offered step can be sent while its run is the conversation's latest", () => {
  const turns = [{ thread: "t", expedition: "a" }, { thread: "t", expedition: "b", next: step("s1") }, { thread: "u", expedition: "c" }];
  assert.deepEqual(stepToSend(turns, "s1", none), { ok: true, step: step("s1"), expedition: "b" });
});

test("it isn't sent once anything has happened in the conversation since, once it's been sent, or when it's unknown", () => {
  const moved = [{ thread: "t", expedition: "b", next: step("s1") }, { thread: "t", expedition: "c" }];
  assert.equal((stepToSend(moved, "s1", none) as { status: number }).status, 410);
  const carried = [{ thread: "t", expedition: "b", next: step("s1") }, { thread: "u", expedition: "c", carriedOut: "s1" }];
  assert.equal((stepToSend(carried, "s1", none) as { status: number }).status, 409);
  assert.equal((stepToSend([{ thread: "t", expedition: "b", next: step("s1") }], "s1", (id) => id === "s1") as { status: number }).status, 409);
  assert.equal((stepToSend([{ thread: "t", expedition: "b" }], "s1", none) as { status: number }).status, 404);
});

test("the tool keeps one offer, the last; it can't be for the Quartermaster or have no brief or label", async () => {
  const exp: Offers = {};
  const tool = makeOfferNextStep(exp);
  assert.match(String(await tool.run!({ adventurer: "quartermaster", brief: "x", label: "Go" })), /No .* named quartermaster/);
  assert.match(String(await tool.run!({ adventurer: "warden", brief: "  ", label: "Go" })), /brief is empty/);
  assert.match(String(await tool.run!({ adventurer: "warden", brief: "Post it.", label: " " })), /label/);
  assert.equal(exp.next, undefined);
  assert.match(String(await tool.run!({ adventurer: "warden", brief: "Post it.", label: "Post", size: "small" })), /"Post" button/);
  const first = exp.next!;
  assert.deepEqual({ ...first, id: "" }, { id: "", who: "warden", brief: "Post it.", label: "Post", size: "small" });
  await tool.run!({ adventurer: "scribe", brief: "Write it up.", label: "Write it" });
  assert.equal(exp.next!.who, "scribe");
  assert.notEqual(exp.next!.id, first.id);
});

// ---------- A direct reply that only says whose job it is ----------
const ASKED = "How do you explain impulse control of a 3 year old to a 7 year old";
const said = (text: string, o: Partial<{ status: string; turns: number }> = {}) => ({ text, status: "done", turns: 1, ...o });

test("a one-line reply that names a teammate offers them the same request", () => {
  const next = redirectStep({ me: "wizard", asked: ASKED, reply: said("The Scribe can help you put impulse control into words a 7-year-old will understand.") })!;
  assert.deepEqual({ ...next, id: "" }, { id: "", who: "scribe", brief: ASKED, label: "Ask the Scribe" });
  assert.equal(redirectStep({ me: "scout", asked: ASKED, reply: said("That's the Artificer's job.") })!.who, "artificer");
});

test("nothing is offered for an answer, for work they did, or where it isn't plain who it's for", () => {
  const no = (reply: ReturnType<typeof said>, more: { attachments?: number; asked?: string } = {}) =>
    assert.equal(redirectStep({ me: "wizard", asked: ASKED, reply, ...more }), undefined, reply.text);
  no(said("Tell them a three-year-old's brakes aren't built yet: the wanting part of the brain is fast and the stopping part is still growing."));
  no(said("I fixed the flaky test.\n\nThe docs are the Scribe's to update.\n\nNothing else changed."));
  no(said("That's the Scribe's job.", { turns: 3 })); // they ran things first: the line isn't all they did
  no(said("That's the Scribe's job.", { status: "stopped" }));
  no(said("The Scribe or the Scout could take that.")); // two of them
  no(said("That's one for the Quartermaster to plan."));
  no(said("That's the Wizard's job.")); // themselves
  no(said("That's the Scribe's job."), { attachments: 1 }); // what was attached wouldn't go with it
  no(said("That's the Scribe's job."), { asked: "  " });
});
