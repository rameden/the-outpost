// Where the next request works, as a choice per linked folder (WorkIn.tsx shows it, WorkOptions.tsx
// makes it): what each value means, and what /api/send is given for it.

import type { RepoInfo } from "../types/camp.ts";

// link → "new" | "new:<branch>" (a new worktree on a branch by that name) | a worktree's path
// | "none" (leave the folder out of this conversation altogether) | "use" (outside a project: bring
// the folder in, in its linked checkout).
// A link that isn't here works in its linked checkout in a project, and isn't used outside one.
// Among the picks as they're made, "" is the linked checkout asked for, over a project that starts in a new worktree.
export type WorkChoice = Record<string, string>;
export const LEFT_OUT = "none";
export const USED = "use";
export const isNewWork = (v: string) => v === "new" || v.startsWith("new:");
// The folders a new conversation is started without (what /api/send takes as `without`).
export const leftOut = (choice: WorkChoice) => { const l = Object.keys(choice).filter((k) => choice[k] === LEFT_OUT); return l.length ? l : undefined; };
// Outside a project: the folders picked to be used as they are (what /api/send takes as `use`).
export const usedIn = (choice: WorkChoice) => { const l = Object.keys(choice).filter((k) => choice[k] === USED); return l.length ? l : undefined; };
// Outside a project the picker is the other way round: what it shows is "not used" for every folder
// but the ones picked or attached to the message (a pick of "use" reads as the linked checkout)…
export function outsideChoice(picks: WorkChoice, every: string[], attached: string[]): WorkChoice {
  return Object.fromEntries(every.flatMap((l) => {
    const v = picks[l];
    return v === USED ? [] : v && v !== LEFT_OUT ? [[l, v]] : attached.includes(l) ? [] : [[l, LEFT_OUT]];
  }));
}
// …and what's kept for a choice made there: the linked checkout has to be asked for, and "not used" is no pick at all.
export const outsidePick = (v: string) => (v === LEFT_OUT ? "" : v || USED);
// On a reply one thing can change: whether a folder is part of the conversation from this message
// on (where it works stays as it was). without: is the conversation without it as things stand?
// Picking what it already is takes a pick back.
export const replyPick = (v: string, without: boolean) => (v === LEFT_OUT ? (without ? "" : LEFT_OUT) : without ? USED : "");
// Is a folder out of the conversation once this reply is sent?
export const outOnReply = (choice: WorkChoice, without: string[] | undefined, link: string) => choice[link] === LEFT_OUT || (!!without?.includes(link) && choice[link] !== USED);
export const branchOf = (v: string) => (v.startsWith("new:") ? v.slice(4) : "");

// checkoutOf: where a folder's linked checkout is. Your checkout is sent by its path, so that the camp works
// there and not where it would have by itself (a project's new worktree).
export function chosenWorkspaces(choice: WorkChoice, checkoutOf: (link: string) => string | undefined = () => undefined) {
  const out: Record<string, { mode: "new"; branch?: string } | { mode: "existing"; path: string }> = {};
  for (const [link, v] of Object.entries(choice)) {
    if (v === LEFT_OUT || v === USED) continue;
    const path = v || checkoutOf(link);
    if (isNewWork(v)) out[link] = { mode: "new", ...(branchOf(v) ? { branch: branchOf(v) } : {}) };
    else if (path) out[link] = { mode: "existing", path };
  }
  return Object.keys(out).length ? out : undefined;
}

// What the next request will work on in this repository: "" is the linked checkout, "new" a
// fresh worktree and branch, anything else an existing worktree's path. One that isn't in the list says
// so: it's never shown as the linked checkout, which isn't where it was sent to work.
export function workingOn(r: RepoInfo, value: string) {
  if (value === LEFT_OUT) return "not used";
  return isNewWork(value) ? branchOf(value) || "new branch" : r.worktrees.find((w) => w.path === value)?.branch ?? (value && value !== USED ? "worktree gone" : r.branch);
}
// The folders set to work in a worktree that isn't there (any more).
export const goneFrom = (choice: WorkChoice, repos: RepoInfo[]) => Object.entries(choice)
  .filter(([link, v]) => v && v !== LEFT_OUT && v !== USED && !isNewWork(v) && !repos.find((r) => r.link === link)?.worktrees.some((w) => w.path === v)).map(([link]) => link);
