// A tab's pictures and input take turns (sendInTurn), against a stand-in for Chrome that answers
// when the test says: input is sent in the order it arrived, whatever pictures came between.
import { test } from "node:test";
import assert from "node:assert/strict";
import { sendInTurn } from "./browser.service.ts";

// What was sent, in order, and a way to answer (or fail) each.
function standIn() {
  const sent: string[] = [];
  const open = new Map<string, { ok: (v: unknown) => void; no: (e: Error) => void }>();
  const cdp = { send: (method: string, params: Record<string, unknown> = {}, session?: string) => {
    const n = String(params.n);
    sent.push(n);
    assert.equal(session, "S1");
    void method;
    return new Promise<any>((ok, no) => open.set(n, { ok, no }));
  } };
  return { sent, cdp, answer: (n: string, v: unknown = {}) => open.get(n)!.ok(v), fail: (n: string) => open.get(n)!.no(new Error(`${n} failed`)) };
}
const turn = () => new Promise((ok) => setImmediate(ok));
const PICTURE = "Page.captureScreenshot", MOUSE = "Input.dispatchMouseEvent", KEY = "Input.dispatchKeyEvent";

test("input is sent in the order it arrived, when two pictures overlap it", async () => {
  const { sent, cdp, answer } = standIn();
  const t: { session: string; line?: Promise<unknown> } = { session: "S1" };
  const done: string[] = [];
  const ask = (method: string, n: string) => void sendInTurn(t, cdp, method, { n }).then(() => done.push(n));
  // A picture is being taken; a press arrives; a second picture is asked for; the release arrives.
  ask(PICTURE, "picture 1"); ask(MOUSE, "press"); ask(PICTURE, "picture 2"); ask(MOUSE, "release");
  ask("Runtime.evaluate", "other"); // (anything else doesn't wait in the line)
  await turn();
  assert.deepEqual(sent, ["other", "picture 1"], "nothing goes to the tab while its picture is taken");
  answer("picture 1");
  await turn();
  assert.deepEqual(sent, ["other", "picture 1", "press", "picture 2"], "the press goes before the second picture, which is taken only after the first");
  answer("press"); // (input doesn't hold the line for its answer, only for its turn)
  await turn();
  assert.deepEqual(sent.length, 4, "the release still waits for the second picture");
  answer("picture 2");
  await turn();
  assert.deepEqual(sent, ["other", "picture 1", "press", "picture 2", "release"]);
  answer("release"); answer("other");
  await turn();
  assert.deepEqual(done.sort(), ["other", "picture 1", "picture 2", "press", "release"]);
  assert.equal(t.line, undefined, "and the line is empty again");
});

test("with nothing ahead of it input goes at once; a picture that fails doesn't hold the line", async () => {
  const { sent, cdp, answer, fail } = standIn();
  const t: { session: string; line?: Promise<unknown> } = { session: "S1" };
  void sendInTurn(t, cdp, KEY, { n: "a" });
  void sendInTurn(t, cdp, KEY, { n: "b" });
  assert.deepEqual(sent, ["a", "b"], "sent as they come, without waiting for each other's answers");
  const picture = sendInTurn(t, cdp, PICTURE, { n: "picture" });
  const keys = ["c", "d", "e"].map((n) => sendInTurn(t, cdp, KEY, { n }));
  await turn();
  assert.deepEqual(sent, ["a", "b", "picture"]);
  fail("picture");
  await assert.rejects(picture, /picture failed/);
  await turn();
  assert.deepEqual(sent, ["a", "b", "picture", "c", "d", "e"], "in order, once the picture is out of the way");
  for (const n of ["a", "b", "c", "d", "e"]) answer(n, { n });
  assert.deepEqual(await Promise.all(keys), [{ n: "c" }, { n: "d" }, { n: "e" }], "each gets its own answer");
});
