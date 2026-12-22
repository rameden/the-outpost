// The rule engine (rules.service.ts): grouping, the candidate bar, the place a rule goes, the three
// outcomes, the lossless retry, "not one thing" being remembered, the night shift's limits, and the
// automation levels each outcome lands at (a strong add held for the veto, a weaker one asking, a
// lossless merge or drop made on its own and undoable), and the
// first run on a camp shaped like today's (the signing, no-push-to-main, smallest-change, show-the-text
// and no-unasked-commits lessons kept several times over, and the steps for re-signing a pushed commit).
// The fixtures paraphrase those shapes; none of it is a real camp's text. Meaning is a stand-in that
// scores by topic, and the model a stand-in that drafts from the group it's shown: nothing is called.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { enterSandbox } from "../../../tests/helpers/sandbox.ts";
import { handClock, HOUR } from "../../../tests/helpers/held-day.ts";

enterSandbox("rule-engine");
const E = await import("./rules.service.ts");
const k = await import("./keeping.service.ts");
const R = await import("../../stores/rules.store.ts");
const N = await import("../jobs/nightshift.service.ts");
const { writeMemory, fullMemory } = await import("./memory.service.ts");
const { writeAbout } = await import("../../stores/memlog.store.ts");
const { EVIDENCE_PATH } = await import("../../stores/evidence.store.ts");
const { pendingSkills, installSkill } = await import("../skills/forge.service.ts");
const { rl } = await import("../../tools/tools.tool.ts");
const { setMemoryCare } = await import("../outposts/settings.service.ts");
const { loadAuto } = await import("../../stores/memauto.store.ts");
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
  rmSync("camp/memory-auto.json", { force: true });
  setMemoryCare({ auto: "notes+rules" });
  rmSync("camp/rule-engine.json", { force: true });
  rmSync(EVIDENCE_PATH, { force: true });
  rmSync(N.NIGHT_DIR, { recursive: true, force: true });
  rmSync("skills", { recursive: true, force: true });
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

test("a project note's kept line names its writer but stays the project's: it is that note, and places as the project's", () => {
  const pieces = E.piecesFrom([{ where: "project:p1", text: "Migrations run before the seed", date: "2026-11-02" }], [
    { time: "2026-11-02T10:00:00.000Z", kind: "kept", how: "remember", text: "Migrations run before the seed", agent: "scout", project: "p1", run: "r1", ref: "memory-log.jsonl@a" },
    { time: "2026-11-03T10:00:00.000Z", kind: "kept", how: "remember", text: "Seed with npm run seed", agent: "scout", project: "p1", run: "r2", ref: "memory-log.jsonl@b" },
  ]);
  assert.deepEqual(pieces.map((p) => [p.kind, p.where ?? "", p.agent ?? "", p.project ?? "", p.run ?? ""]), [
    ["note", "project:p1", "", "p1", "r1"],
    ["kept", "", "", "p1", "r2"],
  ], "the kept line that is still a note is that note, not a second piece of Scout's");
  assert.equal(E.placeFor(pieces), "project:p1", "both written by Scout, still the project's");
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

  // Proposed through keeping's own, each through the levels: the add (three pieces, not strong) asks; the
  // merge and the drop are lossless, so they're made on their own, logged, and can be undone.
  const live = await E.runEngine({ pieces, rules: [sign], likeness: byTopic, ask: drafter() });
  assert.deepEqual([live.proposed, live.levels], [{ rule: 1, merge: 1, drop: 1 }, { 1: 2, 2: 0, 3: 1 }]);
  const waiting = k.proposals();
  assert.equal(waiting.length, 1, "only the add waits");
  const add = waiting[0];
  assert.ok(add.kind === "rule" && add.change === "add");
  assert.deepEqual([add.place, add.after, add.by, add.replaces.length, add.evidence.map((e) => e.kind)], ["camp", RULES.push, "engine", 0, ["note", "note", "correction"]],
    "(the notes it names aren't in those files, so nothing is taken out)");
  assert.deepEqual([add.level, add.mark?.kind, add.mark?.evidence, !!add.hold], [3, "rule-add", { pieces: 3, days: 3, strong: true }, false]);
  assert.equal(fullMemory("scout").trim(), `- 2026-11-05 Merged: deploy`, "the two notes merged");
  assert.equal(fullMemory("artificer"), "", "the note the rule says is gone");
  assert.equal(R.loadRules().rules[0].text, sign.text, "and the rule is as it was");
  const made = loadAuto().changes;
  assert.deepEqual(made.map((c) => [c.kind, c.level, c.from]).sort(), [["note-covered", 1, "engine"], ["note-merge", 1, "engine"]]);
  // Undone: the notes come back as they were.
  for (const c of made) k.undoChange(c.id);
  assert.match(fullMemory("scout"), /staging bucket[\s\S]*staging token|staging token[\s\S]*staging bucket/);
  assert.match(fullMemory("artificer"), /^- 2026-11-02 Sign each commit you make with git commit -S$/m);
  writeMemory("artificer", "");

  // Run again: what's waiting isn't drafted twice.
  const again = await E.runEngine({ pieces, rules: R.loadRules().rules, likeness: byTopic, ask: drafter() });
  assert.equal(again.proposed.rule, 0);
  assert.ok(again.skipped.waiting + again.skipped.covered >= 1);
});

test("a merge of three notes into two is one merge, made on its own when nothing is lost and asking when something is", async () => {
  reset();
  writeMemory("scout", "- 2026-11-05 Deploy one\n- 2026-11-05 Deploy two\n- 2026-11-05 Deploy three");
  const pieces = [note("agent:scout", "Deploy one", 5), note("agent:scout", "Deploy two", 5), note("agent:scout", "Deploy three", 5)];
  const ask = async () => JSON.stringify({ one: true, outcome: "notes", notes: [{ text: "Deploy one and two", from: [1, 2] }, { text: "Deploy three", from: [3] }] });
  const r = await E.runEngine({ pieces, rules: [], likeness: byTopic, ask });
  assert.deepEqual([found(r), r.held, r.ids.length, r.levels[1]], [["merge agent:scout"], 0, 1, 1]);
  assert.equal(fullMemory("scout").trim(), "- 2026-11-05 Deploy one and two\n- 2026-11-05 Deploy three");
  k.undoChange(loadAuto().changes[0].id);
  assert.equal(fullMemory("scout").split("\n").filter(Boolean).length, 3);

  // Not fewer lines than went in: not a merge at all.
  const same = await E.runEngine({ pieces, rules: [], likeness: byTopic, propose: false,
    ask: async () => JSON.stringify({ one: true, outcome: "notes", notes: [1, 2, 3].map((i) => ({ text: `Deploy ${i}`, from: [i] })) }) });
  assert.deepEqual([same.outcomes.length, same.failed], [0, 1]);

  // One that drops a specific (here a flag) gets past a lenient engine check, but keeping's own check
  // catches it: it asks, with what went missing on its card.
  reset();
  writeMemory("scout", "- 2026-11-05 Deploy with `--prod`\n- 2026-11-05 Deploy two");
  const lossy = await E.runEngine({ pieces: [note("agent:scout", "Deploy with `--prod`", 5), note("agent:scout", "Deploy two", 5)], rules: [], likeness: byTopic, lossless: () => true,
    ask: async () => JSON.stringify({ one: true, outcome: "notes", notes: [{ text: "Deploy carefully", from: [1, 2] }] }) });
  assert.deepEqual(lossy.levels, { 1: 0, 2: 0, 3: 1 });
  const p = k.proposals()[0];
  assert.ok(p.kind === "merge" && p.level === 3 && p.lossless?.missing.includes("--prod"));
  assert.equal(fullMemory("scout").split("\n").filter(Boolean).length, 2, "nothing changed");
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
// ---------- The levels ----------
test("each outcome lands at its level: a strong add waits out the veto and is then made, a weaker one asks", async () => {
  reset();
  const pieces = [
    // strong: five pieces over five days, with corrections
    note("about", "Main is never pushed to directly", 1), note("agent:quartermaster", "Don't push to main, open a pull request", 2),
    ev("correction", "you pushed to main again", 3), ev("correction", "you pushed to main without a PR", 4), ev("rating", "pushed straight to main", 5),
    // a candidate, but three pieces and none of them a correction
    note("about", "Make the smallest safe change you can", 1), note("agent:quartermaster", "Aim for the smallest safe change", 2), ev("kept", "The smallest safe change wins", 3),
  ];
  // A dry run says the level each would get, and changes nothing.
  const dry = await E.runEngine({ pieces, rules: [], likeness: byTopic, ask: drafter(), propose: false });
  assert.deepEqual([found(dry).sort(), dry.levels, k.proposals().length], [[`rule camp: ${RULES.push}`, `rule camp: ${RULES.small}`].sort(), { 1: 0, 2: 1, 3: 1 }, 0]);

  const r = await E.runEngine({ pieces, rules: [], likeness: byTopic, ask: drafter() });
  assert.deepEqual(r.levels, { 1: 0, 2: 1, 3: 1 });
  const push = k.proposals().find((p) => p.kind === "rule" && p.after === RULES.push)!;
  const small = k.proposals().find((p) => p.kind === "rule" && p.after === RULES.small)!;
  assert.deepEqual([push.level, push.mark?.evidence, small.level, !!small.hold], [2, { pieces: 5, days: 5, strong: true }, 3, false]);
  const clock = handClock();
  k.markShown([push.id], "page", clock.at);
  const until = Date.parse(k.proposals().find((p) => p.id === push.id)!.hold!.until!);
  assert.ok(Math.abs(until - clock.at.wall - 24 * 3_600_000) < 60_000, "held for 24 hours");
  assert.equal(R.rulesFor("camp").length, 0, "nothing added yet");
  assert.equal(clock.open(until - clock.at.wall - HOUR, (at) => k.applyDue(at)), 0, "not before its 24 hours are up");
  assert.equal(clock.open(HOUR, (at) => k.applyDue(at)), 1);
  assert.deepEqual(R.rulesFor("camp").map((x) => x.text), [RULES.push], "added once you didn't say no");
  assert.deepEqual(loadAuto().changes.map((c) => [c.kind, c.level, c.how, c.from]), [["rule-add", 2, "unvetoed", "engine"]]);
  assert.deepEqual(k.proposals().map((p) => p.id), [small.id], "the weaker add still asks");

  // Turned off in Settings: even the strong add asks.
  reset();
  setMemoryCare({ auto: "notes" });
  const off = await E.runEngine({ pieces, rules: [], likeness: byTopic, ask: drafter() });
  assert.deepEqual(off.levels, { 1: 0, 2: 0, 3: 2 });
});

test("a drop of a note a rule already says: made on its own when the rule keeps every specific, undoable; asking when it doesn't; not put again once you keep the note", async () => {
  reset();
  const sign = R.addRule({ place: "camp", text: "Sign every commit with `git commit -S`" });
  writeMemory("artificer", "- 2026-11-02 Sign each commit with `git commit -S`");
  writeMemory("scout", "- 2026-11-03 Sign your commits");
  const pieces = [note("agent:artificer", "Sign each commit with `git commit -S`", 2), note("agent:scout", "Sign your commits", 3)];
  const r = await E.runEngine({ pieces, rules: [sign], likeness: byTopic, ask: drafter() });
  assert.deepEqual([r.proposed.drop, r.levels, r.calls], [1, { 1: 1, 2: 0, 3: 0 }, 0]);
  assert.deepEqual([fullMemory("artificer"), fullMemory("scout")], ["", ""], "both notes out, from two places at once");
  const [c] = loadAuto().changes;
  assert.deepEqual([c.kind, c.level, c.notes.map((n) => n.where).sort()], ["note-covered", 1, ["agent:artificer", "agent:scout"]]);
  assert.match(c.says, /^Dropped 2 notes: a rule says them/);
  k.undoChange(c.id);
  assert.match(fullMemory("artificer"), /^- 2026-11-02 Sign each commit with `git commit -S`$/m);
  assert.match(fullMemory("scout"), /^- 2026-11-03 Sign your commits$/m);

  // A rule that leaves out what the note says: the engine's own check holds it back...
  reset();
  const bare = R.addRule({ place: "camp", text: "Sign every commit" });
  writeMemory("artificer", "- 2026-11-02 Sign each commit with `git commit -S`");
  const one = [note("agent:artificer", "Sign each commit with `git commit -S`", 2)];
  const held = await E.runEngine({ pieces: one, rules: [bare], likeness: byTopic, ask: drafter() });
  assert.deepEqual([held.lossy, held.ids.length], [1, 0]);
  // ...and past a lenient one, keeping's check makes it ask, with what's missing on its card.
  const asks = await E.runEngine({ pieces: one, rules: [bare], likeness: byTopic, ask: drafter(), lossless: () => true });
  assert.deepEqual(asks.levels, { 1: 0, 2: 0, 3: 1 });
  const p = k.proposals()[0];
  assert.ok(p.kind === "drop" && p.level === 3 && p.rule.id === bare.id && p.lossless?.missing.includes("git commit -S"));
  assert.match(fullMemory("artificer"), /git commit -S/, "nothing changed");
  // Run again while it waits: not put twice. Kept: not put to you again.
  assert.equal((await E.runEngine({ pieces: one, rules: [bare], likeness: byTopic, ask: drafter(), lossless: () => true })).outcomes.length, 0);
  k.settleProposal(p.id, "dismiss");
  assert.deepEqual([k.proposals().length, fullMemory("artificer").includes("git commit -S")], [0, true]);
  assert.equal((await E.runEngine({ pieces: one, rules: [bare], likeness: byTopic, ask: drafter(), lossless: () => true })).outcomes.length, 0);
});

test("the night shift: the engine's calls after its tidies, at most five proposals, the strongest first", async () => {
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
  assert.equal(seen.length, 3, "one call for each candidate, and nothing left to optimize (nothing was full enough to tidy)");
  assert.equal(record.calls, 3);
  assert.deepEqual([record.rules!.ids.length, record.rules!.rule, record.rules!.drop], [5, 3, 2], "six found, five proposed: the weakest drop waits");
  const waiting = k.proposals().filter((p) => p.kind === "rule");
  const first = waiting.find((p) => p.id === record.rules!.ids[0])!;
  assert.ok(first.kind === "rule" && first.after === RULES.push, "the strongest first: five pieces over five days with corrections");
  assert.deepEqual([first.level, first.mark?.evidence?.strong, !!first.hold], [2, true, true], "only it meets the level-2 bar: held for your veto");
  assert.ok(waiting.filter((p) => p.id !== first.id).every((p) => p.level === 3), "the other adds ask");
  assert.deepEqual(record.rules!.levels, { 1: 2, 2: 1, 3: 2 }, "the two drops made on their own");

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

  // The real run: each a proposal, the signing rule strong, the amend steps riding on their rule.
  const r = await E.runEngine({ likeness: byTopic, ask: drafter(), calls: 10, most: 10 });
  assert.equal(r.proposed.rule, 6);
  const adds = k.proposals().flatMap((p) => (p.kind === "rule" && p.change === "add" ? [p] : []));
  const sign = adds.find((p) => p.after === RULES.sign)!;
  assert.deepEqual([sign.place, sign.replaces.map((n) => n.where).sort()], ["camp", ["about", "agent:artificer", "agent:quartermaster"]]);
  assert.ok(sign.evidence.some((e) => e.kind === "correction"));
  assert.deepEqual([sign.level, !!sign.hold], [2, true], "strong: held for your veto, not asked");
  const amend = adds.find((p) => p.after === RULES.amend)!;
  assert.equal(amend.place, "agent:artificer");
  assert.deepEqual([amend.skill?.owner, amend.skill?.name], ["artificer", "signed-amend"], "the steps go with the rule's proposal");
  assert.match(amend.skill!.instructions, /git commit --amend -S --no-edit[\s\S]*--force-with-lease/);
  assert.deepEqual(pendingSkills(), [], "nothing waits in the Skills inbox apart from the rule");
  // Approving the signing rule takes the three notes it replaces out.
  k.settleProposal(sign.id, "approve");
  assert.doesNotMatch(fullMemory("artificer") + fullMemory("quartermaster"), /git commit -S`?$/m);
  assert.equal(R.rulesFor("camp")[0].text, RULES.sign);
  // Approving the amend rule installs its steps with it, and the rule names them.
  k.settleProposal(amend.id, "approve", undefined, { installSkill });
  assert.deepEqual(R.rulesFor("agent:artificer").map((x) => [x.text, x.skill]), [[RULES.amend, "artificer/signed-amend"]]);
  assert.match(readFileSync("skills/artificer/signed-amend/SKILL.md", "utf8"), /created_by: engine[\s\S]*--force-with-lease/);
  assert.deepEqual(pendingSkills(), []);
});

// ---------- Find duplicates: one place, now ----------
test("find in one place: its duplicate pair merged on its own, notes elsewhere left alone, and nothing written as the night's run", async () => {
  reset();
  writeMemory("scout", "- 2026-11-05 Deploy previews go to the staging bucket\n- 2026-11-05 Deploy previews need the staging token first");
  writeMemory("artificer", "- 2026-11-06 Deploy from the release branch only");
  const pieces = [note("agent:scout", "Deploy previews go to the staging bucket", 5), note("agent:scout", "Deploy previews need the staging token first", 5),
    note("agent:artificer", "Deploy from the release branch only", 6), ev("correction", "the deploy went out without the token", 6, { agent: "artificer" })];
  const prompts: string[] = [];
  const r = await E.findIn("agent:scout", { pieces, rules: [], likeness: byTopic, ask: drafter(prompts), paused: false });
  assert.deepEqual([r.where, r.groups, r.calls, r.found, r.proposed, r.applied, r.asking], ["agent:scout", 1, 1, { rule: 0, merge: 1, drop: 0 }, { rule: 0, merge: 1, drop: 0 }, 1, 0]);
  assert.doesNotMatch(prompts[0], /release branch|without the token/, "another place's note, and evidence that doesn't reach this place, aren't weighed");
  assert.equal(fullMemory("scout").trim(), "- 2026-11-05 Merged: deploy");
  assert.match(fullMemory("artificer"), /release branch only/);
  assert.deepEqual(loadAuto().changes.map((c) => [c.kind, c.from]), [["note-merge", "engine"]], "made on its own, undoable, as at night");
  assert.equal(existsSync("camp/rule-engine.json"), false, "one place's find isn't the night's run");

  // A place with nothing alike: no groups, no model call.
  const none = await E.findIn("agent:warden", { pieces, rules: [], likeness: byTopic, ask: drafter(), paused: false });
  assert.deepEqual([none.groups, none.calls, none.found, none.ids], [0, 0, { rule: 0, merge: 0, drop: 0 }, []]);
  // A place that isn't one; and one find at a time in a place.
  await assert.rejects(E.findIn("agent:nobody", { pieces, likeness: byTopic, ask: drafter() }), /no such memory/);
  const slow = E.findIn("agent:scout", { pieces, rules: [], likeness: byTopic, ask: drafter(), paused: false, propose: false });
  await assert.rejects(E.findIn("agent:scout", { pieces, likeness: byTopic, ask: drafter() }), /Already looking/);
  await slow;
});

test("find in one place makes at most three model calls, none while your usage limit is used up", async () => {
  reset();
  const pieces = [["Deploy previews go to staging", "Deploy needs the staging token"], ["Travel bags go overhead", "Travel days start early"],
    ["Sign each commit", "Signed commits show as verified"], ["Make the smallest safe change", "Prefer the small safe fix"]]
    .flatMap(([a, b]) => [note("agent:scribe", a, 4), note("agent:scribe", b, 4)]);
  const prompts: string[] = [];
  const r = await E.findIn("agent:scribe", { pieces, rules: [], likeness: byTopic, ask: drafter(prompts), propose: false, paused: false });
  assert.equal(E.FIND_CALLS, 3);
  assert.deepEqual([r.groups, r.calls, prompts.length, r.found.merge, r.skipped.left], [4, 3, 3, 3, 1]);
  const paused = await E.findIn("agent:scribe", { pieces, rules: [], likeness: byTopic, ask: drafter(prompts), propose: false, paused: true });
  assert.deepEqual([paused.paused, paused.calls, prompts.length, paused.skipped.left], [true, 0, 3, 4]);
});

test("find in one place doesn't put a group to you again: remembered as not one thing, or already waiting", async () => {
  reset();
  writeMemory("scout", "- 2026-11-05 Deploy with `--prod`\n- 2026-11-05 Deploy only on weekdays");
  const pieces = [note("agent:scout", "Deploy with `--prod`", 5), note("agent:scout", "Deploy only on weekdays", 5)];
  const prompts: string[] = [];
  E.rememberApart(pieces.map((p) => p.text));
  const apart = await E.findIn("agent:scout", { pieces, rules: [], likeness: byTopic, ask: drafter(prompts), paused: false });
  assert.deepEqual([apart.groups, apart.skipped.apart, apart.calls, prompts.length], [1, 1, 0, 0]);

  // A merge that loses the flag asks (keeping's own check catches it); pressed again, it's waiting already.
  rmSync("camp/rule-engine.json", { force: true });
  const ask = async () => JSON.stringify({ one: true, outcome: "notes", notes: [{ text: "Deploy carefully on weekdays", from: [1, 2] }] });
  const first = await E.findIn("agent:scout", { pieces, rules: [], likeness: byTopic, ask, lossless: () => true, paused: false });
  assert.deepEqual([first.proposed.merge, first.asking, first.applied], [1, 1, 0]);
  const again = await E.findIn("agent:scout", { pieces, rules: [], likeness: byTopic, ask, lossless: () => true, paused: false });
  assert.deepEqual([again.skipped.waiting, again.calls, again.ids], [1, 0, []]);
  assert.equal(k.proposals().length, 1, "nothing proposed twice");
});

// ---------- Where a crew member's note was kept, and the evidence window ----------
test("a crew member's note kept in a project's conversation counts for that project: two of A's notes and Scout's from A make a rule for A", async () => {
  reset();
  const c = await import("../projects/conversations.service.ts");
  const { setProjectNotes } = await import("../projects/projects.service.ts");
  const { recordTurn } = await import("../../stores/threads.store.ts");
  const { logKept } = await import("../../stores/memlog.store.ts");
  const a = c.addProject({ name: "Alpha" });
  recordTurn({ thread: "ta1", expedition: "ta1", agent: "scout", direct: false, task: "deploy", reply: "done", status: "done" });
  c.fileConversation("ta1", a.id);
  setProjectNotes(a.id, "- 2026-11-05 Deploy previews go to the staging bucket\n- 2026-11-06 Deploy previews need the staging token");
  writeMemory("scout", "- 2026-11-07 Deploy previews: staging bucket, staging token first");
  logKept("agent:scout", "Deploy previews: staging bucket, staging token first", "remember", "ta1", undefined, a.id);

  const pieces = E.livePieces().filter((p) => /Deploy previews/.test(p.text));
  assert.equal(pieces.length, 3);
  const scouts = pieces.find((p) => p.where === "agent:scout")!;
  assert.deepEqual([scouts.agent, scouts.project, scouts.keptIn], ["scout", undefined, a.id], "kept in A, but not A's: project stays unset");
  assert.equal(E.placeFor(pieces), `project:${a.id}`);

  // Notes from two projects have no one project: camp.
  const b = c.addProject({ name: "Beta" });
  assert.equal(E.placeFor(E.piecesFrom([
    { where: `project:${a.id}`, text: "x", date: "2026-11-05" },
    { where: `project:${b.id}`, text: "y", date: "2026-11-06" },
    { where: "agent:scout", text: "z", date: "2026-11-07", keptIn: a.id },
  ], [])), "camp");
  // A crew member's note with no project known stays only the crew member's.
  assert.equal(E.piecesFrom([{ where: "agent:scout", text: "z" }], [])[0].keptIn, undefined);
  writeMemory("scout", "");
  setProjectNotes(a.id, "");
});

test("crew notes alone are never a project's, wherever they were kept", () => {
  const crew = E.piecesFrom([
    { where: "agent:scout", text: "x", date: "2026-11-05", keptIn: "pa" },
    { where: "agent:artificer", text: "y", date: "2026-11-06", keptIn: "pa" },
  ], []);
  assert.equal(E.placeFor(crew), "camp", "two crew members, no project note: camp as before");
  assert.equal(E.placeFor(crew.slice(0, 1)), "agent:scout");
});

test("a project's rule doesn't reach a crew member's note kept in that project, so it isn't dropped", async () => {
  reset();
  writeMemory("scout", "- 2026-11-03 Sign your commits");
  const rule = R.addRule({ place: "project:pa", text: "Sign every commit with git commit -S" });
  const pieces = E.piecesFrom([{ where: "agent:scout", text: "Sign your commits", date: "2026-11-03", keptIn: "pa" }], []);
  assert.equal(E.reaches(rule.place, pieces[0]), false);
  const r = await E.runEngine({ pieces, rules: [rule], likeness: byTopic, ask: drafter(), propose: false });
  assert.equal(r.outcomes.filter((o) => o.kind === "drop").length, 0, "Scout keeps the lesson for every other project");
  writeMemory("scout", "");
});

test("the project a note was kept in is the one at keep time; re-filing its conversation later doesn't move it", async () => {
  reset();
  const c = await import("../projects/conversations.service.ts");
  const { recordTurn } = await import("../../stores/threads.store.ts");
  const { appendMemory } = await import("./memory.service.ts");
  const { withExpedition } = await import("../run/context.service.ts");
  const a = c.addProject({ name: "Gamma" }), b = c.addProject({ name: "Delta" });
  recordTurn({ thread: "tg1", expedition: "tg1", agent: "scout", direct: false, task: "x", reply: "y", status: "done" });
  c.fileConversation("tg1", a.id);
  await withExpedition({ id: "tg1", project: a.id }, async () => { appendMemory("scout", "Tag releases from the release branch", "remember"); });
  c.moveConversation("tg1", b.id);
  const scouts = E.livePieces().find((p) => p.text === "Tag releases from the release branch")!;
  assert.equal(scouts.keptIn, a.id);

  // An older note with no project recorded falls back to its conversation's filing now.
  const { logKept } = await import("../../stores/memlog.store.ts");
  writeMemory("scout", "- 2026-11-08 Old lesson with no project recorded");
  logKept("agent:scout", "Old lesson with no project recorded", "remember", "tg1");
  assert.equal(E.livePieces().find((p) => p.text === "Old lesson with no project recorded")!.keptIn, b.id);
  writeMemory("scout", "");
});

test("the night weighs the last 90 days of evidence, and notes however old", () => {
  reset();
  assert.equal(E.EVIDENCE_WINDOW_DAYS, 90);
  const now = Date.parse("2026-12-05T12:00:00.000Z");
  writeFileSync(EVIDENCE_PATH, [
    { time: "2026-08-01T09:00:00.000Z", kind: "correction", how: "followup", text: "an old correction about pushing", ref: "signals.jsonl@old" },
    { time: "2026-11-20T09:00:00.000Z", kind: "correction", how: "followup", text: "a new correction about pushing", ref: "signals.jsonl@new" },
  ].map((l) => JSON.stringify(l)).join("\n") + "\n");
  writeMemory("artificer", "- 2025-01-02 A note from long ago about pushing");
  const texts = E.livePieces(now).map((p) => p.text);
  assert.ok(texts.includes("a new correction about pushing"));
  assert.ok(!texts.includes("an old correction about pushing"), "evidence older than 90 days is left out");
  assert.ok(texts.includes("A note from long ago about pushing"), "notes aren't windowed");
});

// Provenance as the camp records it: what a keep, a fold, a merge and a tidy leave in the memory log.
const nearNone = async (_t: string, others: string[]) => others.map(() => 0.1);
const notAsked = async () => { throw new Error("the model isn't asked here"); };
const PR_SOURCE = { kind: "pr-review" as const, repo: "acme/web", reviewers: ["dana"], prs: [41, 42] };
const pieceOf = (text: string, kind = "note") => E.livePieces().find((p) => p.kind === kind && p.text === text);

test("a note kept from a debrief or a PR study is external to the engine, in its place and in the evidence log; your own isn't", async () => {
  reset();
  const [debrief] = await k.proposeKeeps([{ where: "agent:scribe", text: "Release notes list every migration" }], undefined, { from: "debrief", near: nearNone, ask: notAsked });
  const [study] = await k.proposeKeeps([{ where: "agent:scribe", text: "Name the feature flag in each changelog entry", source: PR_SOURCE }], undefined, { from: "pr-study", near: nearNone, ask: notAsked });
  const [mine] = await k.proposeKeeps([{ where: "agent:scribe", text: "Spell every word the British way" }], undefined, { from: "suggestion", near: nearNone, ask: notAsked });
  for (const p of [debrief, study, mine]) k.settleProposal(p.id, "approve");
  assert.equal(pieceOf("Release notes list every migration")?.external, true, "a debrief's");
  assert.equal(pieceOf("Name the feature flag in each changelog entry")?.external, true, "a PR study's");
  assert.deepEqual(k.memoryOverview().find((p) => p.where === "agent:scribe")!.lines.find((l) => l.text === "Name the feature flag in each changelog entry")!.origin?.source, PR_SOURCE);
  assert.equal(pieceOf("Spell every word the British way")?.external, undefined, "yours");
  // Once the notes are gone, their kept lines in the evidence log still say where they came from.
  writeMemory("scribe", "");
  assert.equal(pieceOf("Release notes list every migration", "kept")?.external, true);
  assert.equal(pieceOf("Name the feature flag in each changelog entry", "kept")?.external, true);
  assert.equal(pieceOf("Spell every word the British way", "kept")?.external, undefined);
});

test("a fold keeps the provenance of the note it updates: a PR study's over yours is yours, over its own is external; gone, it's a new external note", async () => {
  reset();
  const { appendMemory } = await import("./memory.service.ts");
  const { logKept } = await import("../../stores/memlog.store.ts");
  appendMemory("scribe", "Changelog entries go under a version heading", "remember");
  writeMemory("scribe", fullMemory("scribe") + "\n- 2026-11-03 Link the pull request in each entry");
  logKept("agent:scribe", "Link the pull request in each entry", "suggestion", undefined, PR_SOURCE, undefined, "pr-study");
  const fold = async (updates: string, text: string) => {
    const [p] = await k.proposeKeeps([{ where: "agent:scribe", text, updates, source: PR_SOURCE }], undefined, { from: "pr-study", near: nearNone, ask: async () => "adds" });
    assert.equal(p.kind === "keep" && p.updates, updates);
    k.settleProposal(p.id, "approve");
  };
  await fold("Changelog entries go under a version heading", "Changelog entries go under a version heading, newest first");
  assert.equal(pieceOf("Changelog entries go under a version heading, newest first")?.external, undefined, "your note stays yours");
  await fold("Link the pull request in each entry", "Link the pull request and its ticket in each entry");
  assert.equal(pieceOf("Link the pull request and its ticket in each entry")?.external, true, "a PR study's note stays external");
  // The note it updates is gone by the time it's approved: added as a note of its own, from the PR study.
  const [gone] = await k.proposeKeeps([{ where: "agent:scribe", text: "Date each entry, month first", updates: "Changelog entries go under a version heading, newest first", source: PR_SOURCE }], undefined, { from: "pr-study", near: nearNone, ask: async () => "adds" });
  writeMemory("scribe", fullMemory("scribe").split("\n").filter((l) => !l.includes("newest first")).join("\n"));
  k.settleProposal(gone.id, "approve");
  assert.equal(pieceOf("Date each entry, month first")?.external, true);
});

test("a merge or a tidy is external only if every line it came from was", async () => {
  reset();
  const { logKept } = await import("../../stores/memlog.store.ts");
  const outside = (text: string) => logKept("agent:scribe", text, "suggestion", undefined, undefined, undefined, "debrief");
  writeMemory("scribe", ["- 2026-11-01 Migrations are listed in the release notes", "- 2026-11-02 Each release note names its migrations",
    "- 2026-11-03 Headings in sentence case", "- 2026-11-04 Sentence case for every heading"].join("\n"));
  outside("Migrations are listed in the release notes"); outside("Each release note names its migrations"); outside("Headings in sentence case");
  // Merged notes: both from a debrief, so the merged line is too; one of yours in it, and it's yours.
  const both = await k.proposeMerge("agent:scribe", ["Migrations are listed in the release notes", "Each release note names its migrations"], async () => "- Release notes list every migration");
  k.settleProposal(both.id, "approve");
  assert.equal(pieceOf("Release notes list every migration")?.external, true);
  const mixed = await k.proposeMerge("agent:scribe", ["Headings in sentence case", "Sentence case for every heading"], async () => "- Every heading in sentence case");
  k.settleProposal(mixed.id, "approve");
  assert.equal(pieceOf("Every heading in sentence case")?.external, undefined);

  // A tidy: the lines it reworded were all a debrief's, so its new line is external; the line it left alone keeps its own origin.
  reset();
  const before = ["- 2026-11-01 Migrations are listed in the release notes", "- 2026-11-02 Each release note names its migrations", "- 2026-11-03 Wrap lines at 100 characters"].join("\n");
  writeMemory("scribe", before);
  outside("Migrations are listed in the release notes"); outside("Each release note names its migrations");
  const after = ["- 2026-11-02 Release notes name every migration", "- 2026-11-03 Wrap lines at 100 characters"].join("\n");
  writeFileSync("camp/memory-proposals.json", JSON.stringify([{ id: "tidy1", kind: "tidy", where: "agent:scribe", name: "Scribe's memory", created: new Date().toISOString(), before, after }]));
  k.settleProposal("tidy1", "approve");
  assert.equal(pieceOf("Release notes name every migration")?.external, true);
  assert.equal(pieceOf("Wrap lines at 100 characters")?.external, undefined);
  // One of yours among what it reworded, and the new line is yours. (The memory log outlives reset(), so these are new lines.)
  reset();
  const before2 = ["- 2026-11-01 Upgrade guides list the schema changes", "- 2026-11-02 Each upgrade guide names its schema changes", "- 2026-11-03 Wrap lines at 100 characters"].join("\n");
  writeMemory("scribe", before2);
  outside("Upgrade guides list the schema changes");
  writeFileSync("camp/memory-proposals.json", JSON.stringify([{ id: "tidy2", kind: "tidy", where: "agent:scribe", name: "Scribe's memory", created: new Date().toISOString(), before: before2,
    after: ["- 2026-11-02 Upgrade guides name every schema change", "- 2026-11-03 Wrap lines at 100 characters"].join("\n") }]));
  k.settleProposal("tidy2", "approve");
  assert.equal(pieceOf("Upgrade guides name every schema change")?.external, undefined);
});

test("kept PR-study and debrief notes alone never make a rule on their own, even where you approve most rule adds; one note of your own and trust lowers it", async () => {
  const seedTrust = () => writeFileSync("camp/memory-auto.json", JSON.stringify({ changes: [], breakers: [], raised: {}, decisions:
    Array.from({ length: 20 }, () => ({ time: new Date(Date.now() - 30 * 86_400_000).toISOString(), kind: "rule-add", from: "engine", ok: true, by: "you" })) }));
  const { logKept } = await import("../../stores/memlog.store.ts");
  const lines: [string, string, string][] = [
    ["agent:scribe", "2026-11-02", "Sign every commit you make"], ["agent:artificer", "2026-11-04", "Commits must be signed with -S"],
    ["agent:warden", "2026-11-06", "Unsigned commits are turned away in review"],
  ];
  const setUp = (yours: boolean) => {
    reset(); seedTrust();
    for (const [where, date, text] of lines) {
      writeMemory(where.slice(6), `- ${date} ${text}`);
      const id = where.slice(6);
      if (yours && id === "warden") logKept(where, text, "remember");
      else if (id === "scribe") logKept(where, text, "suggestion", undefined, PR_SOURCE, undefined, "pr-study");
      else logKept(where, text, "suggestion", undefined, undefined, undefined, "debrief");
    }
    return E.livePieces().filter((p) => lines.some(([, , t]) => t === p.text));
  };
  const outside = setUp(false);
  assert.ok(outside.every((p) => p.external), "every piece is external");
  const r = await E.runEngine({ pieces: outside, rules: [], likeness: byTopic, ask: drafter() });
  assert.deepEqual(r.levels, { 1: 0, 2: 0, 3: 1 });
  const asked = k.proposals().find((p) => p.kind === "rule")!;
  assert.deepEqual([asked.level, asked.mark?.evidence?.external], [3, true]);
  assert.match(asked.levelWhy ?? "", /PR studies or ticket debriefs/);

  const mixed = setUp(true);
  assert.deepEqual(mixed.map((p) => !!p.external), [true, true, false]);
  const m = await E.runEngine({ pieces: mixed, rules: [], likeness: byTopic, ask: drafter() });
  assert.deepEqual(m.levels, { 1: 0, 2: 1, 3: 0 }, "trust lowers an add with your own evidence in it");
});

// ---------- Steps go in with their rule ----------
test("an engine add with steps applied on its own (level 1) installs its skill in the same act; invalid steps make no proposal", () => {
  reset();
  writeFileSync("camp/memory-auto.json", JSON.stringify({ changes: [], breakers: [], raised: {}, decisions: Array.from({ length: 20 }, () => ({ time: new Date(Date.now() - 86_400_000).toISOString(), kind: "rule-add", ok: true, by: "you" })) }));
  writeMemory("artificer", "- 2026-11-25 Re-sign a pushed commit: git commit --amend -S --no-edit, then git push --force-with-lease");
  const outcome = (name: string): import("./rules.service.ts").RuleOutcome => ({
    kind: "rule", place: "agent:artificer", text: RULES.amend, replaces: [{ where: "agent:artificer", text: "Re-sign a pushed commit: git commit --amend -S --no-edit, then git push --force-with-lease" }],
    skill: { owner: "artificer", name, description: "Add a signature to a pushed commit", instructions: "1. git commit --amend -S --no-edit\n2. git push --force-with-lease" },
    evidence: [1, 2, 3, 4, 5].map((n) => ({ kind: "correction", text: "re-sign it", time: new Date(Date.now() - n * 86_400_000).toISOString() })),
    strong: true, strength: { pieces: 5, days: 5, strong: true }, weight: 1,
  });
  assert.equal(E.keepingProposer.rule(outcome("Not A Name")), null, "a name no skill can have: nothing proposed");
  assert.deepEqual(k.proposals(), []);
  const got = E.keepingProposer.rule(outcome("signed-amend")) as { id: string; level: number };
  assert.equal(got.level, 1);
  assert.deepEqual(R.rulesFor("agent:artificer").map((r) => [r.text, r.skill, r.approvedBy]), [[RULES.amend, "artificer/signed-amend", "auto"]]);
  assert.match(readFileSync("skills/artificer/signed-amend/SKILL.md", "utf8"), /--force-with-lease/);
  assert.equal(fullMemory("artificer"), "", "the note it replaces is out");
  assert.equal(loadAuto().changes.at(-1)!.skill, "artificer/signed-amend");
  assert.deepEqual(pendingSkills(), []);
});

test("steps whose name is taken get a free one, in the rule's words too, rather than a rule that could never go in", () => {
  reset();
  writeMemory("artificer", "- 2026-11-25 Re-sign a pushed commit: git commit --amend -S --no-edit, then git push --force-with-lease");
  const outcome = (text = RULES.amend, place: import("../../stores/rules.store.ts").RulePlace = "agent:artificer"): import("./rules.service.ts").RuleOutcome => ({
    kind: "rule", place, text, replaces: [], evidence: [{ kind: "note", text: "x", time: new Date().toISOString() }],
    skill: { owner: "artificer", name: "signed-amend", description: "Re-sign", instructions: "1. git commit --amend -S --no-edit" },
    strong: false, strength: { pieces: 2, days: 1, strong: false }, weight: 1,
  });
  // Free: as it is.
  assert.equal(E.freeSkillName(outcome(), () => false)!.skill!.name, "signed-amend");
  // A live skill of that name (another owner's): the next free one, named in the rule as well.
  assert.equal(installSkill({ owner: "shared", name: "signed-amend", description: "x", instructions: "Other steps", reason: "x" }).ok, true);
  const got = E.keepingProposer.rule(outcome()) as { id: string; level: number };
  const p = k.proposals().find((x) => x.id === got.id)!;
  assert.ok(p.kind === "rule");
  assert.deepEqual([p.after, p.skill?.name], ["To sign a commit that's already pushed, follow the signed-amend-2 skill", "signed-amend-2"]);
  // The same rule drafted again replaces its own proposal: its own skill's name isn't counted as taken.
  assert.equal(E.freeSkillName(outcome(p.after))!.skill!.name, "signed-amend-2");
  // Another rule's waiting proposal will install signed-amend-2: the next one after that.
  const other = E.freeSkillName(outcome("Re-sign the signed-amend way, then push"))!;
  assert.deepEqual([other.text, other.skill!.name], ["Re-sign the signed-amend-3 way, then push", "signed-amend-3"]);
  // Approving installs it under its free name, and leaves the other skill alone.
  k.settleProposal(p.id, "approve", undefined, { installSkill });
  assert.equal(R.rulesFor("agent:artificer")[0].skill, "artificer/signed-amend-2");
  assert.match(readFileSync("skills/shared/signed-amend/SKILL.md", "utf8"), /Other steps/);
  // Nothing free: no proposal.
  assert.equal(E.freeSkillName(outcome(), () => true), null);
  // A project's rule with steps is marked to ask.
  assert.equal(E.markOf({ ...outcome(), place: "project:p1" }).projectSteps, true);
  assert.equal(E.markOf(outcome()).projectSteps, undefined);
});
