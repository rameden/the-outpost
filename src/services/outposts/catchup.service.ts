// Catching a checkout's main up with its upstream (origin/main), whatever branch the checkout is on:
// `npm run catch-up` (scripts/catch-up.ts). The chart's Updates panel is the only other thing that
// moves main (update.service.ts), and it refuses a checkout on another branch, since a chart runs
// whatever the checkout is on. A machine whose chart is another machine's (the desktop app's remote
// mode) has nothing that asks, so its main falls behind while branches are cut from it and the
// desktop shell is built from it.
//
// What it does, by where main is:
//   checked out here            an update: updater().apply(), which moves main forward, installs
//                               packages and builds the desktop shell again when they changed, and
//                               keeps the note of what's left (camp/.update-unfinished.json).
//   checked out nowhere         only the ref moves (git fetch <remote> main:main, which git refuses
//                               unless it's a fast-forward). No file changes, so there's nothing to
//                               install or build, and nobody is asked.
//   checked out in another      an update of that worktree, as the first row, and only when no tracked
//   worktree                    file there has an edit that isn't committed.
// With `switch`, a checkout on another branch is then put on main (only with no uncommitted edit to a
// tracked file, and never when main is in another worktree), and what an update does after a move is
// done for everything that changed between the branch and main.
//
// Only ever a fast-forward: nothing is merged, rebased, stashed, reset or deleted. A main with commits
// of its own that is also behind is left alone. An update under way is left to whoever is at it; one
// that didn't finish is finished when main is updated here, as the updater does.
//
// Work going (going.service.ts) is asked about only when files would change: in the checkout whose
// main moves, or here before a switch. Without `anyway` it's refused, naming what's going.
//
// What it answers (CaughtUp), which the command prints as one JSON object with --json:
//   ok        true when main is up to date or was moved (and the switch, if asked, was made and finished)
//   dryRun    nothing was moved: `moved`, `changed` and `switched` say what would be
//   branch    the checkout's branch, "" when it's on none
//   upstream  where main comes from ("origin/main"), "" when it has nowhere
//   behind    commits main was behind its upstream before anything moved
//   ahead     commits main has that its upstream doesn't
//   moved     commits main moved forward
//   changed   "nothing", "ref" (only main's ref moved) or "files" (a checkout's files changed)
//   worktree  the other worktree main is checked out in, when its files are the ones that changed
//   switched  this checkout was put on main
//   merged    the checkout's branch is gone from its remote, or is all in main, and nothing is uncommitted
//   did       what happened, a line each, as the command prints them
//   refused   { reason, why, going? } when ok is false. reason is one of: "no-upstream", "fetch-failed",
//             "diverged", "update-under-way", "work-going" (with `going`, the outposts), "not-clean",
//             "main-elsewhere", "detached", "failed"

import { outpostsOf } from "../../config/outpost.js";
import { goingLine, type Going } from "../../shared/going.js";
import { workGoing } from "./going.service.js";
import { BRANCH, WorkGoing, runIn, updater, type Run, type UpdateStatus } from "./update.service.js";

export type Reason = "no-upstream" | "fetch-failed" | "diverged" | "update-under-way" | "work-going" | "not-clean" | "main-elsewhere" | "detached" | "failed";
export type CaughtUp = {
  ok: boolean; dryRun: boolean;
  branch: string; upstream: string; behind: number; ahead: number;
  moved: number; changed: "nothing" | "ref" | "files"; worktree?: string;
  switched: boolean; merged: boolean;
  did: string[];
  refused?: { reason: Reason; why: string; going?: Going[] };
};

const commits = (n: number) => `${n} ${n === 1 ? "commit" : "commits"}`;
const lastLines = (s: string, n = 4) => s.split("\n").filter(Boolean).slice(-n).join("\n");

// The worktree a branch is checked out in, from `git worktree list --porcelain`, "" when it's in none.
export function worktreeOf(porcelain: string, branch: string): string {
  for (const block of porcelain.split(/\n\s*\n/)) {
    const lines = block.split("\n");
    const at = lines.find((l) => l.startsWith("worktree "));
    if (at && lines.includes(`branch refs/heads/${branch}`)) return at.slice("worktree ".length);
  }
  return "";
}

// `runIn`: what runs a command in a folder (tests stand in for it). `work`: the outposts with work
// going on a checkout's code.
export async function catchUp(o: {
  root: string; switch?: boolean; dryRun?: boolean; anyway?: boolean;
  runIn?: (root: string) => Run; work?: (root: string) => Going[] | Promise<Going[]>;
}): Promise<CaughtUp> {
  const runFor = o.runIn ?? runIn, dry = !!o.dryRun;
  const work = o.work ?? ((root: string) => workGoing(outpostsOf(root)));
  const git = (...args: string[]) => runFor(o.root)("git", args);
  const updaterIn = (root: string) => updater({ root, running: "", canRestart: false, work: () => work(root), run: runFor(root) });
  type Updater = ReturnType<typeof updater>;

  const mine = updaterIn(o.root);
  const s = await mine.status(true);
  const out: CaughtUp = { ok: true, dryRun: dry, branch: s.branch, upstream: s.upstream, behind: s.behind, ahead: s.ahead, moved: 0, changed: "nothing", switched: false, merged: false, did: [] };
  const refuse = (reason: Reason, why: string, going?: Going[]): CaughtUp => ({ ...out, ok: false, refused: { reason, why, ...(going ? { going } : {}) } });
  const busy = async (root: string) => (o.anyway ? [] : await work(root));
  // No tracked file has an edit that isn't committed. (A file git doesn't track is no reason: git
  // itself refuses a move that would write over one.)
  const clean = async (root: string) => { const r = await runFor(root)("git", ["status", "--porcelain", "--untracked-files=no"]); return r.ok && !r.out; };

  // Why main can't be looked at or moved at all, as the checkout in `root` has it.
  const cannot = (st: UpdateStatus, onMain: boolean): CaughtUp | null => {
    if (st.underway) return refuse("update-under-way", "An update of this checkout is under way. Wait for it to finish, then catch up again.");
    if (onMain && st.unfinished) return null; // finished by updating again, with no network too
    if (st.error && /^Git couldn't say/.test(st.error)) return refuse("failed", st.error);
    if (st.error) return refuse("fetch-failed", `Couldn't reach ${st.upstream}: ${st.error}`);
    if (!st.upstream) return refuse("no-upstream", `${BRANCH} here doesn't follow a branch anywhere else, so there's nowhere to catch it up from.`);
    if (st.ahead && st.behind) return refuse("diverged", `${BRANCH} here has ${commits(st.ahead)} that ${st.upstream} doesn't, so it can't just move forward. Sort that out in a terminal first.`);
    return null;
  };

  // main is checked out in `root`: an update of that checkout. `from`: where its files were before a switch.
  const update = async (root: string, u: Updater, st: UpdateStatus, from?: string): Promise<CaughtUp> => {
    const where = root === o.root ? "" : ` in ${root}`;
    if (!st.behind && !st.unfinished && !from) {
      out.did.push(`${BRANCH} is up to date with ${st.upstream}.`);
      return out;
    }
    if (dry) {
      const going = from ? [] : await busy(root);
      if (going.length) return refuse("work-going", `${goingLine(going)}. Nothing would be moved without --anyway.`, going);
      if (st.behind) {
        out.moved = st.behind; out.changed = "files";
        out.did.push(`Would move ${BRANCH} forward ${commits(st.behind)}, to ${st.upstream}${where}, then install packages and build the desktop app's shell again if they changed.`);
      }
      if (st.unfinished) out.did.push(`Would finish the last update${where}.`);
      return out;
    }
    let failed: CaughtUp | null = null;
    try {
      // (Before a switch the work was asked about here, and the files have moved since.)
      const r = await u.apply({ anyway: !!o.anyway || !!from, ...(from ? { from } : {}) });
      out.did.push(...r.did.map((d) => (where && d.startsWith("Moved ") ? `${d.slice(0, -1)}${where}.` : d)), ...(r.appAgain ? [r.appAgain] : []));
    } catch (e) {
      failed = e instanceof WorkGoing ? refuse("work-going", e.message, e.going) : refuse("failed", e instanceof Error ? e.message : String(e));
    }
    const head = await runFor(root)("git", ["rev-parse", "--short=12", "HEAD"]);
    if (head.ok && head.out !== st.head) { out.moved = st.behind; out.changed = "files"; }
    return failed ? { ...failed, moved: out.moved, changed: out.changed } : out;
  };

  if (s.branch === BRANCH) return cannot(s, true) ?? update(o.root, mine, s);

  const no = cannot(s, false);
  if (no) return no;
  const listed = await git("worktree", "list", "--porcelain");
  if (!listed.ok) return refuse("failed", `Git couldn't say which worktrees this checkout has, so nothing was moved: ${lastLines(listed.out)}`);
  const elsewhere = worktreeOf(listed.out, BRANCH);
  const tidy = await clean(o.root);

  if (o.switch) {
    if (elsewhere) return refuse("main-elsewhere", `${BRANCH} is checked out in ${elsewhere}, so this checkout can't switch to it. Nothing was moved: catch up without --switch.`);
    if (!tidy) return refuse("not-clean", `This checkout has edits that aren't committed, so it wasn't switched to ${BRANCH}. Nothing was moved: commit them, or catch up without --switch.`);
    if (!s.branch && !(await git("merge-base", "--is-ancestor", "HEAD", s.upstream)).ok) return refuse("detached", `This checkout is on no branch, at a commit ${s.upstream} doesn't have, which a switch would leave on no branch at all. Nothing was moved: catch up without --switch.`);
    const going = await busy(o.root);
    if (going.length) return refuse("work-going", `${goingLine(going)}. ${dry ? "Nothing would be moved without --anyway." : "Nothing was moved."}`, going);
  }

  const on = s.branch ? `the branch ${s.branch}` : "no branch";
  if (!s.behind) out.did.push(`${BRANCH} is up to date with ${s.upstream}.`);
  else if (elsewhere) {
    // git won't move a branch that's checked out from outside its worktree: it's an update of that one.
    if (!(await clean(elsewhere))) return refuse("not-clean", `${BRANCH} is checked out in ${elsewhere}, which has edits that aren't committed, so it wasn't moved. Commit or undo them there first.`);
    const theirs = updaterIn(elsewhere), st = await theirs.status(false);
    out.worktree = elsewhere;
    const moved = cannot(st, true) ?? await update(elsewhere, theirs, st);
    if (!moved.ok) return moved;
  } else if (dry) {
    out.moved = s.behind; out.changed = "ref";
    out.did.push(`Would move ${BRANCH} forward ${commits(s.behind)}, to ${s.upstream}. Only the ref would move: this checkout is on ${on}, so no file changes.`);
  } else {
    const slash = s.upstream.indexOf("/");
    const moved = await git("fetch", "--quiet", "--no-tags", s.upstream.slice(0, slash), `${s.upstream.slice(slash + 1)}:${BRANCH}`);
    if (!moved.ok) return refuse("failed", `Git wouldn't move ${BRANCH} forward:\n${lastLines(moved.out)}`);
    out.moved = s.behind; out.changed = "ref";
    out.did.push(`Moved ${BRANCH} forward ${commits(s.behind)}, to ${s.upstream}. Only the ref moved: this checkout is on ${on}, so no file changed.`);
  }

  // The branch here has nothing left to do: gone from where it was pushed, or all of it in main.
  const gone = tidy && s.branch ? await done(s.branch) : "";
  out.merged = !!gone;

  if (!o.switch) {
    if (gone) out.did.push(`${gone} Nothing here is uncommitted, so npm run catch-up -- --switch puts this checkout on ${BRANCH}.`);
    return out;
  }
  if (gone) out.did.push(gone);
  if (dry) {
    out.switched = true; out.changed = "files";
    out.did.push(`Would switch this checkout from ${on} to ${BRANCH}, then install packages and build the desktop app's shell again if they changed.`);
    return out;
  }
  const from = await git("rev-parse", "HEAD");
  const switched = await git("checkout", "--quiet", BRANCH);
  if (!switched.ok) return refuse("failed", `Git wouldn't switch this checkout to ${BRANCH}:\n${lastLines(switched.out)}`);
  out.switched = true; out.changed = "files";
  out.did.push(`Switched this checkout from ${on} to ${BRANCH}.`);
  const st = await mine.status(false), to = await git("rev-parse", "HEAD");
  if (!from.ok || !to.ok || from.out === to.out) return out; // the same commit: no file changed (not known: the next update says)
  return cannot(st, true) ?? update(o.root, mine, st, from.out);

  // Whether a branch is done with: "" when it isn't, or can't be told. A branch that was never
  // pushed, or that follows main itself (a worktree's, before its first push), says nothing either way.
  async function done(branch: string): Promise<string> {
    const remote = await git("config", "--get", `branch.${branch}.remote`), merge = await git("config", "--get", `branch.${branch}.merge`);
    if (!remote.ok || !merge.ok || !remote.out || remote.out === ".") return "";
    if (`${remote.out}/${merge.out.replace(/^refs\/heads\//, "")}` === s.upstream) return "";
    const there = await runFor(o.root)("git", ["ls-remote", "--heads", remote.out, merge.out], 20_000);
    if (there.ok && !there.out) return `The branch ${branch} is gone from ${remote.out}: merged, or deleted there.`;
    return (await git("merge-base", "--is-ancestor", "HEAD", s.upstream)).ok ? `The branch ${branch} is merged into ${BRANCH}.` : "";
  }
}
