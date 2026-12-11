// Approvals answered from the page: a question waits until it's answered, is answered once, and
// a stopped run's questions are declined without touching another run's. A question asked for a
// call that's gone (askingFor) is withdrawn, and a yes that comes after runs nothing.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { enterSandbox } from "../../../tests/helpers/sandbox.ts";

enterSandbox("ask");

const { ask, askOnThePage, openAsks, isWaiting, answerAsk, declineAsksOf, askingFor, wasWithdrawn } = await import("./ask.service.ts");
const { onEvent } = await import("./events.service.ts");
const { withExpedition } = await import("./context.service.ts");
const { rl } = await import("./terminal.service.ts");
after(() => rl.close()); // the terminal's reader holds the process open otherwise

askOnThePage();
const soon = () => new Promise((r) => setImmediate(r));
const events: any[] = [];
onEvent((e) => events.push(e));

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

test("a question asked for a call that's gone is withdrawn: answered no, its card down, and a yes after it runs nothing", async () => {
  const call = new AbortController();
  const answer = askingFor(call.signal, () => ask({ kind: "shell", title: "Run it?", body: "touch x" }));
  await soon();
  const [open] = openAsks();
  assert.equal(open.body, "touch x");
  call.abort(); // the CLI gave up on the call, or exited, or its run ended
  assert.equal(await answer, "n");
  assert.deepEqual(openAsks(), []);
  assert.ok(events.some((e) => e.type === "answered" && e.id === open.id && e.answer === "n"), "the page is told the card is down");
  assert.equal(answerAsk(open.id, "y"), false, "a late yes finds nothing waiting");
  assert.equal(wasWithdrawn(open.id), true);
});

test("nothing is asked for a call that's already gone", async () => {
  events.length = 0;
  assert.equal(await askingFor(AbortSignal.abort(), () => ask({ kind: "shell", title: "Run it?", body: "ls" })), "n");
  assert.equal(events.filter((e) => e.type === "ask").length, 0);
  assert.deepEqual(openAsks(), []);
});

test("a call inside a call: the question comes down when either one is gone", async () => {
  for (const which of ["outer", "inner"]) {
    const outer = new AbortController(), inner = new AbortController();
    const answer = askingFor(outer.signal, () => askingFor(inner.signal, () => ask({ kind: "shell", title: "Run it?", body: which })));
    await soon();
    assert.equal(openAsks().length, 1);
    (which === "outer" ? outer : inner).abort();
    assert.equal(await answer, "n", `${which} gone`);
    assert.deepEqual(openAsks(), []);
  }
});

test("a stopped run's question comes down with its signal, and Stop's decline counts as withdrawn; an answer doesn't", async () => {
  const stop = new AbortController();
  const stopped = withExpedition({ id: "run-s", signal: stop.signal }, () => ask({ kind: "shell", title: "S?", body: "s" }));
  await soon();
  const [s] = openAsks();
  stop.abort();
  assert.equal(await stopped, "n");
  assert.equal(wasWithdrawn(s.id), true);

  const declined = withExpedition({ id: "run-d" }, () => ask({ kind: "shell", title: "D?", body: "d" }));
  await soon();
  const [d] = openAsks();
  declineAsksOf("run-d");
  assert.equal(await declined, "n");
  assert.equal(wasWithdrawn(d.id), true);

  const answered = ask({ kind: "shell", title: "A?", body: "a" });
  await soon();
  const [a] = openAsks();
  answerAsk(a.id, "y");
  assert.equal(await answered, "y");
  assert.equal(wasWithdrawn(a.id), false);
});
