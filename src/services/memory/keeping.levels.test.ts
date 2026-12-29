// Keeping a note without keeping it twice (Phase 2b), and the levels at work (Phase 2c): what's done on
// its own and logged, what waits out a veto, what asks, undo, the breaker and the day's limit.
// The lines are shaped like the real signing duplicates, in other words. Meaning is a stand-in here
// (tests pass their own scores): what's tested is what each score leads to.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { enterSandbox } from "../../../tests/helpers/sandbox.ts";
import { handClock, HOUR } from "../../../tests/helpers/held-day.ts";

enterSandbox("keeping-levels");
const { appendMemory, fullMemory, writeMemory, recordSession } = await import("./memory.service.ts");
const { addAbout, readAbout, writeAbout, nearLog } = await import("../../stores/memlog.store.ts");
const R = await import("../../stores/rules.store.ts");
const k = await import("./keeping.service.ts");
const c = await import("../projects/conversations.service.ts");
const { addProjectNote, projectNotes } = await import("../projects/projects.service.ts");
const { setMemoryCare } = await import("../outposts/settings.service.ts");
const { loadAuto } = await import("../../stores/memauto.store.ts");
const { lossless } = await import("./lossless.service.ts");
const { memoryText } = await import("../reports/brief.service.ts");
const { withExpedition } = await import("../run/context.service.ts");
const { rl } = await import("../../tools/tools.tool.ts");
const { today } = await import("../../utils/helpers.ts");
const forge = await import("../skills/forge.service.ts");
after(() => rl.close());

const web = c.addProject({ name: "Web app" });
const AUTO = "camp/memory-auto.json";
// Every held change shown to you, then the 24 hours each waits, with the outpost open; how many were applied.
const shownAndWaited = (more: Parameters<typeof k.applyDue>[1] = {}) => {
  const clock = handClock();
  k.markShown(k.autoState().held.map((h) => h.id), "page", clock.at);
  assert.equal(clock.open(23 * HOUR, (at) => k.applyDue(at, more)), 0, "not before its 24 hours");
  return clock.open(HOUR, (at) => k.applyDue(at, more));
};
const reset = () => {
  writeFileSync(R.RULES_PATH, JSON.stringify({ version: 1, rules: [], archive: [], tombstones: [] }));
  for (const f of ["camp/memory-proposals.json", "camp/memory-dismissed.json"]) writeFileSync(f, "[]");
  rmSync(AUTO, { force: true });
  writeAbout("");
  setMemoryCare({ auto: "notes+rules" });
};
// Meaning, as a test says it: each existing line's score against whatever is asked about (0.3 for the rest).
const scored = (by: Record<string, number>) => async (_text: string, others: string[]) => others.map((o) => by[o] ?? 0.3);
const notAsked = async () => { throw new Error("the model isn't asked here"); };
const seedDecisions = (from: string, n: number, ok: number) =>
  writeFileSync(AUTO, JSON.stringify({ changes: [], breakers: [], raised: {}, decisions: Array.from({ length: n }, (_, i) => ({ time: new Date(Date.now() - 30 * 86_400_000).toISOString(), kind: "note-keep", from, ok: i < ok, by: "you" })) }));
const changes = () => loadAuto().changes;

test("2b: a crew suggestion that About you already says (by meaning) is dropped on its own, logged, and undone keeps it", async () => {
  reset();
  writeAbout("- 2026-11-30 Every commit gets signed: use git commit -S");
  writeMemory("artificer", "- 2026-11-12 The api repo needs Docker running for its tests");
  const near = scored({ "Every commit gets signed: use git commit -S": 0.74 });
  const added = await k.proposeKeeps([{ where: "agent:artificer", text: "Put a signature on each commit you make" }], "run1", { from: "crew", near, ask: notAsked });
  assert.deepEqual(added, [], "not put to you");
  assert.equal(k.proposals().length, 0);
  assert.ok(!fullMemory("artificer").includes("signature"));
  const [drop] = changes();
  assert.deepEqual([drop.kind, drop.level, drop.how, drop.where, drop.dropped?.like], ["note-drop", 1, "auto", "agent:artificer", "Every commit gets signed: use git commit -S"]);
  assert.match(drop.says, /a note already says it/);

  k.undoChange(drop.id);
  assert.match(fullMemory("artificer"), new RegExp(`- ${today()} Put a signature on each commit you make`));
  assert.ok(changes()[0].undone);
  assert.throws(() => k.undoChange(drop.id), /undone already/);
  assert.deepEqual(loadAuto().decisions.map((d) => [d.kind, d.from, d.ok, d.by]), [["note-drop", "crew", false, "undo"]]);
});

test("2b: a rule in force there counts too; and with the drops tripped by the breaker, the next one is put to you with what it's close to", async () => {
  reset();
  R.addRule({ place: "camp", text: "Sign every commit with git commit -S" });
  writeMemory("artificer", "");
  const near = scored({ "Sign every commit with git commit -S": 0.8 });
  for (const text of ["Commits carry a signature, always", "Put a GPG signature on what you push"]) {
    assert.deepEqual(await k.proposeKeeps([{ where: "agent:artificer", text }], undefined, { from: "crew", near }), []);
  }
  assert.match(changes()[0].says, /a rule already says it/);
  for (const ch of changes()) k.undoChange(ch.id);
  assert.ok(loadAuto().breakers.some((b) => b.key === "kind:note-drop"), "two undone in a week: drops ask now");
  const [asked] = await k.proposeKeeps([{ where: "agent:artificer", text: "Each change you check in is to be signed" }], undefined, { from: "crew", near });
  assert.ok(asked.kind === "keep");
  assert.deepEqual([asked.near, asked.level], ["Sign every commit with git commit -S", 3]);
  assert.ok(loadAuto().breakers.some((b) => b.key === "from:crew"), "and the source they came from");
  k.raiseBreaker("kind:note-drop");
  assert.deepEqual(loadAuto().breakers.map((b) => b.key), ["from:crew"]);
});

test("2b: a later reworded one, close but not the same (0.58 to 0.72), becomes a fold: an update to that note, not another line", async () => {
  reset();
  writeAbout("- 2026-11-30 Every commit gets signed: use git commit -S\n- 2026-11-30 Keep answers short");
  writeMemory("artificer", "- 2026-11-12 The api repo needs Docker running for its tests");
  const near = scored({ "Every commit gets signed: use git commit -S": 0.65 });
  let asked = "";
  const ask = async (system: string, prompt: string) => { asked = `${system}\n${prompt}`; return "Every commit gets signed, amends too: git commit -S, and git commit --amend -S"; };
  const [fold] = await k.proposeKeeps([{ where: "agent:artificer", text: "Amended commits need a signature as well: git commit --amend -S" }], "run2", { from: "crew", near, ask });
  assert.ok(fold.kind === "keep");
  assert.deepEqual([fold.where, fold.updates, fold.lesson, fold.text, fold.lossless?.ok, fold.level],
    ["about", "Every commit gets signed: use git commit -S", "Amended commits need a signature as well: git commit --amend -S", "Every commit gets signed, amends too: git commit -S, and git commit --amend -S", true, 3]);
  assert.match(asked, /update a note/);

  // Approved: the note it updates takes the new words, in its place, dated today. Still two lines.
  k.settleProposal(fold.id, "approve");
  assert.equal(readAbout(), `- ${today()} Every commit gets signed, amends too: git commit -S, and git commit --amend -S\n- 2026-11-30 Keep answers short`);

  // A fold whose draft loses a specific (the model dropped --amend) falls back to both, side by side, to edit.
  writeAbout("- 2026-11-30 Every commit gets signed: use git commit -S");
  const [lossy] = await k.proposeKeeps([{ where: "agent:artificer", text: "Amends need a signature too (--amend -S)" }], undefined, { near, ask: async () => "Sign every commit" });
  assert.ok(lossy.kind === "keep");
  assert.equal(lossy.text, "Every commit gets signed: use git commit -S; Amends need a signature too (--amend -S)");
  // Turned down, the new lesson (not the fold's words) is what's remembered as turned down.
  k.settleProposal(lossy.id, "dismiss");
  assert.equal(JSON.parse(readFileSync("camp/memory-dismissed.json", "utf8"))[0].text, "Amends need a signature too (--amend -S)");
});

test("2b: the keep prompts may name the note a lesson updates, and that's a fold straight away; the rules in force are shown", async () => {
  reset();
  R.addRule({ place: "camp", text: "Lead with the answer" });
  writeMemory("scout", "- 2026-03-01 Run the typecheck before reporting\n- 2026-03-02 Quote the source for figures");
  let prompt = "";
  const added = await k.suggestKeeps({ run: "s9", who: "scout", task: "Check the build", reply: "The build passes, and here is a long enough answer about it." },
    async (system, p) => { prompt = `${system}\n${p}`; return '[{"where":"me","text":"Run the typecheck and the unit tests before reporting","updates":"Run the typecheck before reporting"}]'; });
  assert.match(prompt, /"updates"/);
  assert.match(prompt, /Rules already in force[\s\S]*Lead with the answer/);
  assert.equal(added.length, 1);
  const [p] = added;
  assert.ok(p.kind === "keep");
  assert.deepEqual([p.where, p.updates, p.text, p.from], ["agent:scout", "Run the typecheck before reporting", "Run the typecheck and the unit tests before reporting", "suggestion"]);
  k.settleProposal(p.id, "approve");
  assert.equal(fullMemory("scout").trim(), `- ${today()} Run the typecheck and the unit tests before reporting\n- 2026-03-02 Quote the source for figures`);
});

test("2b: after an expedition, each crew member is shown their notes fitted to the work, About you and their rules", async () => {
  reset();
  const { logQuest } = await import("../../stores/questlog.store.ts");
  const usage = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 };
  const quest = (task: string, text: string) => {
    const session = recordSession("artificer", { source: "brief", task, result: text, status: "done", messages: [] });
    logQuest("quest", "Artificer", task, new Date(), { text, status: "done", model: "claude-test", turns: 1, usage, session } as any);
  };
  await withExpedition({ id: "x7", project: web.id }, async () => quest("Amend the release commit so it's signed, then push it.", "Amended it with a signature and pushed with a lease. All good now, and the branch is up to date."));
  const old = "- 2026-01-02 Amend a signed commit with git commit --amend -S, then push --force-with-lease";
  const filler = Array.from({ length: 40 }, (_, i) => `- 2026-02-${String((i % 27) + 1).padStart(2, "0")} An unrelated note about the docs site, number ${i}, ${"w".repeat(60)}`);
  writeMemory("artificer", [old, ...filler, "- 2026-03-01 Run the typecheck before reporting"].join("\n"));
  assert.ok(fullMemory("artificer").length - fullMemory("artificer").indexOf("Amend a signed") > 2000, "the old line is well before the last 2,000 characters");
  writeAbout("- 2026-11-30 Every commit gets signed");
  R.addRule({ place: "agent:artificer", text: "Never push to main" });
  let asked = "";
  await k.suggestCrewKeeps({ run: "x7", project: web.id }, async (_s, p) => { asked = p; return "[]"; });
  assert.ok(asked.includes("Amend a signed commit with git commit --amend -S"), "fitted to what they were asked, not the tail");
  assert.ok(asked.includes("About the user") && asked.includes("Every commit gets signed"));
  assert.match(asked, /Rules already in force[\s\S]*Never push to main/);
});

test("2b: date hygiene and empty entries, in every writer, and once over what's already written", async () => {
  reset();
  writeMemory("scout", "");
  appendMemory("scout", "2026-12-04 Quote the source for figures");
  appendMemory("scout", "- 2026-12-04 2026-12-04 Say which page a number came from");
  appendMemory("scout", "2026-11-");
  appendMemory("scout", "   ");
  assert.equal(fullMemory("scout").trim(), `- ${today()} Quote the source for figures\n- ${today()} Say which page a number came from`);
  addProjectNote(web.id, "2026-12-04 2026-12-04 Use pnpm, not npm");
  addProjectNote(web.id, "2026-11-");
  assert.equal(projectNotes(web.id).trim(), `- ${today()} Use pnpm, not npm`);
  addAbout("2026-12-01 --force-with-lease only on your own branches");
  addAbout("2026-12-");
  assert.equal(readAbout(), `- ${today()} --force-with-lease only on your own branches`, "a note that starts with a flag keeps its dashes");

  // What's already written: put right once, as an automatic change you can undo.
  const was = "- 2026-12-04 2026-12-04 Sign with -S\n- 2026-11-\n- 2026-11-20 A note that's fine";
  writeMemory("warden", was);
  const made = k.fixDates();
  assert.equal(fullMemory("warden").trim(), "- 2026-12-04 Sign with -S\n- 2026-11-20 A note that's fine");
  const mine = made.find((ch) => ch.where === "agent:warden")!;
  assert.deepEqual([mine.kind, mine.level], ["note-hygiene", 1]);
  assert.equal(mine.says, "A doubled date taken off, an empty note taken out");
  assert.deepEqual(k.fixDates(), [], "once");
  k.undoChange(mine.id);
  assert.deepEqual(fullMemory("warden").trim().split("\n").sort(), was.split("\n").sort());
});

test("2b: your own feedback is kept even when it repeats a note, and the near line is logged", async () => {
  reset();
  writeMemory("scout", "- 2026-03-01 Quote the source for figures");
  appendMemory("scout", "Say where each number came from", "feedback", undefined, scored({ "Quote the source for figures": 0.66 }));
  await new Promise((done) => setTimeout(done, 20));
  assert.match(fullMemory("scout"), /Say where each number came from/);
  assert.deepEqual(nearLog().at(-1)?.near, { text: "Quote the source for figures", score: 0.66, by: "meaning" });
});

test("merges take a group of 2 to 6 lines and give back fewer; the lossless check goes on the card", async () => {
  reset();
  writeMemory("warden", [
    "- 2026-01-01 Sign every commit with -S",
    "- 2026-01-05 Review the diff before approving",
    "- 2026-02-01 Commits must be signed with the 4096-bit GPG key",
    "- 2026-03-01 Signed commits only, on every branch",
  ].join("\n"));
  const group = ["Sign every commit with -S", "Commits must be signed with the 4096-bit GPG key", "Signed commits only, on every branch"];
  let asked = "";
  const p = await k.proposeMerge("agent:warden", group, async (_s, prompt) => { asked = prompt; return "- Sign every commit with -S, on every branch\n- Use the GPG key"; });
  assert.ok(p.kind === "merge");
  assert.deepEqual(p.lines, group);
  assert.equal(p.text, "Sign every commit with -S, on every branch\nUse the GPG key");
  assert.deepEqual(p.lossless, { ok: false, missing: ["4096"] });
  assert.match(asked, /1\. 2026-01-01[\s\S]*3\. 2026-03-01/);

  // Approved: the new lines where the last of the group was, dated as its newest; the rest of the group gone.
  k.settleProposal(p.id, "approve");
  assert.equal(fullMemory("warden").trim(), "- 2026-01-05 Review the diff before approving\n- 2026-03-01 Sign every commit with -S, on every branch\n- 2026-03-01 Use the GPG key");

  await assert.rejects(k.proposeMerge("agent:warden", Array.from({ length: 7 }, (_, i) => `Line ${i}`), notAsked), /at most 6/);
  await assert.rejects(k.proposeMerge("agent:warden", ["Use the GPG key", "Review the diff before approving"], async () => "- One\n- Two"), /Nothing usable/, "no fewer than went in");
});

test("2c, level 1: a source at 80% keeps on its own; undo takes the line out; two undos and it waits out a veto until you raise it", async () => {
  reset();
  writeMemory("scout", "- 2026-03-01 Quote the source for figures");
  seedDecisions("review", 20, 18); // 90%: each undo counts as a no, and it's still 80% after two
  const [p] = await k.proposeKeeps([{ where: "agent:scout", text: "Name the page each figure came from" }], "r1", { from: "review", near: scored({}) });
  assert.equal(p.level, 1);
  assert.match(fullMemory("scout"), /Name the page each figure came from/);
  assert.equal(k.proposals().length, 0);
  const [kept] = changes();
  assert.deepEqual([kept.kind, kept.how, kept.from, kept.notes[0].added], ["note-keep", "auto", "review", [`- ${today()} Name the page each figure came from`]]);
  assert.match(kept.says, /Kept "Name the page each figure came from"/);

  k.undoChange(kept.id);
  assert.ok(!fullMemory("scout").includes("Name the page"));
  const [q] = await k.proposeKeeps([{ where: "agent:scout", text: "Link the report a number is from" }], "r2", { from: "review", near: scored({}) });
  assert.equal(q.level, 1, "one undo isn't enough");
  k.undoChange(changes().find((ch) => !ch.undone)!.id);
  assert.ok(loadAuto().breakers.some((b) => b.key === "from:review"));
  assert.ok(k.autoState().breakers.some((b) => b.says === "Notes from the learning review"));

  const [r] = await k.proposeKeeps([{ where: "agent:scout", text: "Give each table its source line" }], "r3", { from: "review", near: scored({}) });
  assert.equal(r.level, 2, "down a level: it waits out 24 hours for your no");
  assert.ok(r.hold && !r.hold.until, "and they don't start before you're shown it");
  k.markShown([r.id], "page");
  const until = k.proposals().find((p) => p.id === r.id)!.hold!.until!;
  assert.ok(Date.parse(until) > Date.now() + 23 * 3_600_000);
  assert.ok(!fullMemory("scout").includes("Give each table"));
  k.raiseBreaker("from:review");
  const [s] = await k.proposeKeeps([{ where: "agent:scout", text: "Round figures to two places" }], "r4", { from: "review", near: scored({}) });
  assert.equal(s.level, 1);
});

test("2c, level 2: a strong rule waits 24 hours, then applies as unvetoed; a veto stops one, and two vetoes trip the breaker", async () => {
  reset();
  const days = [1, 2, 3, 4, 5].map((n) => new Date(Date.now() - n * 86_400_000).toISOString());
  const evidence = days.map((time, i) => ({ kind: i === 0 ? "correction" : "note", time }));
  const strong = { pieces: 5, days: 5, strong: true };
  const draft = (text: string) => k.proposeRule({ change: "add", place: "camp", text, evidence, by: "engine" });
  const a = draft("Show a message's exact text before it's sent on your behalf");
  assert.equal(k.gateProposal(a.id, { kind: "rule-add", lossless: true, evidence: strong, underCap: true, from: "engine" }), 2);
  assert.equal(k.applyDue(), 0, "not before its 24 hours");
  assert.equal(R.loadRules().rules.length, 0);
  assert.equal(k.memoryBrief().held.length, 1);
  assert.match(memoryText(k.memoryBrief()), /1 change applies on its own 24 hours after you're first shown it, unless you say no/);
  assert.equal(shownAndWaited(), 1);
  const [rule] = R.loadRules().rules;
  assert.deepEqual([rule.text, rule.approvedBy], ["Show a message's exact text before it's sent on your behalf", "unvetoed"]);
  const applied = changes().at(-1)!;
  assert.deepEqual([applied.kind, applied.level, applied.how], ["rule-add", 2, "unvetoed"]);
  assert.match(memoryText(k.memoryBrief()), /1 change made on its own since yesterday/);

  // A veto: turned down in its 24 hours, it isn't applied, and it counts against its kind.
  for (const text of ["Draft PR comments for review before posting", "Ask before sending a Slack message"]) {
    const b = draft(text);
    assert.equal(k.gateProposal(b.id, { kind: "rule-add", lossless: true, evidence: strong, underCap: true, from: "engine" }), 2);
    k.settleProposal(b.id, "dismiss");
  }
  assert.equal(shownAndWaited(), 0);
  assert.equal(R.loadRules().rules.length, 1);
  assert.deepEqual(loadAuto().decisions.map((d) => d.by), ["veto", "veto"]);
  assert.ok(loadAuto().breakers.some((b) => b.key === "kind:rule-add"));
  const c3 = draft("Confirm a calendar invite's guests before sending");
  assert.equal(k.gateProposal(c3.id, { kind: "rule-add", lossless: true, evidence: strong, underCap: true, from: "engine" }), 3, "the breaker: it asks now");

  // Undo of a level-2 change takes the rule back out.
  k.undoChange(applied.id);
  assert.equal(R.loadRules().rules.length, 0);
});

test("2c, level 2 with steps: the held add installs its skill as it applies, undo takes both out, and a clash keeps it waiting", () => {
  reset();
  rmSync("skills", { recursive: true, force: true });
  const { installSkill, withdrawSkill, pendingSkills } = forge;
  const evidence = [1, 2, 3, 4, 5].map((n, i) => ({ kind: i === 0 ? "correction" : "note", time: new Date(Date.now() - n * 86_400_000).toISOString() }));
  const strong = { pieces: 5, days: 5, strong: true };
  const held = (text: string, name: string) => {
    const p = k.proposeRule({ change: "add", place: "agent:artificer", text, skill: { name, instructions: "1. git commit --amend -S --no-edit\n2. git push --force-with-lease" }, evidence, by: "engine" });
    assert.equal(k.gateProposal(p.id, { kind: "rule-add", lossless: true, evidence: strong, underCap: true, from: "engine" }, { installSkill }), 2);
    return p;
  };
  const a = held("Re-sign a pushed commit the signed-amend way", "signed-amend");
  assert.deepEqual([pendingSkills(), existsSync("skills/artificer/signed-amend")], [[], false], "nothing goes in while it's held");
  assert.equal(shownAndWaited({ installSkill }), 1);
  const [rule] = R.rulesFor("agent:artificer");
  assert.deepEqual([rule.text, rule.skill, rule.approvedBy], [a.after, "artificer/signed-amend", "unvetoed"]);
  assert.match(readFileSync("skills/artificer/signed-amend/SKILL.md", "utf8"), /--force-with-lease/);
  const applied = changes().at(-1)!;
  assert.equal(applied.skill, "artificer/signed-amend");
  k.undoChange(applied.id, { withdrawSkill });
  assert.deepEqual([R.rulesFor("agent:artificer"), existsSync("skills/artificer/signed-amend")], [[], false], "undone: the rule and its skill both out");

  // Vetoed: no skill was ever made.
  const v = held("Re-sign with the resign-steps skill", "resign-steps");
  k.settleProposal(v.id, "dismiss");
  assert.ok(!existsSync("skills/artificer/resign-steps"));

  for (const br of loadAuto().breakers) k.raiseBreaker(br.key); // an undo and a veto: the breaker tripped, raised again here

  // Due, but its skill's name is taken by then: it isn't applied, and waits for you with why.
  const b = held("Sign pushed commits the sign-pushed way", "sign-pushed");
  installSkill({ owner: "shared", name: "sign-pushed", description: "x", instructions: "Other steps", reason: "x" });
  assert.equal(shownAndWaited({ installSkill }), 0);
  const waiting = k.proposals().find((x) => x.id === b.id)!;
  assert.deepEqual([waiting.level, !!waiting.hold], [3, false]);
  assert.match(waiting.levelWhy!, /couldn't be applied: .*already a skill named shared\/sign-pushed/);
  assert.equal(R.rulesFor("agent:artificer").length, 0);
  // From a caller with no installer, it isn't applied alone either.
  const c2 = held("Sign pushed commits the other-sign way", "other-sign");
  assert.equal(shownAndWaited(), 0);
  assert.equal(R.rulesFor("agent:artificer").length, 0);
  assert.ok(!existsSync("skills/artificer/other-sign"));
  assert.equal(k.proposals().find((x) => x.id === c2.id)!.level, 3);
});

test("2c, undo takes out only the skill it installed: one changed since is kept, and the undo says so", () => {
  reset();
  rmSync("skills", { recursive: true, force: true });
  const evidence = [1, 2, 3, 4, 5].map((n, i) => ({ kind: i === 0 ? "correction" : "note", time: new Date(Date.now() - n * 86_400_000).toISOString() }));
  const p = k.proposeRule({ change: "add", place: "agent:artificer", text: "Re-sign a pushed commit the signed-amend way", skill: { name: "signed-amend", instructions: "1. Amend.\n2. Push with a lease." }, evidence, by: "engine" });
  k.gateProposal(p.id, { kind: "rule-add", lossless: true, evidence: { pieces: 5, days: 5, strong: true }, underCap: true, from: "engine" }, { installSkill: forge.installSkill });
  assert.equal(shownAndWaited({ installSkill: forge.installSkill }), 1);
  const applied = changes().at(-1)!;
  assert.match(applied.skillHash ?? "", /^[0-9a-f]{16}$/);
  // Edited since it went in.
  writeFileSync("skills/artificer/signed-amend/SKILL.md", readFileSync("skills/artificer/signed-amend/SKILL.md", "utf8") + "3. Check the signature.\n");
  const undone = k.undoChange(applied.id, { withdrawSkill: forge.withdrawSkill });
  assert.equal(R.rulesFor("agent:artificer").length, 0, "the rule comes out");
  assert.match(readFileSync("skills/artificer/signed-amend/SKILL.md", "utf8"), /Check the signature/, "your version stays");
  assert.equal(undone.skillLeft, "the skill artificer/signed-amend was changed since it went in, so it was kept");
  assert.equal(changes().find((c) => c.id === applied.id)!.skillLeft, undone.skillLeft);
});

test("2c, a project's rule with steps always asks: never applied on its own or after a veto window", () => {
  reset();
  rmSync("skills", { recursive: true, force: true });
  writeFileSync(AUTO, JSON.stringify({ changes: [], breakers: [], raised: {}, decisions: Array.from({ length: 20 }, () => ({ time: new Date(Date.now() - 86_400_000).toISOString(), kind: "rule-add", ok: true, by: "you" })) }));
  const evidence = [1, 2, 3, 4, 5].map((n, i) => ({ kind: i === 0 ? "correction" : "note", time: new Date(Date.now() - n * 86_400_000).toISOString() }));
  const strong = { kind: "rule-add" as const, lossless: true, evidence: { pieces: 5, days: 5, strong: true }, underCap: true, from: "engine" };
  const p = k.proposeRule({ change: "add", place: `project:${web.id}`, text: "Deploy the deploy-preview way", skill: { name: "deploy-preview", instructions: "1. Build.\n2. Upload." }, evidence, by: "engine" });
  assert.equal(p.skill?.owner, "shared");
  assert.equal(k.gateProposal(p.id, strong, { installSkill: forge.installSkill }), 3, "however strong, and however trusted the kind");
  const waiting = k.proposals().find((x) => x.id === p.id)!;
  assert.deepEqual([waiting.mark?.projectSteps, !!waiting.hold, waiting.levelWhy], [true, false, "its steps would go live as a skill for everyone, not just this project"]);
  assert.equal(shownAndWaited({ installSkill: forge.installSkill }), 0);
  assert.deepEqual([R.loadRules().rules.length, existsSync("skills/shared/deploy-preview")], [0, false]);
  // The same rule without steps is held for its veto (level 1 here, with the trust), as any project rule is.
  const plain = k.proposeRule({ change: "add", place: `project:${web.id}`, text: "Deploy from the release branch", evidence, by: "engine" });
  assert.ok(k.gateProposal(plain.id, strong, { installSkill: forge.installSkill }) < 3);
});

test("2c, a split held for its veto (its kind earned trust) installs its skill as it applies", () => {
  reset();
  rmSync("skills", { recursive: true, force: true });
  writeFileSync(AUTO, JSON.stringify({ changes: [], breakers: [], raised: {}, decisions: Array.from({ length: 20 }, () => ({ time: new Date(Date.now() - 86_400_000).toISOString(), kind: "rule-split", ok: true, by: "you" })) }));
  const r = R.addRule({ place: "camp", text: "Cite sources: quote them, link them, date them" });
  const p = k.proposeRule({ change: "split", rules: [r.id], text: "Cite sources the research-citing way", skill: { name: "research-citing", instructions: "1. Quote.\n2. Link.\n3. Date it." }, by: "engine" });
  assert.equal(k.gateProposal(p.id, { kind: "rule-split", from: "engine" }), 2);
  assert.ok(!existsSync("skills/shared/research-citing"));
  assert.equal(shownAndWaited({ installSkill: forge.installSkill }), 1);
  assert.deepEqual(R.rulesFor("camp").map((x) => [x.text, x.skill]), [["Cite sources the research-citing way", "shared/research-citing"]]);
  assert.ok(existsSync("skills/shared/research-citing/SKILL.md"));
  assert.deepEqual(forge.pendingSkills(), []);
});

test("2c, level 1 and 3 for rules: a lossless tighten applies on its own and undoes to the old words; a lossy one or a weak add asks", () => {
  reset();
  const long = R.addRule({ place: "camp", text: "Always make sure that every single commit you make is signed, using git commit -S" });
  const before = long.text, after = "Sign every commit: git commit -S";
  const t = k.proposeRule({ change: "reword", rules: [long.id], text: after, by: "engine" });
  assert.equal(k.gateProposal(t.id, { kind: "rule-tighten", lossless: lossless([before], after).ok, from: "engine" }), 1);
  assert.equal(R.loadRules().rules[0].text, after);
  const ch = changes().at(-1)!;
  assert.deepEqual([ch.rules?.before[0].text, ch.rules?.after[0].text], [before, after]);
  k.undoChange(ch.id);
  assert.deepEqual(R.loadRules().rules.map((r) => [r.id, r.text]), [[long.id, before]], "the same rule, its old words");

  const lossy = k.proposeRule({ change: "reword", rules: [long.id], text: "Sign every commit", by: "engine" });
  assert.equal(k.gateProposal(lossy.id, { kind: "rule-tighten", lossless: lossless([before], "Sign every commit").ok, from: "engine" }), 3);
  assert.equal(k.proposals().find((p) => p.id === lossy.id)?.levelWhy, "the lossless check didn't pass");
  const weak = k.proposeRule({ change: "add", place: "camp", text: "Prefer small pull requests", evidence: [{ kind: "note", time: new Date().toISOString() }], by: "engine" });
  assert.equal(k.gateProposal(weak.id, { kind: "rule-add", lossless: true, evidence: { pieces: 1, days: 1, strong: false }, underCap: true }), 3);
  assert.equal(R.loadRules().rules[0].text, before, "neither applied");
});

test("2c: the setting, and at most 20 automatic changes a day", async () => {
  reset();
  writeMemory("scout", "- 2026-03-01 Quote the source for figures");
  seedDecisions("review", 20, 20);
  setMemoryCare({ auto: "off" });
  const [off] = await k.proposeKeeps([{ where: "agent:scout", text: "Name the page each figure came from" }], undefined, { from: "review", near: scored({}) });
  assert.equal(off.level, 3);
  setMemoryCare({ auto: "notes" });
  assert.equal(k.decide({ kind: "rule-tighten", lossless: true }).level, 3);
  assert.equal(k.decide({ kind: "note-merge", lossless: true }).level, 1);
  setMemoryCare({ auto: "notes+rules" });

  const f = loadAuto();
  const recent = (i: number) => ({ id: `c${i}`, time: new Date(Date.now() - 3_600_000).toISOString(), kind: "note-keep", level: 1, how: "auto", where: "agent:scout", name: "Scout's memory", says: "x", notes: [] });
  writeFileSync(AUTO, JSON.stringify({ ...f, changes: Array.from({ length: 20 }, (_, i) => recent(i)) }));
  const [over] = await k.proposeKeeps([{ where: "agent:scout", text: "Round figures to two places" }], undefined, { from: "review", near: scored({}) });
  assert.equal(over.level, 3);
  assert.match((over as any).levelWhy, /20 automatic changes/);
  assert.ok(!fullMemory("scout").includes("Round figures"));
  assert.ok(existsSync(AUTO));
});

test("bulk: a keep or a rule change approved at one click is on the record as bulk, and its source earns nothing from it", async () => {
  reset();
  // 19 of 20 kept from the review, looked at one by one, and one "Keep all": still short of earned.
  seedDecisions("review", 19, 19);
  const near = scored({});
  const [one] = await k.proposeKeeps([{ where: "agent:scribe", text: "Number the steps of every how-to" }], undefined, { from: "review", near, ask: notAsked });
  k.settleProposal(one.id, "approve", undefined, { bulk: true });
  assert.deepEqual(loadAuto().decisions.at(-1), { ...loadAuto().decisions.at(-1), kind: "note-keep", from: "review", ok: true, by: "you", bulk: true });
  const [next] = await k.proposeKeeps([{ where: "agent:scribe", text: "Put the date at the top of each report" }], undefined, { from: "review", near, ask: notAsked });
  assert.equal(next.level, 3, "twenty on the record, but only nineteen looked at");
  // One by one, it's earned.
  k.settleProposal(next.id, "approve");
  assert.equal(loadAuto().decisions.at(-1)!.bulk, undefined);
  assert.deepEqual(await k.proposeKeeps([{ where: "agent:scribe", text: "Link the ticket in every summary" }], undefined, { from: "review", near, ask: notAsked }).then((a) => a.map((p) => p.level)), [1]);

  // Several rule changes at once (settleProposals): each is bulk.
  reset();
  const a = k.proposeRule({ change: "add", place: "camp", text: "Sign every commit", by: "engine" });
  const b = k.proposeRule({ change: "add", place: "camp", text: "Never push to main", by: "engine" });
  k.settleProposals([a.id, b.id], "approve", { bulk: true });
  assert.deepEqual(loadAuto().decisions.map((d) => [d.kind, d.ok, d.bulk]), [["rule-add", true, true], ["rule-add", true, true]]);
  // Turned down at once, each is a "no" on the record, as bulk: it isn't a look at each, so trust passes it over.
  const c2 = k.proposeRule({ change: "add", place: "camp", text: "Tag every release", by: "engine" });
  k.settleProposals([c2.id], "dismiss", { bulk: true });
  assert.deepEqual([loadAuto().decisions.at(-1)!.ok, loadAuto().decisions.at(-1)!.by, loadAuto().decisions.at(-1)!.bulk], [false, "you", true]);

  // "Dismiss all" on a source's suggestions: 19 kept one by one, then five cleared at a click. They're on
  // the record and remembered as turned down, but not against the review: one more kept on its own card
  // is 20 of 20 looked at, where counted they'd have left it at 15 of its last 20.
  reset();
  seedDecisions("review", 19, 19);
  const lines = ["Name the owner of each action", "Quote the error in full", "Say which branch a fix is on", "Give sizes in bytes", "Keep one idea to a paragraph"];
  const swept = [...await k.proposeKeeps(lines.slice(0, 3).map((text) => ({ where: "agent:scribe", text })), undefined, { from: "review", near, ask: notAsked }),
    ...await k.proposeKeeps(lines.slice(3).map((text) => ({ where: "agent:scribe", text })), undefined, { from: "review", near, ask: notAsked })];
  assert.deepEqual(swept.map((p) => p.level), [3, 3, 3, 3, 3]);
  for (const p of swept) k.settleProposal(p.id, "dismiss", undefined, { bulk: true });
  assert.deepEqual(loadAuto().decisions.slice(-5).map((d) => [d.kind, d.ok, d.by, d.bulk]), lines.map(() => ["note-keep", false, "you", true]));
  assert.ok(k.dismissed().some((d) => d.text === "Quote the error in full"), "still remembered as turned down");
  const [own] = await k.proposeKeeps([{ where: "agent:scribe", text: "Spell out an acronym once" }], undefined, { from: "review", near, ask: notAsked });
  k.settleProposal(own.id, "approve");
  assert.deepEqual(await k.proposeKeeps([{ where: "agent:scribe", text: "Put units on every number" }], undefined, { from: "review", near, ask: notAsked }).then((a) => a.map((p) => p.level)), [1], "the sweep didn't count against the review");
});
