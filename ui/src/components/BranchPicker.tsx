import { useState, type FormEvent } from "react";
import { api, errorText, statusOf } from "../services/api.service.ts";
import type { RepoInfo } from "../types/camp.ts";
import { ask } from "./Confirm.tsx";
import { sayRepoChanged } from "../services/bus.service.ts";
import { Banner, Button, Input, Menu, MenuItem } from "../parts/parts.tsx";

// Your checkout's branch, opened from the branch name beside "Branch": one box to find a
// branch or name a new one. Typing narrows the branches there are; pick one to switch to it, or
// make the branch you typed from where the checkout stands. It's `git switch`, so git refuses (and
// says why) if work you haven't committed would be overwritten. This works on a follow-up too: it's
// your checkout that changes, and the conversation carries on in it. It's tucked away behind the
// branch name because it acts at once, on your own copy, unlike the choices around it.
//
// "Catch up with its remote" is the pull: what the remote has is fetched, and the branch the checkout is
// on, and main, are moved forward to it (a fast-forward only; the answer says what moved and what was
// left, and why). The same for every linked folder is in Settings → Automatic work.
const SHOWN_BRANCHES = 8;
export function BranchPicker({ r, onBranch, onClose }: { r: RepoInfo; onBranch: (link: string, name: string, create: boolean) => Promise<void>; onClose: () => void }) {
  const [typed, setTyped] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [done, setDone] = useState("");
  const name = typed.trim();
  // A branch that's checked out in a worktree can't be checked out here too.
  const others = (r.branches ?? []).filter((b) => b !== r.branch && !r.worktrees.some((w) => w.branch === b));
  const matches = others.filter((b) => b.toLowerCase().includes(name.toLowerCase()));
  const exists = (r.branches ?? []).includes(name) || r.worktrees.some((w) => w.branch === name);
  const go = async (branch: string, create: boolean) => {
    setBusy(true); setError(""); setDone("");
    try {
      try { await onBranch(r.link, branch, create); }
      catch (e) {
        // Something is working in the folder: you're asked, and it's switched only on your yes.
        if (statusOf(e) !== 409) throw e;
        if (!(await ask({ title: `Switch links/${r.link} to ${branch}?`, body: errorText(e), action: "Switch anyway" }))) { setBusy(false); return; }
        await api("/api/repo/branch", { link: r.link, name: branch, create, anyway: true });
        await onBranch(r.link, branch, false); // it's on it by now: this brings in the page's list
      }
      setTyped(""); setDone(create ? `Made ${branch} and switched to it.` : `Switched to ${branch}.`);
    }
    catch (e) { setError(errorText(e)); }
    setBusy(false);
  };
  const catchUp = async () => {
    setBusy(true); setError(""); setDone("");
    try {
      const got = await api<{ folders: { ok: boolean; said: string[] }[] }>("/api/repos/catch-up", { link: r.link });
      const said = got.folders.flatMap((f) => f.said).join(" ");
      if (got.folders.some((f) => !f.ok)) setError(said); else setDone(said);
      sayRepoChanged(""); // the page reads the repositories again: branches and commits may have moved
    }
    catch (e) { setError(errorText(e)); }
    setBusy(false);
  };
  // Enter does what you typed: the branch by that name if there is one, otherwise a new branch by that name.
  const submit = (ev: FormEvent) => {
    ev.preventDefault(); ev.stopPropagation();
    if (!name || busy) return;
    if (others.includes(name)) void go(name, false);
    else if (!exists) void go(name, true);
  };
  return (
    <div className="work-branch">
      <form className="work-branch-form" onSubmit={submit}>
        <Input aria-label={`Switch or create a branch in ${r.link}`} placeholder="Find a branch, or name a new one" value={typed} disabled={busy} autoFocus
          spellCheck={false} autoCapitalize="off" autoComplete="off"
          onChange={(ev) => { setTyped(ev.target.value); setError(""); setDone(""); }}
          onKeyDown={(ev) => { ev.stopPropagation(); if (ev.key === "Escape") onClose(); }} />
      </form>
      <Menu label={`Branches of ${r.link}`} className="fly-rows work-branch-list">
        {name && !exists && (
          <MenuItem icon="plus" disabled={busy} title={`Make ${name} from ${r.branch} and switch your checkout to it`} onClick={() => go(name, true)}>
            <span className="fly-row"><span>Create <span className="mono">{name}</span></span><small>A new branch from {r.branch}</small></span>
          </MenuItem>
        )}
        {matches.slice(0, SHOWN_BRANCHES).map((b) => (
          <MenuItem key={b} disabled={busy} title={`Switch your checkout of ${r.link} to ${b}`} onClick={() => go(b, false)}>
            <span className="mono">{b}</span>
          </MenuItem>
        ))}
        {matches.length > SHOWN_BRANCHES && <div className="menu-tip">{matches.length - SHOWN_BRANCHES} more: type to narrow them down.</div>}
        {!matches.length && (!name || exists) && <div className="menu-tip">{name ? (name === r.branch ? "You're on that branch." : "That branch is checked out in a worktree: pick that worktree instead.") : "No other branches yet. Type a name to make one."}</div>}
      </Menu>
      <div className="work-branch-foot">Switches your own checkout now, like <span className="mono">git switch</span>.</div>
      <div className="work-branch-foot">
        <Button small disabled={busy} title={`Fetch what ${r.link}'s remote has, then fast-forward the branch it's on and main. Never merges.`} onClick={catchUp}>Catch up with its remote</Button>
      </div>
      {done && <div className="menu-tip work-done" role="status">{done}</div>}
      {error && <Banner tone="bad" title={error} />}
    </div>
  );
}
