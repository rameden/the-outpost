// Signals: what's written when one is recorded, how they're read back, and what a message sent
// after a run says about that run.
import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { gunzipSync } from "node:zlib";
import { enterSandbox } from "../../tests/helpers/sandbox.ts";

enterSandbox("signals");

const s = await import("./signals.store.ts");
const { withExpedition } = await import("../services/run/context.service.ts");

const lines = () => (existsSync(s.SIGNALS_PATH) ? readFileSync(s.SIGNALS_PATH, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l)) : []);
beforeEach(() => { rmSync(s.SIGNALS_PATH, { force: true }); s.forgetSignalsForTests(); });

test("a signal says when, what kind, and which run, conversation, crew member and project", () => {
  const at = Date.parse("2026-03-01T10:00:00Z");
  s.recordSignal("stopped", { queued: 2 }, { expedition: "e1", thread: "t1", agent: "scout", project: "app" }, at);
  assert.deepEqual(lines(), [{ time: "2026-03-01T10:00:00.000Z", kind: "stopped", expedition: "e1", thread: "t1", agent: "scout", project: "app", detail: { queued: 2 } }]);
  // With nothing to say and nothing to name, it's the time and the kind.
  s.recordSignal("undone", undefined, {}, at);
  assert.deepEqual(lines()[1], { time: "2026-03-01T10:00:00.000Z", kind: "undone" });
});

test("inside a run, the run, its conversation and its project are filled in; what's given wins", async () => {
  await withExpedition({ id: "exp-9", thread: "conv-9", project: "site" }, async () => {
    s.recordSignal("sent_back", { why: "checks", attempt: 1 }, { agent: "artificer" });
    s.recordSignal("plan_rejected", undefined, { expedition: "another" });
  });
  const [a, b] = lines();
  assert.deepEqual([a.expedition, a.thread, a.project, a.agent], ["exp-9", "conv-9", "site", "artificer"]);
  assert.deepEqual([b.expedition, b.thread, b.project, b.agent], ["another", "conv-9", "site", undefined]);
});

test("text in a detail has credentials taken out and is cut to length", () => {
  const key = `sk-ant-api03-${"A1b2C3d4".repeat(6)}`;
  s.recordSignal("steered", { text: `use this key ${key}`, nested: { list: [`Bearer ${"z9".repeat(20)}`], long: "x".repeat(5_000) } }, { expedition: "e1" });
  const text = readFileSync(s.SIGNALS_PATH, "utf8");
  assert.ok(!text.includes(key) && !text.includes("z9z9z9z9z9"));
  const [l] = lines();
  assert.match(l.detail.text, /\[redacted:/);
  assert.equal(l.detail.nested.long.length, 1_000);
  // What someone wrote is kept on one line, 300 characters at most.
  assert.equal(s.signalText(`a\n  b\t c ${"y".repeat(400)}`).length, 300);
  assert.ok(s.signalText("a\n  b\t c").startsWith("a b c"));
  // A detail too large to be worth keeping is left out, and says so.
  s.recordSignal("steered", Object.fromEntries(Array.from({ length: 30 }, (_, i) => [`k${i}`, "z".repeat(900)])), { expedition: "e2" });
  assert.deepEqual(lines()[1].detail, { dropped: "too large to keep" });
});

test("it never throws", () => {
  const circular: any = {}; circular.self = circular;
  assert.doesNotThrow(() => s.recordSignal("stopped", circular));
  assert.doesNotThrow(() => s.recordSignal("stopped", "not an object" as any, null as any));
  rmSync("camp", { recursive: true, force: true });
  writeFileSync("camp", "not a folder");
  try {
    assert.doesNotThrow(() => s.recordSignal("stopped", { a: 1 }, { expedition: "e" }));
    assert.deepEqual(s.signalsOf("e"), []);
    assert.equal(s.signalsBegan(), null);
  } finally { rmSync("camp", { force: true }); }
});

test("signals are read back by run and by time, and the file is read again when it changes", () => {
  const t0 = Date.parse("2026-03-01T10:00:00Z");
  assert.deepEqual(s.signalsOf("e1"), []);
  assert.equal(s.signalsBegan(), null, "nothing on file yet");
  s.recordSignal("steered", { text: "a" }, { expedition: "e1" }, t0);
  s.recordSignal("stopped", undefined, { expedition: "e2" }, t0 + 1_000);
  s.recordSignal("followup", { secondsAfter: 5 }, { expedition: "e1" }, t0 + 2_000);
  assert.deepEqual(s.signalsOf("e1").map((x) => x.kind), ["steered", "followup"]);
  assert.deepEqual(s.signalsOf("e2").map((x) => x.kind), ["stopped"]);
  assert.deepEqual(s.signalsOf(""), []);
  assert.deepEqual(s.signalsSince(t0 + 1_000).map((x) => x.kind), ["stopped", "followup"]);
  assert.deepEqual(s.signalsSince(t0 + 3_000), []);
  assert.equal(s.signalsBegan(), t0);
  s.recordSignal("undone", undefined, { expedition: "e1" }, t0 + 4_000);
  assert.deepEqual(s.signalsOf("e1").map((x) => x.kind), ["steered", "followup", "undone"], "the new line is seen");
  // A torn or foreign line is skipped, not fatal.
  writeFileSync(s.SIGNALS_PATH, readFileSync(s.SIGNALS_PATH, "utf8") + '{"time":"2026-03-01T10:00:09Z","kind":"stop\n42\n');
  assert.equal(s.signalsOf("e1").length, 3);
});

test("a large file keeps its newer half, and the older half goes to the archive", () => {
  const t0 = Date.parse("2026-03-01T10:00:00Z");
  for (let i = 0; i < 40; i++) s.recordSignal("steered", { n: i }, { expedition: "e1" }, t0 + i * 1_000);
  assert.equal(s.trimSignals(), false);
  assert.equal(s.trimSignals(500), true);
  assert.deepEqual(s.signalsOf("e1").map((x) => x.detail!.n), Array.from({ length: 20 }, (_, i) => i + 20));
  assert.equal(s.signalsBegan(), t0 + 20_000, "the signals on file now begin later");
  const [file] = readdirSync("camp/archive/signals");
  const old = gunzipSync(readFileSync(`camp/archive/signals/${file}`)).toString("utf8").split("\n").filter(Boolean);
  assert.equal(old.length, 20);
});

test("the page's Fix on a review's findings is known by how it starts", () => {
  assert.ok(s.sendsFindingsBack("Fix these review findings. Where you think one is wrong, say why instead of changing the code.\n\n- a"));
  assert.ok(s.sendsFindingsBack("  @artificer Fix these review findings."));
  assert.ok(!s.sendsFindingsBack("Please fix these review findings"));
  assert.ok(!s.sendsFindingsBack("fix the header"));
});

test("a correction is told from an ordinary next request", () => {
  for (const yes of [
    "No, the other file.", "nope - use the old name", "That's wrong, the total should include tax", "this is not what I asked for",
    "It's still broken on mobile", "still failing with the same error", "That didn't work", "it doesn't compile",
    "You missed the footer", "you forgot to update the tests", "I said keep the old colours", "Revert that and try a smaller change",
    "wrong branch", "Fix these review findings. Where you think one is wrong, say why.", "@scout no, look in src/ not lib/",
  ]) assert.ok(s.looksLikeCorrection(yes), `a correction: ${yes}`);
  for (const no of [
    "Now add a dark mode toggle", "Thanks! Can you also update the README?", "Looks good, open a pull request", "No problem, go ahead",
    "Nothing else for now", "What does this function do?", "Notes for next time: use pnpm", "yes", "", "Add a test that the build doesn't break when the folder is empty and note it",
  ]) assert.ok(!s.looksLikeCorrection(no), `not a correction: ${no}`);
});

test("a correction put as what you see, or how it should have been, is still one", () => {
  for (const yes of [
    "The tag has to be annotated. Please recommit with an annotated tag", "Still not seeing the badge on the card (it should use the new icon)",
    "again needs to go through the formatter", "I'm not seeing the tooltip appear when the field is disabled",
    "The whole `Get Started` row should be a link", "I opened the menu and picked an item. The value flashes for a moment and then it is not saved afterwards.",
    "How come the list shows the first item twice? Here is the response: ```{}```", "The branch is not recoverable, check the reflog",
    "Sure, but make it a little less formal and closer to how I write", "`The old config mentions retries, the spec doesn't. Let's go with the spec.` Let's keep retries",
    "`We don't need Windows for now.` Let's add the Windows paths as well while we're here", "We should be replying to the second question, not the first",
    "Let's do a deeper pass", "We can leave the old sidebar. Ask the @scribe to write up the PR",
  ]) assert.ok(s.looksLikeCorrection(yes), `a correction: ${yes}`);
  for (const no of [
    "Can we rewrite the changelog for this release", "We should add a short list of manual checks", "Let's keep going",
    "It isn't set up yet, can you set it up", "This isn't done yet, carry on", "Once someone dismisses the popup we should no longer show it",
    "Lets open a follow-up PR against main", "Pick up where this left off. Check what's already done before redoing anything.",
    "`Use the spec as written.` Sounds good, go with that", "again", "Could we move the date work into its own PR", "push the changes",
    "I have added the folder", "1. same path 2. already done 3. ask it at the end", "Can we have the @scribe write the description",
  ]) assert.ok(!s.looksLikeCorrection(no), `not a correction: ${no}`);
});

test("the same request again is told from a different one", () => {
  assert.ok(s.sameRequest("Summarize the wiki page about deploys", "summarize the wiki page about deploys."));
  assert.ok(s.sameRequest("@scribe Summarize the wiki page about deploys", "Summarize   the wiki page about deploys!"));
  assert.ok(s.sameRequest("Add a dark mode toggle to the settings page header", "Please add a dark mode toggle to the settings page header"));
  assert.ok(!s.sameRequest("Add a dark mode toggle to the settings page", "Add a language picker to the settings page"));
  assert.ok(!s.sameRequest("yes", "yes"), "too short to say");
  assert.ok(!s.sameRequest("go on", "Go on."));
  assert.ok(!s.sameRequest("Fix the header", "Now fix the footer and the sidebar too"));
  for (const again of ["try again", "Try that again.", "retry", "again", "please do it again", "one more time", "Run it again please"]) assert.ok(s.asksAgain(again), again);
  for (const not of ["try again with the staging database", "again, why is this red?", "retry logic for the uploader"]) assert.ok(!s.asksAgain(not), not);
});

test("your next message after a run is a follow-up on that run: how long after, and whether it corrects it", () => {
  const now = Date.parse("2026-03-01T10:10:00Z");
  const prev = { expedition: "run-1", task: "Add a dark mode toggle to the settings page", agent: "quartermaster", endedAt: now - 42_000 };
  assert.deepEqual(s.noteFollowup("No, put it in the header instead", prev, { thread: "conv-1", project: "app" }, {}, now), ["followup"]);
  const [f] = lines();
  assert.deepEqual(f, { time: "2026-03-01T10:10:00.000Z", kind: "followup", expedition: "run-1", thread: "conv-1", agent: "quartermaster", project: "app",
    detail: { secondsAfter: 42, previous: "run-1", correction: true, text: "No, put it in the header instead" } });

  // An ordinary next request is a follow-up too, and not a correction. When the run ended isn't always known.
  s.noteFollowup("Now add a language picker", { expedition: "run-2", task: "x" }, { thread: "conv-1" }, {}, now);
  assert.deepEqual(lines()[1].detail, { secondsAfter: null, previous: "run-2", correction: false, text: "Now add a language picker" });
  // What was written is cut to 300 characters.
  s.noteFollowup("z".repeat(2_000), prev, {}, {}, now);
  assert.equal(lines()[2].detail.text.length, 300);
});

test("asking for the same thing again is a retry as well", () => {
  const now = Date.now();
  const prev = { expedition: "run-1", task: "Add a dark mode toggle to the settings page", endedAt: now - 5_000 };
  assert.deepEqual(s.noteFollowup("Add a dark mode toggle to the settings page", prev, { thread: "c" }, {}, now), ["followup", "retry"]);
  assert.deepEqual(s.noteFollowup("try again", prev, { thread: "c" }, {}, now), ["followup", "retry"]);
  const retries = s.signalsOf("run-1").filter((x) => x.kind === "retry");
  assert.deepEqual(retries.map((r) => r.detail), [
    { secondsAfter: 5, previous: "run-1", how: "same request", text: "Add a dark mode toggle to the settings page" },
    { secondsAfter: 5, previous: "run-1", how: "asked again", text: "try again" },
  ]);
  assert.deepEqual(s.noteFollowup("Add a language picker to the settings page", prev, { thread: "c" }, {}, now), ["followup"]);
});

test("the page's Fix on a review's findings is recorded as sent back", () => {
  const prev = { expedition: "review-1", task: "@warden Review the changes made above", agent: "warden" };
  assert.deepEqual(s.noteFollowup("Fix these review findings. Where you think one is wrong, say why instead of changing the code.\n\n- one", prev, { thread: "c", project: "app" }), ["followup", "sent_back"]);
  const back = s.signalsOf("review-1").find((x) => x.kind === "sent_back")!;
  assert.deepEqual([back.thread, back.project, back.agent, back.detail], ["c", "app", "warden", { why: "review", previous: "review-1" }]);
  assert.equal(s.signalsOf("review-1")[0].detail!.correction, true);
});

test("picking a run up again, or asking someone to step in, is a follow-up but never a correction or a retry", () => {
  const prev = { expedition: "run-1", task: "Pick up where this left off and finish the job." };
  assert.deepEqual(s.noteFollowup("Pick up where this left off and finish the job.", prev, {}, { resume: true }), ["followup"]);
  assert.deepEqual(s.noteFollowup("@warden Review the changes made above. You missed nothing?", prev, {}, { aside: true }), ["followup"]);
  const [a, b] = lines();
  assert.deepEqual([a.detail.resume, a.detail.correction], [true, false]);
  assert.deepEqual([b.detail.aside, b.detail.correction], [true, false]);
  // No run before it: nothing to say.
  assert.deepEqual(s.noteFollowup("hello", { expedition: "", task: "" }), []);
});
