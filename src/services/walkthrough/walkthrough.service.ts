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
import { history, noteWalk, projectOf } from "../projects/conversations.service.js";
import { askGit, checked, defaultBranches, git } from "../projects/repos.service.js";
import { isConfidential, webAccessOf } from "../run/webaccess.service.js";
import { isPaused } from "../../stores/pause.store.js";
import { pauseMessage, pausedUntil } from "../../stores/limits.store.js";
import { allTurns, turnsOf } from "../../stores/threads.store.js";
import { allKept, dropKept, dropOthers, keepWalkthrough, keptAt, keptFor, placeKey } from "../../stores/walkthroughs.store.js";
import { isGitCut } from "../../utils/gitrun.js";
import { refuse } from "../../utils/http.js";
import { canon } from "../../utils/platform.js";
import { sizeOf, walkSize, type Facts, type WalkEstimate, type WalkStatus, type Walked, type Walkthrough } from "../../shared/walkthrough.js";
import { changeFacts } from "./facts.service.js";
import { MAX_READ_TOKENS, estimateOf, writeStops, type Commit } from "./stops.service.js";

/** A work folder, as the page names one: a linked folder by name, and the worktree of it. */
export type At = { link: string; path: string };
type Place = { link: Link; folder: string; branch: string; head: string; base: string };

// The project a folder's code belongs to, for where it may be sent and whose budget it's on. The
// projects that link the folder, and the project of every conversation whose work is in it: one that
// worked in this worktree (or left a branch in it), or brought the linked folder in. A conversation
// can work in a folder its project doesn't link, and its code is that project's all the same. A
// confidential one before any other, since its rule is the stricter.
// asking: the conversation it was asked for in, whose project counts whether or not it worked here.
function projectOfPlace(p: Pick<Place, "link" | "folder">, asking?: string): string | undefined {
  const link = p.link.name, here = canon(p.folder);
  const { projects, conversations } = history();
  const mine = projects.filter((x) => x.links?.includes(link)).map((x) => x.id);
  const paths = new Map<string, boolean>(); // (each folder a run worked in is looked up once)
  const same = (path: string | undefined) => {
    if (!path) return false;
    let is = paths.get(path);
    if (is === undefined) paths.set(path, (is = path === p.folder || canon(path) === here));
    return is;
  };
  const worked = new Set<string>();
  for (const t of allTurns()) {
    if (same(t.workspaces?.[link]?.path) || t.leftAt?.some((l) => l.link === link && same(l.path))) worked.add(projectOf(t.thread).id);
  }
  for (const c of conversations) if (c.links?.includes(link)) worked.add(c.project);
  if (asking) worked.add(projectOf(asking).id);
  const all = [...mine, ...worked];
  return all.find((id) => isConfidential(webAccessOf(id))) ?? all[0];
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
  // Where it left the default branch. That branch can be here twice over (the remote's copy and the
  // local one, which may be ahead of it or long behind) and under a stale second name (a master kept
  // after the move to main), so every one there is asked, and the nearest answer is where it left:
  // commits that are on any copy of the default branch aren't the branch's own.
  const refs = new Set((await git(folder, ["for-each-ref", "refs/remotes/origin", "refs/heads", "--format=%(refname)"])).split("\n"));
  let base = "", fewest = Infinity;
  for (const ref of [...defaults].flatMap((d) => [`refs/remotes/origin/${d}`, `refs/heads/${d}`]).filter((r) => refs.has(r))) {
    const left = await askGit(folder, ["merge-base", ref, "HEAD"]);
    const own = left ? Number(await askGit(folder, ["rev-list", "--count", `${left}..HEAD`])) : NaN;
    if (Number.isFinite(own) && own < fewest) { base = left; fewest = own; }
  }
  if (!base) throw refuse(409, "This repository has no main or master branch to compare the branch with.");
  if (base === head) throw refuse(409, `${branch} has no commits of its own yet, so there's nothing to walk through.`);
  return { link, folder, branch, head, base };
}

// ---------- The facts, kept for a moment ----------
// The size is asked for and then the build: the same facts, worked out once. A build that's stopped
// stops the reading of them too, unless a size, or another build, is waiting on the same ones.
const FACTS_KEPT = 4;
type Read = { facts: Facts; commits: Commit[] };
type Reading = { read: Promise<Read>; stop: AbortController; builds: number; sized: boolean };
const reads = new Map<string, Reading>();
type FactsReader = (folder: string, base: string, head: string, o: { link: Link; signal?: AbortSignal }) => Promise<Facts>;
let readFacts: FactsReader = changeFacts;
export const setFactsReaderForTests = (fn: FactsReader | null) => { readFacts = fn ?? changeFacts; reads.clear(); };

const MAX_COMMITS = 200;
async function commitsOf(p: Place): Promise<Commit[]> {
  const said = await git(p.folder, ["log", "--reverse", `--max-count=${MAX_COMMITS}`, "--no-merges", "--format=%s%x00%b%x01", `${p.base}..${p.head}`]);
  return said.split("\u0001").map((c) => c.replace(/^\n/, "")).filter((c) => c.trim()).map((c) => { const [subject = "", body = ""] = c.split("\0"); return { subject: subject.trim(), body: body.trim() }; });
}
// signal: a build's own, which Stop aborts. The build then waits on the facts no longer, whoever else
// does, and a read that's ended is let go of at once, so the next ask reads them anew.
function factsOf(p: Place, signal?: AbortSignal): Promise<Read> {
  const key = `${canon(p.folder)}\0${p.base}\0${p.head}`;
  let got = reads.get(key);
  if (!got) {
    const stop = new AbortController();
    const read = Promise.all([readFacts(p.folder, p.base, p.head, { link: p.link, signal: stop.signal }), commitsOf(p)]).then(([facts, commits]) => ({ facts, commits }));
    const made = (got = { read, stop, builds: 0, sized: false });
    reads.set(key, made);
    read.catch(() => { if (reads.get(key) === made) reads.delete(key); });
    for (const k of [...reads.keys()].slice(0, Math.max(0, reads.size - FACTS_KEPT))) reads.delete(k);
  }
  if (!signal) { got.sized = true; return got.read; }
  const mine = got;
  mine.builds++;
  return new Promise<Read>((ok, no) => {
    const stopped = () => {
      if (--mine.builds === 0 && !mine.sized) { mine.stop.abort(); if (reads.get(key) === mine) reads.delete(key); }
      no(signal.reason);
    };
    signal.addEventListener("abort", stopped, { once: true });
    // (Once the facts are read a stop is the model's turn's to heed, and they stay kept.)
    void mine.read.then(ok, no).then(() => signal.removeEventListener("abort", stopped));
  });
}

// ---------- Where one stands ----------

// One build at a time for a folder's branch, whatever commit it's of: a build asked for at a new
// commit ends the one before it. A commit whose last build came to nothing, and why, is kept until
// the next build of it or a restart.
type Going = { id: string; head: string; folder: string; ended: Promise<void> };
const going = new Map<string, Going>();    // a folder's branch (placeKey) → its build
const came = new Map<string, string>();    // a commit (keyOf) → why its last build came to nothing
const keyOf = (p: Pick<Place, "folder" | "branch" | "head">) => `${placeKey(p.folder, p.branch)}-${p.head}`;
const stateOf = (w: Walkthrough) => (w.checked ? "done" as const : "unchecked" as const);

function statusOf(p: Place): WalkStatus {
  const here = keptAt(p.folder, p.branch, p.head);
  const shown = here ?? keptFor(p.folder, p.branch)[0];
  const why = came.get(keyOf(p));
  const said = { branch: p.branch, head: p.head, behind: !!shown && shown.head !== p.head, ...(shown ? { walkthrough: shown } : {}) };
  if (going.get(placeKey(p.folder, p.branch))?.head === p.head) return { state: "building", ...said };
  if (here) return { state: stateOf(here), ...said, ...(why ? { error: why } : {}) }; // (kept, and a later build of it came to nothing)
  if (why) return { state: "failed", ...said, error: why };
  return { state: shown ? stateOf(shown) : "none", ...said };
}

// What's said of a place to whoever asked: where it stands, and how many files in the folder have
// edits nobody committed (a walkthrough explains commits, so those aren't in it, and it says so).
// (Where it stands is read before git is asked: a build just started is said to be building, however quick it is.)
async function saidOf(p: Place, stands: WalkStatus = statusOf(p)): Promise<WalkStatus> {
  const loose = (await askGit(p.folder, ["status", "--porcelain"]).catch(() => "")).split("\n").filter((l) => l.trim()).length;
  return { ...stands, ...(loose ? { uncommitted: loose } : {}) };
}

/** Where the folder's branch stands: no walkthrough, one building, one kept (checked or not), and
 *  whether the one given explains an earlier commit than the branch is at. */
export const walkStatus = async (at: At): Promise<WalkStatus> => saidOf(await placeAt(at));

/** How big a build would be, before anyone asks for it: the facts' counts and a rough token count.
 *  `kept`: this commit has one already, so asking costs nothing. `tooLarge`: it wouldn't be built. */
export async function walkEstimate(at: At): Promise<WalkEstimate & { branch: string; head: string; kept: boolean; tooLarge: boolean }> {
  const p = await placeAt(at);
  const { facts, commits } = await factsOf(p);
  const est = estimateOf(facts, commits, projectOfPlace(p));
  return { ...est, branch: p.branch, head: p.head, kept: !!keptAt(p.folder, p.branch, p.head), tooLarge: est.tokens > MAX_READ_TOKENS };
}

const changed = () => emit({ type: "changed", what: "walkthrough" });

/** Build the walkthrough of the folder's branch as it is now. It's under way when this returns (or
 *  already kept, and given back as it is). again: build it anew although this commit has one.
 *  thread: the conversation it was asked for in, when there is one. */
export async function buildWalkthrough(at: At, o: { again?: boolean; thread?: string } = {}): Promise<WalkStatus> {
  const p = await placeAt(at);
  const key = keyOf(p), place = placeKey(p.folder, p.branch);
  const now = going.get(place);
  if (now?.head === p.head || (!o.again && keptAt(p.folder, p.branch, p.head))) return saidOf(p);
  if (isPaused()) throw refuse(409, "Everything is paused, walkthroughs too. /resume to carry on.");
  if (now) stopBeside(now.id); // the branch has moved on since that one was asked for: it would be behind when it's done
  const id = randomUUID();
  let over = () => {};
  going.set(place, { id, head: p.head, folder: canon(p.folder), ended: new Promise<void>((done) => { over = done; }) });
  came.delete(key);
  startBeside(async (signal) => {
    const started = new Date();
    try {
      const { facts, commits } = await factsOf(p, signal);
      if (signal.aborted) throw new Error("stopped"); // (stopped while the facts were read: no model is asked)
      // (Whose it is, as things stand when the model is about to be asked: a project made confidential
      // since the build was asked for is gone by.)
      const project = projectOfPlace(p, o.thread);
      const estimate = estimateOf(facts, commits, project);
      if (estimate.tokens > MAX_READ_TOKENS) throw new Error(`This change is too large to explain in one go: about ${estimate.tokens.toLocaleString("en-US")} tokens to read, and ${MAX_READ_TOKENS.toLocaleString("en-US")} is the most.`);
      const until = pausedUntil(Date.now(), estimate.model);
      if (until) throw new Error(`${pauseMessage(until, estimate.model)} A walkthrough can't be built until then.`);
      const built = await writeStops({ id, facts, commits, size: estimate.size, model: estimate.model, project, signal });
      const w: Walkthrough = {
        ...built.stops, id, link: p.link.name, folder: p.folder, branch: p.branch, base: p.base, head: p.head, built: new Date().toISOString(),
        size: walkSize({ ...sizeOf(facts), stops: built.stops.stops.length }), facts, checked: built.checked, failed: built.failed, estimate,
        took: { model: built.model, seconds: Math.round((Date.now() - started.getTime()) / 1000), asks: built.asks,
          input: built.usage.input + built.usage.cacheRead + built.usage.cacheWrite, output: built.usage.output, costUsd: built.costUsd,
          ...(built.firstFailed?.length ? { firstFailed: built.firstFailed } : {}) },
      };
      keepWalkthrough(w);
      dropOthers(p.folder, p.branch, p.head, started.toISOString()); // (never one built since this began)
    } catch (err) {
      came.set(key, signal.aborted ? "It was stopped before it was built." : String((err as Error)?.message ?? err));
    } finally {
      if (going.get(place)?.id === id) going.delete(place);
      over();
      changed();
    }
  }, id);
  changed();
  return saidOf(p);
}

/** The same, waited for: where the branch stands once whatever is building has ended (the terminal's
 *  /walkthrough, which has no page to hear that it's done). */
export async function builtWalkthrough(at: At, o: { again?: boolean; thread?: string } = {}): Promise<WalkStatus> {
  const first = await buildWalkthrough(at, o);
  if (first.state !== "building") return first;
  const p = await placeAt(at);
  await going.get(placeKey(p.folder, p.branch))?.ended;
  return saidOf(p);
}

// ---------- A conversation's own ----------
// /walkthrough, and the Walk through button, are about the branch a conversation's work is on: one
// this outpost made for it. Which that is, and where the card it leaves sits.

/** The folder whose branch a conversation's walkthrough is of: a worktree the camp made for it, or a
 *  branch its runs made commits on elsewhere (Turn.leftAt). The first of them with something to walk
 *  through; folder: only the one in this linked folder. Refuses, in a sentence, when there is none. */
export async function placeOfConversation(thread: string, folder?: string): Promise<At> {
  const turns = turnsOf(thread);
  const worked = [...turns].reverse().find((t) => t.workspaces && Object.keys(t.workspaces).length)?.workspaces ?? {};
  const made = Object.entries(worked).filter(([, w]) => w.created).map(([link, w]) => ({ link, path: w.path }));
  const left = turns.flatMap((t) => t.leftAt ?? []).reverse().map((l) => ({ link: l.link, path: l.path }));
  const seen = new Set<string>();
  const all = [...made, ...left].filter((c) => (!folder || c.link === folder) && !seen.has(canon(c.path)) && !!seen.add(canon(c.path)));
  if (!all.length) {
    throw refuse(409, folder && [...made, ...left].length ? `This conversation made no branch in links/${folder}, so there's nothing there to walk through.`
      : "There's nothing to walk through here: a walkthrough explains a branch this conversation's work made, and it has made none.");
  }
  let why: unknown;
  for (const at of all) {
    try { await placeAt(at); return at; } catch (e) { if (isGitCut(e)) throw e; why ??= e; }
  }
  throw why;
}

/** Keeps, on the conversation, that it asked for this folder's walkthrough, and the run its card
 *  sits under (after: the conversation's latest when it isn't one of its runs). */
export function keepWalk(thread: string, at: At, branch: string, after?: string): Walked | undefined {
  const runs = turnsOf(thread).map((t) => t.expedition);
  const under = after && runs.includes(after) ? after : runs.at(-1);
  if (!under) return undefined;
  const walk = noteWalk(thread, { link: at.link, path: at.path, branch, after: under });
  if (walk) emit({ type: "changed", what: "history" });
  return walk;
}

/** Stop whatever is being built in the folder. It's found by the folder alone, so a build can be
 *  stopped after the folder has moved to another commit or branch. False when none is under way. */
export async function stopWalkthrough(at: At): Promise<boolean> {
  let folder: string;
  try { folder = canon(await checked(at)); } catch (e) { if (isGitCut(e)) throw e; throw refuse(404, (e as Error).message); }
  let stopped = false;
  for (const g of going.values()) if (g.folder === folder && stopBeside(g.id)) stopped = true;
  return stopped;
}

// ---------- In plain words ----------

/** A walkthrough as the terminal prints it: its stops in order, in plain words, with what's true
 *  of it said first (unchecked, behind, uncommitted edits) and that a model wrote it said last. */
export function walkText(s: WalkStatus): string {
  const w = s.walkthrough;
  if (!w) return s.state === "failed" ? `The walkthrough of ${s.branch} wasn't built: ${s.error}` : `No walkthrough of ${s.branch} is kept.`;
  const out: string[] = [`${w.title}`, `${w.branch} at ${w.head.slice(0, 10)} · ${w.stops.length} ${w.stops.length === 1 ? "stop" : "stops"} · ${w.facts.files} ${w.facts.files === 1 ? "file" : "files"}, +${w.facts.added} −${w.facts.removed}`];
  if (s.behind) out.push(`Behind: the branch is at ${s.head.slice(0, 10)} now, and this explains ${w.head.slice(0, 10)}.`);
  if (s.error) out.push(`Building it again came to nothing: ${s.error}`);
  if (!w.checked) out.push(`Unchecked: the stops didn't pass the check against the diff.`, ...w.failed.map((f) => `  - ${f}`));
  if (w.checked && w.took.firstFailed?.length) out.push(`This is the model's second answer: its first failed the check on ${w.took.firstFailed.length} ${w.took.firstFailed.length === 1 ? "point" : "points"}.`);
  if (s.uncommitted) out.push(`${s.uncommitted} uncommitted ${s.uncommitted === 1 ? "file isn't" : "files aren't"} in it: a walkthrough explains commits.`);
  w.stops.forEach((stop, i) => {
    out.push("", `${i + 1}. ${stop.title}`, stop.words);
    if (stop.watch.length) out.push("Watch for:", ...stop.watch.map((x) => `  - ${x}`));
    out.push(`Say: ${stop.say}`, `Check yourself: ${stop.check.q}`, `  ${stop.check.a}`);
  });
  if (w.notInStop.length) out.push("", "Not in a stop:", ...w.notInStop.map((n) => `  - ${n.file}: ${n.note}`));
  out.push("", `A model's reading of the diff (${w.took.model}): the names are checked against the change, the sentences aren't.`);
  return out.join("\n");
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
    if (!there && !going.has(w.place)) { dropKept(w.file); gone++; }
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
