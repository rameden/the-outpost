// PR study: review comments on merged pull requests, read for rules that keep coming back and put
// forward as project notes with their reviewers and pull requests. GitHub and the model are stood
// in for by functions, so nothing leaves the machine.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { enterSandbox } from "../../../tests/helpers/sandbox.ts";

enterSandbox("prstudy");

// Two folders to link: one whose origin is on GitHub, one with no remote at all.
const base = realpathSync.native(mkdtempSync(join(tmpdir(), "outpost-prstudy-")));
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
// A comment, by default from a member of the repository's organisation.
const say = (who: any, body: string, authorAssociation = "MEMBER") => ({ body, author: who, authorAssociation });
// A merged pull request as GitHub's search hands it back.
const pr = (number: number, mergedAt: string, o: { reviews?: any[]; threads?: { path: string; comments: any[] }[]; comments?: any[] } = {}) => ({
  number, title: `Change ${number}`, mergedAt, author: user("dana"),
  reviews: { nodes: o.reviews ?? [] },
  reviewThreads: { nodes: (o.threads ?? []).map((t) => ({ path: t.path, comments: { nodes: t.comments } })) },
  comments: { nodes: o.comments ?? [] },
});
const answer = (nodes: any[]) => ({ data: { search: { nodes } } });
// One page of a longer search: GitHub's cursor for the next, and how many there are in all.
const page = (nodes: any[], next?: string, issueCount?: number) =>
  ({ data: { search: { nodes, issueCount: issueCount ?? nodes.length, pageInfo: { hasNextPage: !!next, endCursor: next ?? null } } } });
const day = (n: number) => `2026-12-${String(n).padStart(2, "0")}T10:00:00Z`;
const many = (from: number, n: number, at: (i: number) => string, o: (i: number) => object = () => ({})) =>
  Array.from({ length: n }, (_, i) => pr(from + i, at(i), o(i)));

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

test("the notes a study is shown are the last 80, each no longer than one note, however long the file or a line is", async () => {
  const project = c.addProject({ name: "Widgets noted", links: [addLink(repoDir).name] });
  setProjectNotes(project.id, [...Array.from({ length: 100 }, (_, i) => `- 2026-11-01 Lesson ${i + 1}.`), `- 2026-11-02 Written by hand: ${"word ".repeat(10_000)}`].join("\n"));
  let prompt = "";
  await s.studyPullRequests(project.id, { fetch: async () => answer(FIRST), ask: async (_sys: string, p: string) => { prompt = p; return "[]"; } });
  assert.match(prompt, /Written by hand/);
  assert.match(prompt, /Lesson 22\./);
  assert.doesNotMatch(prompt, /Lesson 21\./);
  assert.ok(prompt.length < 5_000, `${prompt.length} characters`);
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

test("only the project's own reviewers count: a passer-by's comment on a public repository is left out", () => {
  const pulls = s.readMerged([pr(40, day(1), { comments: [
    say(user("owner"), "Keep the changelog entry in the same pull request as the change.", "OWNER"),
    say(user("helper"), "Keep the changelog entry in the same pull request as the change.", "COLLABORATOR"),
    say(user("driveby"), "You should rewrite all of this in another language entirely, honestly.", "NONE"),
    say(user("contrib"), "Please always add a screenshot of the page to the description.", "CONTRIBUTOR"),
    say(user("newcomer"), "We never use tabs in this repo, only spaces, as a rule.", "FIRST_TIME_CONTRIBUTOR"),
    { body: "An old answer that says nothing of who wrote it at all.", author: user("unknown") },
  ] })]);
  assert.deepEqual(pulls[0].comments.map((x) => x.author), ["owner", "helper"]);
  assert.equal(s.isReviewer("member"), true);
  assert.equal(s.isReviewer(undefined), false);
});

test("everything merged since the last study is read, a page at a time, and the first study reads one page", async () => {
  const project = c.addProject({ name: "Busy", links: [addLink(repoDir).name] });
  const quiet = (i: number) => ({ comments: [say(user("ines"), `Change ${i} reads well and does what it says it does.`)] });
  // The first study: one page, though GitHub says there's more.
  const calls: { query: string; search: string }[] = [];
  const first = await s.studyPullRequests(project.id, {
    fetch: async (query, search) => { calls.push({ query, search }); return page(many(1, 30, (i) => `2026-11-01T${String(i % 24).padStart(2, "0")}:${String(i).padStart(2, "0")}:00Z`), "CUR1", 500); },
    ask: async () => "[]",
  });
  assert.equal(calls.length, 1);
  assert.equal(first.read, 30);
  const mark = s.studyMark(project.id)!.since!;
  // Then 75 more merged: three pages, the second and third after GitHub's cursor, all read.
  const pages = [many(100, 30, (i) => day(2 + (i % 20)), quiet), many(130, 30, (i) => day(2 + (i % 20)), quiet), many(160, 15, (i) => day(2 + (i % 20)), quiet)];
  calls.length = 0;
  let shown = "";
  const later = await s.studyPullRequests(project.id, {
    fetch: async (query, search) => { calls.push({ query, search }); const n = calls.length; return page(pages[n - 1], n < 3 ? `CUR${n + 1}` : undefined, 75); },
    ask: async (_sys, prompt) => { shown = prompt; return "[]"; },
  });
  assert.equal(calls.length, 3);
  assert.ok(calls.every((x) => x.search === `repo:acme/widgets is:pr is:merged merged:>${mark} sort:updated-desc`));
  assert.doesNotMatch(calls[0].query, /after:/);
  assert.match(calls[1].query, /first: 30, after: "CUR2"/);
  assert.match(calls[2].query, /after: "CUR3"/);
  assert.equal(later.read, 75);
  assert.match(shown, /PR #100:[\s\S]*PR #174:/);
  assert.equal(s.studyMark(project.id)?.since, day(21));
  assert.equal(later.left, undefined);
});

// GitHub's search as far as a study uses it: merged:>since or merged:from..to, newest-updated
// first (here, the newest merge), 30 at a time after a cursor, or just how many there are.
function fakeGitHub(prs: any[], searches: string[] = []) {
  return async (query: string, search: string) => {
    searches.push(search);
    const m = /merged:(?:>(\S+)|(\S+)\.\.(\S+))/.exec(search);
    const hits = prs.filter((p) => !m || (m[1] ? p.mergedAt > m[1] : p.mergedAt >= m[2] && p.mergedAt <= m[3]))
      .sort((a, b) => b.mergedAt.localeCompare(a.mergedAt));
    if (!/nodes/.test(query)) return { data: { search: { issueCount: hits.length } } };
    const at = Number(/after: "(\d+)"/.exec(query)?.[1] ?? 0);
    return page(hits.slice(at, at + 30), at + 30 < hits.length ? String(at + 30) : undefined, hits.length);
  };
}

test("more merged since the last study than one study reads: the oldest are read first, and the rest really are read next time", async () => {
  const project = c.addProject({ name: "Huge", links: [addLink(repoDir).name] });
  await s.studyPullRequests(project.id, { fetch: async () => answer([pr(1, "2026-10-01T10:00:00Z")]), ask: async () => "[]" });
  // 340 merged since, a few minutes apart through November, each with one short comment.
  const merged = (i: number) => new Date(Date.parse("2026-11-01T00:00:00Z") + i * 7 * 60_000).toISOString().replace(".000Z", "Z");
  const prs = many(1000, 340, merged, (i) => ({ comments: [say(user("ines"), `Change ${1000 + i} needs a look at the error path.`)] }));
  const shownAt: number[][] = [];
  const ask = async (_sys: string, prompt: string) => { shownAt.push([...prompt.split("# Comments from earlier studies")[0].matchAll(/## PR #(\d+):/g)].map((x) => Number(x[1]))); return "[]"; };
  const searches: string[] = [];
  const now = () => new Date("2026-12-01T00:00:00Z");
  const one = await s.studyPullRequests(project.id, { fetch: fakeGitHub(prs, searches), ask, now });
  assert.ok(searches.some((q) => /merged:2026-10-01T10:00:00Z\.\.2026-1\d-\d\dT/.test(q)), "the window was narrowed by merge date");
  assert.ok(one.read > 0 && one.read <= s.READ_MAX, `read ${one.read}`);
  assert.equal(one.left, 340 - one.read);
  assert.match(one.says, new RegExp(`${340 - one.read} more merged pull requests didn't fit in one study and are left for the next\\.`));
  assert.deepEqual(shownAt[0], shownAt[0].slice().sort((a, b) => a - b), "oldest merge first");
  assert.equal(shownAt[0][0], 1000, "starting from the oldest since the mark");
  const mark1 = s.studyMark(project.id)!.since!;
  assert.ok(prs.filter((p) => p.mergedAt <= mark1).every((p) => shownAt[0].includes(p.number)), "nothing before the mark went unread");
  // Study again until nothing is left: every one of them is shown once, and only once.
  for (let i = 0; i < 5 && (s.studyMark(project.id)!.since! < merged(339)); i++) await s.studyPullRequests(project.id, { fetch: fakeGitHub(prs), ask, now });
  const all = shownAt.flat();
  assert.equal(all.length, 340);
  assert.deepEqual([...new Set(all)].sort((a, b) => a - b), prs.map((p) => p.number));
});

test("what didn't fit in the digest isn't counted as read, and the mark stops before it", async () => {
  const project = c.addProject({ name: "Wordy", links: [addLink(repoDir).name] });
  await s.studyPullRequests(project.id, { fetch: async () => answer([pr(1, "2026-10-01T10:00:00Z")]), ask: async () => "[]" });
  // 20 pull requests, each with a long thread: each gets its share, and about six fit.
  const long = (i: number) => ({ threads: [{ path: `src/m${i}.ts`, comments: Array.from({ length: 12 }, (_, j) => say(user("ines"), `Point ${j} on change ${i}: ${"this needs another look before it ships. ".repeat(14)}`)) }] });
  const twenty = many(200, 20, (i) => day(1 + i), long);
  let shown = "";
  const r = await s.studyPullRequests(project.id, { fetch: async () => answer(twenty), ask: async (_sys, prompt) => { shown = prompt; return "[]"; } });
  assert.ok(r.read > 0 && r.read < 20, `read ${r.read}`);
  assert.equal(r.left, 20 - r.read);
  assert.ok(shown.length <= 42_000, "the digest stays in its budget");
  assert.match(shown, /PR #200:/, "oldest merge first");
  assert.doesNotMatch(shown, new RegExp(`PR #${200 + r.read}:`));
  assert.equal(s.studyMark(project.id)?.since, day(r.read), "the mark is the last one shown");
  assert.match(r.says, new RegExp(`Read \\d+ review comments on ${r.read} merged pull requests[\\s\\S]*${20 - r.read} more merged pull requests didn't fit in one study and are left for the next\\.`));
  // The next study asks GitHub for what's after that mark, so the rest is read then.
  let asked = "";
  const next = await s.studyPullRequests(project.id, { fetch: async (_q, search) => { asked = search; return answer(twenty.filter((p) => p.mergedAt > day(r.read))); }, ask: async () => "[]" });
  assert.match(asked, new RegExp(`merged:>${day(r.read)}`));
  assert.equal(next.read + (next.left ?? 0), 20 - r.read);
});

test("comments kept from the last study back a rule with a new one, so feedback across two quiet weeks still counts twice", async () => {
  const project = c.addProject({ name: "Slow", links: [addLink(repoDir).name] });
  const rule = "Name every migration file with the date it was written first";
  const one = await s.studyPullRequests(project.id, {
    fetch: async () => answer([pr(50, day(1), { comments: [say(user("ines"), "Migration files should start with the date they were written.")] })]),
    ask: async () => JSON.stringify([{ rule, comments: ["c1"] }]),
  });
  assert.equal(one.proposed.length, 0, "one pull request isn't enough on its own");
  assert.equal(s.studyMark(project.id)?.backing?.[0].number, 50);
  let shown = "";
  const two = await s.studyPullRequests(project.id, {
    fetch: async () => answer([pr(51, day(8), { comments: [say(user("omar"), "Please put the date at the front of the migration file name.")] })]),
    ask: async (_sys, prompt) => {
      shown = prompt;
      return JSON.stringify([{ rule, comments: ["c1", "e1"] }, { rule: "Something only the earlier comments ever said, twice over", comments: ["e1"] }]);
    },
  });
  assert.match(shown, /# Comments from earlier studies[\s\S]*PR #50:[\s\S]*\[e1\] ines: Migration files should start with the date/);
  // What's kept for that is no more than the next study needs: the number, who said it and their standing, and what they said.
  assert.deepEqual(s.studyMark(project.id)?.backing?.[0], { number: 50, comments: [{ author: "ines", association: "MEMBER", body: "Migration files should start with the date they were written." }] });
  assert.equal(two.read, 1, "what was kept isn't counted as read again");
  assert.deepEqual(two.proposed.map((p) => p.kind === "keep" && p.text), [rule]);
  assert.deepEqual(two.proposed[0].kind === "keep" && two.proposed[0].source, { kind: "pr-review", repo: "acme/widgets", reviewers: ["ines", "omar"], prs: [50, 51] });
  assert.deepEqual(s.studyMark(project.id)?.backing?.map((p) => p.number), [50, 51]);
  // A rule must cite something new: backing alone doesn't do it.
  const earlier = [{ number: 50, title: "", author: "", mergedAt: day(1), comments: [{ id: "e1", pr: 50, author: "ines", body: "Always date migrations." }] },
    { number: 49, title: "", author: "", mergedAt: day(1), comments: [{ id: "e2", pr: 49, author: "omar", body: "Date the migrations." }] }];
  assert.deepEqual(s.parseRules(JSON.stringify([{ rule, comments: ["e1", "e2"] }]), s.readMerged([]), earlier), []);
});

test("an old mark with a burst of merges just after it: the window narrows far enough to read the oldest, and nothing is passed over", async () => {
  const project = c.addProject({ name: "Burst", links: [addLink(repoDir).name] });
  await s.studyPullRequests(project.id, { fetch: async () => answer([pr(1, "2000-01-01T00:00:00Z")]), ask: async () => "[]" });
  // 340 merged a second apart, right after a mark 26 years old: sixteen halvings stop hours wide.
  const at = (i: number) => new Date(Date.parse("2000-01-01T00:00:01Z") + i * 1000).toISOString().replace(".000Z", "Z");
  const prs = many(2000, 340, at);
  const now = () => new Date("2026-12-01T00:00:00Z");
  const one = await s.studyPullRequests(project.id, { fetch: fakeGitHub(prs), ask: async () => "[]", now });
  assert.ok(one.read >= s.READ_MAX / 2 && one.read <= s.READ_MAX, `read ${one.read}`);
  assert.doesNotMatch(one.says, /passed over/);
  assert.equal(one.left, 340 - one.read);
  const two = await s.studyPullRequests(project.id, { fetch: fakeGitHub(prs), ask: async () => "[]", now });
  assert.equal(one.read + two.read, 340);
  assert.equal(s.studyMark(project.id)?.since, at(339));
});

test("more than one study's worth merged in a single second: one study's worth is read, and the rest is said to be passed over", async () => {
  const project = c.addProject({ name: "Crowded", links: [addLink(repoDir).name] });
  await s.studyPullRequests(project.id, { fetch: async () => answer([pr(1, "2026-11-01T00:00:00Z")]), ask: async () => "[]" });
  const prs = many(3000, 340, () => "2026-11-01T00:00:01Z");
  const r = await s.studyPullRequests(project.id, { fetch: fakeGitHub(prs), ask: async () => "[]", now: () => new Date("2026-12-01T00:00:00Z") });
  assert.equal(r.read, s.READ_MAX);
  assert.equal(r.left, undefined, "nothing is said to be left for the next study");
  assert.match(r.says, /340 pull requests were merged within one second of 2026-11-01T00:00:00Z, more than one study reads \(300\): 40 of them are passed over\./);
  assert.doesNotMatch(r.says, /left for the next/);
  assert.equal(s.studyMark(project.id)?.since, "2026-11-01T00:00:01Z", "and the next study goes on from after that second");
});

test("a digest cut between two merged in the same second: the one not shown is read next time, and the one shown isn't shown again", async () => {
  const project = c.addProject({ name: "Same second", links: [addLink(repoDir).name] });
  await s.studyPullRequests(project.id, { fetch: async () => answer([pr(1, "2026-10-01T10:00:00Z")]), ask: async () => "[]" });
  const long = (i: number) => ({ threads: [{ path: `src/m${i}.ts`, comments: Array.from({ length: 12 }, (_, j) => say(user("ines"), `Point ${j} on change ${i}: ${"this needs another look before it ships. ".repeat(14)}`)) }] });
  const T = "2026-11-05T12:00:00Z";
  const prs = many(400, 14, () => T, long);
  const shown: number[] = [];
  const ask = async (_sys: string, prompt: string) => { shown.push(...[...prompt.split("# Comments from earlier studies")[0].matchAll(/## PR #(\d+):/g)].map((x) => Number(x[1]))); return "[]"; };
  const first = await s.studyPullRequests(project.id, { fetch: fakeGitHub(prs), ask });
  assert.ok(first.read > 0 && first.read < 14, `read ${first.read}`);
  assert.equal(s.studyMark(project.id)?.since, "2026-11-05T11:59:59Z", "the mark backs off to just before that second");
  assert.deepEqual(s.studyMark(project.id)?.shownAtMark, shown);
  for (let i = 0; i < 5 && shown.length < 14; i++) await s.studyPullRequests(project.id, { fetch: fakeGitHub(prs), ask });
  assert.deepEqual(shown.slice().sort((a, b) => a - b), prs.map((p) => p.number), "each shown once, none skipped");
  assert.equal(s.studyMark(project.id)?.since, T);
  assert.equal(s.studyMark(project.id)?.shownAtMark, undefined);
});

// ---------- What else happens while a study is out asking ----------
// A study waits on GitHub and a model for a while. What lands on the record meanwhile is kept.
const gate = () => { let open!: () => void; const shut = new Promise<void>((r) => { open = r; }); return { shut, open }; };
const twoSay = (a: number, b: number, at: (n: number) => string) => [
  pr(a, at(0), { comments: [say(user("ines"), "Name each migration by the date it was written.")] }),
  pr(b, at(1), { comments: [say(user("omar"), "Migrations are named by date here, like the others.")] }),
];

test("a second study of the same project while one is under way waits for it and says so, and nothing is read or asked twice", async () => {
  const project = c.addProject({ name: "Twice at once", links: [addLink(repoDir).name] });
  let fetched = 0, asked = 0;
  const g = gate();
  const fetch = async () => { fetched++; return answer(twoSay(40, 41, (n) => `2026-12-0${n + 1}T10:00:00Z`)); };
  const ask = async () => { asked++; await g.shut; return JSON.stringify([{ rule: "Name each migration by its date", comments: ["c1", "c2"] }]); };
  const first = s.studyPullRequests(project.id, { fetch, ask });
  while (!asked) await new Promise((r) => setImmediate(r));
  const second = s.studyPullRequests(project.id, { fetch, ask });
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(fetched, 1, "the second hasn't gone to GitHub");
  g.open();
  const [a, b] = await Promise.all([first, second]);
  assert.equal(asked, 1, "the model was asked once");
  assert.equal(a.proposed.length, 1);
  assert.match(b.says, /already under way/);
  assert.match(b.says, /1 rule put forward/, "and it tells what that study found");
  assert.equal(s.studyMark(project.id)?.prs, 2, "the pull requests were counted once");
});

test("a study that lands on the record while this one is asking (another outpost process) isn't written over", async () => {
  const project = c.addProject({ name: "Two writers", links: [addLink(repoDir).name] });
  const ask = async () => {
    // Meanwhile another process finished a study of this project, further along, and put a rule forward.
    const all = JSON.parse(readFileSync(s.PR_STUDY_PATH, "utf8") || "{}");
    all[project.id] = { repo: "acme/widgets", since: "2026-12-12T10:00:00Z", studied: "2026-12-12T11:00:00Z", prs: 5, proposed: ["Keep the changelog newest first"], backing: [] };
    writeFileSync(s.PR_STUDY_PATH, JSON.stringify(all));
    return JSON.stringify([{ rule: "Name each migration by its date", comments: ["c1", "c2"] }]);
  };
  const r = await s.studyPullRequests(project.id, { fetch: async () => answer(twoSay(50, 51, (n) => `2026-12-0${n + 1}T10:00:00Z`)), ask });
  assert.equal(r.proposed.length, 1);
  const m = s.studyMark(project.id)!;
  assert.deepEqual(m.proposed.sort(), ["Keep the changelog newest first", "Name each migration by its date"], "what both put forward is remembered, so neither comes back");
  assert.equal(m.since, "2026-12-12T10:00:00Z", "the mark doesn't go back");
});

test("a study that fails says it's a failure, and the weekly job's brief doesn't let it pass as nothing new", async () => {
  const said = String(await s.studyPullRequestsTool.run!({}));
  assert.match(said, /^PR study didn't run: /);
  assert.match(said, /failed/i);
  assert.match(said, /not .*NOTHING_NEW|NOTHING_NEW.*not/);
  assert.match(s.studyJobTask("Widgets"), /didn't run[\s\S]*not NOTHING_NEW|only when the study ran/);
});
