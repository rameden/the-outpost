// Repositories: the linked ones and their work folders, branches, commits and pull requests, GitHub, and checkpoints.

import { emit } from "../services/run/events.service.js";
import { checked, linkedRepos, workspaceStatus, commitWorkspace, openPullRequest, pullRequestFeedback, pushWorkspace, removeWorkspace, switchBranch } from "../services/projects/repos.service.js";
import { prWatchOn, setPrWatch } from "../services/outposts/settings.service.js";
import { w as word } from "../services/crew/words.service.js";
import { briefFor, loadTriggers, pullItems, saveTriggers, PR_TASK, type Trigger } from "../services/jobs/triggers.service.js";
import { draftCommit, draftPullRequest, updatePullRequest, ticketRefOf, checkPullRequests, followedUrl, markSeen, checkPulls, conversationOf, freshPulls, pulls, pullSays, readyToMerge, waitsOnYou, type Pulls } from "../services/projects/pulls.service.js";
import { checkTeamPulls, freshTeamPulls, teamPulls, teamPullSays, type TeamPulls } from "../services/projects/teampulls.service.js";
import { noteAsked } from "../services/jobs/nightshift.service.js";
import { catchUpNow } from "../services/jobs/nightcatchup.service.js";
import { catchUpLine } from "../services/projects/linkcatchup.service.js";
import { checkpointDiff, undoCheckpoint } from "../services/run/checkpoints.service.js";
import { allTurns, turnOf } from "../stores/threads.store.js";
import { githubStatus, switchGithub } from "../services/integrations/github.service.js";
import { projectOf } from "../services/projects/conversations.service.js";
import { recordSignal } from "../stores/signals.store.js";
import { writeBackTo } from "../services/integrations/writeback.service.js";
import { runningWork } from "../services/run/queue.service.js";
import { startFromPull } from "../services/jobs/trigger-work.service.js";
import { refuse, send } from "../utils/http.js";
import { flag, isTrue, optionalText, sent, strings, text } from "../utils/body.js";
import { get, post, type Route } from "./router.js";
import { isGitCut } from "../utils/gitrun.js";

// A work folder, as the page names it ({ link, path }): each route below that works in one reads these two.
const AT = { link: text, path: text };
const at = (body: { link: string; path: string }) => ({ link: body.link, path: body.path });
const after = () => void checkPullRequests().catch(() => {}); // a push or a pull request changes what the pull requests say

// Your open pull requests in the linked repositories, as the Activity page lists them: where each
// stands in a few words, and the conversation that worked on it, if there is one. team: your
// teammates' open ones there (teampulls.service.ts), with why they couldn't be read if they couldn't.
export function openPulls(read: Pulls, team: TeamPulls = { fetched: "", login: "", pulls: [] }) {
  const turns = allTurns();
  const pulls = read.pulls.filter((p) => p.state === "OPEN").map((p) => ({
    url: p.url, number: p.number, repo: p.repo, link: p.link, title: p.title, branch: p.branch, draft: p.draft, created: p.created,
    review: p.review, conflicts: p.conflicts, failing: p.failing.length, pending: p.pending,
    says: pullSays(p), waiting: waitsOnYou(p), ready: readyToMerge(p), conversation: conversationOf(p, turns)?.thread ?? null,
  }));
  return {
    fetched: read.fetched, login: read.login, ...(read.error ? { error: read.error } : {}), pulls,
    team: { fetched: team.fetched, ...(team.error ? { error: team.error } : {}), pulls: team.pulls.map((p) => ({ ...p, says: teamPullSays(p) })) },
  };
}
export type OpenPulls = ReturnType<typeof openPulls>;
const PULLS_FRESH_MS = 60_000; // older than this, opening the list asks GitHub again, behind the answer
// Read both again without anyone waiting, and say so when done if anything moved (when nothing else
// changed, so the page's "Checked" time moves on). While GitHub is left alone after a failure nothing
// moves, and nothing is said: the page asks again on hearing it, which would ask again here.
function refreshPullsBehind() {
  const was = JSON.stringify([pulls(), teamPulls()]);
  void Promise.all([freshPulls(PULLS_FRESH_MS), freshTeamPulls(PULLS_FRESH_MS)])
    .then((now) => { if (JSON.stringify(now) !== was) emit({ type: "changed", what: "prs" }); }, () => { /* the next look tries again */ });
}

// The linked repositories, and apart from them the links git gave no answer about: a list with one
// missing would read as "that folder has no repository", and the work would go to the folder itself.
async function reposRead() {
  const unread: { link: string; why: string }[] = [];
  const repos = await linkedRepos((l, why) => unread.push({ link: l.name, why }));
  return { repos, unread };
}

export const reposRoutes: Route[] = [
  // Linked folders that are git repositories, with their worktrees (for the "work in" picker).
  // 503 when any of them couldn't be read, with those that could be and which couldn't ({ repos, unread }).
  get("/api/repos", async ({ res }) => {
    const read = await reposRead();
    if (!read.unread.length) return send(res, 200, read);
    return send(res, 503, { error: `Git gave no answer about ${read.unread.map((u) => `links/${u.link}`).join(", ")}: ${read.unread[0].why}`, ...read });
  }),

  // Which GitHub account gh is using (the header's account button).
  get("/api/github", async ({ res }) => send(res, 200, await githubStatus())),

  // Where one worktree stands now: uncommitted files and commits since the expedition started.
  get("/api/repo/status", async ({ res, url }) => {
    const q = url.searchParams;
    const w = { link: String(q.get("link")), path: String(q.get("path")), branch: "", base: /^[0-9a-f]{7,64}$/.test(q.get("base") ?? "") ? q.get("base")! : undefined };
    // Only a real worktree of a linked repo is looked at (git never runs in a folder the page merely names).
    try { w.path = await checked(w); } catch (e) {
      if (isGitCut(e)) throw e; // git gave no answer: that isn't "there's no such worktree"
      return send(res, 200, { ...w, changed: 0, commits: 0, exists: false, ahead: 0 });
    }
    return send(res, 200, await workspaceStatus(w));
  }, { fails: 503 }),

  get("/api/checkpoint", ({ res, url }) => {
    return send(res, 200, checkpointDiff(String(url.searchParams.get("id") ?? "")));
  }),

  // Switch your checkout of a linked repository to a branch, or make a new one ({ link, name, create }).
  // 409 when a run is working in it: the page asks, and sends it again with { anyway: true }.
  // Once it's switched the answer is 200, whatever the list after it could read: unread says what's missing from repos.
  post("/api/repo/branch", { link: text, name: text, create: isTrue, anyway: isTrue }, async ({ res, body }) => send(res, 200, { ok: true, branch: await switchBranch(body.link, body.name, body.create, body.anyway), ...await reposRead() }), { fails: 400 }),

  // Catch the linked repositories up with their remotes: a fetch, then fast-forwards only
  // (linkcatchup.service.ts). { link }: that one alone. Answers what each came to, a line for the
  // lot, and the repositories as they are now.
  post("/api/repos/catch-up", { link: optionalText }, async ({ res, body }) => {
    const done = await catchUpNow("you", body.link || undefined);
    return send(res, 200, { ok: true, ...done, line: catchUpLine(done.folders), ...await reposRead() });
  }, { fails: 400 }),

  // Whether recent worktrees' pull requests are looked at now and then ({ on }).
  post("/api/pr-watch", { on: flag }, ({ res, body }) => {
    setPrWatch(body.on);
    return send(res, 200, { ok: true, prWatch: prWatchOn() });
  }),

  // Where a commit message starts ({ expedition }): the conversation's title, led by its ticket.
  post("/api/repo/commit/draft", { ...AT, expedition: optionalText }, async ({ res, body }) => send(res, 200, await draftCommit(at(body), { expedition: body.expedition })), { fails: 400 }),
  // { paths }: only those files, from the top of the worktree (the files view's ticked ones); all of them when left out.
  post("/api/repo/commit", { ...AT, message: text, paths: strings }, async ({ res, body }) => send(res, 200, { ok: true, commit: await commitWorkspace(at(body), body.message, body.paths) }), { fails: 400 }),
  post("/api/repo/pr", { ...AT, expedition: optionalText, update: isTrue, draft: isTrue, title: text, body: text }, async ({ res, body }) => {
    // { update: true }: the branch has a pull request already; change its title and description.
    // { draft: true }: a new pull request opens as a draft.
    if (body.update) {
      const url = await updatePullRequest(at(body), body.title, body.body);
      after();
      return send(res, 200, { ok: true, url, updated: true });
    }
    const url = await openPullRequest(at(body), body.title, body.body, { draft: body.draft });
    // The ticket's tracker hears of it, if you've turned that on: what was done comes back as jira (or linear), a line to show.
    const wrote = await writeBackTo("pr", ticketRefOf(at(body), body.expedition), { url });
    after();
    return send(res, 200, { ok: true, url, ...(wrote ? { [wrote.who === "Jira" ? "jira" : "linear"]: wrote.text } : {}) });
  }, { fails: 400 }),
  // A title and description drafted from the record, for you to edit ({ expedition, base }).
  post("/api/repo/pr/draft", { ...AT, expedition: optionalText, base: optionalText }, async ({ res, body }) => send(res, 200, await draftPullRequest(at(body), { expedition: body.expedition, base: body.base })), { fails: 400 }),
  post("/api/repo/remove", AT, async ({ res, body }) => { await removeWorkspace(at(body)); return send(res, 200, { ok: true }); }, { fails: 400 }),
  // What reviewers and the checks have said on the branch's pull request: the page sends it to the crew when you click.
  post("/api/repo/feedback", AT, async ({ res, body }) => { const f = await pullRequestFeedback(at(body), followedUrl(body.path)); markSeen(body.path); return send(res, 200, f); }, { fails: 400 }),
  // New commits, pushed to where the branch already goes (its pull request).
  post("/api/repo/push", AT, async ({ res, body }) => { const pushed = await pushWorkspace(at(body)); after(); return send(res, 200, { ok: true, pushed }); }, { fails: 400 }),

  // Choose the GitHub account this outpost works as ({ login }, or {} for the other of two). Kept in
  // this outpost's settings: gh's own active account, and every other outpost, stay as they are.
  post("/api/github/switch", { login: optionalText }, async ({ res, body }) => send(res, 200, await switchGithub(body.login || undefined)), { fails: 400 }),

  // Put back what an expedition changed ({ id }): each file that is still as it left it. The rest are named in `skipped`.
  post("/api/checkpoint/undo", { id: text }, ({ res, body }) => {
    const id = body.id;
    if (runningWork().has(id)) throw refuse(409, `That ${word("expedition")} is still running. Stop it first.`);
    const r = undoCheckpoint(id);
    // On record (signals.store.ts), when it's a run there's a record of: you put back what it changed.
    const undone = turnOf(id);
    if (undone) recordSignal("undone", { restored: r.restored.length, skipped: r.skipped.length }, { expedition: id, thread: undone.thread, agent: undone.agent, project: projectOf(undone.thread).id });
    emit({ type: "changed", what: "checkpoints" });
    return send(res, 200, { ok: true, ...r });
  }),

  // Your open pull requests and your teammates' (the Activity page's list), as last read: the answer
  // never waits on GitHub unless nothing has been read yet. When what's known is a minute old,
  // GitHub is asked again behind it, and the page hears `changed:prs` when that's done.
  get("/api/pulls", async ({ res }) => {
    const mine = pulls(), team = teamPulls();
    if (!mine.fetched && !team.fetched) {
      const [m, t] = await Promise.all([checkPulls(), checkTeamPulls()]);
      return send(res, 200, openPulls(m, t));
    }
    if ([mine, team].some((p) => !p.fetched || Date.now() - new Date(p.fetched).getTime() >= PULLS_FRESH_MS)) refreshPullsBehind();
    return send(res, 200, openPulls(mine, team));
  }),
  // Ask GitHub again now (the list's Refresh).
  post("/api/pulls/check", async ({ res }) => {
    const [mine, team] = await Promise.all([checkPulls(), checkTeamPulls()]);
    return send(res, 200, openPulls(mine, team));
  }),

  // Bring one of your pull requests' feedback to the crew ({ url }): what the pull-request
  // trigger does by itself, as one click from the brief. Triggers watching that repository are
  // told it's been dealt with, so the same comments don't start work twice.
  post("/api/pulls/address", { url: sent }, async ({ res, body }) => {
    noteAsked();
    const read = await checkPulls();
    const p = read.pulls.find((x) => x.url === body.url);
    if (!p) throw refuse(404, read.error ?? `That pull request isn't one the ${word("camp")} knows of any more.`);
    // You asked for it, so everyone's comments are in it. The trigger knows what's waiting by the
    // members' comments alone, so it's told of both.
    const item = pullItems([p], false, undefined, "everyone")[0];
    if (!item) throw refuse(400, "Nothing is waiting on that pull request right now.");
    const watching = loadTriggers().find((t) => t.kind === "github-pr" && t.link === p.link);
    const t: Trigger = watching ?? { name: "brief", kind: "github-pr", task: PR_TASK, enabled: true, created: new Date().toISOString(), link: p.link };
    const ids = [...new Set([item, ...pullItems([p], false)].map((i) => i.id))];
    const unseen = (x: Trigger) => x.kind === "github-pr" && x.link === p.link && ids.some((id) => !x.seen?.includes(id));
    if (loadTriggers().some(unseen)) saveTriggers(loadTriggers().map((x) => (unseen(x) ? { ...x, seen: [...new Set([...(x.seen ?? []), ...ids])] } : x)));
    return send(res, 200, { ok: true, ...startFromPull(t, item, await briefFor(t, item), "brief") });
  }),
];
