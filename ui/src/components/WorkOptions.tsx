import { useRef, useState, type ReactNode } from "react";
import type { RepoInfo } from "../types/camp.ts";
import { cx } from "../utils/format.ts";
import { LEFT_OUT, USED, branchOf, isNewWork, workingOn, type WorkChoice } from "../utils/workIn.ts";
import { Icon } from "./bits.tsx";
import { BranchPicker } from "./BranchPicker.tsx";
import { WorktreePicker } from "./WorktreePicker.tsx";

import { w } from "../utils/words.ts";
// One choice of where to work: a radio row, its name, and (beside it, outside the row) what it's on.
export function Pick({ on, name, title, onClick }: { on: boolean; name: string; title: string; onClick: () => void }) {
  return (
    <button type="button" role="radio" aria-checked={on} className="work-pick" title={title} onClick={onClick}>
      <span className="work-dot" aria-hidden="true" /><span className="work-pick-name">{name}</span>
    </button>
  );
}

// Whether a folder is used at all: on or off, so a switch (a tick box is for picking among things).
export function UseSwitch({ link, on, onChange }: { link: string; on: boolean; onChange: (on: boolean) => void }) {
  return (
    <label className="switch work-use" title={on ? `In use. Turn off to give the ${w("crew")} nothing from links/${link}.` : `Not used. Turn on to use links/${link}.`}>
      <input type="checkbox" role="switch" aria-label={`Use ${link}`} checked={on} onChange={(ev) => onChange(ev.target.checked)} />
    </label>
  );
}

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
  // A card's head: when folded, the name and what it's on are the button that opens it.
  const head = (link: string, icon: "branch" | "folder", now: string, marked: boolean, rest: ReactNode) => (
    <div className="work-card-head">
      {fold ? (
        <button type="button" className="work-card-fold" aria-expanded={opened === link} onClick={() => setOpened((o) => (o === link ? null : link))}>
          <Icon name={icon} /><span className="work-card-name">{link}</span>
          {now && <span className={cx("work-card-now", marked && "changed")}>{now}</span>}
          <Icon name={opened === link ? "chevronUp" : "chevron"} />
        </button>
      ) : <><Icon name={icon} /><span className="work-card-name">{link}</span></>}
      {rest}
    </div>
  );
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
            <button type="button" className="work-val work-branch-btn" aria-expanded={open === "branch"} aria-label={`Switch the branch of your checkout of ${r.link} (now ${r.branch})`}
              title="Switch your checkout to another branch, or make a new one" onClick={() => unfold(r.link, "branch")}>
              <span>{r.branch}</span><Icon name={open === "branch" ? "chevronUp" : "chevron"} />
            </button>
          ) : <span className="work-val mono">{r.branch}</span>;
          const picker = open === "branch" && onBranch && <BranchPicker r={r} onBranch={onBranch} onClose={() => unfold(r.link, "branch")} />;
          return (
            <section key={r.link} className={cx("work-card", off && "off")} role="group" aria-label={r.link}>
              {head(r.link, "branch", off ? "not used" : (locked && there && working?.[r.link]) || workingOn(r, value), !off && (locked ? !!there : !!value), <>
                {r.access !== "write" && <small className="work-tag">read-only</small>}
                {switchable(r.link) && <UseSwitch link={r.link} on={!off} onChange={(on) => use(r.link, on)} />}
              </>)}
              {fold && opened !== r.link ? null : off ? !optIn && <div className="work-card-note">{offNote(r.link)}</div>
                : locked ? (
                  <>
                    <div className="work-row work-fixed">
                      <span className="work-fixed-name">{there ? "Its own worktree" : "Branch"}</span>
                      {there ? <span className="work-val mono" title={there}>{working?.[r.link]}</span> : branch}
                    </div>
                    {!there && picker}
                  </>
                ) : (
                  <div className="work-choices" role="radiogroup" aria-label={`Where to work in ${r.link}`}>
                    <div className="work-row">
                      <Pick on={value === ""} name="Branch" title={`Your own checkout of ${r.link}, on the branch beside it: the ${w("crew")}'s changes land where you work`} onClick={() => onPick(r.link, "")} />
                      {branch}
                    </div>
                    {picker}
                    {(r.access === "write" || r.worktrees.length > 0) && (
                      <div className="work-row">
                        <Pick on={inWorktree || isNewWork(value)} name="Worktree" title={`A folder of its own: a new branch made from ${r.branch}, or a worktree that's there already. Your checkout isn't touched.`}
                          onClick={() => (inWorktree || isNewWork(value) ? undefined : r.access === "write" ? onPick(r.link, "new") : unfold(r.link, "worktrees"))} />
                        <button type="button" className="work-val work-branch-btn" aria-expanded={open === "worktrees"}
                          aria-label={`Pick or make a worktree of ${r.link}${wtName ? ` (now ${wtName})` : ""}`}
                          title={r.worktrees.length ? `Pick one of the ${r.worktrees.length} worktrees, or make a new one` : "Make a new worktree, on a branch named for the request or one you name"}
                          onClick={() => unfold(r.link, "worktrees")}>
                          <span className={cx(!wtName && "work-hint")}>{wtName || (r.worktrees.length ? `${r.worktrees.length} existing` : "new")}</span>
                          <Icon name={open === "worktrees" ? "chevronUp" : "chevron"} />
                        </button>
                      </div>
                    )}
                    {open === "worktrees" && <WorktreePicker r={r} value={value} onPick={(v) => onPick(r.link, v)} onClose={() => unfold(r.link, "worktrees")} />}
                  </div>
                )}
            </section>
          );
        })}
        {/* The project's folders that aren't repositories: nothing to branch, but each can still be left out. */}
        {showPlain && plain.map((l) => {
          const off = valueOf(l) === LEFT_OUT;
          return (
            <section key={l} className={cx("work-card", off && "off")} role="group" aria-label={l}>
              {head(l, "folder", off ? "not used" : "", false, switchable(l) && <UseSwitch link={l} on={!off} onChange={(on) => use(l, on)} />)}
              {!(fold && opened !== l) && !(off && optIn) && <div className="work-card-note">{off ? offNote(l) : "Used as it is (not a git repository, so no branch to pick)."}</div>}
            </section>
          );
        })}
      </div>
      {/* The one bulk action, under the cards, when there's something to do in bulk. */}
      {bulk && (
        <div className="work-bar">
          <button type="button" className="work-all" onClick={() => onPickAll!(allOut ? "" : LEFT_OUT)}
            title={allOut ? "Use all of this project's folders again" : optIn ? `Take out the ${inUse} in use: the ${w("crew")} is given nothing from them` : `Leave out all ${every.length} folders: the ${w("crew")} is given nothing from them`}>
            {allOut ? "Use all" : "Use none"}
          </button>
        </div>
      )}
    </>
  );
}
