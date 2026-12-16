// The transcript as each route gets it (transcript.service.ts): what each provider is sent from a
// transcript written by more than one model, and the tool-call ids a switched run makes unique.
import { test } from "node:test";
import assert from "node:assert/strict";
import type Anthropic from "@anthropic-ai/sdk";
import { enterSandbox } from "../../../tests/helpers/sandbox.ts";

enterSandbox("transcript");
const { RouteTranscript } = await import("./transcript.service.ts");

type Msg = Anthropic.MessageParam;
const CLAUDE = "claude-sonnet-4-5", OTHER_CLAUDE = "claude-opus-4-5", GEMINI = "gemini:gemini-3-pro", GPT = "openai:gpt-5";

const signed = { type: "thinking", thinking: "plan", signature: "sig" };
const unsigned = { type: "thinking", thinking: "plan" };
const redacted = { type: "redacted_thinking", data: "x" };
const text = { type: "text", text: "ok" };
const call = (id = "toolu_1") => ({ type: "tool_use", id, name: "read", input: {} });
const signedCall = { ...call("g1"), thought_signature: "gsig" };
const said = (...content: any[]): Msg => ({ role: "assistant", content });
const types = (m: Msg) => (m.content as any[]).map((b) => b.type);

// Who wrote it, what it holds, and the target: which block types reach that target.
const thinkingTable: [string, string | null, any[], string, string[]][] = [
  ["Claude's signed thinking back to Claude", CLAUDE, [signed, text], OTHER_CLAUDE, ["thinking", "text"]],
  ["TR-1: Claude's redacted thinking goes back to another Claude unchanged", CLAUDE, [redacted, text], OTHER_CLAUDE, ["redacted_thinking", "text"]],
  ["Claude's redacted thinking to Gemini", CLAUDE, [redacted, text], GEMINI, ["text"]],
  ["redacted thinking from another provider to Claude", GEMINI, [redacted, text], CLAUDE, ["text"]],
  ["no author (compacted), redacted thinking, to Claude", null, [redacted, text], CLAUDE, ["redacted_thinking", "text"]],
  ["Claude's unsigned thinking to Claude", CLAUDE, [unsigned, text], OTHER_CLAUDE, ["text"]],
  ["Claude's signed thinking to Gemini", CLAUDE, [signed, text], GEMINI, ["text"]],
  ["Claude's signed thinking to GPT", CLAUDE, [signed, text], GPT, ["text"]],
  ["Gemini's thinking to Claude", GEMINI, [unsigned, text], CLAUDE, ["text"]],
  ["Gemini's thinking, signed by someone, to Claude", GEMINI, [signed, text], CLAUDE, ["text"]],
  ["Gemini's thinking to GPT", GEMINI, [unsigned, text], GPT, ["text"]],
  ["GPT's thinking to Gemini", GPT, [unsigned, text], GEMINI, ["text"]],
  ["no author (compacted), signed thinking, to Claude", null, [signed, text], CLAUDE, ["thinking", "text"]],
  ["no author (compacted), signed thinking, to Gemini", null, [signed, text], GEMINI, ["text"]],
  ["the target's own message keeps everything", GEMINI, [unsigned, signedCall], GEMINI, ["thinking", "tool_use"]],
];
for (const [name, by, content, target, want] of thinkingTable) {
  test(`forRoute: ${name}`, () => {
    const t = new RouteTranscript();
    const m = said(...content);
    if (by) t.author(m, by);
    assert.deepEqual(types(t.forRoute([m], target)[0]!), want);
  });
}

test("forRoute: a thought_signature is dropped for every target but its author", () => {
  for (const target of [CLAUDE, GPT, "gemini:gemini-2.5-flash"]) {
    const t = new RouteTranscript();
    const m = said(text, signedCall);
    t.author(m, GEMINI);
    const [out] = t.forRoute([m], target);
    assert.notEqual(out, m, target);
    assert.ok(!("thought_signature" in (out!.content as any[])[1]), target);
    assert.deepEqual((out!.content as any[])[1], call("g1"), target);
    assert.ok("thought_signature" in (m.content as any[])[1], "the transcript itself keeps it");
  }
  // A compacted copy has no author: dropped for Gemini as well.
  const [out] = new RouteTranscript().forRoute([said(signedCall)], GEMINI);
  assert.ok(!("thought_signature" in (out!.content as any[])[0]));
});

test("forRoute: a message with nothing to drop is the same object, and so is the list's every unchanged entry", () => {
  const t = new RouteTranscript();
  const user: Msg = { role: "user", content: "hi" };
  const plain = said(text, call());
  const str: Msg = { role: "assistant", content: "words" };
  const own = said(unsigned, text);
  const others = said(signed, text);
  t.author(plain, GEMINI); t.author(own, GPT); t.author(others, CLAUDE);
  const list = [user, plain, str, own, others];
  const out = t.forRoute(list, GPT);
  assert.notEqual(out, list);
  assert.equal(out[0], user);
  assert.equal(out[1], plain);
  assert.equal(out[2], str);
  assert.equal(out[3], own);
  assert.notEqual(out[4], others);
  assert.equal((out[4]!.content as any[])[0], text, "blocks kept are the same objects");
  // Asked twice, the same answer: a changed message is a new object each time, an unchanged one never.
  assert.equal(t.forRoute(list, GPT)[1], plain);
});

test("forRoute: a message emptied by dropping becomes (continued)", () => {
  const t = new RouteTranscript();
  const m = said(unsigned, redacted);
  t.author(m, GEMINI);
  const [out] = t.forRoute([m], CLAUDE);
  assert.deepEqual(out, { role: "assistant", content: [{ type: "text", text: "(continued)" }] });
  assert.equal(m.content.length, 2, "the transcript itself is untouched");
});

test("fixIds: ids that clash or are malformed are made unique across turns", () => {
  const t = new RouteTranscript();
  const one = t.fixIds([text, call("call_0"), call("bad id!"), call("")], 1);
  assert.equal(one[0], text);
  assert.equal(one[1].id, "call_0");
  assert.equal(one[2].id, "toolu_auto_1_2");
  assert.equal(one[3].id, "toolu_auto_1_3");
  const two = t.fixIds([call("call_0"), call("x".repeat(65)), call("call_1")], 2);
  assert.deepEqual(two.map((b) => b.id), ["toolu_auto_2_0", "toolu_auto_2_1", "call_1"]);
  // Twice in one reply: the second is renamed.
  const three = t.fixIds([call("dup"), call("dup")], 3);
  assert.deepEqual(three.map((b) => b.id), ["dup", "toolu_auto_3_1"]);
});

test("fixIds: a call whose id will do is the same object; a renamed one is a copy", () => {
  const t = new RouteTranscript();
  const ok = call("toolu_ok"), bad = call("no/slash");
  const out = t.fixIds([ok, bad], 4);
  assert.equal(out[0], ok);
  assert.notEqual(out[1], bad);
  assert.equal(bad.id, "no/slash");
  assert.deepEqual({ ...out[1], id: bad.id }, bad);
});

test("a restored run's authors and ids are seeded", () => {
  const first = said(signed, call("toolu_a"));
  const second = said(unsigned, call("call_0"));
  const user: Msg = { role: "user", content: [{ type: "tool_result", tool_use_id: "toolu_a", content: "x" }] };
  const restored = { messages: [first, user, second], authors: [CLAUDE, null, GEMINI] };
  const t = new RouteTranscript(restored);
  assert.equal(t.authorOf(first), CLAUDE);
  assert.equal(t.authorOf(user), undefined);
  assert.equal(t.authorOf(second), GEMINI);
  // Claude gets its own signed thinking back, and not Gemini's.
  const out = t.forRoute(restored.messages, OTHER_CLAUDE);
  assert.deepEqual(types(out[0]!), ["thinking", "tool_use"]);
  assert.deepEqual(types(out[2]!), ["tool_use"]);
  assert.equal(t.forRoute(restored.messages, GEMINI)[2], second);
  // Ids already in the transcript aren't given out again.
  assert.deepEqual(t.fixIds([call("toolu_a"), call("call_0"), call("call_1")], 7).map((b) => b.id), ["toolu_auto_7_0", "toolu_auto_7_1", "call_1"]);
});

test("a restored run: ids come from the messages it carries on from, authors from the saved ones", () => {
  const saved = [said(call("old"))];
  const carriedOn = [said(call("later"))];
  const t = new RouteTranscript({ messages: saved, authors: [GPT] }, carriedOn);
  assert.equal(t.authorOf(saved[0]!), GPT);
  assert.equal(t.authorOf(carriedOn[0]!), undefined);
  assert.deepEqual(t.fixIds([call("old"), call("later")], 1).map((b) => b.id), ["old", "toolu_auto_1_1"]);
});

test("nothing restored: no authors, no ids", () => {
  const t = new RouteTranscript(null);
  assert.deepEqual(t.fixIds([call("old")], 1).map((b) => b.id), ["old"]);
  const m = said(signed);
  assert.equal(t.authorOf(m), undefined);
});

test("an author set later wins over a restored one", () => {
  const m = said(signed);
  const t = new RouteTranscript({ messages: [m], authors: [GEMINI] });
  t.author(m, CLAUDE);
  assert.equal(t.forRoute([m], OTHER_CLAUDE)[0], m);
});
