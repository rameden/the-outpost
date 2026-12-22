// Which skills fit a task: trigger phrases from front matter, matching them near each other in the
// brief, the description fallback for skills without triggers, what goes in the prompt, and the
// counts the Skills page shows. Repeats (learning.service.ts) are here too: the same reading of briefs.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { enterSandbox } from "../../../tests/helpers/sandbox.ts";

enterSandbox("skillindex");
const si = await import("./skillindex.service.ts");
const cu = await import("../skills/curator.service.ts");
const forge = await import("../skills/forge.service.ts");
const { repeatsOf } = await import("../memory/learning.service.ts");
const { rl } = await import("../../tools/tools.tool.ts");
after(() => rl.close());

function skill(key: string, front: string, body = "1. Do the thing.") {
  mkdirSync(join("skills", key), { recursive: true });
  writeFileSync(join("skills", key, "SKILL.md"), `---\nname: ${key.split("/")[1]}\n${front}\n---\n\n${body}\n`);
}
skill("shared/commit-message", "description: Use whenever you commit.\ntriggers: commit, amend", "Summary line, then why.");
skill("shared/pr-description", "description: Use whenever a PR's text is written.\ntriggers:\n  - pull request description\n  - title and description");
skill("artificer/pr-review-triage", "description: Use for review comments.\ntriggers: [review comment, resolve thread]");
skill("artificer/flaky-test-hunt", "description: Use when a test fails now and then on CI: rerun it in a loop, find the shared state, fix the order dependence.");

const keys = (dirs: string[], task: string) => si.matchSkills(si.skillsInDirs(dirs), task).map((m) => `${m.key}${m.strong ? "*" : ""}`);
const ART = ["skills/shared", "skills/artificer"];

test("triggers are read inline, as a list, or in brackets", () => {
  assert.deepEqual(si.triggersOf("---\nname: a\ntriggers: commit, amend\n---\n"), ["commit", "amend"]);
  assert.deepEqual(si.triggersOf("---\nname: a\ntriggers:\n  - pull request description\n  - title and description\ndescription: x\n---\n"), ["pull request description", "title and description"]);
  assert.deepEqual(si.triggersOf("---\ntriggers: [review comment, \"resolve thread\"]\n---\n"), ["review comment", "resolve thread"]);
  assert.deepEqual(si.triggersOf("---\nname: a\n---\ntriggers: not front matter\n"), []);
});

test("a trigger matches by its roots, with PR spelled out, and only when its words are near each other", () => {
  assert.deepEqual(keys(ART, "Goal: make one signed commit and push it."), ["shared/commit-message*"]);
  assert.deepEqual(keys(ART, "Recommit it signed; it was committed unsigned."), ["shared/commit-message*"], "committed → commit");
  assert.deepEqual(keys(ART, "Write the PR description for #331."), ["shared/pr-description*"], "PR → pull request");
  assert.deepEqual(keys(ART, "Open the pull request page and read its description field, then summarise the long thread of discussion."), [],
    "pull request … description far apart: no match");
  assert.deepEqual(keys(ART, "Pull the new review comments on PR #360 and fix them, then commit.").sort(), ["artificer/pr-review-triage*", "shared/commit-message*"]);
});

const made = (name: string, ...triggers: string[]) => ({ name, desc: "", path: `skills/x/${name}/SKILL.md`, dir: `skills/x/${name}`, triggers });

test("a pasted log that says the same words over and over costs no more than its length", () => {
  const skills = [made("one", "server error"), made("two", "error rollback"), made("three", "rollback server error"), made("four", "error timeout server")];
  const log = (lines: number) => "server error server error timeout after\n".repeat(lines) + "then a rollback of server error\n" + "error ".repeat(lines);
  const cost = (lines: number) => { const from = si.looked.places; const got = si.matchSkills(skills, log(lines), 4).map((s) => s.name).sort(); return { got, places: si.looked.places - from }; };
  const small = cost(500), big = cost(50_000);
  assert.deepEqual(small.got, ["four", "one", "three", "two"]);
  assert.deepEqual(big.got, small.got); // (the rollback is found, however far down and however common the rest)
  // A hundred times the log: a few more halvings each, not a hundred (or ten thousand) times the looking.
  assert.ok(big.places < small.places * 3, `${small.places} then ${big.places}`);
  // Words that are all over the log and never near each other: given up on.
  const apart = ("alpha " + "filler ".repeat(20) + "omega " + "filler ".repeat(20)).repeat(20_000);
  const from = si.looked.places;
  assert.deepEqual(si.matchSkills([made("no", "alpha omega")], apart), []);
  assert.ok(si.looked.places - from < 100_000, `${si.looked.places - from}`);
});

test("a phrase is found before or after a long paste that has each of its words, scattered", () => {
  const skills = [made("bump", "release notes")];
  const far = "filler ".repeat(20);
  for (const n of [299, 300, 301, 310, 600, 601, 5000]) {
    const paste = `${far}release ${far}notes `.repeat(n) + far;
    assert.deepEqual(si.matchSkills(skills, paste), [], `${n} scattered`);
    assert.equal(si.matchSkills(skills, `${paste}\n\nNow write the release notes.`).length, 1, `after ${n}`);
    assert.equal(si.matchSkills(skills, `Write the release notes.\n\n${paste}`).length, 1, `before ${n}`);
  }
});

test("near each other means the same however it's looked for", () => {
  const words = ["alpha", "bravo", "delta", "omega", "filler", "other", "thing"];
  let seed = 7;
  const pick = (n: number) => (seed = (seed * 1103515245 + 12345) % 2147483648) % n;
  for (let round = 0; round < 400; round++) {
    const task = Array.from({ length: 5 + pick(60) }, () => words[pick(8)] ?? "of");
    const phrase = [...new Set(Array.from({ length: 1 + pick(4) }, () => words[pick(4)]))];
    const plain = task.some((w, i) => w === phrase[0] && phrase.every((p) => task.some((x, j) => x === p && Math.abs(j - i) <= phrase.length + 1)));
    assert.equal(si.matchSkills([made("s", phrase.join(" "))], task.join(" ")).length === 1, plain, `${phrase} in ${task}`);
  }
});

test("a skill without triggers is suggested on its name and description, never given whole", () => {
  assert.deepEqual(keys(ART, "The checkout test fails now and then on CI. Find the shared state and fix the order dependence."), ["artificer/flaky-test-hunt"]);
  assert.deepEqual(keys(ART, "Swap the sparkle icon in the header for the attached one."), []);
});

test("the fits block: strong matches in full, the rest named, always-on ones left out, the lead only told", () => {
  const f = si.fitsBlock(ART, "Commit the fix and push. The test fails now and then on CI: find the shared state, fix the order dependence.");
  assert.deepEqual(f.inlined, ["shared/commit-message"]);
  assert.deepEqual(f.suggested, ["artificer/flaky-test-hunt"]);
  assert.match(f.text, /## Skills for this task[\s\S]*Summary line, then why\.[\s\S]*read skills\/artificer\/flaky-test-hunt\/SKILL\.md/);
  assert.equal(si.fitsBlock(ART, "Commit it.", ["skills/shared/commit-message"]).text, "", "always on: already in the prompt");
  const lead = si.fitsBlock(si.allSkillDirs(), "Commit it and resolve thread 4.", [], true);
  assert.deepEqual(lead.inlined, []);
  assert.deepEqual(lead.suggested.sort(), ["artificer/pr-review-triage", "shared/commit-message"]);
  assert.doesNotMatch(lead.text, /Summary line/, "named for the briefs, not inlined");
  assert.equal(si.fitsBlock(ART, "Swap the icon.").text, "");
});

test("a skill the task names by its SKILL.md goes first and in full, whoever owns it, and is marked asked", () => {
  const task = "Use the flaky-test-hunt skill: open skills/artificer/flaky-test-hunt/SKILL.md and follow it.\n\nThe login test.";
  const f = si.fitsBlock(["skills/shared"], task); // not the Artificer: you asked for it anyway
  assert.deepEqual(f.asked, ["artificer/flaky-test-hunt"]);
  assert.deepEqual(f.inlined, ["artificer/flaky-test-hunt"], "no triggers, but named: in whole");
  assert.match(f.text, /### flaky-test-hunt[\s\S]*asked to use this skill by name[\s\S]*1\. Do the thing\./);
  const lead = si.fitsBlock(si.allSkillDirs(), task, [], true);
  assert.deepEqual(lead.asked, ["artificer/flaky-test-hunt"]);
  assert.match(lead.text, /flaky-test-hunt: [^\n]*asked for by name/);
  assert.deepEqual(si.fitsBlock(ART, "Swap the icon.").asked, []);
});

test("a run's suggestions are counted, and the ones it opened as followed", () => {
  cu.noteSkillRun({ suggested: ["artificer/flaky-test-hunt"], read: [] });
  cu.noteSkillRun({ suggested: ["artificer/flaky-test-hunt"], read: ["artificer/flaky-test-hunt"] });
  cu.noteSkillRun({ suggested: [], read: ["shared/commit-message"] });
  const u = JSON.parse(readFileSync(cu.USAGE_PATH, "utf8")).skills;
  assert.equal(u["artificer/flaky-test-hunt"].suggested, 2);
  assert.equal(u["artificer/flaky-test-hunt"].followed, 1);
  assert.equal(u["shared/commit-message"], undefined, "only suggestions are counted here");
  const s = cu.standings()("artificer", "flaky-test-hunt");
  assert.equal(s.suggested, 2);
  assert.equal(s.followed, 1);
});

test("a proposed skill keeps its triggers as one tidy front-matter line", () => {
  assert.equal(forge.triggersLine(["Review Comment", "merge: conflict", "review comment", ""]), "triggers: review comment, merge conflict\n");
  assert.equal(forge.triggersLine("a, b"), "triggers: a, b\n");
  assert.equal(forge.triggersLine(undefined), "");
});

test("repeats: two or more earlier briefs of the same kind, with the words every brief shares left out", () => {
  const now = Date.parse("2026-12-01T12:00:00Z");
  const at = (d: number) => new Date(now - d * 86_400_000).toISOString();
  const q = (d: number, task: string, character = "Artificer") => ({ time: at(d), character, task });
  const log = [
    q(1, "Repo: links/app, branch feat-a. Bump the storybook snapshots after the theme change and push."),
    q(2, "Repo: links/app, branch feat-b. Bump the storybook snapshots for the new button and push."),
    q(3, "Repo: links/app, branch feat-c. Fix the hero overlap on small screens."),
    q(4, "Repo: links/app, branch feat-d. Add a test for the share modal."),
    q(5, "Repo: links/app, branch feat-e. Rename the avatar prop."),
    q(30, "Repo: links/app, branch old. Bump the storybook snapshots."),
    q(1, "Bump the storybook snapshots.", "Scribe"),
  ];
  const task = "Repo: links/app, branch feat-f. Bump the storybook snapshots after the icon swap and push.";
  const r = repeatsOf("Artificer", task, log, now);
  assert.equal(r.length, 2, "the two recent snapshot bumps; not the old one, nor the Scribe's");
  assert.ok(r.every((t) => /storybook/.test(t)));
  assert.deepEqual(repeatsOf("Artificer", "Translate the onboarding copy into French.", log, now), []);
  assert.deepEqual(repeatsOf("Artificer", task, log.slice(0, 1), now), [], "one earlier brief isn't a pattern");
});
