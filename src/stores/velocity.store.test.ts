// Velocity's settings, kept in camp/velocity.json: what they are to begin with, a change that
// names only what changes, and a file or a change that isn't what it should be.
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { enterSandbox } from "../../tests/helpers/sandbox.ts";

enterSandbox("velocity-store");
const { SPOKEN_YES, TALK_KEY, VELOCITY_DEFAULTS, VELOCITY_PATH, keepVelocity, velocityOn, velocitySettings } = await import("./velocity.store.ts");

const kept = () => JSON.parse(readFileSync(VELOCITY_PATH, "utf8"));
const refused = (change: object, message: RegExp) => assert.throws(() => keepVelocity(change), (e: any) => e.fixable === true && message.test(e.message));

test("to begin with it's off, on Ctrl+Alt+Space, reading back, a spoken yes for plan and question cards, and no spoken replies", () => {
  assert.ok(!existsSync(VELOCITY_PATH), "nothing is written until something is set");
  assert.deepEqual(velocitySettings(), { on: false, model: null, talkKey: { code: "Space", ctrl: true, alt: true }, readBack: true, spokenYes: ["plan", "question"], spokenReplies: false });
  assert.deepEqual(velocitySettings(), VELOCITY_DEFAULTS);
  assert.deepEqual([TALK_KEY, [...SPOKEN_YES]], [{ code: "Space", ctrl: true, alt: true }, ["plan", "question"]]);
  assert.equal(velocityOn(), false);
});

test("a change keeps what it names and leaves the rest", () => {
  assert.equal(keepVelocity({ on: true }).on, true);
  assert.equal(velocityOn(), true);
  assert.deepEqual(kept(), { ...VELOCITY_DEFAULTS, on: true });
  keepVelocity({ readBack: false });
  keepVelocity({ spokenReplies: true, model: "  claude-sonnet-5-5 " });
  assert.deepEqual(velocitySettings(), { on: true, model: "claude-sonnet-5-5", talkKey: TALK_KEY, readBack: false, spokenYes: ["plan", "question"], spokenReplies: true });
  // A spoken yes for plan cards only, for none, and in the order the camp lists them whatever was sent.
  assert.deepEqual(keepVelocity({ spokenYes: ["plan"] }).spokenYes, ["plan"]);
  assert.deepEqual(keepVelocity({ spokenYes: [] }).spokenYes, []);
  assert.deepEqual(keepVelocity({ spokenYes: ["question", "plan", "plan"] }).spokenYes, ["plan", "question"]);
  // The talk key: a key's code with what's held, and only the parts that are.
  assert.deepEqual(keepVelocity({ talkKey: { code: "KeyV", meta: true, shift: true, alt: false, extra: 1 } }).talkKey, { code: "KeyV", shift: true, meta: true });
  // null puts a default back: the model, and the key.
  assert.deepEqual(keepVelocity({ model: null, talkKey: null }), { on: true, model: null, talkKey: TALK_KEY, readBack: false, spokenYes: ["plan", "question"], spokenReplies: true });
  assert.equal(keepVelocity({ model: "" }).model, null);
  assert.equal(keepVelocity({ on: false }).on, false);
  assert.equal(velocitySettings().readBack, false, "turning it off keeps how it was set");
});

test("a change that isn't what it should be is refused with a line for the page, and nothing is kept", () => {
  const before = kept();
  refused({ on: "yes" }, /Velocity is on or off/);
  refused({ readBack: 0 }, /Read-back is on or off/);
  refused({ spokenReplies: "true" }, /Spoken replies is on or off/);
  refused({ model: 5 }, /model's name/);
  // A spoken yes never answers a shell command, a connector's write or a post, whatever is sent.
  for (const kinds of [["shell"], ["plan", "tool"], ["post"], ["describe"], ["browser"], ["job"], "plan", null]) refused({ spokenYes: kinds }, /plan cards, question cards, both or neither/);
  // A talk key needs Ctrl, Alt or ⌘ with it: a bare key, or Shift alone, would go off as you type.
  for (const key of [{ code: "Space" }, { code: "KeyA", shift: true }, { code: "", ctrl: true }, { code: "not a key", ctrl: true }, "Ctrl+Space", 7]) refused({ talkKey: key }, /talk key is a key with Ctrl, Alt or ⌘ held/);
  // One bad part refuses the whole change.
  refused({ on: true, spokenYes: ["shell"] }, /plan cards/);
  assert.deepEqual(kept(), before);
});

test("a file written by hand, or from before a setting was there, reads with the default for whatever is missing or wrong", () => {
  writeFileSync(VELOCITY_PATH, JSON.stringify({ on: true }));
  assert.deepEqual(velocitySettings(), { ...VELOCITY_DEFAULTS, on: true });
  writeFileSync(VELOCITY_PATH, JSON.stringify({ on: "true", model: 3, talkKey: { code: "KeyA" }, readBack: "no", spokenYes: ["shell", "question", "tool"], spokenReplies: 1 }));
  assert.deepEqual(velocitySettings(), { on: false, model: null, talkKey: TALK_KEY, readBack: true, spokenYes: ["question"], spokenReplies: false },
    "on only when it says true, and a kind of card a spoken yes may never answer is dropped");
  for (const text of ["", "not json", "[]", "null", "7"]) {
    writeFileSync(VELOCITY_PATH, text);
    assert.deepEqual(velocitySettings(), VELOCITY_DEFAULTS, JSON.stringify(text));
  }
  assert.deepEqual(velocitySettings().talkKey, TALK_KEY);
  velocitySettings().talkKey.code = "KeyZ";
  assert.deepEqual(velocitySettings().talkKey, TALK_KEY, "the default isn't handed out to be changed");
});
