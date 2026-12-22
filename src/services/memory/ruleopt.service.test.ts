// The rule engine's optimize and retire passes (ruleopt.service.ts), on small hand-made rule sets: what
// each kind finds, the level each lands at end to end (a tighten made and undone, a merge held and then
// applied by applyDue, the ones that ask), the three retirements, the archive's week and its tombstones,
// a project's rules archived and back, the trade at the cap, and the order the night's budget goes in.
// The rules are made up for these tests; none of it is a real camp's text. Meaning is a stand-in that
// scores by topic, and the model a stand-in that answers from a table: nothing is called.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { rmSync, writeFileSync } from "node:fs";
import { enterSandbox } from "../../../tests/helpers/sandbox.ts";
import { handClock, HOUR } from "../../../tests/helpers/held-day.ts";

enterSandbox("rule-optimize");
const O = await import("./ruleopt.service.ts");
const E = await import("./rules.service.ts");
const k = await import("./keeping.service.ts");
const R = await import("../../stores/rules.store.ts");
const H = await import("../../stores/rulehealth.store.ts");
const c = await import("../projects/conversations.service.ts");
const { loadAuto } = await import("../../stores/memauto.store.ts");
const { setMemoryCare } = await import("../outposts/settings.service.ts");
const { EVIDENCE_PATH } = await import("../../stores/evidence.store.ts");
const { rl } = await import("../../tools/tools.tool.ts");
after(() => rl.close());

type Rule = import("../../stores/rules.store.ts").Rule;
type RetiredRule = import("../../stores/rules.store.ts").RetiredRule;
type HealthLine = import("../../stores/rulehealth.store.ts").HealthLine;
type EvidenceLine = import("../../stores/evidence.store.ts").EvidenceLine;

const web = c.addProject({ name: "Web app" });
const DAY = 86_400_000;
const NOW = Date.now();
const ago = (days: number) => new Date(NOW - days * DAY).toISOString();

// ---------- Stand-ins ----------
// Meaning by topic: one topic 0.8 (says the same), one family 0.65 (on one subject), else 0.1.
const TOPICS: [string, string, RegExp][] = [
  ["sign", "sign", /\bsign(ed)? (every|all|each)? ?commits?|commits? (are|is) (always )?signed|-S\b/i],
  ["force", "force", /force[- ]push|--force\b/i],
  ["show-pr", "show", /pull request comment|PR comment/i],
  ["show-slack", "show", /slack/i],
  ["tests", "tests", /npm test/i],
  ["build", "build", /npm run build/i],
  ["snap", "snap", /snapshot/i],
  ["lint", "lint", /lint/i],
  ["deploy", "deploy", /deploy/i],
  ["tabs", "tabs", /tabs|indent/i],
];
const topicOf = (t: string) => TOPICS.find(([, , re]) => re.test(t)) ?? [`other:${t}`, `other:${t}`];
const byTopic: import("./rules.service.ts").Likeness = async (texts, at) => {
  const out: { a: number; b: number; sim: number }[] = [];
  for (let a = 0; a < texts.length; a++) for (let b = a + 1; b < texts.length; b++) {
    const [ta, fa] = topicOf(texts[a]), [tb, fb] = topicOf(texts[b]);
    const sim = ta === tb ? 0.8 : fa === fb ? 0.65 : 0.1;
    if (sim >= at) out.push({ a, b, sim });
  }
  return out;
};

// The model: optimize items answered from a table by the item's first rule, the rest skipped; the retire
// call says "against" for every correction of a rule named in AGAINST. calls: every prompt it was given.
const ANSWERS: Record<string, object> = {};
const AGAINST = new Set<string>();
function model(calls: { system: string; prompt: string }[] = []) {
  return async (system: string, prompt: string) => {
    calls.push({ system, prompt });
    if (/corrections a person made/.test(system)) {
      const blocks = prompt.split(/\n\n(?=Rule \d+ )/);
      return JSON.stringify({ rules: blocks.map((b, i) => {
        const text = /^Rule \d+ \([^)]*\): (.*)$/m.exec(b)![1];
        const n = b.split("\n").filter((l) => /^\s+[a-z]\. /.test(l)).length;
        return { n: i + 1, corrections: Array(n).fill(AGAINST.has(text) ? "against" : "with") };
      }) });
    }
    const blocks = prompt.split(/\n\n(?=\d+\. )/);
    return JSON.stringify({ items: blocks.map((b, i) => {
      const first = /^\s+- (.*)$/m.exec(b)![1];
      return ANSWERS[first] ? { n: i + 1, ...ANSWERS[first] } : { n: i + 1, skip: true };
    }) });
  };
}

let n = 0;
const rule = (place: string, text: string, more: Partial<Rule> = {}): Rule => {
  const added = more.added ?? ago(30);
  return { id: `r_${(n++).toString(16).padStart(10, "0")}`, place: place as Rule["place"], text, evidence: [], added, approvedBy: "you", history: [{ time: added, change: "added" }], ...more };
};
const retired = (r: Rule, days: number, reason?: string): RetiredRule => ({ ...r, retired: ago(days), ...(reason ? { reason } : {}) });
function store(rules: Rule[], archive: RetiredRule[] = [], tombstones: object[] = []) {
  writeFileSync(R.RULES_PATH, JSON.stringify({ version: 1, rules, archive, tombstones }));
}
const bore = (r: Rule, days: number, run: string, more: Partial<HealthLine> = {}): HealthLine => ({ time: ago(days), rule: r.id, run, by: "bearing", score: 0.5, ...more });
const fix = (text: string, days: number, more: Partial<EvidenceLine> = {}): EvidenceLine => ({ time: ago(days), kind: "correction", how: "followup", text, ref: `signals.jsonl@${n++}`, ...more });

function reset() {
  store([]);
  writeFileSync("camp/memory-proposals.json", "[]");
  writeFileSync("camp/memory-dismissed.json", "[]");
  rmSync("camp/memory-auto.json", { force: true });
  rmSync("camp/rule-engine.json", { force: true });
  rmSync("camp/rule-health.jsonl", { force: true });
  rmSync(EVIDENCE_PATH, { force: true });
  setMemoryCare({ auto: "notes+rules" });
  for (const key of Object.keys(ANSWERS)) delete ANSWERS[key];
  AGAINST.clear();
}
// The engine with nothing to find in notes: only the passes over the rules in force.
const night = (o: Partial<import("./ruleopt.service.ts").RuleEngineOptions> = {}) =>
  O.runRuleEngine({ pieces: [], likeness: byTopic, ask: model(), lines: [], evidence: [], gone: () => [], lives: (id) => id === web.id, calls: E.ENGINE_CALLS, most: 10, now: NOW, ...o });
const waiting = (kind: string) => k.proposals().filter((p) => p.kind === "rule" && p.mark?.kind === kind);
const texts = (place: string) => R.loadRules().rules.filter((r) => r.place === place).map((r) => r.text).sort();

// ---------- What's worth a look ----------
test("tighten finds long, hedged and story-like rules; split finds steps", () => {
  assert.equal(O.wordy("Try to run `npm test` before you push, if possible"), "hedged");
  assert.equal(O.wordy("Never force-push: last time it wiped a teammate's branch"), "story");
  assert.equal(O.wordy("Use tabs for indentation"), null);
  assert.equal(O.wordy(`Use tabs for indentation ${"and keep it that way everywhere ".repeat(4)}`), "long");
  assert.ok(O.hasSteps("First run `npm run build`, then `npm test`, then push"));
  assert.ok(O.hasSteps("1. build 2. test 3. push"));
  assert.ok(!O.hasSteps("Run `npm test` before every push"));
});

test("findShapes: merge, generalize, tighten and split for the model; widen and narrow on their own", async () => {
  const lines: HealthLine[] = [];
  const snap = rule("camp", "Run the snapshot check before merging");
  for (let i = 0; i < 5; i++) lines.push(bore(snap, i + 1, `run${i}`, { project: web.id }));
  const quiet = rule("camp", "Use tabs for indentation");
  lines.push(bore(quiet, 1, "runA", { project: web.id }), bore(quiet, 2, "runB"));
  const rules = [
    rule("camp", "Sign every commit with `git commit -S`"), rule("camp", "Commits are always signed (-S)"),
    rule("camp", "Show the PR comment text before posting it"), rule("camp", "Show Slack drafts before sending them"),
    rule("camp", "Try to run `npm test` before you push, if possible"),
    rule("camp", "First run `npm run build`, then lint, then push"),
    rule("agent:scout", "Never force-push a shared branch"), rule("agent:scribe", "Don't force-push shared branches"), rule("agent:warden", "No force-push on a branch others use"),
    snap, quiet,
  ];
  const ctx = { now: NOW, lines, busy: new Set<string>(), lives: (id: string) => id === web.id, room: () => 5 };
  const { items, direct } = await O.findShapes(rules, ctx, byTopic);
  assert.deepEqual(items.map((x) => [x.job, x.rules.length]), [["merge", 2], ["split", 1], ["tighten", 1], ["generalize", 2]]);
  assert.deepEqual(direct.map((x) => [x.kind, x.to, (x.absorbs ?? []).length]).sort(), [["rule-narrow", `project:${web.id}`, 0], ["rule-widen", "camp", 2]]);
  // A waiting proposal's rules are left alone.
  const busy = await O.findShapes(rules, { ...ctx, busy: new Set([rules[0].id, snap.id]) }, byTopic);
  assert.deepEqual([busy.items.some((x) => x.job === "merge"), busy.direct.some((x) => x.kind === "rule-narrow")], [false, false]);
});

// ---------- End to end, at their levels ----------
test("a tighten is made on its own and can be undone; a merge waits out the veto and applyDue makes it", async () => {
  reset();
  const loose = rule("camp", "Try to run `npm test` before you push, if possible");
  const a = rule("camp", "Sign every commit with `git commit -S`"), b = rule("camp", "Commits are always signed (-S)");
  store([loose, a, b]);
  ANSWERS[loose.text] = { text: "Run `npm test` before you push" };
  ANSWERS[a.text] = { text: "Sign every commit with `git commit -S`" };
  const r = await night();
  assert.deepEqual(r.shape.proposed, { "rule-merge": 1, "rule-tighten": 1 });
  assert.deepEqual(r.shape.levels, { 1: 1, 2: 1, 3: 0 });
  assert.deepEqual(texts("camp"), [a.text, b.text, "Run `npm test` before you push"].sort(), "tightened now; merge held");

  // The tighten, undone: the rule reads as it did.
  const change = loadAuto().changes.find((x) => x.kind === "rule-tighten")!;
  k.undoChange(change.id);
  assert.ok(texts("camp").includes(loose.text));

  // The merge, after its 24 hours.
  const [merge] = waiting("rule-merge");
  assert.equal(merge.level, 2);
  const clock = handClock();
  k.markShown([merge.id], "page", clock.at);
  assert.equal(clock.open(24 * HOUR, (at) => k.applyDue(at)), 1);
  const file = R.loadRules();
  assert.deepEqual(texts("camp"), [loose.text, "Sign every commit with `git commit -S`"].sort());
  assert.deepEqual(file.archive.map((x) => [x.id, /merged into/.test(x.reason ?? "")]), [[b.id, true]], "the one it absorbed is retired");
});

test("a merge or a tighten that loses something isn't proposed; generalize, split and widen ask; narrow is made on its own", async () => {
  reset();
  const a = rule("camp", "Sign every commit with `git commit -S`"), b = rule("camp", "Commits are always signed (-S)");
  const pr = rule("camp", "Show the PR comment text before posting it"), slack = rule("camp", "Show Slack drafts before sending them");
  const steps = rule("camp", "First run `npm run build`, then lint, then push");
  const crew = ["scout", "scribe", "warden"].map((id) => rule(`agent:${id}`, `Never force-push a shared branch (${id})`, id === "scout" ? { evidence: [{ kind: "note", time: ago(3) }] } : {}));
  const snap = rule("camp", "Run the snapshot check before merging");
  store([a, b, pr, slack, steps, ...crew, snap]);
  ANSWERS[a.text] = { text: "Sign every commit" };                                    // drops `git commit -S`: lossy
  ANSWERS[pr.text] = { text: "Show any message's exact text before it's sent for the user" };
  ANSWERS[steps.text] = { text: "Before pushing, follow the build-and-check skill", steps: { name: "build-and-check", description: "Build, lint, push", instructions: "1. `npm run build`\n2. lint\n3. push" } };
  const lines = Array.from({ length: 5 }, (_, i) => bore(snap, i + 1, `run${i}`, { project: web.id }));
  const r = await night({ lines });
  assert.equal(r.shape.lossy, 1);
  assert.deepEqual(r.shape.proposed, { "rule-narrow": 1, "rule-widen": 1, "rule-split": 1, "rule-generalize": 1 });
  assert.deepEqual(r.shape.levels, { 1: 1, 2: 0, 3: 3 });
  assert.deepEqual(texts(`project:${web.id}`), [snap.text], "narrowed on its own");

  // Approving the widen moves one up and retires the other two as absorbed.
  const [widen] = waiting("rule-widen");
  assert.equal(widen.kind === "rule" && widen.rules?.[0], crew[0].id, "the one with the most evidence stays");
  k.settleProposal(widen.id, "approve");
  assert.deepEqual(texts("camp").filter((t) => /force-push/.test(t)), [crew[0].text]);
  assert.deepEqual(["scout", "scribe", "warden"].map((id) => texts(`agent:${id}`).length), [0, 0, 0]);
  assert.equal(R.loadRules().archive.filter((x) => /Absorbed/.test(x.reason ?? "")).length, 2);
});

// ---------- Retire ----------
test("retire: quiet (made on its own), its subject gone (held for a veto), and against your corrections (asks)", async () => {
  reset();
  const quiet = rule("camp", "Use tabs for indentation", { added: ago(120) });
  const busy = rule("camp", "Run the snapshot check before merging", { added: ago(120) });
  const gone = rule("camp", "Deploy scripts live in old/deploy/run.sh", { added: ago(30) });
  const wrong = rule("camp", "Always lint the whole repo before a commit");
  store([quiet, busy, gone, wrong]);
  AGAINST.add(wrong.text);
  // The health log began ten weeks ago; the snapshot rule bore on a run last week.
  const lines = [bore(busy, 70, "old"), bore(busy, 7, "new")];
  const evidence = [fix("stop linting the whole repo, only the changed files", 10), fix("don't lint everything, it takes forever", 5)];
  const r = await night({ lines, evidence, gone: (t) => (t.includes("old/deploy") ? ["old/deploy/run.sh"] : []) });
  assert.deepEqual(r.shape.proposed, { "rule-retire-against": 1, "rule-retire-quiet": 1, "rule-retire-gone": 1 });
  assert.deepEqual(r.shape.levels, { 1: 1, 2: 1, 3: 1 });
  assert.deepEqual(R.loadRules().archive.map((x) => x.id), [quiet.id], "the quiet one is in the archive now");
  const [against] = waiting("rule-retire-against");
  assert.equal(against.kind === "rule" && against.evidence.length, 2, "the corrections go with it");

  // A health log that began two weeks ago doesn't make old rules quiet.
  reset();
  store([rule("camp", "Use tabs for indentation", { added: ago(120) })]);
  const fresh = await night({ lines: [bore(busy, 14, "x")] });
  assert.equal(fresh.shape.proposed["rule-retire-quiet"], undefined);
});

test("retire: a health log cut on a busy outpost still says when it began and when each rule last bore on a run", async () => {
  reset();
  const quiet = rule("camp", "Use tabs for indentation", { added: ago(120) });
  const used = rule("camp", "Deploy scripts live in old/deploy/run.sh", { added: ago(120) });
  const busy = rule("camp", "Run the snapshot check before merging", { added: ago(120) });
  store([quiet, used, busy]);
  const all = [bore(busy, 70, "first"), bore(used, 10, "deploy"), ...Array.from({ length: 200 }, (_, i) => bore(busy, 9 - i / 50, `r${i}`))];
  writeFileSync(H.HEALTH_PATH, all.map((l) => JSON.stringify(l)).join("\n") + "\n");
  for (let i = 0; i < 3; i++) assert.equal(H.trimHealth(1), true);
  assert.ok(H.healthLines().length < 40, "cut, three times over");
  assert.equal(H.healthOf(used, H.healthLines(), NOW).lastRelevant, all[1].time);
  const r = await night({ lines: H.healthLines(), gone: (t) => (t.includes("old/deploy") ? ["old/deploy/run.sh"] : []) });
  // Not used in the ten weeks on record: retired. Used ten days ago: not "quiet", though what it names is gone.
  assert.deepEqual(r.shape.proposed, { "rule-retire-quiet": 1 });
  assert.deepEqual(R.loadRules().archive.map((x) => x.id), [quiet.id]);
  // A log that's missing or can't be read says nothing of when a rule was used, so none goes by it.
  assert.deepEqual((await night({ lines: [], gone: () => ["old/deploy/run.sh"] })).shape.proposed, {});
});

test("retire: a preventive rule waits twice as long and asks; one marked never to retire on its own stays; a contextual one goes at eight weeks", async () => {
  const began = (days: number) => [bore(rule("camp", "x"), days, "log-began")];
  // "Never force-push to main", quiet 60 days: not yet.
  reset();
  const guard = rule("camp", "Never force-push to main", { added: ago(60) });
  store([guard]);
  assert.equal(R.inferRuleKind(guard.text), "invariant");
  const early = await night({ lines: began(60) });
  assert.equal(early.shape.proposed["rule-retire-quiet"], undefined, "eight weeks isn't enough for a guardrail");

  // Quiet 120 days: proposed, and it asks.
  reset();
  const old = rule("camp", "Never force-push to main", { added: ago(120) });
  store([old]);
  const late = await night({ lines: began(120) });
  assert.deepEqual([late.shape.proposed, late.shape.levels], [{ "rule-retire-quiet": 1 }, { 1: 0, 2: 0, 3: 1 }]);
  const [asks] = waiting("rule-retire-quiet");
  assert.equal(asks.mark?.preventive, true);
  assert.deepEqual(texts("camp"), [old.text], "it's still in force, waiting for your say");

  // Marked never to retire on its own, quiet 200 days: not proposed.
  reset();
  store([rule("camp", "Keep the changelog in step with releases", { added: ago(200), neverAutoRetire: true })]);
  assert.equal(R.loadRules().rules[0].neverAutoRetire, true, "the flag is read back from the file");
  const kept = await night({ lines: began(200) });
  assert.equal(kept.shape.proposed["rule-retire-quiet"], undefined);

  // "Use --filter=web for frontend tests", quiet 60 days: a contextual rule, retired on its own.
  reset();
  const ctxRule = rule("camp", "Use --filter=web for frontend tests", { added: ago(60) });
  store([ctxRule]);
  assert.equal(R.inferRuleKind(ctxRule.text), "contextual");
  const plain = await night({ lines: began(60) });
  assert.deepEqual([plain.shape.proposed, plain.shape.levels], [{ "rule-retire-quiet": 1 }, { 1: 1, 2: 0, 3: 0 }]);
  assert.deepEqual(R.loadRules().archive.map((x) => x.id), [ctxRule.id]);
});

test("never to retire on its own: not retired as gone either; a merge or a widen that takes one in keeps the mark", async () => {
  // Retired as gone: what it names is gone, quiet long enough, but you said it stays.
  reset();
  const named = rule("camp", "Deploy scripts live in old/deploy/run.sh", { added: ago(30), neverAutoRetire: true });
  store([named]);
  const gone = await night({ gone: (t) => (t.includes("old/deploy") ? ["old/deploy/run.sh"] : []) });
  assert.equal(gone.shape.proposed["rule-retire-gone"], undefined);

  // A merge: the rule that stays is marked if any rule merged into it was.
  reset();
  const a = rule("camp", "Sign every commit"), b = rule("camp", "Commits are signed with -S", { neverAutoRetire: true });
  store([a, b]);
  const merged = R.mergeRules([a.id, b.id], "Sign every commit with -S");
  assert.deepEqual([merged.id, merged.neverAutoRetire], [a.id, true]);
  assert.equal(R.loadRules().rules[0].neverAutoRetire, true);

  // A widen: one rule moves up to camp and takes in the others; one of those was marked, so it is now.
  reset();
  const scout = rule("agent:scout", "Never force-push a shared branch"), scribe = rule("agent:scribe", "Don't force-push shared branches", { neverAutoRetire: true });
  store([scout, scribe]);
  const p = k.proposeRule({ change: "move", rules: [scout.id], to: "camp", absorbs: [scribe.id], by: "engine" });
  k.settleProposal(p.id, "approve");
  const file = R.loadRules();
  assert.deepEqual(file.rules.map((r) => [r.id, r.place, r.neverAutoRetire]), [[scout.id, "camp", true]]);
  assert.deepEqual(file.archive.map((r) => r.id), [scribe.id]);

  // Nothing marked: nothing gets the mark.
  reset();
  const c = rule("agent:scout", "Never force-push a shared branch"), d = rule("agent:scribe", "Don't force-push shared branches");
  store([c, d]);
  k.settleProposal(k.proposeRule({ change: "move", rules: [c.id], to: "camp", absorbs: [d.id], by: "engine" }).id, "approve");
  assert.equal(R.loadRules().rules[0].neverAutoRetire, undefined);
});

test("against your corrections in every place but one project: narrowed there instead, and it asks", async () => {
  reset();
  const wrong = rule("camp", "Always lint the whole repo before a commit");
  store([wrong]);
  AGAINST.add(wrong.text);
  const lines = [bore(wrong, 3, "r1", { by: "review", verdict: "held", project: web.id })];
  const evidence = [fix("stop linting the whole repo here", 10, { project: "other" }), fix("don't lint everything in this one", 5)];
  const r = await night({ lines, evidence });
  const [p] = waiting("rule-narrow");
  assert.deepEqual([r.shape.levels, p.kind === "rule" && p.to, p.levelWhy], [{ 1: 0, 2: 0, 3: 1 }, `project:${web.id}`, "it goes against one of your corrections"]);
});

// ---------- The archive ----------
test("a retired rule nobody uses again goes after its week, as a tombstone; one reused stays; the clearing can be undone", async () => {
  reset();
  const old = rule("camp", "Use tabs for indentation"), ran = rule("camp", "Run the snapshot check before merging");
  const said = rule("camp", "Deploy only from a tagged release"), recent = rule("camp", "Lint before every commit");
  store([], [retired(old, 8, "It went quiet."), retired(ran, 8), retired(said, 8), retired(recent, 2)]);
  const lines = [bore(ran, 3, "x")];
  const evidence = [{ ...fix("deploy only from a tag, please", 2), kind: "rating" as const, how: "down" }];
  const dry = await O.expireArchive({ now: NOW, dry: true, lines, evidence, likeness: byTopic });
  assert.deepEqual(dry, { expired: 1, waiting: 3, reused: 2, restored: 0, held: 0 });
  assert.equal(R.loadRules().archive.length, 4, "a dry run changes nothing");

  const r = await O.expireArchive({ now: NOW, lines, evidence, likeness: byTopic });
  assert.equal(r.expired, 1);
  const file = R.loadRules();
  assert.deepEqual(file.archive.map((x) => x.id).sort(), [ran.id, said.id, recent.id].sort());
  assert.deepEqual(file.tombstones.map((t) => [t.id, t.text, t.reason]), [[old.id, old.text, "It went quiet."]]);
  const change = loadAuto().changes.find((x) => x.kind === "tombstone-clear")!;
  assert.equal(change.level, 1);
  k.undoChange(change.id);
  assert.deepEqual([R.loadRules().tombstones.length, R.loadRules().archive.some((x) => x.id === old.id)], [0, true]);
});

test("a project note a crew member writes doesn't keep that crew member's retired rule alive; their own note does", async () => {
  reset();
  const scouts = rule("agent:scout", "Deploy only from a tagged release");
  store([], [retired(scouts, 8)]);
  const kept = (more: Partial<EvidenceLine>) => ({ ...fix("deploy only from a tag, please", 2), kind: "kept" as const, how: "remember", agent: "scout", ...more });
  assert.deepEqual(await O.expireArchive({ now: NOW, dry: true, lines: [], evidence: [kept({ project: web.id })], likeness: byTopic }), { expired: 1, waiting: 0, reused: 0, restored: 0, held: 0 },
    "the project's note, whoever wrote it");
  assert.deepEqual(await O.expireArchive({ now: NOW, dry: true, lines: [], evidence: [kept({})], likeness: byTopic }), { expired: 0, waiting: 1, reused: 1, restored: 0, held: 0 });
});

test("a tombstone keeps the engine from proposing its rule again, until there's new evidence", async () => {
  reset();
  const piece = (text: string, day: number) => ({ kind: "correction" as const, text, day: ago(day).slice(0, 10), time: ago(day), how: "followup", ref: `s@${n++}` });
  const pieces = [piece("indent with tabs please", 20), piece("tabs, not spaces", 15), piece("use tabs for indent", 12)];
  store([], [], [{ id: "r_gone", place: "camp", added: ago(60), retired: ago(10), removed: ago(2), text: "Use tabs for indentation" }]);
  const ask = async () => JSON.stringify({ one: true, outcome: "rule", rule: "Indent with tabs", why: "", replaces: [] });
  const blocked = await E.runEngine({ pieces, rules: [], likeness: byTopic, ask, propose: false });
  assert.deepEqual([blocked.skipped.retired, blocked.outcomes.length], [1, 0]);
  const again = await E.runEngine({ pieces: [...pieces, piece("tabs again, please", 1)], rules: [], likeness: byTopic, ask, propose: false });
  assert.deepEqual([again.skipped.retired, again.outcomes.length], [0, 1], "new evidence since it was retired");
});

test("a project archived takes its rules to the archive at once; they come back with the project, or with an undo", async () => {
  reset();
  const mine = [rule(`project:${web.id}`, "Run the snapshot check before merging"), rule(`project:${web.id}`, "Lint before every commit")];
  const camp = rule("camp", "Use tabs for indentation");
  store([...mine, camp]);
  assert.equal(O.retireProjectRules(web.id, "Web app"), 2);
  assert.deepEqual([texts(`project:${web.id}`), R.loadRules().archive.map((x) => x.reason)], [[], [O.PROJECT_GONE, O.PROJECT_GONE]]);
  const change = loadAuto().changes.find((x) => x.kind === "rule-retire-project")!;
  assert.deepEqual([change.level, change.how], [1, "auto"]);

  // Still gone: they wait out their week. Here again: back.
  const gone = await O.expireArchive({ now: NOW, lives: () => false, lines: [], evidence: [] });
  assert.deepEqual([gone.restored, gone.waiting], [0, 2]);
  const back = await O.expireArchive({ now: NOW, lives: (id) => id === web.id, lines: [], evidence: [] });
  assert.equal(back.restored, 2);
  assert.deepEqual(texts(`project:${web.id}`), mine.map((r) => r.text).sort());

  // Or undone from the log.
  O.retireProjectRules(web.id, "Web app");
  k.undoChange(loadAuto().changes.filter((x) => x.kind === "rule-retire-project").at(-1)!.id);
  assert.deepEqual([texts(`project:${web.id}`).length, R.loadRules().archive.length], [2, 0]);
});

// ---------- Trade at the cap ----------
test("at the cap, a rule marked never to retire on its own isn't traded out; a guardrail traded out asks", async () => {
  const piece = (kind: "correction" | "rating", text: string, day: number) => ({ kind, text, day: ago(day).slice(0, 10), time: ago(day), how: kind === "correction" ? "followup" : "down", ref: `s@${n++}` });
  const pieces = () => [piece("correction", "deploy on fridays is out", 9), piece("correction", "no deploys on friday", 7), piece("rating", "you deployed on a friday again", 5), piece("correction", "deploy friday again?!", 3), piece("correction", "stop deploying on fridays", 1)];
  const ask = async () => JSON.stringify({ one: true, outcome: "rule", rule: "Never deploy on a Friday", why: "", replaces: [] });

  // The quietest is marked: the next quietest goes instead.
  reset();
  const full = Array.from({ length: R.RULE_CAPS.camp }, (_, i) => rule("camp", `Standing rule number ${i}`, i === 0 ? { neverAutoRetire: true } : {}));
  store(full);
  const lines = full.slice(2).map((r, i) => bore(r, 2, `run${i}`));
  assert.equal(E.weakestIn("camp", { rules: full, lines, now: NOW, busy: new Set() })?.rule.id, full[1].id);
  writeFileSync("camp/rule-health.jsonl", lines.map((l) => JSON.stringify(l)).join("\n") + "\n");
  await E.runEngine({ pieces: pieces(), rules: full, likeness: byTopic, ask });
  const [p] = k.proposals();
  assert.deepEqual([p.kind === "rule" && p.change, p.kind === "rule" && p.rules], ["trade", [full[1].id]]);

  // The quietest is a guardrail: the trade asks.
  reset();
  const guarded = Array.from({ length: R.RULE_CAPS.camp }, (_, i) => rule("camp", i === 0 ? "Always run the snapshot check" : `Standing rule number ${i}`));
  store(guarded);
  writeFileSync("camp/rule-health.jsonl", guarded.slice(1).map((r, i) => JSON.stringify(bore(r, 2, `run${i}`))).join("\n") + "\n");
  const r = await E.runEngine({ pieces: pieces(), rules: guarded, likeness: byTopic, ask });
  assert.equal(r.levels[3], 1);
  const [q] = k.proposals();
  assert.deepEqual([q.kind === "rule" && q.change, q.kind === "rule" && q.rules, q.mark?.kind, q.mark?.preventive, q.level], ["trade", [guarded[0].id], "rule-trade", true, 3]);
});


test("a strong rule for a full place comes as a trade with its weakest rule, held for the veto", async () => {
  reset();
  const full = Array.from({ length: R.RULE_CAPS.camp }, (_, i) => rule("camp", `Standing rule number ${i}`));
  store(full);
  const lines = full.slice(1).map((r, i) => bore(r, 2, `run${i}`));
  writeFileSync("camp/rule-health.jsonl", lines.map((l) => JSON.stringify(l)).join("\n") + "\n");
  const piece = (kind: "correction" | "rating", text: string, day: number) => ({ kind, text, day: ago(day).slice(0, 10), time: ago(day), how: kind === "correction" ? "followup" : "down", ref: `s@${n++}` });
  const pieces = [piece("correction", "deploy on fridays is out", 9), piece("correction", "no deploys on friday", 7), piece("rating", "you deployed on a friday again", 5), piece("correction", "deploy friday again?!", 3), piece("correction", "stop deploying on fridays", 1)];
  const ask = async () => JSON.stringify({ one: true, outcome: "rule", rule: "Never deploy on a Friday", why: "", replaces: [] });
  const r = await E.runEngine({ pieces, rules: full, likeness: byTopic, ask });
  assert.equal(r.levels[2], 1);
  const [p] = k.proposals();
  assert.deepEqual([p.kind === "rule" && p.change, p.kind === "rule" && p.rules, p.mark?.kind], ["trade", [full[0].id], "rule-trade"]);
  const clock = handClock();
  k.markShown([p.id], "page", clock.at);
  clock.open(24 * HOUR, (at) => k.applyDue(at));
  const file = R.loadRules();
  assert.deepEqual([file.rules.length, file.rules.some((x) => x.text === "Never deploy on a Friday"), file.archive.map((x) => x.id)], [R.RULE_CAPS.camp, true, [full[0].id]]);
});

// ---------- The budget ----------
test("find and create go first with at most three calls; optimize and retire get the other two and what find left; quiet retirements always run", async () => {
  reset();
  const quiet = rule("camp", "Use tabs for indentation", { added: ago(120) });
  const loose = rule("camp", "Try to run `npm test` before you push, if possible");
  const wrong = rule("camp", "Always lint the whole repo before a commit");
  store([quiet, loose, wrong]);
  ANSWERS[loose.text] = { text: "Run `npm test` before you push" };
  AGAINST.add(wrong.text);
  const lines = [bore(loose, 70, "old")];
  const evidence = [fix("stop linting the whole repo", 10), fix("don't lint everything", 5)];
  const piece = (text: string, day: number) => ({ kind: "correction" as const, text, day: ago(day).slice(0, 10), time: ago(day), how: "followup", ref: `s@${n++}` });
  const groups = ["deploy", "force-push", "snapshot", "signed commits", "npm run build"].map((t) => [piece(`about ${t} one`, 9), piece(`about ${t} two`, 5), piece(`about ${t} three`, 2)]);
  const draft = async (_s: string, p: string) => JSON.stringify({ one: true, outcome: "rule", rule: `A rule ${n++} about ${/deploy|force-push|snapshot|signed commits|npm run build/.exec(p)![0]}`, why: "", replaces: [] });
  const both = (calls: { system: string; prompt: string }[]) => async (s: string, p: string) => (/look at a group of notes/.test(s) ? draft(s, p) : model(calls)(s, p));

  // Five groups: three drafted, two wait; one call to optimize and one to retire; the quiet rule goes too.
  assert.equal(E.ENGINE_CALLS, 5);
  const spent: { system: string; prompt: string }[] = [];
  const full = await night({ pieces: groups.flat(), lines, evidence, ask: both(spent), propose: false });
  assert.deepEqual([full.find.candidates, full.find.calls, full.shape.calls, spent.length], [5, 3, 2, 2]);
  assert.deepEqual(full.shape.proposed, { "rule-retire-against": 1, "rule-tighten": 1, "rule-retire-quiet": 1 });

  // Your usage limit used up: no calls at all, but the quiet rule still goes.
  const paused = await night({ pieces: groups.flat(), lines, evidence, ask: both([]), propose: false, calls: 0 });
  assert.deepEqual([paused.calls, paused.shape.waiting, paused.shape.proposed], [0, 1, { "rule-retire-quiet": 1 }]);

  // One group: one call for it, one to optimize, one to retire.
  const calls: { system: string; prompt: string }[] = [];
  const some = await night({ pieces: groups[0], lines, evidence, ask: both(calls), propose: false });
  assert.deepEqual([some.find.calls, some.shape.calls, some.calls], [1, 2, 3]);
  assert.deepEqual(some.shape.proposed, { "rule-retire-against": 1, "rule-tighten": 1, "rule-retire-quiet": 1 });

  // Proposals: find's take the first ones; with none left, only the quiet retirement is put.
  const capped = await night({ pieces: groups[0], lines, evidence, ask: both([]), propose: false, most: 1 });
  assert.deepEqual([capped.find.levels[3], capped.shape.proposed], [1, { "rule-retire-quiet": 1 }]);

  // Nothing for optimize or retire to work on: find still has three, and the other two go unused.
  store([]);
  const alone = await night({ pieces: groups.flat(), lines: [], evidence: [], ask: both([]), propose: false });
  assert.deepEqual([alone.find.calls, alone.shape.calls], [3, 0]);
});

// ---------- Reword: a rule that keeps breaking ----------
const { date } = await import("../../shared/dates.ts");
const verdict = (r: Rule, days: number, run: string, v: "held" | "broke", more: Partial<HealthLine> = {}): HealthLine => ({ time: ago(days), rule: r.id, run, by: "review", verdict: v, ...more });
// The model for a reword: each answer in turn from DRAFTS (the last one repeats); the other passes as model() has them.
const DRAFTS: object[] = [];
const rewordModel = (calls: { system: string; prompt: string }[] = []) => {
  let i = 0;
  const rest = model(calls);
  return async (system: string, prompt: string) => {
    if (!/keeps being broken/.test(system)) return rest(system, prompt);
    calls.push({ system, prompt });
    return JSON.stringify(DRAFTS[Math.min(i++, DRAFTS.length - 1)]);
  };
};
const rewords = (calls: { system: string }[]) => calls.filter((x) => /keeps being broken/.test(x.system)).length;
const look = (run: string) => `asked: fix the login page (${run})`;
function brokeSetup(more: Partial<Rule> = {}) {
  reset(); DRAFTS.length = 0;
  const r = rule("camp", "Run `npm test` before you push", { why: "CI is slow to tell you", ...more });
  store([r]);
  const lines = [verdict(r, 12, "run-a", "broke"), verdict(r, 4, "run-b", "broke"), verdict(r, 2, "run-c", "held")];
  const evidence = [fix("you pushed without running the tests again", 12, { run: "run-a" }), { ...fix("tests were red after the push", 4, { run: "run-b" }), kind: "rating" as const, how: "down" },
    fix("an unrelated follow-up on another run", 3, { run: "run-z" })];
  return { r, lines, evidence };
}

test("reword: a rule broken in two runs is put to you reworded, with your corrections as evidence, and always asks", async () => {
  const { r, lines, evidence } = brokeSetup();
  DRAFTS.push({ text: "Run `npm test` and wait for it to pass before every push, including small fixes", why: "It didn't say the tests had to pass." });
  const calls: { system: string; prompt: string }[] = [];
  const night1 = await night({ lines, evidence, ask: rewordModel(calls), look });
  assert.deepEqual(night1.shape.proposed, { "rule-reword": 1 });
  assert.deepEqual(night1.shape.levels, { 1: 0, 2: 0, 3: 1 });
  assert.equal(rewords(calls), 1);
  const prompt = calls.find((x) => /keeps being broken/.test(x.system))!.prompt;
  assert.match(prompt, /you pushed without running the tests again/);
  assert.match(prompt, /Thumbs-down: tests were red after the push/);
  assert.match(prompt, /The run: asked: fix the login page \(run-a\)/, "a look at the run, with room for it");
  assert.match(prompt, /CI is slow to tell you/, "its why");
  assert.doesNotMatch(prompt, /unrelated follow-up/, "only what was said on the runs that broke it");
  const [p] = waiting("rule-reword");
  assert.ok(p && p.kind === "rule");
  assert.equal(p.change, "reword");
  assert.equal(p.level, 3);
  assert.equal(p.mark?.broke, true);
  assert.deepEqual(p.rules, [r.id]);
  assert.equal(p.after, "Run `npm test` and wait for it to pass before every push, including small fixes");
  assert.equal(p.reason, `Broke in 2 runs since ${date(ago(12))}: It didn't say the tests had to pass.`);
  assert.deepEqual(p.evidence.map((e) => e.text), ["you pushed without running the tests again", "tests were red after the push"]);
  assert.equal(p.why, "CI is slow to tell you", "the rule's own why stays");
  assert.equal(R.loadRules().rules[0].text, r.text, "nothing changes until you approve it");

  // Approved: reworded in place, its id, history and health kept.
  k.settleProposal(p.id, "approve");
  const [now] = R.loadRules().rules;
  assert.equal(now.id, r.id);
  assert.equal(now.text, p.after);
  assert.equal(now.why, "CI is slow to tell you");
  assert.deepEqual(now.history.map((h) => h.change), ["added", "reworded"]);
  assert.equal(now.history[1].before, r.text);
  const { healthOf } = await import("../../stores/rulehealth.store.ts");
  assert.deepEqual([healthOf(now, lines, NOW).broke, healthOf(now, lines, NOW).held], [2, 1], "its health goes with its id");

  // Reworded since: left to prove itself, though the broken runs are still in the health window.
  const again: { system: string; prompt: string }[] = [];
  const next = await night({ lines, evidence, ask: rewordModel(again), look });
  assert.equal(rewords(again), 0);
  assert.deepEqual(next.shape.proposed, {});
});

test("reword: one broken run, or two broke lines from one run, or a run's later held, isn't enough", async () => {
  const { r, evidence } = brokeSetup();
  DRAFTS.push({ text: "Run `npm test` and wait for it to pass before every push" });
  for (const lines of [
    [verdict(r, 4, "run-a", "broke")],
    [verdict(r, 4, "run-a", "broke"), verdict(r, 3, "run-a", "broke")],
    [verdict(r, 5, "run-a", "broke"), verdict(r, 4, "run-b", "broke"), verdict(r, 3, "run-b", "held")],
    [verdict(r, 40, "run-a", "broke"), verdict(r, 4, "run-b", "broke")], // one of them older than 30 days
  ]) {
    const calls: { system: string; prompt: string }[] = [];
    const got = await night({ lines, evidence, ask: rewordModel(calls), look });
    assert.equal(rewords(calls), 0);
    assert.deepEqual(got.shape.proposed, {});
  }
  assert.deepEqual(O.brokeCases([r], [], { now: NOW, lines: [verdict(r, 4, "run-a", "broke"), verdict(r, 3, "run-b", "broke")], busy: new Set(), lives: () => true, room: () => 1 }).map((c) => c.runs.map((x) => x.run)), [["run-a", "run-b"]]);
});

test("reword: a rule already in a waiting proposal is left alone; one marked never to retire on its own may still be reworded", async () => {
  const { r, lines, evidence } = brokeSetup();
  DRAFTS.push({ text: "Run `npm test` and wait for it to pass before every push" });
  k.proposeRule({ change: "move", rules: [r.id], to: `project:${web.id}`, by: "you" });
  const calls: { system: string; prompt: string }[] = [];
  await night({ lines, evidence, ask: rewordModel(calls), look });
  assert.equal(rewords(calls), 0);
  assert.equal(waiting("rule-reword").length, 0);

  const kept = brokeSetup({ neverAutoRetire: true });
  DRAFTS.push({ text: "Run `npm test` and wait for it to pass before every push" });
  const got = await night({ lines: kept.lines, evidence: kept.evidence, ask: rewordModel(), look });
  assert.deepEqual(got.shape.proposed, { "rule-reword": 1 });
});

test("reword: a draft that loses something gets one more try, then nothing; a rule that's clear already isn't reworded", async () => {
  // Lost the command twice: dropped after one retry.
  let { lines, evidence } = brokeSetup();
  DRAFTS.push({ text: "Run the tests and wait for them to pass before every push" });
  let calls: { system: string; prompt: string }[] = [];
  let got = await night({ lines, evidence, ask: rewordModel(calls), look });
  assert.equal(rewords(calls), 2);
  assert.match(calls.filter((x) => /keeps being broken/.test(x.system))[1].prompt, /It left out what the rule says: .*npm test/);
  assert.deepEqual([got.shape.proposed, got.shape.lossy], [{}, 1]);

  // Lost it once, kept it the second time: proposed.
  ({ lines, evidence } = brokeSetup());
  DRAFTS.push({ text: "Run the tests and wait for them to pass before every push" }, { text: "Run `npm test` and wait for it to pass before every push" });
  calls = [];
  got = await night({ lines, evidence, ask: rewordModel(calls), look });
  assert.equal(rewords(calls), 2);
  assert.deepEqual([got.shape.proposed, got.shape.lossy], [{ "rule-reword": 1 }, 0]);

  // The model says the rule is fine and the runs ignored it.
  ({ lines, evidence } = brokeSetup());
  DRAFTS.push({ fine: true });
  calls = [];
  got = await night({ lines, evidence, ask: rewordModel(calls), look });
  assert.equal(rewords(calls), 1);
  assert.deepEqual([got.shape.proposed, got.shape.skipped], [{}, 1]);
});

test("reword: it takes a call only when optimize and retire have left one, its retry too, and one rule a night", async () => {
  const setup = () => {
    const { r, lines, evidence } = brokeSetup();
    const loose = rule("camp", "Try to keep a snapshot of the schema, if possible");
    const wrong = rule("camp", "Always lint the whole repo before a commit");
    const other = rule("camp", "Never run `npm run deploy` on a Friday");
    store([r, loose, wrong, other]);
    ANSWERS[loose.text] = { text: "Keep a snapshot of the schema" };
    AGAINST.add(wrong.text);
    return { r, other, lines: [...lines, verdict(other, 6, "run-d", "broke"), verdict(other, 5, "run-e", "broke"), verdict(other, 4, "run-f", "broke")],
      evidence: [...evidence, fix("stop linting the whole repo", 10), fix("don't lint everything", 5)] };
  };
  // One group of notes for find, which always gets a call of its own.
  const piece = (text: string, day: number) => ({ kind: "correction" as const, text, day: ago(day).slice(0, 10), time: ago(day), how: "followup", ref: `s@${n++}` });
  const pieces = [piece("about signed commits one", 9), piece("about signed commits two", 5), piece("about signed commits three", 2)];
  const withFind = (calls: { system: string; prompt: string }[]) => {
    const rest = rewordModel(calls);
    return async (sys: string, p: string) => (/look at a group of notes/.test(sys) ? JSON.stringify({ one: true, outcome: "rule", rule: "Sign every commit with -S", why: "", replaces: [] }) : rest(sys, p));
  };
  // Three calls: find takes one, optimize and retire the other two; no reword.
  let s = setup();
  DRAFTS.push({ text: "Never deploy on a Friday" });
  let calls: { system: string; prompt: string }[] = [];
  let got = await night({ pieces, lines: s.lines, evidence: s.evidence, ask: withFind(calls), look, calls: 3, propose: false });
  assert.deepEqual([got.find.calls, got.shape.calls, rewords(calls), got.shape.proposed["rule-reword"]], [1, 2, 0, undefined]);

  // Four: one for the reword, and no retry when its draft loses something.
  calls = [];
  got = await night({ pieces, lines: s.lines, evidence: s.evidence, ask: withFind(calls), look, calls: 4, propose: false });
  assert.deepEqual([got.find.calls, got.calls, rewords(calls), got.shape.lossy, got.shape.proposed["rule-reword"]], [1, 4, 1, 1, undefined]);

  // No room left in the night's proposals for it: no call is spent on a draft that would be dropped.
  calls = [];
  got = await night({ lines: s.lines, evidence: s.evidence, ask: rewordModel(calls), look, most: 1, propose: false });
  assert.deepEqual([rewords(calls), got.shape.proposed], [0, { "rule-retire-against": 1 }]);

  // The full night: the most broken rule only (three runs against two), and a call left for its retry.
  s = setup();
  DRAFTS.length = 0;
  DRAFTS.push({ text: "Never run `npm run deploy` on a Friday, nor late on a Thursday" });
  calls = [];
  got = await night({ lines: s.lines, evidence: s.evidence, ask: rewordModel(calls), look });
  assert.equal(rewords(calls), 1);
  assert.deepEqual(got.shape.proposed, { "rule-retire-against": 1, "rule-tighten": 1, "rule-reword": 1 });
  assert.deepEqual(waiting("rule-reword").map((p) => p.kind === "rule" && p.rules), [[s.other.id]]);
  assert.match(calls.find((x) => /keeps being broken/.test(x.system))!.prompt, /Never run `npm run deploy` on a Friday/);
  assert.ok(got.calls <= E.ENGINE_CALLS);
});

test("reword: one you turned down isn't put to you again until the rule breaks twice more after that", async () => {
  const { r, lines, evidence } = brokeSetup();
  DRAFTS.push({ text: "Run `npm test` and wait for it to pass before every push" });
  await night({ lines, evidence, ask: rewordModel(), look });
  const [p] = waiting("rule-reword");
  k.settleProposal(p.id, "dismiss");
  assert.deepEqual(k.dismissed().at(-1)?.rules, [r.id], "the rule it was about is remembered");
  assert.equal(O.turnedDownRewords().has(r.id), true);

  // The next nights, with other words: no call, no card.
  DRAFTS.length = 0; DRAFTS.push({ text: "Wait for a green `npm test` on your machine whenever you are about to ship code to the remote" });
  let calls: { system: string; prompt: string }[] = [];
  await night({ lines, evidence, ask: rewordModel(calls), look });
  assert.equal(rewords(calls), 0);
  // Broken once since: still not enough.
  const later = (ms: number, run: string): HealthLine => ({ ...verdict(r, 0, run, "broke"), time: new Date(Date.now() + ms).toISOString() });
  calls = [];
  await night({ lines: [...lines, later(1000, "run-n1")], evidence, ask: rewordModel(calls), look });
  assert.equal(rewords(calls), 0);
  // Twice since: put to you again, on those two runs alone.
  calls = [];
  await night({ lines: [...lines, later(1000, "run-n1"), later(2000, "run-n2")], evidence, ask: rewordModel(calls), look });
  assert.equal(rewords(calls), 1);
  const [again] = waiting("rule-reword");
  assert.match(again.kind === "rule" ? again.reason ?? "" : "", /^Broke in 2 runs since/);
  assert.doesNotMatch(calls[0].prompt, /you pushed without running the tests again/, "the runs from before you turned it down aren't shown");
});

test("reword: a rule keeps its kind, so a guardrail reworded without \"always\" still guards", async () => {
  reset();
  const guard = rule("camp", "Always run `npm test` before pushing");
  const style = rule("camp", "Keep commit messages short", { kind: "style" });
  store([guard, style]);
  assert.equal(R.kindOfRule(guard), "invariant");
  R.rewordRule(guard.id, "Run `npm test` and wait for it to pass before each push");
  R.rewordRule(style.id, "Keep commit messages to one short line");
  const [g, st] = R.loadRules().rules;
  assert.equal(g.kind, "invariant", "inferred from the old words, written down");
  assert.equal(R.kindOfRule(g), "invariant");
  assert.equal(st.kind, "style", "one already set stays");

  // Through the engine's reword, approved: the same.
  const { r, lines, evidence } = brokeSetup();
  const always = { ...r, text: "Always run `npm test` before pushing" };
  store([always]);
  DRAFTS.push({ text: "Run `npm test` and wait for it to pass before every push" });
  await night({ lines, evidence, ask: rewordModel(), look });
  const [p] = waiting("rule-reword");
  k.settleProposal(p.id, "approve");
  assert.equal(R.loadRules().rules[0].kind, "invariant");
});

test("reword: only the runs one call may carry count, for the card as for the model", async () => {
  const { r, evidence } = brokeSetup();
  const two = c.addProject({ name: "Docs" });
  DRAFTS.push({ text: "Run `npm test` and wait for it to pass before every push" });
  // One broken run in each of two projects: the call carries one project's, so there's nothing to reword.
  let calls: { system: string; prompt: string }[] = [];
  await night({ lines: [verdict(r, 12, "run-a", "broke", { project: web.id }), verdict(r, 4, "run-b", "broke", { project: two.id })], evidence, ask: rewordModel(calls), look });
  assert.equal(rewords(calls), 0);
  // A third in no project: two runs the call carries, and the card says two.
  calls = [];
  await night({ lines: [verdict(r, 12, "run-a", "broke", { project: web.id }), verdict(r, 4, "run-b", "broke", { project: two.id }), verdict(r, 2, "run-c", "broke")], evidence, ask: rewordModel(calls), look });
  assert.equal(rewords(calls), 1);
  const [p] = waiting("rule-reword");
  assert.ok(p.kind === "rule");
  assert.equal(p.reason, `Broke in 2 runs since ${date(ago(12))}.`);
  assert.doesNotMatch(calls[0].prompt, /tests were red after the push/, "run-b's thumbs-down, from the other project, isn't sent");
  assert.deepEqual(p.evidence.map((e) => e.text), ["you pushed without running the tests again", "Judged broken by the rules check"]);
});

test("reword: a retry after a lossy draft that says it's fine, or fails, is still counted as lossy; the look is redacted", async () => {
  let { lines, evidence } = brokeSetup();
  DRAFTS.push({ text: "Run the tests and wait for them to pass before every push" }, { fine: true });
  let got = await night({ lines, evidence, ask: rewordModel(), look });
  assert.deepEqual([got.shape.lossy, got.shape.skipped, got.shape.failed], [1, 0, 0]);

  ({ lines, evidence } = brokeSetup());
  let n2 = 0;
  const throwing = async (sys: string, p: string) => {
    if (!/keeps being broken/.test(sys)) return model()(sys, p);
    if (n2++) throw new Error("usage limit");
    return JSON.stringify({ text: "Run the tests and wait for them to pass before every push" });
  };
  got = await night({ lines, evidence, ask: throwing, look });
  assert.deepEqual([got.shape.lossy, got.shape.failed], [1, 0]);

  // A run's words, from the records, are redacted before they go in the prompt.
  reset();
  const key = "sk-ant-api03-" + "a".repeat(40);
  const r = rule("camp", "Run `npm test` before you push", { added: ago(30) });
  store([r]);
  const { appendLine } = await import("../../utils/atomic.ts");
  const { QUEST_LOG_PATH } = await import("../../stores/questlog.store.ts");
  rmSync(QUEST_LOG_PATH, { force: true });
  appendLine(QUEST_LOG_PATH, JSON.stringify({ time: ago(2), kind: "quest", character: "Scout", expedition: "x9", run: "x9:q1:scout:1", task: `Deploy with the key ${key}`, result: `Used ${key} and pushed.`, status: "done", model: "m", turns: 1, seconds: 1, usage: {} }));
  appendLine("camp/rule-health.jsonl", JSON.stringify({ time: ago(2), rule: r.id, run: "x9", id: "x9:q1:scout:1", agent: "scout", by: "bearing", score: 0.5 }));
  const seen = O.lookAtRun("x9", r.id);
  assert.ok(seen && /asked: Deploy with the key/.test(seen), "the run is found");
  assert.doesNotMatch(seen!, /a{40}/);
});
