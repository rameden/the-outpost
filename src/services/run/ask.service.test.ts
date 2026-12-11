// Approvals answered from the page: a question waits until it's answered, is answered once, and
// a stopped run's questions are declined without touching another run's. A standing question
// (a yes keeps commands to run later) takes only a no from away, whatever its kind. A question asked for a
// call that's gone (askingFor) is withdrawn, and a yes that comes after runs nothing.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { enterSandbox } from "../../../tests/helpers/sandbox.ts";

enterSandbox("ask");

const { ask, askOnThePage, openAsks, isWaiting, answerAsk, declineAsksOf, wasWithdrawn, refusedFromAway } = await import("./ask.service.ts");
const { onEvent } = await import("./events.service.ts");
const { withExpedition, askingFor } = await import("./context.service.ts");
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

// ---------- Why a card ended (A7) ----------
// Every way a card comes down is answered "n" but one, and the page and the phone have to tell those
// apart from your own no: the "answered" event says why. A run stopped and the outpost closing are
// told apart by campClosing() (oplog.service.ts), which closeQueue sets before it stops anything.
const { enqueue, stopWork, closeQueue } = await import("./queue.service.ts");
const { markCampClosing } = await import("./oplog.service.ts");
after(() => markCampClosing(false));

const endedAs = (id: string) => events.find((e) => e.type === "answered" && e.id === id);
// A card put up by a run on the queue, as a run puts one up: in its expedition, under its stop signal.
async function cardOnTheQueue(body: string) {
  let said!: Promise<string>;
  const w = enqueue({ label: body, run: (signal, id) => (said = withExpedition({ id, signal }, () => ask({ kind: "shell", title: "Run it?", body }))) });
  await soon();
  const card = openAsks().find((q) => q.body === body)!;
  assert.ok(card, `the card for ${body} is up`);
  return { w, card, said: () => said };
}

test("a card you answer says it was you", async () => {
  const answer = ask({ kind: "shell", title: "Run it?", body: "yours" });
  await soon();
  const [card] = openAsks();
  answerAsk(card.id, "n");
  assert.equal(await answer, "n");
  assert.equal(endedAs(card.id).why, "you");
});

test("a card whose run is stopped says it was stopped, not declined", async () => {
  const { w, card, said } = await cardOnTheQueue("stopped");
  stopWork(w.id);
  assert.equal(await said(), "n");
  assert.equal(endedAs(card.id).why, "stopped");
  assert.equal(wasWithdrawn(card.id), true);
});

test("Stop's decline of a card asked outside the run's signal says stopped too", async () => {
  const declined = withExpedition({ id: "run-no-signal" }, () => ask({ kind: "shell", title: "D?", body: "no signal" }));
  await soon();
  const [card] = openAsks();
  declineAsksOf("run-no-signal");
  assert.equal(await declined, "n");
  assert.equal(endedAs(card.id).why, "stopped");
});

test("a card whose call is gone says so", async () => {
  const call = new AbortController();
  const answer = askingFor(call.signal, () => ask({ kind: "shell", title: "Run it?", body: "gone" }));
  await soon();
  const [card] = openAsks();
  call.abort();
  assert.equal(await answer, "n");
  assert.equal(endedAs(card.id).why, "gone");
});

test("a card whose run was stopped while its call was also given up says stopped: the first end wins", async () => {
  const stop = new AbortController();
  const call = new AbortController();
  const answer = withExpedition({ id: "run-both", signal: stop.signal }, () => askingFor(AbortSignal.any([stop.signal, call.signal]), () => ask({ kind: "shell", title: "Run it?", body: "both" })));
  await soon();
  const [card] = openAsks();
  stop.abort();
  assert.equal(await answer, "n");
  assert.equal(endedAs(card.id).why, "stopped");
});

test("an answer given in the same moment its run is stopped is yours, and says so", async () => {
  const stop = new AbortController();
  const answer = withExpedition({ id: "run-same-moment", signal: stop.signal }, () => ask({ kind: "shell", title: "Run it?", body: "same moment" }));
  await soon();
  const [card] = openAsks();
  answerAsk(card.id, "y");
  stop.abort();
  assert.equal(await answer, "y");
  assert.equal(endedAs(card.id).why, "you");
});

// Last in the file: once the queue is closed nothing more starts on it.
test("a card up when the outpost closes says the outpost closed, not declined", async () => {
  const { card, said } = await cardOnTheQueue("closing");
  const off = withExpedition({ id: "run-closing-no-signal" }, () => ask({ kind: "shell", title: "D?", body: "closing, no signal" }));
  await soon();
  const other = openAsks().find((q) => q.body === "closing, no signal")!;
  closeQueue();
  assert.equal(await said(), "n");
  assert.equal(endedAs(card.id).why, "closed");
  declineAsksOf("run-closing-no-signal"); // what the close's stop does for a card asked outside its run's signal
  assert.equal(await off, "n");
  assert.equal(endedAs(other.id).why, "closed");
});

// What an answer from away may not do (refusedFromAway): the rule the page on another machine and
// the phone both go through. A standing question is one whose yes keeps commands the camp runs by
// itself from then on; it's the mark that counts, not the kind, so the next asker of the sort is
// covered by marking its question.
test("a standing question, of any kind, takes only a no from away; the refusal says what and that it can be declined", () => {
  const yeses = ["y", " Y ", "yes", "a", "always", "like:npm *", "sure"];
  for (const kind of ["job", "shell", "tool"] as const) {
    const q = { kind, standing: "Commands the camp runs by itself are kept" };
    // Every yes, a pattern and "always" too, gets the standing refusal: "run it once" isn't on offer.
    for (const answer of yeses) assert.equal(refusedFromAway(q, answer)?.what, q.standing, `${kind} ${answer}`);
    for (const answer of ["n", " No ", ""]) assert.equal(refusedFromAway(q, answer), null, `${kind} ${answer}`);
  }
  const no = refusedFromAway({ kind: "shell", standing: "Commands the camp runs by itself are kept" }, "y")!;
  assert.deepEqual(no, { what: "Commands the camp runs by itself are kept", still: "From here you can decline it." });
  // Unmarked: a yes from away is taken, as before (a shell command run once, a job without a script).
  assert.equal(refusedFromAway({ kind: "shell" }, "y"), null);
  assert.equal(refusedFromAway({ kind: "job" }, "y"), null);
  assert.match(refusedFromAway({ kind: "shell" }, "always")!.what, /allow-list/);
});
