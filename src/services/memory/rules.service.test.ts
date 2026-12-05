// The rule engine (rules.service.ts): grouping, the candidate bar, the place a rule goes, the three
// outcomes, the lossless retry, "not one thing" being remembered, the night shift's limits, and the
// first run on a camp shaped like today's (the signing, no-push-to-main, smallest-change, show-the-text
// and no-unasked-commits lessons kept several times over, and the steps for re-signing a pushed commit).
// The fixtures paraphrase those shapes; none of it is a real camp's text. Meaning is a stand-in that
// scores by topic, and the model a stand-in that drafts from the group it's shown: nothing is called.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { enterSandbox } from "../../../tests/helpers/sandbox.ts";

enterSandbox("rule-engine");
const E = await import("./rules.service.ts");
const k = await import("./keeping.service.ts");
const R = await import("../../stores/rules.store.ts");
const N = await import("../jobs/nightshift.service.ts");
const { writeMemory, fullMemory } = await import("./memory.service.ts");
const { writeAbout } = await import("../../stores/memlog.store.ts");
const { EVIDENCE_PATH } = await import("../../stores/evidence.store.ts");
const { pendingSkills } = await import("../skills/forge.service.ts");
const { rl } = await import("../../tools/tools.tool.ts");
after(() => rl.close());

type Piece = import("./rules.service.ts").Piece;
type Pair = import("./rules.service.ts").Pair;

// ---------- Stand-ins ----------
// Meaning by topic: two texts on one topic score 0.8, anything else 0.1. The first topic that matches wins.
const TOPICS: [string, RegExp][] = [
  ["amend", /amend|re-?sign|force-with-lease/i],
  ["sign", /sign|verified/i],
  ["push", /push(ed)? (straight |directly )?to main|main is never pushed/i],
  ["small", /small(est)? safe/i],
  ["show", /show .*(word|text)|showing me the text/i],
  ["unasked", /commit (unless|without)|committed without|unless (you were|the user) ask/i],
  ["travel", /travel|airport/i],
  ["deploy", /deploy/i],
];
const topicOf = (t: string) => TOPICS.find(([, re]) => re.test(t))?.[0] ?? `other:${t}`;
const byTopic: import("./rules.service.ts").Likeness = async (texts, at) => {
  const out: { a: number; b: number; sim: number }[] = [];
  for (let a = 0; a < texts.length; a++) for (let b = a + 1; b < texts.length; b++) {
    const sim = topicOf(texts[a]) === topicOf(texts[b]) ? 0.8 : 0.1;
    if (sim >= at) out.push({ a, b, sim });
  }
  return out;
};
const noEmbedder: import("./rules.service.ts").Likeness = async () => null;

// The model: reads the group it's shown and drafts a rule worded for its topic (the amend steps as a
// skill), or merged notes when only that is offered. calls: every prompt it was given.
const RULES: Record<string, string> = {
  sign: "Sign every commit with `git commit -S`; never make an unsigned one",
  push: "Never push to main: every change goes through a pull request",
  small: "Make the smallest safe change and verify it with tests, lint and types",
  show: "Show the exact text of anything posted for the user and wait for a yes",
  unasked: "Never commit unless the user asks for a commit",
  amend: "To sign a commit that's already pushed, follow the signed-amend skill",
};
function drafter(calls: string[] = []) {
  return async (_system: string, prompt: string) => {
    calls.push(prompt);
    const lines = prompt.slice(0, prompt.search(/\n\n(Rules that already exist|Outcomes)/)).split("\n").filter((l) => /^\d+\. /.test(l));
    const topic = topicOf(lines.map((l) => l.replace(/^\d+\. \[[^\]]*\] /, "")).join(" "));
    const notes = lines.flatMap((l, i) => (/\[note in /.test(l) ? [i + 1] : []));
    if (!/"rule"/.test(prompt.slice(prompt.lastIndexOf("Outcomes")))) return JSON.stringify({ one: true, outcome: "notes", notes: [{ text: `Merged: ${topic}`, from: notes }] });
    if (!RULES[topic]) return JSON.stringify({ one: false });
    return JSON.stringify({ one: true, outcome: "rule", rule: RULES[topic], why: "", replaces: notes,
      steps: topic === "amend" ? { name: "signed-amend", description: "Add a signature to a pushed commit", instructions: "1. git commit --amend -S --no-edit\n2. git log --show-signature -1\n3. git push --force-with-lease" } : null });
  };
}
// The outcomes a run found, without proposing anything.
const found = (r: { outcomes: import("./rules.service.ts").Outcome[] }) => r.outcomes.map((o) => o.kind === "rule" ? `rule ${o.place}: ${o.text}` : o.kind === "merge" ? `merge ${o.where}` : `drop ${o.notes.length} by ${o.rule.text}`);

// Pieces made by hand. day: November 2026.
let n = 0;
const note = (where: string, text: string, day: number, how?: string): Piece =>
  ({ kind: "note", where, text, day: `2026-11-${String(day).padStart(2, "0")}`, ...(where.startsWith("agent:") ? { agent: where.slice(6) } : where.startsWith("project:") ? { project: where.slice(8) } : {}), ...(how ? { how } : {}) });
const ev = (kind: "correction" | "rating" | "kept", text: string, day: number, more: Partial<Piece> = {}): Piece =>
  ({ kind, text, day: `2026-11-${String(day).padStart(2, "0")}`, ref: `signals.jsonl@${n++}`, how: kind === "correction" ? "followup" : kind === "rating" ? "down" : "remember", ...more });

function reset() {
  writeFileSync(R.RULES_PATH, JSON.stringify({ version: 1, rules: [], archive: [], tombstones: [] }));
  writeFileSync("camp/memory-proposals.json", "[]");
  writeFileSync("camp/memory-dismissed.json", "[]");
  rmSync("camp/rule-engine.json", { force: true });
  rmSync(EVIDENCE_PATH, { force: true });
  rmSync(N.NIGHT_DIR, { recursive: true, force: true });
  rmSync("skills/.pending", { recursive: true, force: true });
  writeAbout("");
  for (const id of ["quartermaster", "artificer", "scout", "scribe", "warden"]) writeMemory(id, "");
}

// ---------- Grouping ----------
test("pairs join closest first into groups of at most six, and one loose pair doesn't chain a stranger in", () => {
  const p = (a: number, b: number, meaning: number): Pair => ({ a, b, meaning, words: 0 });
  // 0–6 all one subject (seven pieces): the closest six make the group, the seventh stays out.
  const seven = [];
  for (let a = 0; a < 7; a++) for (let b = a + 1; b < 7; b++) seven.push(p(a, b, b === 6 ? 0.6 : 0.9 - a * 0.01));
  assert.deepEqual(E.groupsOf(7, seven), [[0, 1, 2, 3, 4, 5]]);
  // 7–8–9 close together; 10 pairs only with 9: one pair of three isn't half, so 10 stays apart.
  assert.deepEqual(E.groupsOf(11, [p(7, 8, 0.9), p(7, 9, 0.85), p(8, 9, 0.85), p(9, 10, 0.7)]), [[7, 8, 9]]);
  // Two pairs that link across by two of four: half, so they're one group.
  assert.deepEqual(E.groupsOf(4, [p(0, 1, 0.9), p(2, 3, 0.9), p(0, 2, 0.7), p(1, 2, 0.7)]), [[0, 1, 2, 3]]);
  // Under the bar is no pair at all.
  assert.deepEqual(E.groupsOf(3, [p(0, 1, 0.57), p(1, 2, 0.3)]), []);
});

test("shared words alone don't pair two pieces that mean different things, unless there's no embedder to ask", async () => {
  // A short correction shares three words with a long note on another subject: alike() makes it 0.6.
  const texts = ["Answer the question instead of adding it as a todo", "For travel item questions, check the official pages instead of answering from memory"];
  const withMeaning = await E.pairsOf(texts, byTopic);
  assert.equal(withMeaning.byMeaning, true);
  assert.ok(withMeaning.pairs[0].words >= E.WORDS_AT, "they share enough words");
  assert.equal(withMeaning.pairs[0].meaning, 0, "but mean different things");
  assert.deepEqual(E.groupsOf(2, withMeaning.pairs), [], "so they stay apart");
  const wordsOnly = await E.pairsOf(texts, noEmbedder);
  assert.equal(wordsOnly.byMeaning, false);
  assert.deepEqual(E.groupsOf(2, wordsOnly.pairs), [[0, 1]], "words alone is all there is with the embedder off");
  // Reworded lines that share few words are joined by meaning.
  const signing = ["Every commit has to be verified with git commit -S", "Signed commits only, never unsigned ones"];
  assert.deepEqual(E.groupsOf(2, (await E.pairsOf(signing, byTopic)).pairs), [[0, 1]]);
});

test("notes and evidence become pieces: a kept line that is still a note is that note, a stop or a bare thumbs-down says nothing", () => {
  const pieces = E.piecesFrom([{ where: "agent:scout", text: "Cite every source", date: "2026-11-02" }], [
    { time: "2026-11-02T10:00:00.000Z", kind: "kept", how: "feedback", text: "Cite every source", agent: "scout", run: "r1", ref: "memory-log.jsonl@a" },
    { time: "2026-11-03T10:00:00.000Z", kind: "correction", how: "stopped", text: "Stopped the run", ref: "signals.jsonl@b" },
    { time: "2026-11-03T10:00:00.000Z", kind: "rating", how: "down", text: 'Thumbs-down on "find the docs"', ref: "feedback.jsonl@c" },
    { time: "2026-11-04T10:00:00.000Z", kind: "correction", how: "followup", text: "No, cite the page", agent: "scout", ref: "signals.jsonl@d" },
    { time: "2026-11-04T11:00:00.000Z", kind: "correction", how: "followup", text: "no, cite the page", agent: "scout", ref: "signals.jsonl@e" },
  ]);
  assert.deepEqual(pieces.map((p) => [p.kind, p.text, p.day, p.how ?? ""]), [
    ["note", "Cite every source", "2026-11-02", "feedback"],
    ["correction", "No, cite the page", "2026-11-04", "followup"],
  ], "the same words on the same day are one piece");
  assert.equal(pieces[0].run, "r1");
});

// ---------- Candidates and places ----------
test("a candidate: three pieces over two days, or two if one is a correction or feedback; strong at five over three days with one", () => {
  const w = (ps: Piece[]) => { const x = E.weigh(ps); return [x.candidate, x.strong]; };
  assert.deepEqual(w([note("about", "a", 1), note("about", "b", 2), note("about", "c", 2)]), [true, false]);
  assert.deepEqual(w([note("about", "a", 1), note("about", "b", 1), note("about", "c", 1)]), [false, false], "one day repeating itself isn't a pattern");
  assert.deepEqual(w([note("about", "a", 1), note("about", "b", 2)]), [false, false]);
  assert.deepEqual(w([note("about", "a", 1), ev("correction", "b", 2)]), [true, false]);
  assert.deepEqual(w([note("about", "a", 1), note("agent:scout", "b", 2, "feedback")]), [true, false], "a note kept from your feedback counts like a correction");
  assert.deepEqual(w([note("about", "a", 1), ev("correction", "b", 2, { how: "retry" })]), [false, false], "a retry is the request again, not a correction");
  const five = [note("about", "a", 1), note("about", "b", 2), note("about", "c", 3), note("about", "d", 3), note("about", "e", 3)];
  assert.deepEqual(w(five), [true, false], "five over three days, but nothing sharp");
  assert.deepEqual(w([...five.slice(0, 4), ev("rating", "e", 3)]), [true, true]);
});

test("a rule goes to the narrowest place that covers all its evidence", () => {
  assert.equal(E.placeFor([note("agent:artificer", "a", 1), ev("correction", "b", 2, { agent: "artificer", project: "p1" })]), "agent:artificer");
  assert.equal(E.placeFor([note("project:p1", "a", 1), ev("correction", "b", 2, { agent: "scout", project: "p1" }), ev("kept", "c", 3, { agent: "artificer", project: "p1" })]), "project:p1");
  assert.equal(E.placeFor([note("agent:artificer", "a", 1), note("agent:quartermaster", "b", 2)]), "camp", "two crew members: camp");
  assert.equal(E.placeFor([note("agent:artificer", "a", 1), note("about", "b", 2)]), "camp", "a note about you reaches everyone");
  assert.equal(E.placeFor([ev("correction", "a", 1), ev("correction", "b", 2)]), "camp", "evidence from no crew member or project");
});

// ---------- The three outcomes ----------
test("one finder, three outcomes: a rule, merged notes, and a note a rule already says dropped", async () => {
  reset();
  const sign = R.addRule({ place: "camp", text: "Sign every commit with git commit -S" });
  writeMemory("scout", "- 2026-11-05 Deploy previews go to the staging bucket\n- 2026-11-05 Deploy previews need the staging token first");
  writeMemory("artificer", "- 2026-11-02 Sign each commit you make with git commit -S");
  const pieces = [
    // a rule: three over three days
    note("about", "Main is never pushed to directly", 1), note("agent:quartermaster", "Don't push to main, open a pull request", 2), ev("correction", "you pushed straight to main again", 3),
    // merged notes: two in one place, one day (not a candidate)
    note("agent:scout", "Deploy previews go to the staging bucket", 5), note("agent:scout", "Deploy previews need the staging token first", 5),
    // a drop: the rule already says it (and its group is covered, so it isn't drafted)
    note("agent:artificer", "Sign each commit you make with git commit -S", 2), ev("correction", "that commit isn't signed", 3),
  ];
  const calls: string[] = [];
  const r = await E.runEngine({ pieces, rules: [sign], likeness: byTopic, ask: drafter(calls), propose: false });
  assert.deepEqual(found(r).sort(), [
    "drop 1 by Sign every commit with git commit -S",
    "merge agent:scout",
    `rule camp: ${RULES.push}`,
  ]);
  assert.equal(r.calls, 2, "the drop needs no model");
  assert.equal(r.skipped.covered, 1);
  const rule = r.outcomes.find((o) => o.kind === "rule")!;
  assert.ok(rule.kind === "rule" && rule.replaces.length === 2 && rule.evidence.length === 3 && !rule.strong);

  // Proposed through keeping's own: an add, a merge of the two notes, and the rule with the note it replaces.
  const live = await E.runEngine({ pieces, rules: [sign], likeness: byTopic, ask: drafter() });
  assert.deepEqual(live.proposed, { rule: 1, merge: 1, drop: 1 });
  const waiting = k.proposals();
  const add = waiting.find((p) => p.kind === "rule" && p.change === "add")!;
  assert.ok(add.kind === "rule");
  assert.deepEqual([add.place, add.after, add.by, add.replaces.length, add.evidence.map((e) => e.kind)], ["camp", RULES.push, "engine", 0, ["note", "note", "correction"]],
    "(the notes it names aren't in those files, so nothing is taken out)");
  const merge = waiting.find((p) => p.kind === "merge")!;
  assert.ok(merge.kind === "merge" && merge.where === "agent:scout" && merge.text === "Merged: deploy");
  const drop = waiting.find((p) => p.kind === "rule" && p.change === "reword")!;
  assert.ok(drop.kind === "rule");
  assert.deepEqual([drop.rules, drop.after, drop.replaces], [[sign.id], sign.text, [{ where: "agent:artificer", text: "Sign each commit you make with git commit -S" }]]);
  // Approving the drop keeps the rule as it is and takes the note out.
  k.settleProposal(drop.id, "approve");
  assert.equal(fullMemory("artificer"), "");
  assert.equal(R.loadRules().rules[0].text, sign.text);

  // Run again: what's waiting isn't drafted twice.
  const again = await E.runEngine({ pieces, rules: R.loadRules().rules, likeness: byTopic, ask: drafter() });
  assert.equal(again.proposed.rule, 0);
  assert.ok(again.skipped.waiting + again.skipped.covered >= 1);
});

test("a merge of three notes into two has no proposal of its own yet: it's held, not forced into a pair", async () => {
  reset();
  const pieces = [note("agent:scout", "Deploy one", 5), note("agent:scout", "Deploy two", 5), note("agent:scout", "Deploy three", 5)];
  const ask = async () => JSON.stringify({ one: true, outcome: "notes", notes: [{ text: "Deploy one and two", from: [1, 2] }, { text: "Deploy three", from: [3] }] });
  const r = await E.runEngine({ pieces, rules: [], likeness: byTopic, ask });
  assert.deepEqual([found(r), r.held, r.ids.length], [["merge agent:scout"], 1, 0]);
  // Not fewer lines than went in: not a merge at all.
  const same = await E.runEngine({ pieces, rules: [], likeness: byTopic, propose: false,
    ask: async () => JSON.stringify({ one: true, outcome: "notes", notes: [1, 2, 3].map((i) => ({ text: `Deploy ${i}`, from: [i] })) }) });
  assert.deepEqual([same.outcomes.length, same.failed], [0, 1]);
});

// ---------- The lossless check ----------
test("every draft goes through the lossless check: one retry with what went missing, then it's dropped", async () => {
  reset();
  const pieces = [note("about", "Main is never pushed to directly (not even with `-f`)", 1), note("agent:quartermaster", "Don't push to main", 2), ev("correction", "you pushed to main", 3)];
  const prompts: string[] = [];
  const seen: [string[], string, string | undefined][] = [];
  let answers = [{ ok: false, missing: ["-f"] }, true];
  const lossless = (sources: string[], draft: string, skill?: string) => { seen.push([sources, draft, skill]); return answers.shift()!; };
  const ok = await E.runEngine({ pieces, rules: [], likeness: byTopic, ask: drafter(prompts), lossless, propose: false });
  assert.deepEqual([found(ok), ok.calls, ok.lossy], [[`rule camp: ${RULES.push}`], 2, 0]);
  assert.match(prompts[1], /lost something the sources say: -f/);
  assert.deepEqual(seen[0][0].sort(), ["Don't push to main", "Main is never pushed to directly (not even with `-f`)"], "the notes it replaces are its sources");

  answers = [false, false];
  const no = await E.runEngine({ pieces, rules: [], likeness: byTopic, ask: drafter(), lossless, propose: false });
  assert.deepEqual([no.outcomes, no.calls, no.lossy], [[], 2, 1], "dropped after one retry");
  // With no calls left for the retry, it's dropped too.
  answers = [false];
  const short = await E.runEngine({ pieces, rules: [], likeness: byTopic, ask: drafter(), lossless, propose: false, calls: 1 });
  assert.deepEqual([short.outcomes, short.calls], [[], 1]);
  // A drop is checked as well: the rule against the notes it would replace.
  const sign = { ...R.addRule({ place: "camp", text: "Sign every commit" }) };
  const kept = await E.runEngine({ pieces: [note("agent:artificer", "Sign each commit with -S", 1)], rules: [sign], likeness: byTopic, ask: drafter(), lossless: () => ({ ok: false, missing: ["-S"] }), propose: false });
  assert.deepEqual([kept.outcomes, kept.lossy], [[], 1]);
});

// ---------- "Not one thing" ----------
test("the model may say a group isn't one thing: remembered against those lines until one of them changes", async () => {
  reset();
  const pieces = [note("about", "Travel bags go in the overhead bin", 1), note("about", "Travel days start at the airport lounge", 2), ev("correction", "travel is booked through the portal", 3)];
  const calls: string[] = [];
  const apart = async (s: string, p: string) => { calls.push(p); return '{"one": false}'; };
  const first = await E.runEngine({ pieces, rules: [], likeness: byTopic, ask: apart });
  assert.deepEqual([first.notOne, first.outcomes.length, calls.length], [1, 0, 1]);
  const second = await E.runEngine({ pieces, rules: [], likeness: byTopic, ask: apart });
  assert.deepEqual([second.skipped.apart, calls.length], [1, 1], "not asked again");
  // One line changes: asked again.
  const changed = [pieces[0], { ...pieces[1], text: "Travel days start two hours early at the airport" }, pieces[2]];
  await E.runEngine({ pieces: changed, rules: [], likeness: byTopic, ask: apart });
  assert.equal(calls.length, 2);
  // A dry run remembers nothing.
  rmSync("camp/rule-engine.json");
  await E.runEngine({ pieces, rules: [], likeness: byTopic, ask: apart, propose: false });
  assert.equal(existsSync("camp/rule-engine.json"), false);
});

test("a draft that doesn't fit is asked for once more, told why; facts aren't made a rule", async () => {
  reset();
  const pieces = [note("about", "Main is never pushed to directly", 1), note("agent:quartermaster", "Don't push to main", 2), ev("correction", "you pushed to main", 3)];
  const prompts: string[] = [];
  const replies = [JSON.stringify({ one: true, outcome: "rule", rule: "x".repeat(R.RULE_MAX + 1), replaces: [] }), JSON.stringify({ one: true, outcome: "rule", rule: RULES.push, replaces: [1] })];
  const long = await E.runEngine({ pieces, rules: [], likeness: byTopic, ask: async (_s, p) => { prompts.push(p); return replies.shift()!; }, propose: false });
  assert.deepEqual([found(long), long.calls], [[`rule camp: ${RULES.push}`], 2]);
  assert.match(prompts[1], /didn't fit: the rule is 201 characters, and it must be at most 200/);
  // "A rule already says it" with no rule shown isn't believed: asked again.
  const answers = ['{"one": true, "outcome": "covered"}', JSON.stringify({ one: true, outcome: "rule", rule: RULES.push, replaces: [] })];
  const notShown = await E.runEngine({ pieces, rules: [], likeness: byTopic, ask: async () => answers.shift()!, propose: false });
  assert.deepEqual([found(notShown), notShown.said], [[`rule camp: ${RULES.push}`], 0]);
  // Facts about one piece of work: remembered like "not one thing".
  const facts = async () => '{"one": true, "outcome": "facts"}';
  const first = await E.runEngine({ pieces, rules: [], likeness: byTopic, ask: facts });
  assert.deepEqual([first.facts, first.outcomes.length], [1, 0]);
  assert.equal((await E.runEngine({ pieces, rules: [], likeness: byTopic, ask: facts })).skipped.apart, 1);
});

test("'a rule already says it' is remembered only when that rule is in force", async () => {
  reset();
  const pieces = [note("about", "Main is never pushed to directly", 1), note("agent:quartermaster", "Don't push to main", 2), ev("correction", "you pushed to main", 3)];
  const said = async () => '{"one": true, "outcome": "covered"}';
  // Shown a rule that's only waiting for you: not remembered, so it's asked again.
  writeFileSync("camp/memory-proposals.json", "[]");
  k.proposeRule({ change: "add", place: "camp", text: "Never push to main directly", by: "you" });
  const w1 = await E.runEngine({ pieces, rules: [], likeness: byTopic, ask: said });
  assert.deepEqual([w1.said, w1.skipped.covered], [0, 1], "(a waiting add that says it skips the group without a call)");
  // Shown a rule in force that's on the subject but doesn't plainly say it: the model's "covered" is remembered.
  writeFileSync("camp/memory-proposals.json", "[]");
  const live = R.addRule({ place: "camp", text: "Main is never pushed to directly by anyone" });
  const loose: import("./rules.service.ts").Likeness = async (texts, at) => (await byTopic(texts, at))!.map((p) => (texts[p.b] === live.text && texts[p.a] !== pieces[0].text ? { ...p, sim: 0.6 } : p));
  const r1 = await E.runEngine({ pieces, rules: [live], likeness: loose, ask: said });
  assert.deepEqual([r1.said, r1.skipped.covered], [1, 0]);
  assert.equal((await E.runEngine({ pieces, rules: [live], likeness: loose, ask: said })).skipped.apart, 1);
});

test("a group you turned down as a rule isn't drafted again", async () => {
  reset();
  writeFileSync("camp/memory-dismissed.json", JSON.stringify([{ text: "Never push to main", where: "about", time: "2026-11-10T00:00:00.000Z", rule: "add", reason: "too obvious" }]));
  const pieces = [note("about", "Main is never pushed to directly", 1), note("agent:quartermaster", "Don't push to main", 2), ev("correction", "you pushed to main", 3)];
  const r = await E.runEngine({ pieces, rules: [], likeness: byTopic, ask: drafter(), propose: false });
  assert.deepEqual([r.skipped.dismissed, r.calls], [1, 0]);
});

// ---------- The night shift ----------
test("the night shift: three calls for the engine after its tidies, at most five proposals, the strongest first", async () => {
  reset();
  // Three rules, each already saying notes in some places (three drops, no model), and three candidates to draft.
  for (const text of ["Use the deploy script, never deploy by hand", "Sign every commit", "Travel is booked through the portal"]) R.addRule({ place: "camp", text });
  writeAbout(["- 2026-11-01 Main is never pushed to directly", "- 2026-11-03 Make the smallest safe change you can", "- 2026-11-04 Show the exact wording before it's posted"].join("\n"));
  writeMemory("quartermaster", ["- 2026-11-02 Don't push to main, open a pull request", "- 2026-11-04 Aim for the smallest safe change", "- 2026-11-05 Show me the text first, then post"].join("\n"));
  writeMemory("scout", "- 2026-11-01 Deploy with the script\n- 2026-11-02 Sign commits\n- 2026-11-03 Travel goes through the portal");
  writeMemory("scribe", "- 2026-11-01 Deploy only by script\n- 2026-11-02 Signed commits always\n- 2026-11-03 Book travel on the portal");
  writeMemory("warden", "- 2026-11-01 Deploys go through the script\n- 2026-11-02 Sign what you commit");
  writeFileSync(EVIDENCE_PATH, [
    { time: "2026-11-06T09:00:00.000Z", kind: "correction", how: "followup", text: "you pushed to main again", ref: "signals.jsonl@1" },
    { time: "2026-11-07T09:00:00.000Z", kind: "correction", how: "followup", text: "you pushed to main without a PR", ref: "signals.jsonl@2" },
    { time: "2026-11-08T09:00:00.000Z", kind: "rating", how: "down", text: "pushed straight to main", ref: "feedback.jsonl@3" },
    { time: "2026-11-09T09:00:00.000Z", kind: "kept", how: "suggestion", text: "The smallest safe change wins", agent: "scout", ref: "memory-log.jsonl@4" },
    { time: "2026-11-09T09:00:00.000Z", kind: "rating", how: "down", text: "posted it without showing me the text", ref: "feedback.jsonl@5" },
  ].map((l) => JSON.stringify(l)).join("\n") + "\n");
  const seen: string[] = [];
  const at = new Date(2026, 10, 14, 2);
  const record = await N.runNight({ now: at, ask: drafter(seen), report: async () => [], paused: null, engine: { likeness: byTopic } });
  assert.equal(seen.length, 3, "the engine's three calls (nothing was full enough to tidy)");
  assert.equal(record.calls, 3);
  assert.deepEqual([record.rules!.ids.length, record.rules!.rule, record.rules!.drop], [5, 3, 2], "six found, five proposed: the weakest drop waits");
  const waiting = k.proposals().filter((p) => p.kind === "rule");
  const first = waiting.find((p) => p.id === record.rules!.ids[0])!;
  assert.ok(first.kind === "rule" && first.after === RULES.push, "the strongest first: five pieces over five days with corrections");
  const raw = JSON.parse(readFileSync("camp/memory-proposals.json", "utf8")) as any[];
  assert.deepEqual(raw.filter((p) => p.strong).map((p) => p.after), [RULES.push], "only it meets the level-2 bar, and says so");

  // With your usage limit used up: no model calls, but drops need none.
  reset();
  R.addRule({ place: "camp", text: "Sign every commit" });
  writeMemory("scout", "- 2026-11-02 Sign commits");
  writeAbout("- 2026-11-01 Main is never pushed to directly\n- 2026-11-03 Don't push to main");
  writeFileSync(EVIDENCE_PATH, JSON.stringify({ time: "2026-11-06T09:00:00.000Z", kind: "correction", how: "followup", text: "you pushed to main again", ref: "signals.jsonl@1" }) + "\n");
  const none: string[] = [];
  const paused = await N.runNight({ now: new Date(2026, 10, 15, 2), ask: drafter(none), report: async () => [], paused: Date.now() + 3_600_000, engine: { likeness: byTopic } });
  assert.deepEqual([none.length, paused.calls, paused.rules?.drop, paused.rules?.rule], [0, 0, 1, 0]);
});

// ---------- The first run ----------
test("the first run on today's shape of memory proposes the standing rules it keeps repeating, and the signed-amend skill", async () => {
  reset();
  writeAbout([
    "- 2026-11-28 Every commit has to be verified: sign it with `git commit -S`, and never make an unsigned one",
    "- 2026-11-29 Main is never pushed to directly; changes reach it through a pull request",
    "- 2026-11-30 Keep changes the smallest safe ones, and check them with tests, lint and types before saying done",
    "- 2026-11-27 Before a review comment or reply is posted, show me its exact words and wait for a yes",
  ].join("\n"));
  writeMemory("quartermaster", [
    "- 2026-12-02 Signed commits only (git commit -S); unsigned commits are never made",
    "- 2026-12-03 Don't push to main; open a pull request from a branch",
    "- 2026-12-02 Go for the smallest safe change and verify it with tests, lint and type checks",
    "- 2026-12-01 The crew doesn't commit unless the user asks for a commit",
  ].join("\n"));
  writeMemory("artificer", [
    "- 2026-11-20 Sign each commit with `git commit -S`",
    "- 2026-11-25 To add a signature to a pushed commit: amend with `git commit --amend -S --no-edit`, check `git log --show-signature -1`, then push with `--force-with-lease`",
    "- 2026-12-01 A pushed commit missing its signature is re-signed with an amend and pushed with --force-with-lease",
    "- 2026-12-02 Don't commit work unless you were asked to",
  ].join("\n"));
  writeFileSync(EVIDENCE_PATH, [
    { time: "2026-11-30T09:00:00.000Z", kind: "correction", how: "followup", text: "That commit isn't signed, redo it as a verified commit", agent: "artificer", ref: "signals.jsonl@1" },
    { time: "2026-12-01T09:00:00.000Z", kind: "correction", how: "followup", text: "needs to be a verified commit again", agent: "artificer", ref: "signals.jsonl@2" },
    { time: "2026-12-03T09:00:00.000Z", kind: "correction", how: "followup", text: "you committed without me asking, please don't", agent: "artificer", ref: "signals.jsonl@3" },
    { time: "2026-12-04T09:00:00.000Z", kind: "correction", how: "followup", text: "don't push straight to main, open a PR", ref: "signals.jsonl@4" },
    { time: "2026-11-21T09:00:00.000Z", kind: "kept", how: "suggestion", text: "Show the exact wording of a PR comment before it is posted", agent: "warden", ref: "memory-log.jsonl@5" },
    { time: "2026-12-02T09:00:00.000Z", kind: "rating", how: "down", text: "posted the comment without showing me the text first", ref: "feedback.jsonl@6" },
    { time: "2026-11-26T09:00:00.000Z", kind: "kept", how: "remember", text: "After an amend that re-signs a commit, push with --force-with-lease", agent: "artificer", ref: "memory-log.jsonl@7" },
    { time: "2026-12-04T09:00:00.000Z", kind: "kept", how: "suggestion", text: "Smallest safe change, checked with tests, lint and types", agent: "quartermaster", ref: "memory-log.jsonl@8" },
    { time: "2026-12-04T10:00:00.000Z", kind: "correction", how: "stopped", text: "Stopped the run", ref: "signals.jsonl@9" },
  ].map((l) => JSON.stringify(l)).join("\n") + "\n");

  // A dry run shows what it would propose, and proposes nothing.
  const dry = await E.runEngine({ likeness: byTopic, ask: drafter(), calls: 10, most: 10, propose: false });
  assert.deepEqual(k.proposals(), []);
  assert.deepEqual(found(dry).sort(), [
    `rule agent:artificer: ${RULES.amend}`,
    `rule camp: ${RULES.push}`, `rule camp: ${RULES.show}`, `rule camp: ${RULES.sign}`, `rule camp: ${RULES.small}`, `rule camp: ${RULES.unasked}`,
  ].sort());

  // The real run: each a proposal, the signing rule strong, the amend steps a skill waiting for review.
  const r = await E.runEngine({ likeness: byTopic, ask: drafter(), calls: 10, most: 10 });
  assert.equal(r.proposed.rule, 6);
  const adds = k.proposals().flatMap((p) => (p.kind === "rule" && p.change === "add" ? [p] : []));
  const sign = adds.find((p) => p.after === RULES.sign)!;
  assert.deepEqual([sign.place, sign.replaces.map((n) => n.where).sort()], ["camp", ["about", "agent:artificer", "agent:quartermaster"]]);
  assert.ok(sign.evidence.some((e) => e.kind === "correction"));
  const raw = JSON.parse(readFileSync("camp/memory-proposals.json", "utf8")) as any[];
  assert.ok(raw.find((p) => p.after === RULES.sign).strong);
  const amend = adds.find((p) => p.after === RULES.amend)!;
  assert.equal(amend.place, "agent:artificer");
  assert.ok(pendingSkills().some((s: any) => JSON.stringify(s).includes("signed-amend")), "the steps wait for review as a skill");
  // Approving the signing rule takes the three notes it replaces out.
  k.settleProposal(sign.id, "approve");
  assert.doesNotMatch(fullMemory("artificer") + fullMemory("quartermaster"), /git commit -S`?$/m);
  assert.equal(R.rulesFor("camp")[0].text, RULES.sign);
});
