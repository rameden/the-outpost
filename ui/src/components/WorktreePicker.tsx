import { useState, type FormEvent } from "react";
import type { RepoInfo } from "../types/camp.ts";
import { branchOf, isNewWork } from "../utils/workIn.ts";
import { Icon } from "./bits.tsx";

import { w } from "../utils/words.ts";
// Where the crew works when it's a worktree, opened from the name beside "Worktree": the same one
// box as the branch picker. Typing narrows the worktrees there are; pick one to work in it, or make a
// new worktree on a branch by the name you typed (or, with nothing typed, one named for the request).
// Unlike the branch picker this only chooses: nothing is made until the request is sent.
const SHOWN_WORKTREES = 8;
export function WorktreePicker({ r, value, onPick, onClose }: { r: RepoInfo; value: string; onPick: (value: string) => void; onClose: () => void }) {
  const [typed, setTyped] = useState("");
  const name = typed.trim();
  const canMake = r.access === "write";
  const find = name.toLowerCase();
  // The one chosen first, so it's in view however many there are.
  const matches = r.worktrees.filter((w) => !find || w.branch.toLowerCase().includes(find) || w.path.toLowerCase().includes(find))
    .sort((a, b) => Number(b.path === value) - Number(a.path === value));
  const exact = r.worktrees.find((w) => w.branch === name);
  const taken = !exact && (r.branches ?? []).includes(name);
  const pick = (v: string) => { onPick(v); onClose(); };
  // Enter does what you typed: the worktree on that branch if there is one, otherwise a new one by that name.
  const submit = (ev: FormEvent) => {
    ev.preventDefault(); ev.stopPropagation();
    if (exact) pick(exact.path);
    else if (name && canMake) pick(`new:${name}`);
    else if (matches.length === 1) pick(matches[0].path);
  };
  const newName = branchOf(value);
  return (
    <div className="work-branch">
      <form className="menu-form" onSubmit={submit}>
        <input aria-label={canMake ? `Find a worktree of ${r.link}, or name a new one` : `Find a worktree of ${r.link}`} autoFocus
          placeholder={canMake ? "Find one, or name a new branch" : "Find a worktree"} value={typed}
          spellCheck={false} autoCapitalize="off" autoComplete="off"
          onChange={(ev) => setTyped(ev.target.value)}
          onKeyDown={(ev) => { ev.stopPropagation(); if (ev.key === "Escape") onClose(); }} />
      </form>
      <div className="work-branch-list" role="radiogroup" aria-label={`Worktrees of ${r.link}`}>
        {canMake && (name ? !exact && (
          <button type="button" role="radio" aria-checked={newName === name} className="work-branch-opt work-new" title={`A new worktree on a new branch, ${name}, made from ${r.branch} when the request is sent`} onClick={() => pick(`new:${name}`)}>
            <span><Icon name="plus" />Create <span className="mono">{name}</span></span>
            {newName === name && <Icon name="check" />}
            <small>{taken ? `${name} is a branch already, so the new one is ${name}-2` : `A new worktree and branch from ${r.branch}`}</small>
          </button>
        ) : (
          <button type="button" role="radio" aria-checked={isNewWork(value)} className="work-branch-opt work-new" title={`A fresh branch in a folder of its own, made from ${r.branch}: your checkout isn't touched`} onClick={() => pick(newName ? value : "new")}>
            <span><Icon name="plus" />New worktree{newName && <> <span className="mono">{newName}</span></>}</span>
            {isNewWork(value) && <Icon name="check" />}
            <small>{newName ? `A new branch from ${r.branch}` : `A new branch from ${r.branch}, named for the request`}</small>
          </button>
        ))}
        {matches.slice(0, SHOWN_WORKTREES).map((w) => (
          <button key={w.path} type="button" role="radio" aria-checked={value === w.path} className="work-branch-opt work-wt" title={w.path} onClick={() => pick(w.path)}>
            <span className="mono">{w.branch}</span>{value === w.path && <Icon name="check" />}
          </button>
        ))}
        {matches.length > SHOWN_WORKTREES && <div className="menu-tip">{matches.length - SHOWN_WORKTREES} more: type to narrow them down.</div>}
        {!matches.length && (!name || !canMake || exact) && <div className="menu-tip">{name ? "No worktree matches that." : "No worktrees yet. Type a name to make one."}</div>}
      </div>
      <div className="work-branch-foot">The {w("crew")} works there; your checkout isn't touched.</div>
    </div>
  );
}
