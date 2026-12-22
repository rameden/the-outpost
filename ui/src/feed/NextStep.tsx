// Where a conversation's branch stands, and the one thing to do next.
//
// Work that changes a repository goes through the same stages every time: the crew works, the
// changes are committed, a pull request is opened, it's reviewed, it's merged. This strip sits
// under the conversation's title, says which stage its branch is at, and offers the next step
// as the one main button (Commit, Pull request, Bring in feedback, Resume, Remove the worktree),
// with the others behind "More". Nothing here happens by itself: every step is your click.

import { useCallback, useEffect, useState } from "react";
import { api, errorText } from "../services/api.service.ts";
import { CAMP_SAYS, SAME_TWICE, sendOnce } from "../services/sendonce.service.ts";
import { Confirm } from "../components/Confirm.tsx";
import { NextStep as NextStepPart, type NextStepAction, type WorkStage } from "../parts/parts.tsx";
import { plural } from "../utils/format.ts";
import { Presence } from "../components/Presence.tsx";
import type { CampState, WorkspaceStatus } from "../types/camp.ts";
import { CommitDialog } from "./CommitDialog.tsx";
import { ScribeMark } from "./hooks/useScribeDraft.tsx";
import { REPO_CHANGED, sayRepoChanged } from "../services/bus.service.ts";
import { OverlayBoundary } from "../components/ErrorBoundary.tsx";
import { bringFeedback, PrDialog } from "./Workspaces.tsx";

import { w } from "../utils/words.ts";
type Pr = CampState["prs"][number];
// The stages themselves (Work, Commit, Pull request, Review, Merged) and which one each of these is at are the part's.
export type Stage = WorkStage;

export function prSays(p: Pr): string {
  if (p.state === "MERGED") return "merged";
  if (p.state === "CLOSED") return "closed";
  const bits = [
    p.conflicts ? "conflicts with its base" : "",
    p.failing ? `${p.failing} failing ${plural(p.failing, "check")}` : "",
    p.review === "changes" ? "changes requested" : p.review === "approved" ? "approved" : "",
    p.comments ? `${p.comments} ${plural(p.comments, "comment")}` : "",
    !p.failing && p.pending ? "checks running" : "",
  ].filter(Boolean);
  return bits.join(" · ") || "open, nothing waiting";
}
const hasFeedback = (p: Pr) => p.conflicts || p.failing > 0 || p.comments > 0 || p.review === "changes";

// running: something is working in the conversation now. ok: its last run finished cleanly.
// st: the worktree as it stands (null until it's been looked at). pr: its pull request, if the camp has seen one.
// A pull request opened from another branch (pr.elsewhere) is where the work went: what's left in
// the worktree isn't headed for it, so while it's open it's the stage, not the leftovers.
export function stageOf(o: { running: boolean; ok: boolean; st: { changed: number; commits: number; ahead?: number } | null; pr?: Pr }): Stage {
  if (o.running) return "working";
  if (o.pr?.state === "MERGED") return "merged";
  if (!o.ok) return "failed";
  const away = o.pr?.state === "OPEN" && !!o.pr.elsewhere;
  if (o.st && o.st.changed > 0 && !away) return "changes";
  if (o.pr?.state === "OPEN" && !away && o.st && (o.st.ahead ?? 0) > 0) return "unpushed"; // the reviewers can't see it until it's pushed
  if (o.pr?.state === "OPEN") return hasFeedback(o.pr) && o.pr.attention ? "feedback" : "open";
  if (o.pr?.state === "CLOSED") return "closed";
  if (o.st && o.st.commits > 0) return "committed";
  return "clean";
}

export type Place = { link: string; path: string; branch: string; base?: string; created?: boolean };
type Action = "commit" | "push" | "pr" | "feedback" | "resume" | "remove";
const LABEL: Record<Action, string> = { commit: "Commit…", push: "Push", pr: "Pull request…", feedback: "Bring in feedback", resume: "Resume", remove: "Remove the worktree" };

// ws: the worktree the conversation works in (none: it works in your own checkout, where only a failed run has a next step).
// title: the conversation's. ticket: its Jira or Linear key. lastRun: its latest run (what the commit and pull request dialogs follow).
// With work in several repositories: repo names the one this strip is about, others says how many
// more there are (and opens the Files panel, where each has its own). compact: one of those, on its
// row in Files: no stages, no branch (the row has it), and nothing while the crew is working.
// refresh/onChanged: look again when it changes; say when a click here changed a worktree.
export function NextStep({ ws, pr, running, status, title, ticket, lastRun, repo, others: elsewhere, compact, refresh = 0, onChanged }: {
  ws?: Place; pr?: Pr; running: boolean; status: string; title: string; ticket?: string; lastRun?: string;
  repo?: string; others?: { count: number; onShow: () => void }; compact?: boolean; refresh?: number; onChanged?: () => void;
}) {
  const [st, setSt] = useState<{ branch: string; changed: number; commits: number; exists: boolean; ahead?: number } | null>(null);
  const [unread, setUnread] = useState(false); // the last look got no answer: what's here isn't known, which isn't "nothing"
  const [looks, setLooks] = useState(0);
  const [open, setOpen] = useState<"commit" | "pr" | "remove" | null>(null);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState("");
  const close = useCallback(() => setOpen(null), []);
  const changed = () => (onChanged ? onChanged() : setLooks((n) => n + 1));

  // Look at the worktree when the conversation changes (a run ends), its pull request does, or you've just done something.
  const stamp = `${ws?.path ?? ""}|${running}|${status}|${pr?.checked ?? ""}|${looks}|${refresh}`;
  useEffect(() => {
    if (!ws) { setUnread(false); return setSt(null); }
    let gone = false;
    const q = new URLSearchParams({ link: ws.link, path: ws.path, ...(ws.base ? { base: ws.base } : {}) });
    api<WorkspaceStatus>(`/api/repo/status?${q}`).then((s) => { if (!gone) { setSt(s); setUnread(false); } }, () => { if (!gone) { setSt(null); setUnread(true); } });
    return () => { gone = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [stamp]);
  // What your last click came to is said in place of the stage, until things move on by themselves.
  useEffect(() => { setNote(""); }, [pr?.checked, pr?.state, status, running]);
  // A click on the run's own card (Workspaces.tsx) changed this worktree: look again.
  useEffect(() => {
    const hear = (ev: Event) => { if (ws && (ev as CustomEvent<{ path: string }>).detail.path === ws.path) setLooks((n) => n + 1); };
    window.addEventListener(REPO_CHANGED, hear);
    return () => window.removeEventListener(REPO_CHANGED, hear);
  }, [ws]);

  const ok = status === "done";
  if (!ws && (running || ok)) return null; // nothing to step through
  if (ws && st && !st.exists && pr?.state !== "OPEN") return null; // the worktree is gone (an open pull request from it goes on)
  // On its row in Files while the crew works, the strip under the title says so, once: a row stays
  // only to offer its pull request's feedback, which goes to the crew as they work.
  const feedbackOnly = !!compact && running;
  if (feedbackOnly && !(pr?.state === "OPEN" && hasFeedback(pr))) return null;
  const stage = feedbackOnly ? (pr?.attention ? "feedback" : "open") : stageOf({ running, ok, st, pr });
  const branch = st?.branch || ws?.branch || "";
  // Its pull request is on another branch: say which, and what's left here that isn't in it.
  const away = pr?.elsewhere ? ` It's on ${pr.branch}${st?.changed ? `; ${st.changed} uncommitted ${plural(st.changed, "file")} here ${st.changed === 1 ? "isn't" : "aren't"} in it` : ""}.` : "";

  const says: Record<Stage, string> = {
    working: `The ${w("crew")} is working.`,
    failed: `The last ${w("expedition")} ended as ${status === "running" ? "interrupted" : status.replace(/_/g, " ")}.`,
    changes: `${st?.changed} uncommitted ${plural(st?.changed ?? 0, "file")}.`,
    committed: `${st?.commits} ${plural(st?.commits ?? 0, "commit")}, and no pull request yet.`,
    unpushed: pr ? `${st?.ahead} ${plural(st?.ahead ?? 0, "commit")} not pushed to pull request #${pr.number} yet.` : "",
    feedback: pr ? `Pull request #${pr.number}: ${prSays(pr)}.${away}` : "",
    open: pr ? `Pull request #${pr.number}: ${prSays(pr)}.${away}` : "",
    merged: pr ? `Pull request #${pr.number} was merged.` : "",
    closed: pr ? `Pull request #${pr.number} was closed without merging.` : "",
    clean: st || !ws ? "Nothing has changed here yet." : unread ? "" : "Looking at what has changed here…",
  };
  const told = unread && !running ? `${says[stage]} Couldn't find out what has changed here.`.trim() : says[stage];
  const next: Action | null = stage === "failed" ? (lastRun ? "resume" : null) : stage === "changes" ? "commit" : stage === "committed" ? "pr" : stage === "unpushed" ? "push" : stage === "feedback" ? "feedback"
    : stage === "merged" && ws?.created && st ? "remove" : null;
  // Everything else that can be done from where it stands.
  const others = (ws ? [
    st && st.changed > 0 ? "commit" : null,
    st && (st.ahead ?? 0) > 0 && !pr?.elsewhere ? "push" : null,
    st && st.commits > 0 && !st.changed && pr?.state !== "MERGED" && !pr?.elsewhere ? "pr" : null,
    pr?.state === "OPEN" && hasFeedback(pr) ? "feedback" : null,
    ws.created && !running && st?.exists ? "remove" : null,
  ] : []).filter((a): a is Action => !!a && a !== next && (!feedbackOnly || a === "feedback"));

  async function act(a: Action) {
    setNote("");
    if (a === "commit" || a === "pr" || a === "remove") return setOpen(a);
    setBusy(true);
    try {
      if (a === "feedback" && ws) setNote(await bringFeedback(ws, running ? undefined : lastRun, title));
      if (a === "resume") await sendOnce("/api/send", { resume: lastRun }, CAMP_SAYS);
      if (a === "push" && ws) { const r = await sendOnce<{ pushed: string }>("/api/repo/push", { link: ws.link, path: ws.path }, SAME_TWICE); setNote(`Pushed ${r.pushed}.`); sayRepoChanged(ws.path); changed(); }
    } catch (e) { setNote(errorText(e)); }
    setBusy(false);
  }
  async function remove() {
    if (!ws) return;
    setBusy(true);
    try { await api("/api/repo/remove", { link: ws.link, path: ws.path }); setOpen(null); sayRepoChanged(ws.path); changed(); }
    catch (e) { setOpen(null); setNote(errorText(e)); }
    setBusy(false);
  }
  const hint: Record<Action, string> = {
    commit: "Commit everything in this worktree to its branch",
    push: "Push the new commits to where this branch already goes, so its pull request has them",
    pr: pr?.state === "OPEN" ? "Change this pull request's title and description" : "Push the branch and open a pull request, with the description drafted from the record",
    feedback: "Read the review comments and failing checks into the message box, for you to send on",
    resume: `Start again from what the last ${w("expedition")} had done, without redoing finished work`,
    remove: "Remove this worktree's folder (its branch is kept). It stays if it has uncommitted changes, or files git ignores that would be lost.",
  };

  // A step as the part takes it: its words (with the Scribe's mark while it drafts that one), its hint, and what it does.
  const step = (a: Action, label: string): NextStepAction => ({
    label: <>{label}{ws && (a === "commit" || a === "pr") && <ScribeMark kind={a} path={ws.path} />}</>, hint: hint[a], onClick: () => act(a),
  });
  const more = others.map((a) => step(a, a === "pr" && pr?.state === "OPEN" ? "Update the pull request…" : LABEL[a]));
  const again: NextStepAction | null = unread && !running ? { label: "Look again", hint: "Ask git once more what has changed in this worktree", onClick: changed } : null;
  return (
    <>
      <NextStepPart stage={stage} says={note || told} label={repo ? `Where the work in ${repo} stands` : undefined} stages={!!ws}
        repo={repo} branch={branch} path={ws?.path} prUrl={pr?.url} others={elsewhere} compact={compact} busy={busy}
        next={next ? step(next, LABEL[next]) : again ?? undefined}
        more={next && again ? [...more, again] : more} />
      {open === "commit" && ws && st && (
        <CommitDialog w={ws} expId={lastRun} branch={branch} changed={st.changed} onClose={close}
          onDone={(commit) => { setOpen(null); setNote(`Committed: ${commit}`); changed(); }} />
      )}
      {open === "pr" && ws && (
        <OverlayBoundary name="The pull request" onClose={close}><PrDialog w={ws} expId={lastRun} onClose={close}
          onDone={(r) => { setOpen(null); setNote(`${r.updated ? "Pull request updated" : "Pull request opened"}: ${r.url}${r.jira || r.linear ? ` · ${r.jira ?? r.linear}` : ""}`); changed(); }} /></OverlayBoundary>
      )}
      <Presence>{open === "remove" && ws && (
        <Confirm title="Remove this worktree?" action="Remove the worktree" danger busy={busy} onConfirm={remove} onCancel={close}>
          <p>The folder <code>{ws.path}</code> is removed. Its branch, <code>{branch}</code>, stays in the repository.</p>
          <p className="meta">It stays if it has uncommitted changes, or files git ignores that would be lost.</p>
        </Confirm>
      )}</Presence>
    </>
  );
}

// The strip under a conversation's title: one, however many repositories the work spans. With
// several, it's about the one that most wants something from you (feedback, then uncommitted
// changes, then commits to push or open a pull request for), named; the others are each on their
// row in Files (FilesPanel's rootExtra, a compact NextStep).
// A pull request the conversation has moved on from (its worktree isn't one of these any more) is
// still watched: it gets a line of its own here while there's something new on it.
const URGENCY: Stage[] = ["feedback", "failed", "changes", "unpushed", "committed", "open", "working", "merged", "closed", "clean"];
type Status = WorkspaceStatus | null;
export function WorkStrip({ conversation, ...o }: Strip & { conversation?: string }) {
  const past = o.prs.filter((p) => conversation && p.conversation === conversation && p.state === "OPEN" && p.attention && !o.worktrees.some((w) => w.path === p.path));
  return (
    <>
      <LeadStrip {...o} />
      {past.map((p) => <NextStep key={p.url} compact ws={{ link: p.link, path: p.path, branch: p.branch }} pr={p} repo={p.link} running={o.running} status="done"
        title={o.title} ticket={o.ticket} lastRun={o.lastRun} refresh={o.refresh} onChanged={o.onChanged} />)}
    </>
  );
}
type Strip = {
  worktrees: Place[]; prs: Pr[]; running: boolean; status: string; title: string; ticket?: string; lastRun?: string;
  refresh?: number; onChanged?: () => void; onShowRepos: () => void;
};
function LeadStrip({ worktrees, prs, running, status, title, ticket, lastRun, refresh = 0, onChanged, onShowRepos }: Strip) {
  const [sts, setSts] = useState<Record<string, Status>>({});
  const many = worktrees.length > 1;
  const stamp = `${worktrees.map((w) => w.path).join(",")}|${running}|${status}|${prs.map((p) => p.checked).join(",")}|${refresh}`;
  useEffect(() => {
    if (!many) return;
    let gone = false;
    Promise.all(worktrees.map((w) => {
      const q = new URLSearchParams({ link: w.link, path: w.path, ...(w.base ? { base: w.base } : {}) });
      return api<WorkspaceStatus>(`/api/repo/status?${q}`).then((s): Status => s, (): Status => null);
    })).then((all) => { if (!gone) setSts(Object.fromEntries(worktrees.map((w, i) => [w.path, all[i]]))); });
    return () => { gone = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [stamp]);

  const prOf = (w: Place) => prs.find((p) => p.path === w.path);
  const common = { running, status, title, ticket, lastRun, refresh, onChanged };
  if (!worktrees.length) return <NextStep {...common} />;
  if (!many) return <NextStep ws={worktrees[0]} pr={prOf(worktrees[0])} {...common} />;
  const here = worktrees.filter((w) => sts[w.path]?.exists !== false || prOf(w)?.state === "OPEN");
  if (!here.length) return null;
  // One git gave no answer about (null) comes just ahead of one that's known to have nothing in it.
  const rank = (w: Place) => {
    const stage = stageOf({ running, ok: status === "done", st: sts[w.path] ?? null, pr: prOf(w) });
    return URGENCY.indexOf(stage) - (stage === "clean" && sts[w.path] === null ? 0.5 : 0);
  };
  const lead = here.reduce((a, b) => (rank(b) < rank(a) ? b : a));
  return <NextStep key={lead.path} ws={lead} pr={prOf(lead)} repo={lead.link} others={{ count: here.length - 1, onShow: onShowRepos }} {...common} />;
}
