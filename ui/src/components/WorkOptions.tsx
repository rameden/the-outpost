import { Suspense, useEffect, useRef, useState } from "react";
import type { RepoInfo } from "../types/camp.ts";
import { cx } from "../utils/format.ts";
import { LEFT_OUT, USED, branchOf, isNewWork, workingOn, type WorkChoice } from "../utils/workIn.ts";
import { Button, Icon, LinkButton, WorkCard, WorkChoices, WorkPick } from "../parts/parts.tsx";
import { lazyView } from "../services/build.service.ts";
import { ZoneBoundary } from "./ErrorBoundary.tsx";
import { WorktreePicker } from "./WorktreePicker.tsx";

import { w } from "../utils/words.ts";
// The branch picker is behind a branch's name in this panel, which the first screen doesn't show: it's
// fetched as the panel opens, so it's here by the time the name is pressed.
export const BranchPicker = lazyView(() => import("./BranchPicker.tsx").then((m) => ({ default: m.BranchPicker })));
// The + menu's "Where to work" panel: a card for each folder. Each card answers two questions, in
// order: is the folder used at all (the switch), and if it's a git repository, where in it the crew
// works (your checkout, or a worktree: a new one or one that exists). Switching your checkout's branch is an
// action, not a choice, so it sits behind the branch name rather than in the list.
// canLeaveOut: these are a project's folders, which a conversation there gets unless it's started without them.
// without: for a follow-up, the folders its conversation is without.
// working: for a follow-up, the branch its conversation works on in a repository, when that's a worktree.
// A follow-up (locked) keeps working where it was: all that can change is whether a folder is part of
// the conversation, so each card says where it works and offers only the switch.
// plain: the project's folders that aren't git repositories: each can be used or left out.
// onPickAll: leave every folder out in one go, or bring them all back.
// optIn: outside a project, where nothing is used until it's switched on.
// fold: there are many folders, so each card is folded to its name and what it's on, and opens for its choices (one at a time).
export function WorkOptions({ repos, choice, locked, onPick, onBranch, canLeaveOut, without, plain = [], onPickAll, optIn, working, fold }: {
  fold?: boolean;
  working?: Record<string, string>; canLeaveOut?: boolean; without?: string[]; plain?: string[]; onPickAll?: (value: "" | "none") => void; optIn?: boolean;
  repos: RepoInfo[]; choice: WorkChoice; locked: boolean; onPick: (link: string, value: string) => void;
  onBranch?: (link: string, name: string, create: boolean) => Promise<void>;
}) {
  // For each repository, what's unfolded under its choices: the branch box, or the worktree box.
  const [unfolded, setUnfolded] = useState<Record<string, "branch" | "worktrees" | undefined>>({});
  useEffect(() => { if (onBranch) void BranchPicker.preload(); }, [onBranch]);
  const unfold = (link: string, what: "branch" | "worktrees") => setUnfolded((u) => ({ ...u, [link]: u[link] === what ? undefined : what }));
  // Where a folder worked before it was switched off, so switching it back on puts it there again.
  const before = useRef<Record<string, string>>({});
  // Where a follow-up's conversation works in a folder (its worktree, or the linked checkout), and
  // how it stands there now: that, or out of it. A folder brought back picks up where it worked.
  const home = (link: string) => repos.find((r) => r.link === link)?.worktrees.find((w) => w.branch === working?.[link])?.path ?? "";
  const stands = (link: string) => (without?.includes(link) ? LEFT_OUT : home(link));
  const valueOf = (link: string) => (!locked ? choice[link] ?? "" : choice[link] === LEFT_OUT ? LEFT_OUT : choice[link] === USED ? home(link) : stands(link));
  const every = [...repos.map((r) => r.link), ...plain];
  const allOut = every.length > 0 && every.every((l) => valueOf(l) === LEFT_OUT);
  const inUse = every.filter((l) => valueOf(l) !== LEFT_OUT).length;
  const switchable = (link: string) => !!(canLeaveOut || locked || optIn || valueOf(link) === LEFT_OUT);
  const use = (link: string, on: boolean) => {
    if (!on) { before.current[link] = valueOf(link); return onPick(link, LEFT_OUT); }
    onPick(link, locked ? home(link) : before.current[link] ?? "");
  };
  const offNote = (link: string) => (locked && stands(link) !== LEFT_OUT ? `Taken out from this message on: the ${w("crew")} is given nothing from it.`
    : locked ? "Not part of this conversation. Turn it on to bring it in." : `Not used: the ${w("crew")} is given nothing from it.`);
  const bulk = !!(canLeaveOut && onPickAll && (optIn ? inUse > 1 : every.length > 1));
  const showPlain = canLeaveOut || locked || plain.some((l) => valueOf(l) === LEFT_OUT);
  const [opened, setOpened] = useState<string | null>(null);
  // The switch's tip: what it's doing now, and what pressing it does.
  const useTip = (link: string, on: boolean) => (on ? `In use. Turn off to give the ${w("crew")} nothing from links/${link}.` : `Not used. Turn on to use links/${link}.`);
  // What every card shares: folded, its name and what it's on are the button that opens it (one at a time); the switch, where the folder can be left out.
  const card = (link: string, off: boolean, now: string, marked: boolean) => ({
    name: link, on: !off, now: fold && now ? now : undefined, changed: marked,
    ...(fold ? { open: opened === link, onFold: () => setOpened((o) => (o === link ? null : link)) } : {}),
    ...(switchable(link) ? { onUse: (on: boolean) => use(link, on), useTitle: useTip(link, !off) } : {}),
  });
  return (
    <>
      <div className="fly-list work-list">
        {repos.map((r) => {
          const value = valueOf(r.link);
          const off = value === LEFT_OUT;
          const open = unfolded[r.link];
          const inWorktree = !!value && !isNewWork(value) && value !== USED && !off;
          const picked = inWorktree ? r.worktrees.find((w) => w.path === value) : undefined;
          const there = locked ? home(r.link) : "";
          // What the worktree row is on: the one picked, or the new one's branch.
          const wtName = picked?.branch ?? (isNewWork(value) ? branchOf(value) || "new branch" : "");
          // The branch your checkout is on; with a way to switch it, the name is the way in.
          const branch = onBranch ? (
            <Button small className="work-val work-branch-btn" aria-expanded={open === "branch"} aria-label={`Switch the branch of your checkout of ${r.link} (now ${r.branch})`}
              title="Switch your checkout to another branch, or make a new one" onClick={() => unfold(r.link, "branch")}>
              <span>{r.branch}</span><Icon name={open === "branch" ? "chevronUp" : "chevron"} />
            </Button>
          ) : <span className="work-val mono">{r.branch}</span>;
          const picker = open === "branch" && onBranch && <ZoneBoundary name="The branch picker"><Suspense fallback={null}><BranchPicker r={r} onBranch={onBranch} onClose={() => unfold(r.link, "branch")} /></Suspense></ZoneBoundary>;
          return (
            <WorkCard key={r.link} icon="branch" tag={r.access !== "write" ? "read-only" : undefined}
              {...card(r.link, off, off ? "not used" : (locked && there && working?.[r.link]) || workingOn(r, value), !off && (locked ? !!there : !!value))}
              note={off && !optIn && !(fold && opened !== r.link) ? offNote(r.link) : undefined}>
              {(fold && opened !== r.link) || off ? null
                : locked ? (
                  <>
                    <div className="work-fixed">
                      <span className="work-fixed-name">{there ? "Its own worktree" : "Branch"}</span>
                      {there ? <span className="work-val mono" title={there}>{working?.[r.link]}</span> : branch}
                    </div>
                    {!there && picker}
                  </>
                ) : (
                  <WorkChoices label={`Where to work in ${r.link}`}>
                    <WorkPick on={value === ""} name="Branch" title={`Your own checkout of ${r.link}, on the branch beside it: the ${w("crew")}'s changes land where you work`} onPick={() => onPick(r.link, "")} after={branch} />
                    {picker}
                    {(r.access === "write" || r.worktrees.length > 0) && (
                      <WorkPick on={inWorktree || isNewWork(value)} name="Worktree" title={`A folder of its own: a new branch made from ${r.branch}, or a worktree that's there already. Your checkout isn't touched.`}
                        onPick={() => (inWorktree || isNewWork(value) ? undefined : r.access === "write" ? onPick(r.link, "new") : unfold(r.link, "worktrees"))}
                        after={
                          <Button small className="work-val work-branch-btn" aria-expanded={open === "worktrees"}
                            aria-label={`Pick or make a worktree of ${r.link}${wtName ? ` (now ${wtName})` : ""}`}
                            title={r.worktrees.length ? `Pick one of the ${r.worktrees.length} worktrees, or make a new one` : "Make a new worktree, on a branch named for the request or one you name"}
                            onClick={() => unfold(r.link, "worktrees")}>
                            <span className={cx(!wtName && "work-hint")}>{wtName || (r.worktrees.length ? `${r.worktrees.length} existing` : "new")}</span>
                            <Icon name={open === "worktrees" ? "chevronUp" : "chevron"} />
                          </Button>
                        } />
                    )}
                    {open === "worktrees" && <WorktreePicker r={r} value={value} onPick={(v) => onPick(r.link, v)} onClose={() => unfold(r.link, "worktrees")} />}
                  </WorkChoices>
                )}
            </WorkCard>
          );
        })}
        {/* The project's folders that aren't repositories: nothing to branch, but each can still be left out. */}
        {showPlain && plain.map((l) => {
          const off = valueOf(l) === LEFT_OUT;
          return (
            <WorkCard key={l} icon="folder" {...card(l, off, off ? "not used" : "", false)}
              note={!(fold && opened !== l) && !(off && optIn) ? (off ? offNote(l) : "Used as it is (not a git repository, so no branch to pick).") : undefined} />
          );
        })}
      </div>
      {/* The one bulk action, under the cards, when there's something to do in bulk. */}
      {bulk && (
        <div className="work-bar">
          <LinkButton icon={false} inherit onClick={() => onPickAll!(allOut ? "" : LEFT_OUT)}
            title={allOut ? "Use all of this project's folders again" : optIn ? `Take out the ${inUse} in use: the ${w("crew")} is given nothing from them` : `Leave out all ${every.length} folders: the ${w("crew")} is given nothing from them`}>
            {allOut ? "Use all" : "Use none"}
          </LinkButton>
        </div>
      )}
    </>
  );
}
