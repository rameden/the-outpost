// Catching the linked folders up with where they're pushed: for each linked folder that is a git
// repository of its own, what its remote has is fetched, and then two branches are moved forward:
//
//   the branch the folder is on    to the branch it follows (its upstream), which changes the
//                                  folder's files: what `git pull --ff-only` does;
//   the default branch             (origin/HEAD's, else main or master) to origin's, when the folder
//                                  is on another branch. Checked out nowhere, only its ref moves.
//
// An outpost that runs on a machine nobody works at (a server) has nothing else that does this: the
// crew's worktrees are cut from where the linked folder stands, and what it reads there is as old
// as the last pull somebody made by hand.
//
// Only ever a fast-forward: nothing is merged, rebased, stashed, reset or deleted. So a branch is
// left as it is, with a line saying why, when it has commits its remote doesn't as well as being
// behind, when the folder has edits to tracked files that aren't committed, when a run is working in
// the folder itself (one in a worktree of its own doesn't count: its files aren't these), or when
// the default branch is checked out in a worktree (one whose folder isn't there now included). Nothing is pushed, and no hook of the
// repository's runs (utils/gitsafe.ts): a pull nobody watches starts no program the folder names.
//
// Outpost's own checkout (the folder this code runs from), linked as a folder, is never fetched or
// moved here: its files are the code that's running, and moving them forward takes the package
// install and the restart that its own update makes (outposts/update.service.ts, catchup.service.ts).
//
// The fetch goes as a push does (repos.service.ts): as this outpost's GitHub account when it chose
// one, and as your own git has it otherwise, or when that account is signed out, since nothing is
// sent anywhere. A fetch GitHub refuses says which account it went as, since "Repository not found" is
// what GitHub answers for a repository that account can't see, and where to choose another.
//
// When it runs, and what's kept of the last time, is jobs/nightcatchup.service.ts.

import { existsSync } from "node:fs";
import { CODE_ROOT } from "../../config/paths.js";
import { samePath } from "../../utils/platform.js";
import { plural } from "../../utils/text.js";
import { gitSafeFor } from "../../utils/gitsafe.js";
import { answered, isGitCut, runGit } from "../../utils/gitrun.js";
import { githubGitEnv } from "../integrations/github.service.js";
import { githubLogin } from "../outposts/settings.service.js";
import { beingChanged, runsIn, whileSwitching } from "../run/atwork.service.js";
import { a as aWord, w as word } from "../crew/words.service.js";
import { loadLinks, type Link } from "./links.service.js";
import { askGit, fail, git, missingWorktrees, worktreesOf } from "./repos.service.js";

// One linked folder, after a catch-up.
//   ok      false when its remote couldn't be reached or git gave no answer: nothing is known to be current
//   branch  what the folder is on, "" for no branch
//   moved   commits its branches moved forward, in all
//   files   the folder's own files changed
//   left    a branch that is behind its remote was left where it was (edits not committed, commits of
//           its own, a run working there, checked out in a worktree): absent when none was
//   said    what happened and what was left, a line each
//   uncompared  why the branch the folder is on was compared with nothing, so "up to date" can't be said of
//           it: "remote" for a folder with no remote, "detached" for one on no branch, "upstream" for a
//           branch that follows none on a remote, "own" for Outpost's own checkout, which isn't fetched; absent when it was compared (main is still moved forward where it can be, whichever)
export type Uncompared = "remote" | "detached" | "upstream" | "own";
export type LinkCaughtUp = { link: string; ok: boolean; branch: string; moved: number; files: boolean; left?: boolean; said: string[]; uncompared?: Uncompared };

const commits = (n: number) => plural(n, "commit");

// A fetch, which is the one command here that talks to a remote: your own ssh and askpass settings
// are kept for it, and nothing else of the repository's runs. One that fails throws with `as`: the
// GitHub account it went as, null when the outpost chose none and it went as your own git has it,
// undefined for a remote that isn't GitHub's (the outpost's account has no say there) and when the
// chosen account is signed out, where it went as your own git has it too.
async function fetchFrom(dir: string, remote: string): Promise<void> {
  const args = ["fetch", "--quiet", remote];
  const github = /(^|@|\/\/)github\.com[:/]/i.test(await askGit(dir, ["remote", "get-url", remote]));
  let env: NodeJS.ProcessEnv, as: string | null | undefined;
  try { env = await githubGitEnv(); as = githubLogin(); }
  catch { env = { ...process.env, GIT_TERMINAL_PROMPT: "0" }; } // signed out, or no gh: as your own git has it
  const safe = await gitSafeFor(dir, args, env, { network: true });
  const ran = answered(args, await runGit(args, { cwd: dir, env: safe, maxBuffer: 20_000_000 }));
  if (!ran.ok) throw Object.assign(new Error(`git fetch failed: ${ran.err.trim() || `code ${ran.code}`}`), { stderr: ran.err, code: ran.code, ...(github && as !== undefined ? { as } : {}) });
}

// What a fetch that failed says. said: git's own words. as: see fetchFrom. GitHub answers
// "Repository not found" for a repository the account can't see, as it does for one that isn't
// there, and git's words alone don't say which account that was: with two of yours signed in, the
// outpost's is often the one without it.
export function fetchFailed(remote: string, said: string, as?: string | null): string {
  const unseen = /repository not found/i.test(said), refused = /authentication failed|could not read username|invalid username or (password|token)/i.test(said);
  const first = `Couldn't fetch from ${remote}${as ? ` as ${as}` : ""}: ${said}`;
  if (as === undefined || (!unseen && !refused)) return first;
  const why = unseen ? "GitHub says that of a repository the account can't see" : "GitHub didn't take the sign-in";
  return `${first}${/[.!?]$/.test(said) ? "" : "."} ${why}. ${as
    ? `${as} is this outpost's GitHub account: if another of yours has this repository, choose it in the status menu, then catch up again.`
    : "This outpost has chosen no GitHub account, so the fetch went as your own git has it: choose the account that has this repository in the status menu, then catch up again."}`;
}

// The remote's default branch as this folder last heard of it, "" when origin has neither that nor
// a main or a master.
async function defaultBranch(dir: string): Promise<string> {
  const has = async (name: string) => !!(await askGit(dir, ["rev-parse", "--verify", "--quiet", `refs/remotes/origin/${name}`]));
  const head = await askGit(dir, ["symbolic-ref", "--quiet", "--short", "refs/remotes/origin/HEAD"]);
  if (head.startsWith("origin/") && await has(head.slice("origin/".length))) return head.slice("origin/".length);
  for (const name of ["main", "master"]) if (await has(name)) return name;
  return "";
}

// The remote branch a local one follows ("origin/main"), "" when it follows none, or one of this
// repository's own.
async function upstreamOf(dir: string, branch: string): Promise<string> {
  const remote = await askGit(dir, ["config", "--get", `branch.${branch}.remote`]);
  if (!remote || remote === ".") return "";
  return askGit(dir, ["rev-parse", "--abbrev-ref", "--symbolic-full-name", `${branch}@{upstream}`]);
}

// null when the folder isn't there, or isn't a repository of its own. own: Outpost's own checkout.
async function catchUpLink(link: Link, own: string): Promise<LinkCaughtUp | null> {
  const dir = link.path, shown = `links/${link.name}`;
  if (!existsSync(dir)) return null;
  const out: LinkCaughtUp = { link: link.name, ok: true, branch: "", moved: 0, files: false, said: [] };
  const say = (line: string) => { out.said.push(line); };
  const leave = (line: string) => { out.left = true; say(line); }; // behind, and not moved

  // One branch, moved forward to `to` (a remote's). where: the folder it's checked out in, "" for none.
  // away: the worktree git has it checked out in whose folder isn't there now.
  const forward = async (name: string, to: string, where: string, away = ""): Promise<void> => {
    const [ahead = 0, behind = 0] = (await git(dir, ["rev-list", "--left-right", "--count", `refs/heads/${name}...refs/remotes/${to}`])).split(/\s+/).map(Number);
    if (!behind) return say(`${name} is up to date with ${to}${ahead ? `, with ${commits(ahead)} of its own that aren't pushed` : ""}.`);
    const is = `${name} is ${commits(behind)} behind ${to}`;
    if (ahead) return leave(`${is} and has ${commits(ahead)} that ${to} doesn't, so it can't just move forward. It was left as it is.`);
    // Moved from here, the files and index of that worktree would stay at the old commit under the
    // new one: on a disk that comes back, its next commit would take the new work out again.
    if (!where && away) return leave(`${is}, and git has it checked out in the worktree ${away}, whose folder isn't there right now (a disk that isn't mounted, or a folder removed by hand), so it was left as it is. If that folder is gone for good, run git worktree prune in ${shown}, then catch it up again.`);
    if (!where) {
      // Counted just now with nothing of its own, so this is a fast-forward, and git makes it only if
      // the branch is still where it was counted.
      const was = await git(dir, ["rev-parse", `refs/heads/${name}`]), tip = await git(dir, ["rev-parse", `refs/remotes/${to}`]);
      await git(dir, ["update-ref", "-m", `catch-up: fast-forward to ${to}`, `refs/heads/${name}`, tip, was]);
      out.moved += behind;
      return say(`Moved ${name} forward ${commits(behind)}, to ${to}.`);
    }
    if (!samePath(where, dir)) return leave(`${is}, and it's checked out in the worktree ${where}, so it was left as it is.`);
    // A run with a worktree of its own for this link isn't in these files.
    const here = runsIn(dir).filter((r) => { const ws = r.workspaces?.[link.name]; return !ws || samePath(ws.path, dir); });
    if (here.length) return leave(`${is}, but ${here.length > 1 ? `${here.length} ${word("expedition")}s are` : `${aWord("expedition")} is`} working in ${shown}, so its files were left as they are. Catch it up again when that's done.`);
    if (beingChanged(dir)) return leave(`${is}, but ${shown} is being changed right now, so its files were left as they are. Catch it up again in a moment.`);
    if (await git(dir, ["status", "--porcelain", "--untracked-files=no"])) return leave(`${is}, but ${shown} has edits that aren't committed, so its files were left as they are.`);
    try { await whileSwitching(dir, () => git(dir, ["merge", "--ff-only", "--quiet", `refs/remotes/${to}`])); }
    catch (e) {
      if (isGitCut(e)) throw e;
      return leave(`${is}, and git wouldn't move it forward: ${fail(e).message}`);
    }
    out.moved += behind; out.files = true;
    say(`Moved ${name} forward ${commits(behind)}, to ${to}: ${shown} has the new files.`);
  };

  try {
    const top = await askGit(dir, ["rev-parse", "--show-toplevel"]);
    if (!top || !samePath(top, dir)) return null;
    // Before anything is fetched: moved forward from here, the running code would change under itself with no packages installed and no restart.
    if (samePath(dir, own)) {
      out.branch = await askGit(dir, ["symbolic-ref", "-q", "--short", "HEAD"]);
      out.uncompared = "own";
      say(`${shown} is the folder Outpost itself runs from, so nothing was fetched and it was left as it is: new files here would be new code under a running Outpost, with no packages installed and no restart. Outpost's own update does all three: the star chart's Updates panel, or npm run catch-up in that folder.`);
      return out;
    }
    out.branch = await askGit(dir, ["symbolic-ref", "-q", "--short", "HEAD"]);
    const remotes = (await askGit(dir, ["remote"])).split("\n").filter(Boolean);
    const follows = out.branch ? await askGit(dir, ["config", "--get", `branch.${out.branch}.remote`]) : "";
    const from = [...new Set([...(remotes.includes("origin") ? ["origin"] : []), ...(follows && follows !== "." && remotes.includes(follows) ? [follows] : [])])];
    if (!from.length) {
      out.uncompared = remotes.length ? "upstream" : "remote";
      say(remotes.length ? `It has no remote called origin, and ${out.branch || "what it's on"} follows no branch on another, so there's nothing to catch it up from.` : "It has no remote, so there's nothing to catch it up from.");
      return out;
    }
    for (const remote of from) {
      try { await fetchFrom(dir, remote); }
      catch (e) { out.ok = false; say(fetchFailed(remote, fail(e).message, (e as { as?: string | null }).as)); return out; }
    }
    if (!out.branch) { out.uncompared = "detached"; say("It's on no branch (a commit checked out by itself), so its files were left as they are."); }
    else {
      const upstream = await upstreamOf(dir, out.branch);
      if (upstream) await forward(out.branch, upstream, dir);
      else { out.uncompared = "upstream"; say(`${out.branch} follows no branch on a remote (it was never pushed, or its branch there is gone), so there's nothing to pull into it.`); }
    }
    const main = from.includes("origin") ? await defaultBranch(dir) : "";
    if (main && main !== out.branch && await askGit(dir, ["rev-parse", "--verify", "--quiet", `refs/heads/${main}`])) {
      const at = (await worktreesOf(dir)).find((t) => t.branch === main)?.path ?? "";
      await forward(main, `origin/${main}`, at, at ? "" : (await missingWorktrees(dir)).find((t) => t.branch === main)?.path);
    }
  } catch (e) {
    out.ok = false;
    say(`Git gave no answer, so it isn't known to be up to date: ${fail(e).message}`);
  }
  return out;
}

// Every linked folder that is a repository, one after another (a link named twice over one checkout
// would otherwise meet itself). only: that link alone, which throws when it isn't one or isn't a
// repository. own: Outpost's own checkout, which is left to its own update (a test names another folder).
export async function catchUpLinks(only?: string, own = CODE_ROOT): Promise<LinkCaughtUp[]> {
  const links = loadLinks().filter((l) => !only || l.name === only);
  if (only && !links.length) throw new Error(`No linked folder named "${only}".`);
  const out: LinkCaughtUp[] = [];
  for (const link of links) {
    const r = await catchUpLink(link, own);
    if (r) out.push(r);
    else if (only) throw new Error(`links/${only} isn't a git repository of its own.`);
  }
  return out;
}

// What a catch-up came to, in a line.
export function catchUpLine(folders: LinkCaughtUp[]): string {
  if (!folders.length) return "No linked folder is a git repository.";
  const moved = folders.filter((f) => f.moved), failed = folders.filter((f) => !f.ok);
  const total = moved.reduce((n, f) => n + f.moved, 0);
  const names = (list: LinkCaughtUp[]) => list.map((f) => `links/${f.link}`).join(", ");
  return [
    moved.length ? `Moved ${names(moved)} forward (${commits(total)}).` : `Nothing to move in ${plural(folders.length, "linked folder")}.`,
    failed.length ? `Couldn't catch up ${names(failed)}.` : "",
  ].filter(Boolean).join(" ");
}
