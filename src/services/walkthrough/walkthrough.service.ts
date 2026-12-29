// A walkthrough of a branch: built, kept, read back, and let go of.
//
// It explains the commits a branch has beyond where it left the repository's default branch, in
// the worktree it's checked out in (a linked folder, or a worktree of one). Building one is the
// facts (facts.service.ts, no model) and then the stops (stops.service.ts, one model turn beside
// the queue). It's kept for the branch's commit (stores/walkthroughs.store.ts), so asking for the
// same commit again gives the kept one back and asks no model. After a new commit the kept one is
// behind: it's still given, and said to be. One built for the new commit takes its place.
//
// A build is started and not waited for: where it stands is read (walkStatus). One that came to
// nothing leaves no file, and why is remembered until the next build of that commit or a restart.
// Kept ones go when their folder, their branch or their link has gone (letGoOfWalkthroughs: a few
// minutes after the outpost starts, and daily).

import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { emit } from "../run/events.service.js";
import { startBeside, stopBeside } from "../run/queue.service.js";
import { findLink, type Link } from "../projects/links.service.js";
import { history } from "../projects/conversations.service.js";
import { askGit, checked, defaultBranches, git } from "../projects/repos.service.js";
import { isConfidential, webAccessOf } from "../run/webaccess.service.js";
import { isPaused } from "../../stores/pause.store.js";
import { pauseMessage, pausedUntil } from "../../stores/limits.store.js";
import { allKept, dropKept, dropOthers, keepWalkthrough, keptAt, keptFor, placeKey } from "../../stores/walkthroughs.store.js";
import { isGitCut } from "../../utils/gitrun.js";
import { refuse } from "../../utils/http.js";
import { canon } from "../../utils/platform.js";
import { sizeOf, walkSize, type Facts, type WalkEstimate, type WalkStatus, type Walkthrough } from "../../shared/walkthrough.js";
import { changeFacts } from "./facts.service.js";
import { MAX_READ_TOKENS, estimateOf, writeStops, type Commit } from "./stops.service.js";

/** A work folder, as the page names one: a linked folder by name, and the worktree of it. */
export type At = { link: string; path: string };
type Place = { link: Link; folder: string; branch: string; head: string; base: string; project?: string };

// The project a folder's code belongs to, for where it may be sent and whose budget it's on: a
// confidential project that links it before any other, since its rule is the stricter.
function projectOfLink(link: string): string | undefined {
  const mine = history().projects.filter((p) => p.links?.includes(link));
  return (mine.find((p) => isConfidential(webAccessOf(p.id))) ?? mine[0])?.id;
}

// Where the folder is now: its branch, that branch's commit, and where it left the default branch.
// Refuses, in words the page can show, a folder that has no branch to walk through.
async function placeAt(at: At): Promise<Place> {
  const link = findLink(at.link);
  if (!link) throw refuse(404, `No linked folder named "${at.link}".`);
  let folder: string;
  try { folder = await checked(at); } catch (e) { if (isGitCut(e)) throw e; throw refuse(404, (e as Error).message); }
  const branch = await askGit(folder, ["symbolic-ref", "--quiet", "--short", "HEAD"]);
  if (!branch) throw refuse(409, "This folder isn't on a branch (its HEAD is detached), so there's no branch to walk through.");
  const defaults = await defaultBranches(folder);
  if (defaults.has(branch)) throw refuse(409, `${branch} is the repository's default branch. A walkthrough explains what a branch adds to it.`);
  const head = await git(folder, ["rev-parse", "HEAD"]);
  // Where it left the default branch: against the remote's when this checkout has heard of it (origin/HEAD's own first), else the local one.
  const refs = new Set((await git(folder, ["for-each-ref", "refs/remotes/origin", "refs/heads", "--format=%(refname)"])).split("\n"));
  const names = [...defaults].reverse();
  const from = [...names.map((d) => `refs/remotes/origin/${d}`), ...names.map((d) => `refs/heads/${d}`)].find((r) => refs.has(r));
  const base = from ? await askGit(folder, ["merge-base", from, "HEAD"]) : "";
  if (!base) throw refuse(409, "This repository has no main or master branch to compare the branch with.");
  if (base === head) throw refuse(409, `${branch} has no commits of its own yet, so there's nothing to walk through.`);
  return { link, folder, branch, head, base, project: projectOfLink(link.name) };
}

// ---------- The facts, kept for a moment ----------
// The size is asked for and then the build: the same facts, worked out once.
const FACTS_KEPT = 4;
type Read = { facts: Facts; commits: Commit[] };
const reads = new Map<string, Promise<Read>>();
type FactsReader = (folder: string, base: string, head: string, o: { link: Link }) => Promise<Facts>;
let readFacts: FactsReader = changeFacts;
export const setFactsReaderForTests = (fn: FactsReader | null) => { readFacts = fn ?? changeFacts; reads.clear(); };

const MAX_COMMITS = 200;
async function commitsOf(p: Place): Promise<Commit[]> {
  const said = await git(p.folder, ["log", "--reverse", `--max-count=${MAX_COMMITS}`, "--no-merges", "--format=%s%x00%b%x01", `${p.base}..${p.head}`]);
  return said.split("\u0001").map((c) => c.replace(/^\n/, "")).filter((c) => c.trim()).map((c) => { const [subject = "", body = ""] = c.split("\0"); return { subject: subject.trim(), body: body.trim() }; });
}
function factsOf(p: Place): Promise<Read> {
  const key = `${canon(p.folder)}\0${p.base}\0${p.head}`;
  let got = reads.get(key);
  if (!got) {
    got = Promise.all([readFacts(p.folder, p.base, p.head, { link: p.link }), commitsOf(p)]).then(([facts, commits]) => ({ facts, commits }));
    reads.set(key, got);
    got.catch(() => reads.delete(key));
    for (const k of [...reads.keys()].slice(0, Math.max(0, reads.size - FACTS_KEPT))) reads.delete(k);
  }
  return got;
}

// ---------- Where one stands ----------

const going = new Map<string, string>();   // a commit being built → the build's id
const came = new Map<string, string>();    // a commit whose last build came to nothing → why
const keyOf = (p: Pick<Place, "folder" | "branch" | "head">) => `${placeKey(p.folder, p.branch)}-${p.head}`;
const stateOf = (w: Walkthrough) => (w.checked ? "done" as const : "unchecked" as const);

function statusOf(p: Place): WalkStatus {
  const key = keyOf(p);
  const here = keptAt(p.folder, p.branch, p.head);
  const shown = here ?? keptFor(p.folder, p.branch)[0];
  const said = { branch: p.branch, head: p.head, behind: !!shown && shown.head !== p.head, ...(shown ? { walkthrough: shown } : {}) };
  if (going.has(key)) return { state: "building", ...said };
  if (here) return { state: stateOf(here), ...said };
  if (came.has(key)) return { state: "failed", ...said, error: came.get(key)! };
  return { state: shown ? stateOf(shown) : "none", ...said };
}

/** Where the folder's branch stands: no walkthrough, one building, one kept (checked or not), and
 *  whether the one given explains an earlier commit than the branch is at. */
export const walkStatus = async (at: At): Promise<WalkStatus> => statusOf(await placeAt(at));

/** How big a build would be, before anyone asks for it: the facts' counts and a rough token count.
 *  `kept`: this commit has one already, so asking costs nothing. `tooLarge`: it wouldn't be built. */
export async function walkEstimate(at: At): Promise<WalkEstimate & { branch: string; head: string; kept: boolean; tooLarge: boolean }> {
  const p = await placeAt(at);
  const { facts, commits } = await factsOf(p);
  const est = estimateOf(facts, commits, p.project);
  return { ...est, branch: p.branch, head: p.head, kept: !!keptAt(p.folder, p.branch, p.head), tooLarge: est.tokens > MAX_READ_TOKENS };
}

const changed = () => emit({ type: "changed", what: "walkthrough" });

/** Build the walkthrough of the folder's branch as it is now. It's under way when this returns (or
 *  already kept, and given back as it is). again: build it anew although this commit has one. */
export async function buildWalkthrough(at: At, o: { again?: boolean } = {}): Promise<WalkStatus> {
  const p = await placeAt(at);
  const key = keyOf(p);
  if (going.has(key) || (!o.again && keptAt(p.folder, p.branch, p.head))) return statusOf(p);
  if (isPaused()) throw refuse(409, "Everything is paused, walkthroughs too. /resume to carry on.");
  const id = randomUUID();
  going.set(key, id);
  came.delete(key);
  startBeside(async (signal) => {
    const started = Date.now();
    try {
      const { facts, commits } = await factsOf(p);
      if (signal.aborted) throw new Error("stopped"); // (stopped while the facts were read: no model is asked)
      const estimate = estimateOf(facts, commits, p.project);
      if (estimate.tokens > MAX_READ_TOKENS) throw new Error(`This change is too large to explain in one go: about ${estimate.tokens.toLocaleString("en-US")} tokens to read, and ${MAX_READ_TOKENS.toLocaleString("en-US")} is the most.`);
      const until = pausedUntil(Date.now(), estimate.model);
      if (until) throw new Error(`${pauseMessage(until, estimate.model)} A walkthrough can't be built until then.`);
      const built = await writeStops({ id, facts, commits, size: estimate.size, model: estimate.model, project: p.project, signal });
      const w: Walkthrough = {
        ...built.stops, id, link: p.link.name, folder: p.folder, branch: p.branch, base: p.base, head: p.head, built: new Date().toISOString(),
        size: walkSize({ ...sizeOf(facts), stops: built.stops.stops.length }), facts, checked: built.checked, failed: built.failed, estimate,
        took: { model: built.model, seconds: Math.round((Date.now() - started) / 1000), asks: built.asks,
          input: built.usage.input + built.usage.cacheRead + built.usage.cacheWrite, output: built.usage.output, costUsd: built.costUsd },
      };
      keepWalkthrough(w);
      dropOthers(p.folder, p.branch, p.head);
    } catch (err) {
      came.set(key, signal.aborted ? "It was stopped before it was built." : String((err as Error)?.message ?? err));
    } finally {
      going.delete(key);
      changed();
    }
  }, id);
  changed();
  return statusOf(p);
}

/** Stop the build of the folder's branch as it is now. False when none is under way. */
export async function stopWalkthrough(at: At): Promise<boolean> {
  const id = going.get(keyOf(await placeAt(at)));
  return !!id && stopBeside(id);
}

// ---------- Letting go ----------

/** Lets go of every kept walkthrough whose link is no longer linked, whose folder is gone, or whose
 *  branch the repository no longer has. One git gives no answer about is kept. How many went. */
export async function letGoOfWalkthroughs(): Promise<number> {
  let gone = 0;
  for (const w of allKept()) {
    const link = findLink(w.link);
    let there = !!link && existsSync(w.folder);
    if (there) {
      try { there = !!(await askGit(link!.path, ["rev-parse", "--verify", "--quiet", `refs/heads/${w.branch}`])); }
      catch { continue; } // no answer: not "the branch is gone"
    }
    if (!there && !going.has(keyOf(w))) { dropKept(w); gone++; }
  }
  return gone;
}

const FIRST_SWEEP_MS = 4 * 60_000, DAY = 24 * 60 * 60_000;
/** Lets go a few minutes after the outpost starts, and once a day after that. */
export function startWalkthroughSweeps(report?: (gone: number) => void): void {
  const go = () => void letGoOfWalkthroughs().then((n) => { if (n) report?.(n); }, () => {});
  setTimeout(go, FIRST_SWEEP_MS).unref();
  setInterval(go, DAY).unref();
}
