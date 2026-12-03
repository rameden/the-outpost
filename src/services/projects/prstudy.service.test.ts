// PR study: review comments on merged pull requests, read for rules that keep coming back and put
// forward as project notes with their reviewers and pull requests. GitHub and the model are stood
// in for by functions, so nothing leaves the machine.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, realpathSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { enterSandbox } from "../../../tests/helpers/sandbox.ts";

enterSandbox("prstudy");

// Two folders to link: one whose origin is on GitHub, one with no remote at all.
const base = realpathSync.native(mkdtempSync(join(tmpdir(), "mae-prstudy-")));
const repoDir = join(base, "widgets"), plainDir = join(base, "notes");
for (const d of [repoDir, plainDir]) { mkdirSync(d); execFileSync("git", ["-C", d, "init", "-q", "-b", "main"]); }
execFileSync("git", ["-C", repoDir, "remote", "add", "origin", "git@github.com:acme/widgets.git"]);

const { addLink } = await import("./links.service.ts");
const c = await import("./conversations.service.ts");
const { setProjectNotes, projectNotes } = await import("./projects.service.ts");
const k = await import("../memory/keeping.service.ts");
const s = await import("./prstudy.service.ts");
const { loadJobs } = await import("../jobs/jobs.service.ts");
const { rl } = await import("../../tools/tools.tool.ts");
after(() => rl.close());

const widgets = c.addProject({ name: "Widgets", links: [addLink(repoDir).name] });
const plain = c.addProject({ name: "Plain", links: [addLink(plainDir).name] });

const user = (login: string) => ({ login, __typename: "User" });
const bot = (login: string) => ({ login, __typename: "Bot" });
const say = (who: any, body: string) => ({ body, author: who });
// A merged pull request as GitHub's search hands it back.
const pr = (number: number, mergedAt: string, o: { reviews?: any[]; threads?: { path: string; comments: any[] }[]; comments?: any[] } = {}) => ({
  number, title: `Change ${number}`, mergedAt, author: user("dana"),
  reviews: { nodes: o.reviews ?? [] },
  reviewThreads: { nodes: (o.threads ?? []).map((t) => ({ path: t.path, comments: { nodes: t.comments } })) },
  comments: { nodes: o.comments ?? [] },
});
const answer = (nodes: any[]) => ({ data: { search: { nodes } } });

const FIRST = [
  pr(12, "2026-11-20T10:00:00Z", {
    threads: [{ path: "src/a.ts", comments: [say(user("ines"), "Tests go beside the module as a.test.ts, not in tests/unit."), say(user("dana"), "Moved it, thanks for the review!")] }],
    reviews: [say(bot("copilot-pull-request-reviewer"), "Copilot reviewed 4 files and generated 2 comments about structure."), say(user("ines"), "LGTM")],
  }),
  pr(15, "2026-11-25T10:00:00Z", {
    threads: [{ path: "src/b.ts", comments: [say(user("omar"), "Please put the test beside the module as b.test.ts like the rest."), say(user("omar"), "nit: trailing whitespace here and there")] }],
    comments: [say(user("dependabot[bot]"), "Bumps lodash from 4.17.20 to 4.17.21 in the usual way."), say(user("omar"), "We never add index files in this repo: import a module by its own path.")],
  }),
];

test("a project without a GitHub remote is told so plainly, and General isn't a project to study", async () => {
  await assert.rejects(s.projectRepo(plain.id), /Plain has no GitHub remote/);
  await assert.rejects(s.projectRepo("general"), /works on a project/);
  assert.deepEqual((await s.projectRepo(widgets.id)).repo, "acme/widgets");
});

test("bots, the author's own replies, nitpicks and thanks are left out before any model sees them", () => {
  const pulls = s.readMerged(FIRST);
  assert.deepEqual(pulls.flatMap((p) => p.comments.map((x) => [x.id, x.pr, x.author, x.path ?? ""])), [
    ["c1", 12, "ines", "src/a.ts"],
    ["c2", 15, "omar", "src/b.ts"],
    ["c3", 15, "omar", ""],
  ]);
  for (const nit of ["nit: rename this", "LGTM", "Thanks!", "👍", "Looks good to me, ship it", "typo"]) assert.equal(s.isNitpick(nit), true, nit);
  assert.equal(s.isNitpick("Tests go beside the module, not in a separate folder."), false);
  assert.equal(s.isBot({ login: "renovate", __typename: "User" }), true);
});

test("a rule needs comments on two pull requests, or one comment that states a rule; its sources come from those comments", () => {
  const pulls = s.readMerged(FIRST);
  const raw = JSON.stringify([
    { rule: "Put tests beside the module as <module>.test.ts", comments: ["c1", "c2"] },
    { rule: "No index files: import a module by its own path", comments: ["c3"], general: true },
    { rule: "Something only one pull request said once", comments: ["c2"] },
    { rule: "A rule backed by a comment nobody wrote", comments: ["c99", "c42"] },
    { rule: "Claims to be general but the comment isn't", comments: ["c1"], general: true },
  ]);
  const rules = s.parseRules(`Here you go:\n${raw}`, pulls);
  assert.deepEqual(rules.map((r) => r.text), ["Put tests beside the module as <module>.test.ts", "No index files: import a module by its own path"]);
  assert.deepEqual(s.sourceOf("acme/widgets", rules[0]), { kind: "pr-review", repo: "acme/widgets", reviewers: ["ines", "omar"], prs: [12, 15] });
  assert.match(s.sourceSays(s.sourceOf("acme/widgets", rules[0])), /by @ines, @omar on acme\/widgets #12, #15/);
});

test("a study proposes rules for the project's notes with their sources, skips what the notes say, and a rerun on an unchanged repo proposes nothing", async () => {
  setProjectNotes(widgets.id, "- 2026-11-01 No index files: import a module by its own path.\n");
  const searches: string[] = [];
  let asked = 0;
  const fetch = async (_q: string, search: string) => { searches.push(search); return answer(FIRST); };
  const ask = async (_sys: string, prompt: string) => {
    asked++;
    assert.match(prompt, /Already in the project's notes[\s\S]*No index files/);
    assert.match(prompt, /\[c1\] ines on src\/a\.ts: Tests go beside/);
    assert.doesNotMatch(prompt, /Copilot|dependabot|trailing whitespace|LGTM/);
    return JSON.stringify([
      { rule: "Put tests beside the module as <module>.test.ts", comments: ["c1", "c2"] },
      { rule: "No index files; import each module by its own path", comments: ["c3"], general: true },
    ]);
  };
  const r = await s.studyPullRequests(widgets.id, { fetch, ask });
  assert.equal(r.read, 2);
  assert.equal(r.comments, 3);
  assert.equal(searches[0], "repo:acme/widgets is:pr is:merged sort:updated-desc");
  assert.equal(r.proposed.length, 1, "the index-files rule is already in the notes");
  const p = r.proposed[0];
  assert.ok(p.kind === "keep");
  assert.equal(p.where, `project:${widgets.id}`);
  assert.equal(p.text, "Put tests beside the module as <module>.test.ts");
  assert.deepEqual(p.source, { kind: "pr-review", repo: "acme/widgets", reviewers: ["ines", "omar"], prs: [12, 15] });
  assert.match(p.why!, /@ines, @omar/);
  assert.match(r.says, /1 rule put forward/);
  assert.equal(s.studyMark(widgets.id)?.since, "2026-11-25T10:00:00Z");

  // Again, with nothing merged since: GitHub is asked only for what's newer, and no model is.
  const again = await s.studyPullRequests(widgets.id, { fetch: async (_q, search) => { searches.push(search); return answer(FIRST); }, ask });
  assert.equal(searches[1], "repo:acme/widgets is:pr is:merged merged:>2026-11-25T10:00:00Z sort:updated-desc");
  assert.equal(again.read, 0);
  assert.equal(again.proposed.length, 0);
  assert.equal(asked, 1);
  assert.match(again.says, /Nothing merged in acme\/widgets since the last study/);

  // Approved, the line is kept in the project's notes, and its origin says where it came from.
  k.settleProposal(p.id, "approve");
  assert.match(projectNotes(widgets.id), /Put tests beside the module/);
  const line = k.describe(`project:${widgets.id}`).lines.find((l) => /Put tests beside/.test(l.text))!;
  assert.equal(line.origin?.how, "suggestion");
  assert.deepEqual(line.origin?.source?.prs, [12, 15]);
});

test("a rule an earlier study offered (and you dismissed) isn't offered again when new pull requests say it again", async () => {
  const project = c.addProject({ name: "Widgets again", links: [addLink(repoDir).name] });
  const rule = { rule: "Keep each React component in its own PascalCase file", comments: ["c1", "c2"] };
  const ask = async () => JSON.stringify([rule]);
  const two = (a: number, b: number, day: string) => [
    pr(a, `2026-11-${day}T09:00:00Z`, { comments: [say(user("ines"), "Each component should live in its own PascalCase file please.")] }),
    pr(b, `2026-11-${day}T10:00:00Z`, { comments: [say(user("omar"), "One component per file, named in PascalCase, like the others.")] }),
  ];
  const first = await s.studyPullRequests(project.id, { fetch: async () => answer(two(20, 21, "10")), ask });
  assert.equal(first.proposed.length, 1);
  k.settleProposal(first.proposed[0].id, "dismiss");
  const later = await s.studyPullRequests(project.id, { fetch: async () => answer(two(30, 31, "28")), ask });
  assert.equal(later.read, 2);
  assert.equal(later.proposed.length, 0);
});

test("only bots and nitpicks: nothing to ask a model about", async () => {
  const project = c.addProject({ name: "Quiet", links: [addLink(repoDir).name] });
  const r = await s.studyPullRequests(project.id, {
    fetch: async () => answer([pr(5, "2026-11-02T10:00:00Z", { comments: [say(bot("github-actions"), "Deployed a preview of this branch to staging."), say(user("ines"), "nit: spacing")] })]),
    ask: async () => { throw new Error("no model should be asked"); },
  });
  assert.equal(r.proposed.length, 0);
  assert.match(r.says, /no review comments worth learning from/);
});

test("weekly: a job for the Scout, saved as yours, and off takes it away", async () => {
  assert.match(await s.weeklyStudy(widgets.id, true), /every Monday/);
  const job = loadJobs().find((j) => j.name === s.studyJobName(widgets.id))!;
  assert.equal(job.schedule, s.STUDY_SCHEDULE);
  assert.equal(job.project, widgets.id);
  assert.match(job.task, /study_pull_requests/);
  assert.match(await s.weeklyStudy(widgets.id, false), /is off/);
  assert.equal(loadJobs().some((j) => j.name === s.studyJobName(widgets.id)), false);
  await assert.rejects(s.weeklyStudy(plain.id, true), /no GitHub remote/);
});

test("the Scout has the tool, and a helper doesn't", async () => {
  const { ROSTER } = await import("../../config/roster.ts");
  const { leafOf } = await import("../run/quartermaster.service.ts");
  const names = (tools: any[]) => tools.map((t) => t.def.name);
  assert.ok(names(ROSTER.scout.tools).includes("study_pull_requests"));
  assert.ok(!names(leafOf(ROSTER.scout).tools).includes("study_pull_requests"));
  assert.match(String(await s.studyPullRequestsTool.run!({})), /PR study didn't run: PR study works on a project/);
});
