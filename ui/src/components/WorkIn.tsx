// Where the next request works, for each linked git repository: a quiet label in the composer's
// control row that names the branch (so it's always in view next to Send), and the choices,
// which the + menu shows in its "Work in" panel. Clicking the label opens that panel. Its
// linked checkout (the default), a new worktree and branch (editable links only), or a
// worktree that already exists. A follow-up keeps working where its conversation was.

import { useEffect } from "react";
import type { RepoInfo } from "../types/camp.ts";
import { cx } from "../utils/format.ts";
import { LEFT_OUT, USED, isNewWork, outOnReply, workingOn, type WorkChoice } from "../utils/workIn.ts";
import { Button } from "../parts/parts.tsx";

import { w } from "../utils/words.ts";
// working: for a follow-up, the branch its conversation is working on in each repository (when
// that's a worktree rather than your linked checkout). without: the folders its conversation is
// without. On a follow-up `choice` holds only what this reply changes: a folder taken out, or brought in.
// plain: the folders that aren't git repositories (no branch to show: in a project they appear here only when left out).
// optIn: outside a project, where a conversation gets no linked folder unless one is picked: only
// the folders in use are shown, and "No folder" when there are none.
// How many labels the row holds before it folds into a count.
const MANY = 3;
export function WorkIn({ repos, choice, setChoice, followUp, open, onOpen, working, without, plain = [], optIn }: {
  without?: string[]; plain?: string[]; optIn?: boolean;
  repos: RepoInfo[]; choice: WorkChoice; setChoice: (fn: (c: WorkChoice) => WorkChoice) => void; followUp: boolean;
  open: boolean; onOpen: (at: HTMLElement) => void; // the + menu's "Work in" panel, opened from the label pressed
  working?: Record<string, string>;
}) {
  // Forget a choice whose worktree is gone.
  useEffect(() => {
    setChoice((c) => {
      const stale = Object.entries(c).filter(([link, v]) => !isNewWork(v) && v !== LEFT_OUT && v !== USED && !repos.find((r) => r.link === link)?.worktrees.some((w) => w.path === v));
      if (!stale.length) return c;
      const next = { ...c };
      for (const [link] of stale) delete next[link];
      return next;
    });
  }, [repos, setChoice]);

  const isOut = (l: string) => (followUp ? outOnReply(choice, without, l) : choice[l] === LEFT_OUT);
  // What a "not used" label says on a reply: it's about to be taken out, or it already was.
  const outSays = (l: string) => (choice[l] === LEFT_OUT ? `From this message on, links/${l} is out of this conversation: the ${w("crew")} is given nothing from it. Click to change.`
    : `This conversation is without links/${l}: the ${w("crew")} sees nothing of it here. Click to bring it in.`);
  const plainOut = optIn ? [] : plain.filter(isOut);
  const plainIn = optIn ? plain.filter((l) => !isOut(l)) : [];
  const shown = optIn ? repos.filter((r) => !isOut(r.link)) : repos;
  if (!repos.length && !plain.length) return null;
  // Three or more would each be squeezed to a stub: one button with the count instead. What each is on is in the box it opens.
  if (plainIn.length + plainOut.length + shown.length >= MANY) {
    const every = optIn ? [...shown.map((r) => r.link), ...plainIn] : [...repos.map((r) => r.link), ...plain];
    const used = every.filter((l) => !isOut(l));
    const on = (r: RepoInfo) => (isOut(r.link) ? "not used" : (followUp ? working?.[r.link] : undefined) ?? workingOn(r, choice[r.link] ?? ""));
    const changed = shown.some((r) => !isOut(r.link) && !!(choice[r.link] || (followUp && working?.[r.link])));
    const count = used.length === every.length ? `${every.length}` : `${used.length} of ${every.length}`;
    return (
      <div className="work-in">
        <Button variant="quiet" small icon={repos.length ? "branch" : "folder"} className={cx("composer-label work-count", changed && "changed")} aria-haspopup="dialog" aria-expanded={open} onClick={(ev) => onOpen(ev.currentTarget)}
          aria-label={`Folders ${followUp ? "this conversation works in" : "the next request works in"}: ${count}`}
          title={[...shown.map((r) => `${r.link}: ${on(r)}`), ...(optIn ? plainIn : plain).map((l) => `${l}${isOut(l) ? ": not used" : ""}`), "Click to change."].join("\n")}>
          <b>{used.length}</b>{used.length < every.length && <span>of {every.length}</span>}
        </Button>
      </div>
    );
  }
  return (
    <div className="work-in">
      {/* Outside a project nothing is used until it's picked: say so, in one quiet button that opens the choices. */}
      {optIn && !shown.length && !plainIn.length && (
        <Button variant="quiet" small icon="folder" className="composer-label none-used" aria-haspopup="dialog" aria-expanded={open} aria-label="Which folders to use: none" onClick={(ev) => onOpen(ev.currentTarget)}
          title={followUp ? "This conversation has no linked folder. Click to bring one in."
            : `Outside a project the ${w("crew")} is given no linked folder unless you pick one. Click to choose.`}><span>No folder</span></Button>
      )}
      {plainIn.map((l) => (
        <Button key={l} variant="quiet" small icon="folder" className="composer-label" aria-haspopup="dialog" aria-expanded={open} aria-label={`Folder ${l}: used`} onClick={(ev) => onOpen(ev.currentTarget)}
          title={followUp ? (choice[l] === USED ? `From this message on, this conversation uses links/${l}. Click to change.` : `This conversation uses links/${l}. Click to take it out.`) : `The next request can use links/${l}. Click to change.`}><span>{l}</span></Button>
      ))}
      {/* A project with folders but no repository still needs a way into the panel. */}
      {!optIn && !repos.length && !plainOut.length && (
        <Button variant="quiet" small icon="folder" className="composer-label" aria-haspopup="dialog" aria-expanded={open} aria-label="Which of this project's folders to use" onClick={(ev) => onOpen(ev.currentTarget)}
          title="This conversation gets this project's folders. Click to leave one out."><span>{plain.length === 1 ? plain[0] : `${plain.length} folders`}</span></Button>
      )}
      {plainOut.map((l) => (
        <Button key={l} variant="quiet" small icon="folder" className="composer-label left-out" aria-haspopup="dialog" aria-expanded={open} aria-label={`Folder ${l}: not used`} onClick={(ev) => onOpen(ev.currentTarget)}
          title={followUp ? outSays(l) : `The next request leaves links/${l} out: the ${w("crew")} is given nothing from it. Click to change.`}>
          <span>{l}</span><b>not used</b>
        </Button>
      ))}
      {shown.map((r) => {
        const value = choice[r.link] ?? "";
        const out = isOut(r.link);
        const there = followUp ? working?.[r.link] : undefined;
        const now = out ? "not used" : there ?? workingOn(r, value);
        return (
          <Button key={r.link} variant="quiet" small icon="branch" className={cx("composer-label", (value || there) && !out && "changed", out && "left-out")} aria-haspopup="dialog" aria-expanded={open}
            aria-label={`Where to work in ${r.link}: ${now}`} onClick={(ev) => onOpen(ev.currentTarget)}
            title={out ? (followUp ? outSays(r.link)
                : `The next request leaves links/${r.link} out: the ${w("crew")} is given nothing from it. Click to change.`)
              : followUp ? (value === USED ? `From this message on, this conversation uses links/${r.link}, on ${now}. Click to change.`
                : `A follow-up keeps working where its conversation was${there ? `: its own worktree, on ${there}` : ""}. Click to take the folder out.`)
              : value ? `The next request works on ${now} in ${r.link}, not your linked checkout. Click to change.`
              : `The next request works in your linked checkout of ${r.link}, on ${r.branch}. Click to change.`}>
            <span>{r.link}</span><b>{now}</b>
          </Button>
        );
      })}
    </div>
  );
}
