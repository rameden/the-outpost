// Repositories: the linked ones and their work folders, branches, commits and pull requests, GitHub, and checkpoints.

import { emit } from "../services/run/events.service.js";
import { checked, linkedRepos, workspaceStatus, commitWorkspace, openPullRequest, pullRequestFeedback, pushWorkspace, removeWorkspace, switchBranch } from "../services/projects/repos.service.js";
import { prWatchOn, setPrWatch } from "../services/outposts/settings.service.js";
import { w as word } from "../services/crew/words.service.js";
import { briefFor, loadTriggers, pullItems, saveTriggers, PR_TASK, type Trigger } from "../services/jobs/triggers.service.js";
import { draftPullRequest, updatePullRequest, ticketOf, checkPullRequests, markSeen, checkPulls } from "../services/projects/pulls.service.js";
import { noteAsked } from "../services/jobs/nightshift.service.js";
import { checkpointDiff, undoCheckpoint } from "../services/run/checkpoints.service.js";
import { allTurns } from "../stores/threads.store.js";
import { githubStatus, switchGithub } from "../services/integrations/github.service.js";
import { projectOf } from "../services/projects/conversations.service.js";
import { recordSignal } from "../stores/signals.store.js";
import { writeBack } from "../services/integrations/jira.service.js";
import { runningWork } from "../services/run/queue.service.js";
import { startFromPull } from "../services/jobs/trigger-work.service.js";
import { send } from "../utils/http.js";
import { get, post, type Handler, type Route } from "./router.js";

const repoCommit: Handler = async ({ res, url, body }) => {
  const w = { link: String(body.link ?? ""), path: String(body.path ?? "") };
  const expedition = typeof body.expedition === "string" ? body.expedition : undefined;
  try {
    // What reviewers and the checks have said on the branch's pull request: for you to read and send on.
    if (url.pathname === "/api/repo/feedback") { const f = await pullRequestFeedback(w); markSeen(w.path); return send(res, 200, f); }
    if (url.pathname === "/api/repo/commit") return send(res, 200, { ok: true, commit: await commitWorkspace(w, String(body.message ?? "")) });
    // New commits, pushed to where the branch already goes (its pull request).
    if (url.pathname === "/api/repo/push") { const pushed = await pushWorkspace(w); void checkPullRequests().catch(() => {}); return send(res, 200, { ok: true, pushed }); }
    // A title and description drafted from the record, for you to edit ({ expedition, base }).
    if (url.pathname === "/api/repo/pr/draft") return send(res, 200, await draftPullRequest(w, { expedition, base: typeof body.base === "string" ? body.base : undefined }));
    if (url.pathname === "/api/repo/pr") {
      // { update: true }: the branch has a pull request already; change its title and description.
      if (body.update === true) {
        const at = await updatePullRequest(w, String(body.title ?? ""), String(body.body ?? ""));
        void checkPullRequests().catch(() => {});
        return send(res, 200, { ok: true, url: at, updated: true });
      }
      const at = await openPullRequest(w, String(body.title ?? ""), String(body.body ?? ""));
      const jira = await writeBack("pr", ticketOf(w, expedition), { url: at });
      void checkPullRequests().catch(() => {});
      return send(res, 200, { ok: true, url: at, ...(jira ? { jira } : {}) });
    }
    await removeWorkspace(w);
    return send(res, 200, { ok: true });
  } catch (e: any) {
    return send(res, 400, { error: e.message });
  }
};

export const reposRoutes: Route[] = [
  // Linked folders that are git repositories, with their worktrees (for the "work in" picker).
  get("/api/repos", async ({ res }) => send(res, 200, { repos: await linkedRepos() })),

  // Which GitHub account gh is using (the header's account button).
  get("/api/github", async ({ res }) => send(res, 200, await githubStatus())),

  // Where one worktree stands now: uncommitted files and commits since the expedition started.
  get("/api/repo/status", async ({ res, url }) => {
    const q = url.searchParams;
    const w = { link: String(q.get("link")), path: String(q.get("path")), branch: "", base: /^[0-9a-f]{7,64}$/.test(q.get("base") ?? "") ? q.get("base")! : undefined };
    // Only a real worktree of a linked repo is looked at (git never runs in a folder the page merely names).
    try { w.path = await checked(w); } catch { return send(res, 200, { ...w, changed: 0, commits: 0, exists: false, ahead: 0 }); }
    return send(res, 200, await workspaceStatus(w));
  }),

  get("/api/checkpoint", ({ res, url }) => {
    return send(res, 200, checkpointDiff(String(url.searchParams.get("id") ?? "")));
  }),

  // Switch your checkout of a linked repository to a branch, or make a new one ({ link, name, create }).
  post("/api/repo/branch", async ({ res, body }) => {
    try { return send(res, 200, { ok: true, branch: await switchBranch(String(body.link ?? ""), String(body.name ?? ""), body.create === true), repos: await linkedRepos() }); }
    catch (e: any) { return send(res, 400, { error: e.message }); }
  }),

  // Whether recent worktrees' pull requests are looked at now and then ({ on }).
  post("/api/pr-watch", ({ res, body }) => {
    setPrWatch(!!body.on);
    return send(res, 200, { ok: true, prWatch: prWatchOn() });
  }),

  post("/api/repo/commit", repoCommit),
  post("/api/repo/pr", repoCommit),
  post("/api/repo/pr/draft", repoCommit),
  post("/api/repo/remove", repoCommit),
  post("/api/repo/feedback", repoCommit),
  post("/api/repo/push", repoCommit),

  // Choose the GitHub account this outpost works as ({ login }, or {} for the other of two). Kept in
  // this outpost's settings: gh's own active account, and every other outpost, stay as they are.
  post("/api/github/switch", async ({ res, body }) => {
    try {
      return send(res, 200, await switchGithub(typeof body.login === "string" && body.login ? body.login : undefined));
    } catch (e: any) {
      return send(res, 400, { error: e.message });
    }
  }),

  // Put back every file an expedition's file tools changed ({ id }).
  post("/api/checkpoint/undo", ({ res, body }) => {
    const id = String(body.id ?? "");
    if (runningWork().has(id)) return send(res, 409, { error: `That ${word("expedition")} is still running. Stop it first.` });
    const r = undoCheckpoint(id);
    // On record (signals.store.ts), when it's a run there's a record of: you put back what it changed.
    const undone = allTurns().find((t) => t.expedition === id);
    if (undone) recordSignal("undone", { restored: r.restored.length, skipped: r.skipped.length }, { expedition: id, thread: undone.thread, agent: undone.agent, project: projectOf(undone.thread).id });
    emit({ type: "changed", what: "checkpoints" });
    return send(res, 200, { ok: true, ...r });
  }),

  // Bring one of your pull requests' feedback to the crew ({ url }): what the pull-request
  // trigger does by itself, as one click from the brief. Triggers watching that repository are
  // told it's been dealt with, so the same comments don't start work twice.
  post("/api/pulls/address", async ({ res, body }) => {
    noteAsked();
    const read = await checkPulls();
    const p = read.pulls.find((x) => x.url === body.url);
    if (!p) return send(res, 404, { error: read.error ?? `That pull request isn't one the ${word("camp")} knows of any more.` });
    const item = pullItems([p], false)[0];
    if (!item) return send(res, 400, { error: "Nothing is waiting on that pull request right now." });
    const watching = loadTriggers().find((t) => t.kind === "github-pr" && t.link === p.link);
    const t: Trigger = watching ?? { name: "brief", kind: "github-pr", task: PR_TASK, enabled: true, created: new Date().toISOString(), link: p.link };
    const unseen = (x: Trigger) => x.kind === "github-pr" && x.link === p.link && !x.seen?.includes(item.id);
    if (loadTriggers().some(unseen)) saveTriggers(loadTriggers().map((x) => (unseen(x) ? { ...x, seen: [...(x.seen ?? []), item.id] } : x)));
    return send(res, 200, { ok: true, ...startFromPull(t, item, await briefFor(t, item), "brief") });
  }),
];
