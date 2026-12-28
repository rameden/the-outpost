// Pull requests, two ways. The first part drafts a worktree's pull request description and
// watches the pull requests of the worktrees the crew worked in (camp/prwatch.json). The second
// reads every pull request you opened in a linked repository, wherever its branch lives
// (camp/pulls.json). They keep separate records and are read by different parts of the camp;
// what they share is how GitHub is asked and how its answer is read.

import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { readJsonOr, writeJsonAtomic } from "../../utils/atomic.js";
import type { Workspace } from "../run/context.service.js";
import { history, titleOf } from "./conversations.service.js";
import { emit } from "../run/events.service.js";
import { checkFailed, checkPending, gh, githubIdentity, isReviewer, type GithubIdentity } from "../integrations/github.service.js";
import { handEdits, handEditsSection, notesAfterEdits, type HandEdits } from "./handedits.service.js";
import { writeUp } from "./prvoice.service.js";
import { pullMerged } from "../integrations/jiramoments.service.js";
import type { TicketDetail, TicketIn } from "../integrations/tracker.service.js";
import { trackerOf } from "../integrations/trackers.service.js";
import { findLink, loadLinks } from "./links.service.js";
import { OUTPOST } from "../../config/outpost.js";
import { askGit, checked, fail, tryGit } from "./repos.service.js";
import { isGitCut } from "../../utils/gitrun.js";
import { prWatchOn } from "../outposts/settings.service.js";
import type { askSmall } from "../../providers/small.provider.js";
import { allTurns, shortened, type Turn } from "../../stores/threads.store.js";
import { advanceTicket } from "./tickets.service.js";
import { clip } from "../../utils/helpers.js";
import { plural } from "../../utils/text.js";
import { commitStart } from "../../shared/drafts.js";
import { campFile } from "../../config/paths.js";
import { retryAfterMs } from "../../utils/retryafter.js";
import { Backoff } from "../../utils/backoff.js";

// ---------- Shared ----------
// GitHub's review decision on a pull request, as the camp keeps it.
const reviewOf = (decision: unknown): "approved" | "changes" | null =>
  decision === "APPROVED" ? "approved" : decision === "CHANGES_REQUESTED" ? "changes" : null;

// ========== Pull requests for the worktrees the crew worked in (was prs.ts) ==========
//
// Two things. A description worth reading, drafted from the record (the ticket and its
// acceptance criteria, what changed, the commits, how your checks came out, what the crew
// reported, and what you changed by hand after the crew finished: handedits.service.ts) for you to edit
// before anything is pushed. And a watch: now and then the camp looks
// at the pull requests of recent worktrees (with the GitHub CLI, as you) and keeps where each
// stands: failing checks, review comments, conflicts with its base. The page shows that on the
// conversation, and brings the feedback into a reply when you ask. Nothing here answers a
// review, pushes, or merges by itself, and nothing an agent says can trigger any of it.

type Where = Pick<Workspace, "link" | "path">;

async function ghIn(dir: string, args: string[]): Promise<string> {
  try { return await gh(args, { cwd: dir }); }
  catch (e: any) {
    if (e?.code === "ENOENT") throw new Error("The GitHub CLI (gh) isn't installed, so pull requests can't be read or changed from here.");
    throw fail(e);
  }
}

// ---------- A description from the record ----------
// handEdits: the files you changed yourself after the crew's last run there (handedits.service.ts), and
// whether the run's notes were rewritten to match them.
// as: the GitHub account this outpost will push and open it as (github.service.ts), and why it can't when
// that account is signed out. Left out when gh isn't there to ask.
export type PrDraft = { title: string; body: string; branch: string; existing: { number: number; url: string } | null; handEdits?: { files: number; rewritten: boolean }; as?: GithubIdentity };
const MAX_FILES = 40;

// expedition: the run whose card you clicked (it says which conversation this is). base: the
// commit the work started from, gone by only where forkPoint can't tell what the branch has that
// its remote's default doesn't.
// The conversation a worktree's work is in: the run named, else the latest that worked in it.
function turnsOf(w: Where, expedition?: string): { hit?: Turn; mine: Turn[] } {
  const turns = allTurns();
  const hit = (expedition ? turns.find((t) => t.expedition === expedition) : undefined) ?? [...turns].reverse().find((t) => t.workspaces?.[w.link]?.path === w.path);
  return { hit, mine: hit ? turns.filter((t) => t.thread === hit.thread) : [] };
}

// Where a commit message starts, the same from every Commit button: the conversation's title (else
// its first request), led by its ticket. The Scribe then writes the real one (src/shared/drafts.ts).
export async function draftCommit(w: Where, opts: { expedition?: string } = {}): Promise<{ message: string }> {
  await checked(w);
  const { hit, mine } = turnsOf(w, opts.expedition);
  const key = mine.find((t) => t.jira)?.jira ?? mine.find((t) => t.linear)?.linear;
  const titled = hit ? history().conversations.find((c) => c.id === hit.thread)?.title : undefined;
  const subject = titled ?? (mine[0] ? titleOf(mine[0].task) : "");
  return { message: clip(commitStart(subject, key).replace(/\s+/g, " ").trim(), 72) };
}

// What `git diff --numstat -z` says of each file. A renamed one has no name on its line: the old and
// the new one follow it.
export function numstat(out: string) {
  const fields = out.split("\0"), stats: { path: string; added: number; removed: number; binary: boolean }[] = [];
  for (let i = 0; i < fields.length; i++) {
    const m = fields[i].match(/^(\d+|-)\t(\d+|-)\t(.*)$/s);
    if (!m) continue;
    const path = m[3] || `${fields[++i]} => ${fields[++i]}`;
    stats.push({ path, added: Number(m[1]) || 0, removed: Number(m[2]) || 0, binary: m[1] === "-" });
  }
  return stats;
}

// Where the branch left the remote's default branch, as this checkout last fetched it: what a pull
// request of it holds is everything since. Never the commit the run started from when this can be
// told: that is the linked checkout's own main, which may be hundreds of commits behind the remote's,
// and a branch since moved onto the remote's would count every one of them as its own. "" with no
// remote, or none of its default branches fetched.
export async function forkPoint(dir: string): Promise<string> {
  const head = await askGit(dir, ["symbolic-ref", "--quiet", "--short", "refs/remotes/origin/HEAD"]);
  for (const ref of [head, "origin/main", "origin/master"]) {
    if (!ref.startsWith("origin/") || !(await askGit(dir, ["rev-parse", "--verify", "--quiet", `refs/remotes/${ref}^{commit}`]))) continue;
    const fork = await askGit(dir, ["merge-base", "HEAD", `refs/remotes/${ref}`]);
    if (fork) return fork;
  }
  return "";
}

export async function draftPullRequest(w: Where, opts: { expedition?: string; base?: string; ask?: typeof askSmall } = {}): Promise<PrDraft> {
  const dir = await checked(w);
  // (A git that gives no answer fails the draft: one that says nothing changed would be sent as it stands.)
  const branch = await askGit(dir, ["rev-parse", "--abbrev-ref", "HEAD"]);
  const { hit, mine } = turnsOf(w, opts.expedition);
  const first = mine[0];
  const last = [...mine].reverse().find((t) => !t.aside && t.status === "done" && t.reply.trim());
  const jira = mine.find((t) => t.jira)?.jira, linear = jira ? undefined : mine.find((t) => t.linear)?.linear, key = jira ?? linear;
  let ticket: TicketDetail | null = null;
  // The ticket from its own tracker: its summary titles the pull request.
  const at = trackerOf({ jira, linear });
  if (at?.tracker.connected()) { try { ticket = await at.tracker.detail(at.key); } catch { /* the description does without it */ } }

  const base = (await forkPoint(dir)) || opts.base || hit?.workspaces?.[w.link]?.base || "";
  const range = base ? `${base}..HEAD` : "HEAD~1..HEAD";
  const stats = numstat(await askGit(dir, ["diff", "--numstat", "-z", range]));
  const commits = (await askGit(dir, ["log", "--format=%s", "--reverse", range])).split("\n").filter(Boolean);

  const titled = hit ? history().conversations.find((c) => c.id === hit.thread)?.title : undefined;
  const subject = ticket ? ticket.summary : titled ?? (first ? titleOf(first.task) : commits[0] ?? branch);
  const title = clip(`${key ? `${key}: ` : ""}${subject}`.replace(/\s+/g, " "), 120);

  // What you changed by hand since the crew finished: listed, and the notes brought up to date with it.
  const project = history().conversations.find((c) => c.id === hit?.thread)?.project;
  const byHand = await handEdits(dir, w.link, mine.filter((t) => !t.aside && t.workspaces?.[w.link]?.path === w.path).map((t) => t.expedition)).catch((e): HandEdits => { if (isGitCut(e)) throw e; return { files: [], since: null }; });
  let rewritten = false, notes = "";
  if (last) {
    // (The camp's own notes under the summary are said from the run's record below, not from its reply.)
    const raw = shortened(last.reply.replace(/\n*## Not finished\n[^\n]*\n(?:- [^\n]*(?:\n|$))+/, "\n").replace(/\n*Automatic checks in links\/[\s\S]*$/, ""), 1500);
    const after = byHand.files.length ? await notesAfterEdits(dir, raw, byHand, { project, ask: opts.ask }) : { notes: raw, rewritten: false };
    rewritten = after.rewritten;
    notes = after.notes;
  }
  // The crew's reply was written to you in the conversation; the top of the description is that, rewritten as a pull request (prvoice.service.ts).
  const asked = ticket ? ticket.summary : first ? first.task.replace(/^@\w+\s+/, "") : subject;
  const written = notes ? await writeUp({ asked, notes, files: stats.map((s) => s.path), commits }, { project, ask: opts.ask }) : null;

  const parts: string[] = [];
  const forTicket = ticket ? `For [${ticket.key}](${ticket.url}): ${ticket.summary}` : key ? `For ${key}.` : "";
  if (written) parts.push([forTicket, written].filter(Boolean).join("\n\n"));
  else parts.push("## Summary\n" + (forTicket || (first ? clip(first.task.replace(/^@\w+\s+/, ""), 600) : "(Say what this changes and why.)")));
  // Left unticked on purpose: you tick what you've checked yourself.
  if (ticket?.criteria.length) parts.push("## Acceptance criteria\n" + ticket.criteria.map((c) => `- [ ] ${c}`).join("\n"));
  // From the run's own record of them, never read back out of its reply: what a check printed is in there too, and any of it could be made to look like a result.
  const checks = last?.checks?.[w.link] ?? [];
  parts.push("## Checks\n" + (checks.length ? checks.map((c) => `- ${c.mark === "✓" ? "Passed" : c.mark === "⚠" ? "Failing, as it was before this change" : c.mark === "⊘" ? "Not known" : "FAILED"}: \`${c.command}\``).join("\n") + `\n\n(Run by Outpost ${OUTPOST.name} after the last change.)`
    : "No automatic checks are on record for this change."));
  // The plan's steps that weren't finished when the run ended (a check that still failed, work kept on
  // a branch of its own and so not in this one): said, so the description doesn't read as all of it.
  if (last?.unfinished?.length) parts.push("## Not finished\n" + last.unfinished.map((l) => `- ${l}`).join("\n") + `\n\n(As Outpost ${OUTPOST.name} left the plan when the run ended.)`);
  if (byHand.files.length) parts.push(handEditsSection(byHand.files));
  // Without a write-up, the crew's reply as it was, under its own heading.
  if (!written && notes) parts.push("## Notes from the run\n" + notes);
  // GitHub lists the files and commits itself: here they're folded away, for the reader who wants them in the description.
  if (stats.length) {
    const added = stats.reduce((n, s) => n + s.added, 0), removed = stats.reduce((n, s) => n + s.removed, 0);
    parts.push(`<details><summary>${stats.length} ${stats.length === 1 ? "file" : "files"} changed, +${added} −${removed}</summary>\n\n` +
      stats.slice(0, MAX_FILES).map((s) => `- \`${s.path}\` ${s.binary ? "(binary)" : `(+${s.added} −${s.removed})`}`).join("\n") +
      (stats.length > MAX_FILES ? `\n- …and ${stats.length - MAX_FILES} more` : "") + "\n\n</details>");
  }
  if (commits.length > 1) parts.push(`<details><summary>${commits.length} commits</summary>\n\n` + commits.slice(0, 30).map((c) => `- ${c}`).join("\n") + (commits.length > 30 ? `\n- …and ${commits.length - 30} more` : "") + "\n\n</details>");

  let existing: PrDraft["existing"] = null;
  try {
    const pr = JSON.parse(await ghIn(dir, ["pr", "view", "--json", "number,url,state"]));
    if (pr?.state === "OPEN") existing = { number: pr.number, url: pr.url };
  } catch { /* no pull request yet, or no gh: it's a new one */ }
  const as = await githubIdentity().catch(() => null);
  return { title, body: parts.join("\n\n") + "\n", branch, existing, ...(byHand.files.length ? { handEdits: { files: byHand.files.length, rewritten } } : {}), ...(as ? { as } : {}) };
}

// Change the title and description of the pull request this branch already has.
export async function updatePullRequest(w: Where, title: string, body: string): Promise<string> {
  const dir = await checked(w);
  const out = await ghIn(dir, ["pr", "edit", "--title", title.trim() || "Untitled", "--body", body]);
  return out.trim().split("\n").pop() ?? "";
}

// The conversation a worktree belongs to (the latest one that worked in it), and its ticket in either tracker: { jira } or { linear }.
export function ticketRefOf(w: Where, expedition?: string): TicketIn | undefined {
  const turns = allTurns();
  const hit = (expedition ? turns.find((t) => t.expedition === expedition) : undefined) ?? [...turns].reverse().find((t) => t.workspaces?.[w.link]?.path === w.path);
  if (!hit) return undefined;
  const mine = turns.filter((t) => t.thread === hit.thread);
  const jira = mine.find((t) => t.jira)?.jira, linear = mine.find((t) => t.linear)?.linear;
  return jira ? { jira } : linear ? { linear } : undefined;
}

// ---------- The watch ----------
export const PRWATCH_PATH = campFile("prwatch.json");
const RECENT_MS = 21 * 86_400_000;
export type PrState = {
  conversation: string; link: string; path: string; branch: string;
  number: number; url: string; title: string; state: "OPEN" | "MERGED" | "CLOSED";
  failing: number; pending: number; comments: number;
  review: "approved" | "changes" | null;
  conflicts: boolean;          // it can't be merged into its base as it stands
  checked: string;
  firstSeen?: string;          // when the camp first saw this pull request (close to when it was opened)
  seen?: { failing: number; comments: number }; // what there was when you last brought the feedback in
  elsewhere?: true;            // its branch isn't this worktree's: the crew opened it from another checkout (see adopted)
  from?: string;               // one the worktree has moved on from: the worktree's path (path is a stand-in, see setAside)
};
// Something to look at that you haven't brought in yet.
export const needsYou = (p: PrState) => p.state === "OPEN" && (p.conflicts || p.failing > (p.seen?.failing ?? 0) || p.comments > (p.seen?.comments ?? 0) || (p.review === "changes" && !p.seen));

function loadWatch(): Record<string, PrState> {
  return (readJsonOr(PRWATCH_PATH, {}) as { prs?: Record<string, PrState> } | null)?.prs ?? {};
}
function saveWatch(prs: Record<string, PrState>) {
  writeJsonAtomic(PRWATCH_PATH, { prs });
}
export const prStates = (): PrState[] => Object.values(loadWatch());

// Pull requests asked about by their address that GitHub gave no answer for: each is left alone for
// two minutes, then twice as long after each failure in a row, up to fifteen.
const REFUSED_MS = 2 * 60_000, REFUSED_MOST_MS = 15 * 60_000;
export const refused = new Map<string, Backoff>();

// One worktree's pull request as it stands now, or null if its branch has none. url: ask about that
// pull request instead of the branch's (one it's followed by its address: see checkPullRequests).
// The pull request outlives the worktree: with the folder gone, it's asked about from the linked folder.
async function look(w: { conversation: string; link: string; path: string }, before?: PrState, url?: string): Promise<PrState | null> {
  const here = existsSync(w.path);
  if (!here && !(url ??= before?.url)) return null;
  // Its folder isn't linked any more, or GitHub keeps refusing (you lost access to the repository, say): what was known stays.
  if (!here && !linkedFolder(w.link)) return before ?? null;
  if (url && refused.get(url)?.waiting()) return before ?? null;
  // A branch that was never pushed can't have a pull request: don't ask GitHub about it.
  if (!url) {
    try { if (!(await askGit(w.path, ["rev-parse", "--abbrev-ref", "--symbolic-full-name", "@{u}"]))) return null; }
    catch { return before ?? null; } // git gave no answer: keep what was known
  }
  let pr: any;
  try { pr = JSON.parse(await ghIn(here ? w.path : linkedFolder(w.link)!, ["pr", "view", ...(url ? [url] : []), "--json", "number,url,title,state,mergeable,reviewDecision,statusCheckRollup,comments,reviews,headRefName"])); }
  catch (e: any) {
    if (!url && /no pull requests? found/i.test(String(e?.message))) return null; // the branch has none: one it had before is asked about by its address
    if (url) { if (!refused.has(url)) refused.set(url, new Backoff(REFUSED_MS, REFUSED_MOST_MS)); refused.get(url)!.failed(); }
    return before ?? null; // GitHub couldn't be reached: keep what was known
  }
  if (url) refused.delete(url);
  const rollup: any[] = pr.statusCheckRollup ?? [];
  const branch = String(pr.headRefName ?? before?.branch ?? "");
  const elsewhere = !!url && (here ? (await tryGit(w.path, ["symbolic-ref", "-q", "--short", "HEAD"])) !== branch : !!before?.elsewhere);
  return {
    conversation: w.conversation, link: w.link, path: w.path, branch,
    number: pr.number, url: pr.url, title: String(pr.title ?? ""), state: pr.state === "MERGED" ? "MERGED" : pr.state === "CLOSED" ? "CLOSED" : "OPEN",
    failing: rollup.filter(checkFailed).length,
    pending: rollup.filter(checkPending).length,
    comments: (pr.comments ?? []).filter((c: any) => String(c.body ?? "").trim()).length + (pr.reviews ?? []).filter((r: any) => String(r.body ?? "").trim() || r.state === "CHANGES_REQUESTED").length,
    review: reviewOf(pr.reviewDecision),
    conflicts: pr.mergeable === "CONFLICTING",
    checked: new Date().toISOString(),
    firstSeen: (before && before.url === pr.url && before.firstSeen) || new Date().toISOString(),
    ...(before?.seen && before.url === pr.url ? { seen: before.seen } : {}),
    ...(elsewhere ? { elsewhere: true as const } : {}),
  };
}
const linkedFolder = (name: string): string | undefined => { const p = findLink(name)?.path; return p && existsSync(p) ? p : undefined; };

// The pull request a conversation opened from a branch other than its worktree's (the crew cut a
// fresh branch in a checkout of its own and pushed from there), so the worktree's strip follows it
// rather than the edits left behind. Found among your pull requests (camp/pulls.json, below): an
// open one in the same repository whose conversation is this one.
const adopted = (conversation: string, link: string, turns: readonly Turn[]): string | undefined =>
  pulls().pulls.find((p) => p.state === "OPEN" && p.link === link && conversationOf(p, turns)?.thread === conversation)?.url;

// A worktree has one line in the record, its path. When its branch gets a newer pull request while
// the one before is still open, the older moves to a line of its own, under a path that's no folder.
const setAside = (p: PrState): PrState => ({ ...p, path: `${p.path}#${p.number}`, from: p.path });

// Look at every recent conversation's worktrees once. A pull request that has been merged or
// closed is kept as it ended and not asked about again. One that's open is watched until then,
// whatever becomes of its worktree: once it's known it's asked about by its address when the
// worktree's branch has none (it was switched, or its upstream was deleted), when the folder is
// gone, and when the conversation or the worktree has moved on to another. Only deleting the
// conversation lets go of it.
let looking = false;
// ask: how one worktree's pull request is looked at (swapped out in tests).
export async function checkPullRequests(now = Date.now(), ask: typeof look = look): Promise<PrState[]> {
  if (looking) return prStates();
  looking = true;
  try {
    const before = loadWatch();
    const next: Record<string, PrState> = {};
    const aside: PrState[] = [];
    const merged: { was: PrState; url: string; conversation: string }[] = []; // since the last look
    let turns: readonly Turn[] | undefined; // read once, and only if a worktree needs it
    const { conversations, removed } = history();
    for (const c of conversations) {
      const recent = now - new Date(c.updated).getTime() < RECENT_MS;
      for (const [link, ws] of Object.entries(c.workspaces ?? {})) {
        const was = before[ws.path];
        if (was && was.state !== "OPEN") { next[ws.path] = { ...was, conversation: c.id }; continue; }
        if (!recent && !was) continue;
        const w = { conversation: c.id, link, path: ws.path };
        let found = await ask(w, was?.elsewhere ? undefined : was);
        if (!found) {
          const url = was?.url ?? adopted(c.id, link, turns ??= allTurns());
          if (url) found = await ask(w, was, url);
        }
        found ??= was ?? null;
        if (!found) continue;
        // The same pull request, known under a worktree the conversation had before this one.
        const known = was?.url === found.url ? was : Object.values(before).find((p) => p.url === found!.url);
        if (known && known !== was) found = { ...found, ...(known.firstSeen ? { firstSeen: known.firstSeen } : {}), ...(known.seen ? { seen: known.seen } : {}) };
        if (was && was.url !== found.url) aside.push(setAside(was));
        next[ws.path] = found;
        if (known?.state === "OPEN" && found.state === "MERGED") merged.push({ was: { ...known, link, path: ws.path, from: undefined }, url: found.url, conversation: c.id });
      }
    }
    // The ones no worktree above answers for any more.
    const gone = new Set(removed);
    for (const p of [...Object.values(before).filter((p) => !next[p.path]), ...aside]) {
      if (gone.has(p.conversation) || Object.values(next).some((n) => n.url === p.url)) continue;
      if (p.state !== "OPEN") { next[p.path] = p; continue; }
      const found = await ask({ conversation: p.conversation, link: p.link, path: p.path }, p, p.url) ?? p;
      next[p.path] = { ...found, ...(p.from ? { from: p.from } : {}) };
      if (found.state === "MERGED") merged.push({ was: p, url: found.url, conversation: p.conversation });
    }
    for (const m of merged) {
      // Say so on its ticket, if you've turned write-back on (jiramoments.service.ts).
      void pullMerged(m.conversation, ticketRefOf({ link: m.was.link, path: m.was.from ?? m.was.path }), m.url).catch(() => { /* the ticket goes without */ });
      // An Outpost ticket's work merged: it's done, unless this was one the conversation has moved on from to another that's still open.
      const c = conversations.find((x) => x.id === m.conversation);
      const current = Object.values(c?.workspaces ?? {}).some((ws) => next[ws.path]?.url === m.url);
      if (!c?.ticket || (!current && Object.values(next).some((p) => p.conversation === c.id && p.state === "OPEN"))) continue;
      if (advanceTicket(c.ticket, "done")) emit({ type: "notice", who: "Tickets", emoji: "🎫", depth: 0, text: `${c.ticket} is done: its pull request was merged.` });
    }
    // GitHub was asked across awaits: feedback you brought in meanwhile (markSeen) is on file now,
    // not in `before`. It's kept, and what's on file is what this pass is measured against.
    const onFile = loadWatch();
    for (const p of Object.values(next)) {
      const on = onFile[p.path]?.url === p.url ? onFile[p.path] : Object.values(onFile).find((o) => o.url === p.url);
      if (on?.seen) p.seen = on.seen;
    }
    const same = (p: PrState) => JSON.stringify(Object.entries({ ...p, checked: "", firstSeen: "" }).sort(([a], [b]) => a.localeCompare(b)));
    const changed = Object.keys(next).length !== Object.keys(onFile).length || Object.values(next).some((p) => !onFile[p.path] || same(p) !== same(onFile[p.path]));
    if (changed) { saveWatch(next); emit({ type: "changed", what: "prs" }); }
    return Object.values(changed ? next : onFile);
  } finally { looking = false; }
}

// The address to ask about for a worktree's pull request, when asking by its branch finds nothing:
// it's one followed from another branch, or the worktree is gone.
export function followedUrl(path: string): string | undefined {
  const p = loadWatch()[path];
  return p && (p.elsewhere || !existsSync(path)) ? p.url : undefined;
}

// You've brought this pull request's feedback into a reply: it stops asking for attention until there's more.
export function markSeen(path: string): boolean {
  const prs = loadWatch();
  const p = prs[path];
  if (!p) return false;
  prs[path] = { ...p, seen: { failing: p.failing, comments: p.comments } };
  saveWatch(prs);
  emit({ type: "changed", what: "prs" });
  return true;
}

// Every minute while mission control is open (and only while the setting is on): new feedback on
// the crew's pull requests reaches the Activity page's inbox soon after it's left.
export function startPrWatch(everyMs = 60_000): NodeJS.Timeout {
  const tick = () => { if (prWatchOn()) void checkPullRequests().catch(() => { /* next time */ }); };
  setTimeout(tick, 20_000).unref();
  const t = setInterval(tick, everyMs);
  t.unref();
  return t;
}

// ========== Your pull requests in the repositories you've linked, wherever their branches were made ==========
//
// The watch above follows the worktrees the camp made. This follows you: every pull request
// you opened in a linked repository over the last few weeks, whether its branch lives in a camp
// worktree or in your own checkout. One read (with the GitHub CLI, as you) brings back where each
// stands: what other people have said and which of it is still open, failing checks, conflicts,
// and how many rounds of review it has been through.
//
// It's what the rest of the camp's own initiative is built on: the pull-request trigger starts
// work when one gets new feedback (triggers.service.ts), the morning brief lists them (brief.service.ts), the
// retro reads what reviewers caught (reports.service.ts), and the scoreboard counts rounds and days
// (reports.service.ts). Nothing here writes to GitHub.
//
// What you said yourself is left out, and so is anything a bot said: the crew answers reviews
// under your name, so counting your own comments as news would have it answering itself.
//
// Everyone else's comments are shown and counted, and each says whether its writer is one of the
// repository's own people (member). Anyone at all can comment on a public pull request, so work that
// starts with nobody watching goes by membersOnly() below: what the repository's own people said and
// the checks, and nothing of anyone else's.

export const PULLS_PATH = campFile("pulls.json");
const WINDOW_DAYS = 45;      // pull requests touched since then
const MAX_PULLS = 50;
const SAID_CHARS = 1500;     // of one comment
const HEARD = 30, HEARD_CHARS = 300;

// kind: a review's own summary, a comment on a line (where: the file and line), or a comment on the pull request.
// member: whether GitHub says they're the repository's owner, a member or a collaborator (isReviewer).
// Not there in a copy kept from before it was asked: that isn't known, so it isn't a member's.
export type Said = { who: string; when: string; kind: "review" | "line" | "comment"; where?: string; text: string; member?: boolean };
export type Pull = {
  url: string; number: number; repo: string; link: string; title: string; branch: string; head: string;
  state: "OPEN" | "MERGED" | "CLOSED"; draft: boolean; created: string; merged?: string;
  review: "approved" | "changes" | null;
  conflicts: boolean;
  failing: string[];        // checks that failed on the latest commit, once none are still running
  failedAt?: string;        // when the last of those failed
  pending: number;          // checks still running
  said: Said[];             // what's waiting on you: every open line comment, and whatever was said since your last push
  unresolved: number;       // review threads nobody has resolved
  earlier: number;          // things said before your last push that aren't repeated in `said`
  heard: Said[];            // the latest of everything other people said, resolved or not, each cut short (the retro reads these)
  rounds: number;           // rounds of review: feedback, then a push, is one round
  pushed?: string;          // when its latest commit was made
  cut?: true;               // more was said on it than could be read (pageBack): a reviewer's words may be among what's missing
  mark: string;             // changes when there's new feedback or newly failing checks; empty when nothing waits on you
};
export type Pulls = { fetched: string; login: string; pulls: Pull[]; error?: string };

// ---------- Reading ----------
const PERSON = "author { login __typename } authorAssociation";
const PAGE = "pageInfo { hasPreviousPage startCursor }";
const COMMENTS = `${PAGE} nodes { ${PERSON} createdAt body }`;
const REVIEWS = `${PAGE} nodes { ${PERSON} submittedAt state body }`;
const THREADS = `${PAGE} nodes { id isResolved path line comments(last: 6) { ${COMMENTS} } }`;
const QUERY = `query($q: String!) {
  viewer { login }
  search(type: ISSUE, first: ${MAX_PULLS}, query: $q) {
    nodes {
      ... on PullRequest {
        id number title url state isDraft createdAt mergedAt headRefName headRefOid reviewDecision mergeable
        repository { nameWithOwner }
        comments(last: 40) { ${COMMENTS} }
        reviews(last: 40) { ${REVIEWS} }
        reviewThreads(last: 60) { ${THREADS} }
        commits(last: 60) { nodes { commit { committedDate } } }
        latest: commits(last: 1) { nodes { commit { statusCheckRollup { contexts(first: 60) { nodes { __typename ... on CheckRun { name conclusion status completedAt } ... on StatusContext { context state createdAt } } } } } } }
      }
    }
  }
}`;

// The GraphQL call itself (swapped out in tests). A failure may carry retryAt (epoch ms): when
// GitHub said to come back, for a rate limit.
export type Fetcher = (query: string, search: string) => Promise<any>;
export const ghFetcher: Fetcher = async (query, search) => {
  try {
    // --include: the answer's headers come first, so a rate limit's reset can be read (below).
    return JSON.parse(splitIncluded(await gh(["api", "graphql", "--include", "-f", `query=${query}`, "-f", `q=${search}`], { maxBuffer: 32 * 1024 * 1024 })).body);
  } catch (e: any) {
    if (e?.code === "ENOENT") throw new Error("The GitHub CLI (gh) isn't installed, so your pull requests can't be read from here.");
    if (e instanceof SyntaxError) throw new Error("GitHub's answer couldn't be read.");
    const retryAt = retryAtOf(splitIncluded(String(e?.stdout ?? "")).headers, Date.now());
    throw Object.assign(new Error(String(e?.stderr || e?.message || e).trim().split("\n").slice(-2).join(" ").slice(0, 300)), retryAt ? { retryAt } : {});
  }
};
// What `gh api --include` printed: the status line and headers, then a blank line, then the answer.
export function splitIncluded(out: string): { headers: string; body: string } {
  if (!/^HTTP\/[\d.]+ \d{3}/.test(out)) return { headers: "", body: out };
  const m = /\r?\n\r?\n/.exec(out);
  return m ? { headers: out.slice(0, m.index), body: out.slice(m.index + m[0].length) } : { headers: out, body: "" };
}
// When GitHub said to come back (epoch ms), from an answer's headers: Retry-After (a secondary
// limit, in seconds or as a date), or the rate limit's reset once none of it is left.
export function retryAtOf(headers: string, now: number): number | undefined {
  const h = (name: string) => new RegExp(`^${name}:\\s*(\\S+)`, "im").exec(headers)?.[1];
  const after = retryAfterMs(/^retry-after:[ \t]*(.+)$/im.exec(headers)?.[1], now);
  if (after) return now + after;
  const reset = Number(h("x-ratelimit-reset"));
  return h("x-ratelimit-remaining") === "0" && reset > 0 ? reset * 1000 : undefined;
}

// Only the latest of what was said comes with the list, and anyone can comment on a public pull
// request: enough comments from strangers would push a reviewer's out of view. So an open one with more
// is read further back: its comments and reviews to `stop` (the last push, or what the last read had,
// whichever is older), and every thread nobody has resolved to its start, since all of that waits on you.
// Bounded, for one pull request and for the whole read (left): what's still missing then is said (cut).
const MAX_BACK = 5, MAX_BACK_ALL = 20, BACK = 100;
async function pageBack(n: any, stop: string, fetcher: Fetcher, left: { n: number }) {
  const more = (c: any) => c?.pageInfo?.hasPreviousPage === true && !!c.pageInfo.startCursor;
  const upTo = (c: any, at: string) => more(c) && String((c.nodes ?? []).find((x: any) => x?.[at])?.[at] ?? "~") > stop; // (a review you haven't sent has no time)
  const args = (c: any) => `(last: ${BACK}, before: ${JSON.stringify(String(c.pageInfo.startCursor))})`;
  const add = (to: any, page: any) => { to.nodes = [...(page.nodes ?? []), ...(to.nodes ?? [])]; to.pageInfo = page.pageInfo; };
  for (let round = 0; ; round++) {
    const own = [
      ...(upTo(n.comments, "createdAt") ? [{ key: "comments", ask: `comments${args(n.comments)} { ${COMMENTS} }` }] : []),
      ...(upTo(n.reviews, "submittedAt") ? [{ key: "reviews", ask: `reviews${args(n.reviews)} { ${REVIEWS} }` }] : []),
      ...(more(n.reviewThreads) ? [{ key: "reviewThreads", ask: `reviewThreads${args(n.reviewThreads)} { ${THREADS} }` }] : []),
    ];
    const threads = ((n.reviewThreads?.nodes ?? []) as any[]).filter((t) => !t.isResolved && t.id && more(t.comments)).slice(0, BACK);
    if (!own.length && !threads.length) return;
    if (round >= MAX_BACK || left.n <= 0 || !n.id) { n.cut = true; return; }
    left.n--;
    try {
      const { data } = await fetcher(`query($q: ID!) {
  pr: node(id: $q) { ... on PullRequest { id ${own.map((o) => o.ask).join("\n")} } }
  ${threads.map((t, i) => `t${i}: node(id: ${JSON.stringify(String(t.id))}) { ... on PullRequestReviewThread { comments${args(t.comments)} { ${COMMENTS} } } }`).join("\n  ")}
}`, String(n.id));
      // An answer with a part missing is one that couldn't be read, never the end of what was said.
      if (own.some((o) => !data?.pr?.[o.key]?.pageInfo) || threads.some((_, i) => !data?.[`t${i}`]?.comments?.pageInfo)) { n.cut = true; return; }
      for (const o of own) add(n[o.key], data.pr[o.key]);
      threads.forEach((t, i) => add(t.comments, data[`t${i}`].comments));
    } catch { n.cut = true; return; }
  }
}

// "owner/name" from a remote's address (https or ssh), or nothing if it isn't on github.com.
export function repoOf(remote: string): string | undefined {
  const m = remote.trim().match(/github\.com[:/]+([\w.-]+\/[\w.-]+?)(?:\.git)?\/?$/i);
  return m?.[1];
}
// The repositories behind your linked folders: "owner/name" (lowercase) → the link's name.
export async function linkedRepositories(): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  for (const l of loadLinks()) {
    const repo = repoOf(await tryGit(l.path, ["remote", "get-url", "origin"]));
    if (repo && !out.has(repo.toLowerCase())) out.set(repo.toLowerCase(), l.name);
  }
  return out;
}

const NO_SUMMARY = "(no summary)"; // a review that asked for changes without saying anything itself
const clipSaid = (s: unknown, n = SAID_CHARS) => clip(s, n);

// What changes when there's something new to deal with: the latest thing said, and what's failing on which commit.
const markOf = (said: Said[], failing: string[], head: string) => (said.length || failing.length
  ? createHash("sha1").update(`${said.at(-1)?.when ?? ""}|${failing.length ? `${head}:${[...failing].sort().join(",")}` : ""}`).digest("hex").slice(0, 10) : "");

// A pull request as work that starts with nobody watching may see it: only what the repository's own
// people said, with a mark of its own, so someone else's comment neither starts anything nor makes
// what was already dealt with look new. With nobody else's comments on it, it's the same mark.
export function membersOnly(p: Pull): Pull {
  const said = p.said.filter((s) => s.member), heard = p.heard.filter((s) => s.member);
  return { ...p, said, heard, mark: p.state === "OPEN" ? markOf(said, p.failing, p.head) : "" };
}

// One pull request as GitHub describes it, read into what the camp keeps. me: your login.
export function readPull(n: any, me: string, link: string): Pull {
  const other = (a: any) => !!a?.login && a.__typename !== "Bot" && a.login.toLowerCase() !== me.toLowerCase();
  const commits: string[] = (n.commits?.nodes ?? []).map((c: any) => String(c.commit?.committedDate ?? "")).filter(Boolean).sort();
  const pushed = commits[commits.length - 1] ?? "";
  // The checks are asked of the latest commit only (`latest`): asking each of 60 commits for its checks made the
  // query big enough for GitHub to give up on it (HTTP 504).
  const checks: any[] = (n.latest ?? n.commits)?.nodes?.at(-1)?.commit?.statusCheckRollup?.contexts?.nodes ?? [];
  const pending = checks.filter((c) => (c.__typename === "CheckRun" ? c.status !== "COMPLETED" : /^(PENDING|EXPECTED)$/.test(String(c.state)))).length;
  const failed = checks.filter(checkFailed).map((c) => String(c.name ?? c.context ?? "check"));

  const threads: any[] = n.reviewThreads?.nodes ?? [];
  const lines = (t: any): Said[] => (t.comments?.nodes ?? []).filter((c: any) => other(c.author))
    .map((c: any) => ({ who: c.author.login, when: c.createdAt, kind: "line" as const, where: `${t.path}${t.line ? `:${t.line}` : ""}`, text: clipSaid(c.body), member: isReviewer(c.authorAssociation) }));
  const reviews: Said[] = (n.reviews?.nodes ?? []).filter((r: any) => other(r.author) && (String(r.body ?? "").trim() || r.state === "CHANGES_REQUESTED"))
    .map((r: any) => ({ who: r.author.login, when: r.submittedAt, kind: "review" as const, ...(r.state === "CHANGES_REQUESTED" ? { where: "changes requested" } : {}), text: clipSaid(r.body) || NO_SUMMARY, member: isReviewer(r.authorAssociation) }));
  const comments: Said[] = (n.comments?.nodes ?? []).filter((c: any) => other(c.author) && String(c.body ?? "").trim())
    .map((c: any) => ({ who: c.author.login, when: c.createdAt, kind: "comment" as const, text: clipSaid(c.body), member: isReviewer(c.authorAssociation) }));

  // What's waiting on you: every line comment in a thread nobody has resolved, and whatever was said after your last push.
  const open = threads.filter((t) => !t.isResolved).flatMap(lines);
  const since = [...reviews, ...comments].filter((s) => s.when > pushed);
  const said = [...open, ...since].sort((a, b) => a.when.localeCompare(b.when));
  const everything = [...threads.flatMap(lines), ...reviews, ...comments];

  // A round of review: people say things, then you push. Counted from the two timelines.
  let rounds = 0, talking = false;
  for (const e of [...everything.map((s) => ({ at: s.when, said: true })), ...commits.map((at) => ({ at, said: false }))].sort((a, b) => a.at.localeCompare(b.at))) {
    if (e.said && !talking) rounds++;
    talking = e.said;
  }

  const isOpen = n.state === "OPEN";
  const failing = pending ? [] : failed;
  const failedAt = failing.length ? checks.filter(checkFailed).map((c) => String(c.completedAt ?? c.createdAt ?? "")).sort().at(-1) : "";
  const mark = isOpen ? markOf(said, failing, String(n.headRefOid ?? "")) : "";
  // The latest of what the repository's own people said and of what anyone else did, apart, so a
  // stranger's many comments can't push a reviewer's out of what's kept.
  const byWhen = [...everything].sort((a, b) => a.when.localeCompare(b.when));
  const heard = [...byWhen.filter((s) => s.member).slice(-HEARD), ...byWhen.filter((s) => !s.member).slice(-HEARD)].sort((a, b) => a.when.localeCompare(b.when));
  return {
    url: n.url, number: n.number, repo: n.repository?.nameWithOwner ?? "", link, title: String(n.title ?? ""), branch: String(n.headRefName ?? ""), head: String(n.headRefOid ?? ""),
    state: n.state === "MERGED" ? "MERGED" : isOpen ? "OPEN" : "CLOSED", draft: n.isDraft === true, created: n.createdAt, ...(n.mergedAt ? { merged: n.mergedAt } : {}),
    review: reviewOf(n.reviewDecision),
    conflicts: n.mergeable === "CONFLICTING",
    failing, ...(failedAt ? { failedAt } : {}), pending, said, unresolved: threads.filter((t) => !t.isResolved && lines(t).length).length, earlier: everything.length - said.length,
    heard: heard.map((s) => ({ ...s, text: clipSaid(s.text, HEARD_CHARS) })), rounds, ...(pushed ? { pushed } : {}), ...(n.cut === true ? { cut: true as const } : {}), mark,
  };
}

// ---------- One branch's pull request ----------
// What a run that has just ended has to know of the branch it left (nextmove.service.ts). It's asked
// for by the branch's own name: GitHub's search, which the list above is read with, can be minutes
// behind, and one opened a moment ago would look like none at all.
// unanswered: things the repository's own people said since both your last push and the last thing
// you said yourself, there or in that thread. So what was dealt with isn't counted again, whether
// it was answered with a commit or in words. An approval's own words ask for nothing.
export type BranchPull = { number: number; url: string; state: Pull["state"]; head: string; mine: boolean; unanswered: number };
const BRANCH_QUERY = (repo: string) => `query($q: String!) {
  viewer { login }
  repository(owner: ${JSON.stringify(repo.split("/")[0])}, name: ${JSON.stringify(repo.split("/")[1])}) {
    isFork
    pullRequests(headRefName: $q, first: 5, orderBy: { field: CREATED_AT, direction: DESC }) {
      nodes {
        number url state headRefOid isCrossRepository author { login }
        comments(last: 40) { ${COMMENTS} }
        reviews(last: 40) { ${REVIEWS} }
        reviewThreads(last: 60) { ${THREADS} }
        commits(last: 1) { nodes { commit { committedDate } } }
      }
    }
  }
}`;
function unansweredIn(n: any, me: string): number {
  const isMe = (x: any) => String(x?.author?.login ?? "").toLowerCase() === me.toLowerCase();
  const theirs = (x: any) => !!x?.author?.login && x.author.__typename !== "Bot" && !isMe(x) && isReviewer(x.authorAssociation);
  const nodes = (c: any): any[] => c?.nodes ?? [];
  const pushed = String(nodes(n.commits).at(-1)?.commit?.committedDate ?? "");
  const threads = nodes(n.reviewThreads);
  const spoke = [...nodes(n.comments), ...nodes(n.reviews), ...threads.flatMap((t) => nodes(t.comments))]
    .filter(isMe).map((x) => String(x.createdAt ?? x.submittedAt ?? ""));
  const since = [pushed, ...spoke].sort().at(-1)!;
  return threads.filter((t) => !t.isResolved && theirs(nodes(t.comments).at(-1)) && nodes(t.comments).at(-1).createdAt > pushed).length
    + nodes(n.reviews).filter((r) => theirs(r) && r.submittedAt > since && r.state !== "APPROVED" && (r.state === "CHANGES_REQUESTED" || String(r.body ?? "").trim())).length
    + nodes(n.comments).filter((c) => theirs(c) && c.createdAt > since && String(c.body ?? "").trim()).length;
}
// The branch's pull request in `repo` ("owner/name"): the open one, else the newest. null when GitHub
// says there is none, and undefined when that can't be told: you've turned the watch on pull requests
// off, GitHub gave no answer or is being left alone, or the branch may go to another repository (a fork).
export async function pullOfBranch(repo: string, branch: string, fetcher: Fetcher = ghFetcher): Promise<BranchPull | null | undefined> {
  if (!prWatchOn() || pullsBackoff.waiting()) return undefined;
  const data = await fetcher(BRANCH_QUERY(repo), branch).then((r) => r?.data, () => undefined);
  const me = String(data?.viewer?.login ?? ""), found = data?.repository?.pullRequests?.nodes;
  if (!me || !Array.isArray(found) || data.repository.isFork !== false) return undefined;
  const here = found.filter((n: any) => n && !n.isCrossRepository);
  const n = here.find((x: any) => x.state === "OPEN") ?? here[0];
  if (!n) return found.length ? undefined : null;
  return {
    number: n.number, url: String(n.url), state: n.state === "MERGED" ? "MERGED" : n.state === "OPEN" ? "OPEN" : "CLOSED", head: String(n.headRefOid ?? ""),
    mine: String(n.author?.login ?? "").toLowerCase() === me.toLowerCase(), unanswered: n.state === "OPEN" ? unansweredIn(n, me) : 0,
  };
}

// ---------- The camp's copy ----------
const none = (): Pulls => ({ fetched: "", login: "", pulls: [] });
// A read that changed nothing isn't written: when it was read is kept here instead.
let readAt = "";
export function pulls(): Pulls {
  const p = readJsonOr(PULLS_PATH, none()) as Pulls;
  const known = p && Array.isArray(p.pulls) ? p : none();
  return readAt > known.fetched ? { ...known, fetched: readAt } : known;
}

// While GitHub is failing, it's left alone for a while before it's asked again: two minutes after
// the first failure, doubling to fifteen, or until a rate limit resets. Every caller (the ticks,
// the triggers, the page, the brief) is told what was known, with why it couldn't be read.
export const pullsBackoff = new Backoff(2 * 60_000, 15 * 60_000);

// Read them again now. A failed read keeps what was known and says why.
let reading: Promise<Pulls> | null = null;
export function checkPulls(fetcher: Fetcher = ghFetcher, now = new Date()): Promise<Pulls> {
  return (reading ??= (async () => {
    const before = pulls();
    if (pullsBackoff.waiting()) return before;
    try {
      const repos = await linkedRepositories();
      if (!repos.size) return savePulls({ fetched: now.toISOString(), login: before.login, pulls: [] }, before);
      const since = new Date(now.getTime() - WINDOW_DAYS * 86_400_000).toISOString().slice(0, 10);
      const data = await fetcher(QUERY, `is:pr author:@me ${[...repos.keys()].map((r) => `repo:${r}`).join(" ")} updated:>=${since} sort:updated-desc`);
      if (data?.errors?.length && !data?.data?.search) throw new Error(String(data.errors[0]?.message ?? "GitHub refused the request.").slice(0, 300));
      const me = String(data?.data?.viewer?.login ?? "");
      const nodes = ((data?.data?.search?.nodes ?? []) as any[]).filter((n) => n?.url && repos.has(String(n.repository?.nameWithOwner ?? "").toLowerCase()));
      const dayAgo = (at: string | number) => new Date(new Date(at).getTime() - 86_400_000).toISOString(); // (a day's margin: a trigger may look less often than this reads)
      const last = [dayAgo(now.getTime()), ...(before.fetched ? [dayAgo(before.fetched)] : [])].sort()[0], left = { n: MAX_BACK_ALL };
      for (const n of nodes) if (n.state === "OPEN") await pageBack(n, [last, String(((n.commits?.nodes ?? []) as any[]).map((c) => String(c.commit?.committedDate ?? "")).sort().at(-1) ?? "")].sort()[0], fetcher, left);
      const list = nodes.map((n) => readPull(n, me, repos.get(n.repository.nameWithOwner.toLowerCase())!));
      pullsBackoff.succeeded();
      return savePulls({ fetched: now.toISOString(), login: me, pulls: list }, before);
    } catch (e: any) {
      pullsBackoff.failed(e?.retryAt, now.getTime());
      return savePulls({ ...before, error: String(e?.message ?? e).slice(0, 300) }, before);
    }
  })().finally(() => { reading = null; }));
}
function savePulls(next: Pulls, before: Pulls): Pulls {
  const same = (p: Pulls) => JSON.stringify({ ...p, fetched: "" });
  if (same(next) === same(before)) { if (next.fetched > readAt) readAt = next.fetched; return next; }
  writeJsonAtomic(PULLS_PATH, next);
  readAt = "";
  emit({ type: "changed", what: "prs" });
  return next;
}
// What's known, read again first if it's older than `maxAgeMs`.
export async function freshPulls(maxAgeMs: number, fetcher: Fetcher = ghFetcher): Promise<Pulls> {
  const p = pulls();
  return p.fetched && Date.now() - new Date(p.fetched).getTime() < maxAgeMs ? p : checkPulls(fetcher);
}

// ---------- What stands where ----------
// Something on it is waiting for you.
export const waitsOnYou = (p: Pull) => p.state === "OPEN" && (!!p.mark || p.conflicts || p.review === "changes");
// It could be merged as it stands: approved, nothing failing or running, nothing open.
export const readyToMerge = (p: Pull) => p.state === "OPEN" && !p.draft && p.review === "approved" && !p.conflicts && !p.failing.length && !p.pending && !p.unresolved;
// Where it stands, in a few words.
export function pullSays(p: Pull): string {
  if (p.state !== "OPEN") return p.state.toLowerCase();
  // Said on the pull request itself since your last push (a bare "changes requested" is already said above).
  const since = p.said.filter((s) => s.kind === "comment" || (s.kind === "review" && s.text !== NO_SUMMARY)).length;
  const bits = [
    p.conflicts ? "conflicts with its base" : "",
    p.failing.length ? plural(p.failing.length, "failing check") : "",
    p.review === "changes" ? "changes requested" : "",
    p.unresolved ? plural(p.unresolved, "open comment thread") : "",
    since ? plural(since, "new comment") : "",
    !p.failing.length && p.pending ? "checks running" : "",
  ].filter(Boolean);
  if (bits.length) return bits.join(", ");
  return readyToMerge(p) ? "approved, ready to merge" : p.draft ? "a draft" : p.review === "approved" ? "approved" : "waiting for review";
}

// What's waiting on a pull request, written out for whoever will deal with it. Other people
// wrote every word of it: whoever reads it is told so where it's used (triggers.service.ts).
export const OUTSIDE = " (from outside the repository)";
export function feedbackText(p: Pull): string {
  const from = (s: Said) => `${s.who}${s.member ? "" : OUTSIDE}`;
  const parts: string[] = [];
  if (p.failing.length) parts.push("Failing checks on the latest commit:\n" + p.failing.map((c) => `- ${c}`).join("\n"));
  const of = (kind: Said["kind"]) => p.said.filter((s) => s.kind === kind);
  if (of("line").length) parts.push("Comments on lines, in threads nobody has resolved:\n" + of("line").map((s) => `- ${s.where} — ${from(s)}: ${s.text}`).join("\n"));
  if (of("review").length) parts.push("Reviews since the last push:\n" + of("review").map((s) => `- ${from(s)}${s.where ? ` (${s.where})` : ""}: ${s.text}`).join("\n"));
  if (of("comment").length) parts.push("Comments on the pull request since the last push:\n" + of("comment").map((s) => `- ${from(s)}: ${s.text}`).join("\n"));
  if (p.conflicts) parts.push("It also conflicts with its base branch.");
  if (p.earlier) parts.push(`(${p.earlier} earlier ${p.earlier === 1 ? "comment isn't" : "comments aren't"} repeated here: they were made before the last push, in threads since resolved or already answered.)`);
  return parts.join("\n\n");
}

// The conversation that worked on a pull request, if there is one: it mentions the pull
// request's address, or it's working on the ticket the branch or title is named for. The latest
// one wins. expedition: its last run (what a follow-up replies to).
export function conversationOf(p: Pick<Pull, "url" | "branch" | "title">, turns: readonly Turn[] = allTurns()): { thread: string; expedition: string } | undefined {
  const known = new Set(history().conversations.map((c) => c.id));
  const address = new RegExp(`${p.url.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?!\\d)`);
  const names = `${p.branch} ${p.title}`.toLowerCase();
  let hit: Turn | undefined;
  for (const t of turns) {
    if (!known.has(t.thread)) continue;
    if (address.test(t.task) || address.test(t.reply) || (t.jira && new RegExp(`(^|[^a-z0-9])${t.jira.toLowerCase()}(?![0-9])`).test(names))) hit = t;
  }
  if (!hit) return undefined;
  const mine = turns.filter((t) => t.thread === hit!.thread);
  const last = [...mine].reverse().find((t) => !t.aside) ?? mine[mine.length - 1];
  return { thread: hit.thread, expedition: last.expedition };
}
