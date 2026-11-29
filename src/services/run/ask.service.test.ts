// Approvals answered from the page: a question waits until it's answered, is answered once, and
// a stopped run's questions are declined without touching another run's.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { enterSandbox } from "../../../tests/helpers/sandbox.ts";

enterSandbox("ask");

const { ask, askOnThePage, openAsks, isWaiting, answerAsk, declineAsksOf } = await import("./ask.service.ts");
const { withExpedition } = await import("./context.service.ts");
const { rl } = await import("./terminal.service.ts");
after(() => rl.close()); // the terminal's reader holds the process open otherwise

askOnThePage();
const soon = () => new Promise((r) => setImmediate(r));

test("a question waits on the page until it's answered, and is answered once", async () => {
  const answer = ask({ kind: "confirm", title: "Run it?", body: "ls" } as any);
  await soon();
  const [open] = openAsks();
  assert.equal(open.title, "Run it?");
  assert.equal(isWaiting(open.id), true);
  assert.equal(answerAsk(open.id, "y"), true);
  assert.equal(await answer, "y");
  assert.equal(isWaiting(open.id), false);
  assert.equal(answerAsk(open.id, "n"), false); // the second answer changes nothing
  assert.deepEqual(openAsks(), []);
});

test("answering a question nobody asked says so", () => {
  assert.equal(answerAsk("no-such-question", "y"), false);
});

test("stopping a run declines its questions and leaves another run's waiting", async () => {
  const mine = withExpedition({ id: "run-a" }, () => ask({ kind: "confirm", title: "A?" } as any));
  const theirs = withExpedition({ id: "run-b" }, () => ask({ kind: "confirm", title: "B?" } as any));
  await soon();
  assert.equal(openAsks().length, 2);
  declineAsksOf("run-a");
  assert.equal(await mine, "n");
  const left = openAsks();
  assert.deepEqual(left.map((q) => q.title), ["B?"]);
  assert.equal(answerAsk(left[0].id, "y"), true);
  assert.equal(await theirs, "y");
});
