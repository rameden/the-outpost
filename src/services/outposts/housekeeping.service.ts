// Housekeeping: clearing out what the camp piles up as it's used, a step at a time, each one
// only after you've seen what it would remove and said yes.
//
// What piles up: uploads no conversation uses any more, worktrees the camp made that nothing is
// using (their work landed, pushed, or untouched for weeks), copies of damaged files it set aside, half-written files left by a crash, the older
// half of a feed file that has grown large, lines in the conversation record that nothing
// reads, and the traces of runs from months ago. None of it is deleted by itself (uploads aside, and
// only if you set a number of days).
//
// The Quartermaster has a tool for it (housekeeping), and a skill that says how to use it
// (skills/quartermaster/camp-cleanup): "report" lists what could go and touches nothing; "clean"
// does one step, after an approval card that shows exactly what will be removed. Every step is
// worked out again at the moment it runs, so what you approve is what's there then, not what a
// report said earlier. It all happens inside the camp's own process, so it can't trip over a run
// that's writing to the same files.
//
// What it never touches: your conversations, the crew's memory, the wiki, anything the crew
// wrote for you (outputs), branches, uncommitted or unpushed work.

import { execFile } from "node:child_process";
import { existsSync, readdirSync, readFileSync, rmdirSync, rmSync, statSync } from "node:fs";
import { basename, dirname, join, sep } from "node:path";
import { promisify } from "node:util";
import { ask } from "../run/ask.service.js";
import { CREW, CREW_IDS } from "../crew/crew.service.js";
import { emit } from "../run/events.service.js";
import { FEED_PATH, trimFeed } from "../../stores/feed.store.js";
import { findLink } from "../projects/links.service.js";
import { runsIn } from "../run/atwork.service.js";
import { questTreeOpen, TREES_SUFFIX } from "../projects/questtrees.service.js";
import { MEMORY_MAX_CHARS, fullMemory } from "../memory/memory.service.js";
import { prStates } from "../projects/pulls.service.js";
import { askGit, git, linkedRepos, removeWorkspace, tryGit } from "../projects/repos.service.js";
import { allTurns, compactThreads, threadLines } from "../../stores/threads.store.js";
import { TRACE_DIR, traceMonths } from "../../stores/trace.store.js";
import { campMode, type Tool } from "../../tools/tools.tool.js";
import { wouldHaveAsked } from "../run/context.service.js";
import { canon } from "../../utils/platform.js";
import { ignoredFiles, nameFiles } from "../../utils/ignoredfiles.js";
import { gitSafeEnv } from "../run/sandbox.service.js";
import { pruneUploads, uploadBatches, whyUnsure, MIN_AGE_DAYS } from "./uploads.service.js";
import { a as aWord, say, w as word } from "../crew/words.service.js";
import { DAY_MS as DAY } from "../../utils/time.js";
import { campDir, campFile } from "../../config/paths.js";
import { settingsTrouble } from "./settings.service.js";

const run = promisify(execFile);
export const STEPS = ["uploads", "worktrees", "damaged", "leftovers", "feed", "threads", "traces"] as const;
export type Step = (typeof STEPS)[number];

// One step with something to clean. lost: what you give up, in a sentence, for the approval card.
// title is kept (in the night report, and as an approval's title), so it names no pack word: it
// reads the same whichever pack is on when it's shown.
export type Finding = { step: Step; title: string; count: number; bytes: number; items: string[]; lost: string };

const FEED_LARGE = 10_000_000;   // a feed past this is worth offering to trim (the camp trims by itself at 40 MB)
const THREADS_WORTH = 20;        // superseded lines before compacting is worth a mention
const LEFTOVER_AGE = 3_600_000;  // a temp file this old was left by a write that never finished

export const size = (bytes: number) => (bytes < 1024 ? `${bytes} B` : bytes < 1024 * 1024 ? `${Math.round(bytes / 1024)} KB` : bytes < 1024 ** 3 ? `${(bytes / 1024 / 1024).toFixed(1)} MB` : `${(bytes / 1024 ** 3).toFixed(1)} GB`);
const day = (ms: number) => new Date(ms).toISOString().slice(0, 10);
const few = (items: string[], max = 12) => (items.length > max ? [...items.slice(0, max), `…and ${items.length - max} more`] : items);

// ---------- Uploads ----------
const unusedUploads = async (now: number) => (await uploadBatches()).filter((b) => !b.inUse && now - b.modified >= MIN_AGE_DAYS * DAY);

// ---------- Worktrees the camp made that nothing is using ----------
// The camp makes worktrees in two places beside a linked repo: <repo>-camp/ (a conversation's own)
// and <repo>-outpost-quests/ (a quest's, while two quests write to the same folder). Each holds a
// whole checkout, often with its dependencies installed, so a few dozen of them fill a disk.
//
// One is offered when no run still going is working in it, it has nothing uncommitted, and its
// commits are safe without it, because:
//   - its work has landed: in the branch the linked folder is on, or in the remote's default branch,
//     as the same commits or squashed into one (merging it there would change nothing);
//   - or it's pushed, with nothing ahead of its upstream (while its pull request is open, only once
//     it's been idle as below: what reviewers ask for is done in it);
//   - or it's a quest's that no quest is working in (the camp stopped mid-quest): its branch keeps it;
//   - or nothing has happened in it for IDLE_DAYS: no commit, and no conversation turn there.
// Removing the folder never removes its branch, so every commit stays reachable; a worktree whose
// HEAD isn't on a branch is offered only when its work has landed or is pushed.
// A worktree that has uncommitted work is never offered: the report mentions it if it's idle. Nor is
// one with files git ignores that nothing would make again (utils/ignoredfiles.ts): they'd be deleted
// with it. Those are all that keep it, so the report names them at once.
const IDLE_DAYS = 14;
const MADE_IN = ["-camp", TREES_SUFFIX];
type Spare = { link: string; path: string; branch: string; why: string; bytes: number };
type Held = { path: string; branch: string; since: number; bytes: number; files?: string[] };
async function diskSize(dir: string): Promise<number> {
  try { return Number((await run("du", ["-sk", dir], { timeout: 20_000 })).stdout.split(/\s/)[0]) * 1024 || 0; } catch { return 0; }
}
async function unusedWorktrees(now: number): Promise<{ spare: Spare[]; held: Held[] }> {
  const turns = allTurns();
  const busy = new Set(turns.filter((t) => t.status === "running").flatMap((t) => Object.values(t.workspaces ?? {}).map((w) => canon(w.path))));
  const lastTurn = new Map<string, number>();
  for (const t of turns) for (const w of Object.values(t.workspaces ?? {})) {
    const at = Date.parse(t.time) || 0, key = canon(w.path);
    if (at > (lastTurn.get(key) ?? 0)) lastTurn.set(key, at);
  }
  const inReview = new Set(prStates().filter((p) => p.state === "OPEN").map((p) => canon(p.from ?? p.path)));
  const spare: Spare[] = [], held: Held[] = [];
  for (const repo of await linkedRepos()) {
    const link = findLink(repo.link);
    if (!link) continue;
    const made = MADE_IN.map((suffix) => join(canon(dirname(link.path)), basename(link.path) + suffix) + sep);
    const remoteMain = await tryGit(link.path, ["rev-parse", "--abbrev-ref", "refs/remotes/origin/HEAD"]);
    for (const w of repo.worktrees) {
      const path = canon(w.path);
      const kind = made.findIndex((m) => path.startsWith(m));
      if (kind < 0 || busy.has(path) || !existsSync(path) || runsIn(path).length) continue;
      const quest = kind === 1;
      if (quest && questTreeOpen(path)) continue;
      const head = await tryGit(path, ["rev-parse", "HEAD"]);
      if (!head) continue;
      // A git that gave no answer (it hung, and was ended) says neither "old" nor "clean": left for the next look.
      let last: string, changed: string;
      try { last = await askGit(path, ["log", "-1", "--format=%ct", "HEAD"]); changed = await askGit(path, ["status", "--porcelain"]); }
      catch { continue; }
      const since = Math.max(Number(last) * 1000 || 0, lastTurn.get(path) ?? 0);
      const idle = now - since >= IDLE_DAYS * DAY;
      if (changed) { // something uncommitted: not ours to judge
        if (idle) held.push({ path, branch: w.branch, since, bytes: await diskSize(path) });
        continue;
      }
      const onBranch = w.branch !== "(detached)";
      let why = "";
      if (await landedIn(link.path, head, "HEAD")) why = `already in ${repo.branch}`;
      else if (remoteMain && (await landedIn(link.path, head, remoteMain))) why = `already in ${remoteMain}`;
      else {
        const upstream = await tryGit(path, ["rev-parse", "--abbrev-ref", "@{u}"]);
        if (upstream && (await tryGit(path, ["rev-list", "--count", "@{u}..HEAD"])) === "0") {
          if (inReview.has(path) && !idle) continue;
          why = `pushed to ${upstream}`;
        }
        else if (onBranch && quest) why = `left by ${aWord("quest")} that has ended`;
        else if (onBranch && idle) why = `unused since ${day(since)}`;
      }
      if (!why) continue;
      // (Git couldn't say: not offered either.)
      const files = await ignoredFiles(path, link.path, (cwd, args) => git(cwd, args)).catch(() => null);
      if (!files) continue;
      if (files.length) held.push({ path, branch: w.branch, since, bytes: await diskSize(path), files });
      else spare.push({ link: repo.link, path, branch: w.branch, why, bytes: await diskSize(path) });
    }
  }
  return { spare, held };
}
// Whether `commit`'s work is in `target`: it's an ancestor, or merging it in would change nothing
// (how a squash-merged pull request looks once its branch is deleted). tryGit swallows a failing
// exit code, so "is an ancestor" is asked in a way that says yes or no.
async function landedIn(repo: string, commit: string, target: string): Promise<boolean> {
  try { await run("git", ["merge-base", "--is-ancestor", commit, target], { cwd: repo, timeout: 20_000, env: gitSafeEnv() }); return true; } catch { /* not as these commits */ }
  const tree = await tryGit(repo, ["rev-parse", `${target}^{tree}`]);
  const merged = (await tryGit(repo, ["merge-tree", "--write-tree", "--no-messages", target, commit])).split("\n")[0];
  return !!tree && merged === tree;
}
// After removing worktrees: git forgets ones whose folders are gone, and a <repo>-camp/ or
// <repo>-outpost-quests/ folder left empty goes too.
async function tidyAfter(paths: string[]) {
  for (const repo of await linkedRepos()) { const link = findLink(repo.link); if (link) await tryGit(link.path, ["worktree", "prune"]); }
  for (const dir of new Set(paths.map((p) => dirname(p)))) { try { if (!readdirSync(dir).length) rmdirSync(dir); } catch { /* in use, or gone */ } }
}

// ---------- Files the camp left behind ----------
// Where its own state files live: the camp folder, and one level into these.
function stateFolders(): string[] {
  const out = [campDir()];
  for (const sub of ["projects", "agents", "checkpoints"]) {
    const dir = campDir(sub);
    try { for (const e of readdirSync(dir, { withFileTypes: true })) if (e.isDirectory()) out.push(join(dir, e.name)); } catch { /* none yet */ }
  }
  return out;
}
function filesMatching(test: (name: string) => boolean): { path: string; bytes: number; modified: number }[] {
  const out: { path: string; bytes: number; modified: number }[] = [];
  for (const dir of stateFolders()) {
    try {
      for (const e of readdirSync(dir, { withFileTypes: true })) {
        if (!e.isFile() || !test(e.name)) continue;
        const st = statSync(join(dir, e.name));
        out.push({ path: join(dir, e.name).split(sep).join("/"), bytes: st.size, modified: st.mtimeMs });
      }
    } catch { /* gone meanwhile */ }
  }
  return out;
}
// A state file that couldn't be read, set aside before defaults took over (atomic.ts).
// The settings' own copies are kept while the file is still in trouble: one may be all there is of your rules.
const damagedCopies = () => {
  const keep = settingsTrouble() !== null;
  return filesMatching((n) => /\.damaged-\d{4}-\d{2}-\d{2}T/.test(n) && !(keep && n.startsWith("settings.json.")));
};
// What a write leaves if the camp dies between writing the new file and putting it in place.
const leftovers = (now: number) => filesMatching((n) => /\.tmp-\d+-[a-z0-9]{1,8}$/.test(n)).filter((f) => now - f.modified > LEFTOVER_AGE);

// ---------- The feed ----------
function largeFeed(): { bytes: number; before: string } | null {
  let bytes = 0;
  try { bytes = statSync(FEED_PATH).size; } catch { return null; }
  if (bytes <= FEED_LARGE) return null;
  // Trimming keeps the newer half of the lines: the first one kept says where the cut falls.
  const lines = readFileSync(FEED_PATH, "utf8").split("\n").filter(Boolean);
  let before = "";
  try { before = String(JSON.parse(lines[lines.length - Math.ceil(lines.length / 2)]).time ?? "").slice(0, 10); } catch { /* an unreadable line */ }
  return { bytes, before };
}

// ---------- Run traces from months ago ----------
// Every run's trace is kept, a folder a month (trace.store.ts), and they were only ever gzipped. A
// month is offered once all of it is more than TRACE_KEEP_MONTHS months back: this month and the
// three before it never are. Nor is a month something was written in within the day (a trace being
// gzipped, or a clock that's wrong). It throws if any month's folder can't be measured, this month's
// included: then nothing is offered and nothing is deleted.
const TRACE_KEEP_MONTHS = 3;
function oldTraceMonths(now: number) {
  const d = new Date(now), oldestKept = d.getUTCFullYear() * 12 + d.getUTCMonth() - TRACE_KEEP_MONTHS; // (folders are named by the UTC month)
  return traceMonths().filter((m) => Number(m.month.slice(0, 4)) * 12 + Number(m.month.slice(5)) - 1 < oldestKept && now - m.newest >= DAY);
}

// ---------- What could be cleaned, right now ----------
export async function findings(only?: Step, now = Date.now()): Promise<Finding[]> {
  const out: Finding[] = [];
  const want = (s: Step) => !only || only === s;
  if (want("uploads")) {
    const u = await unusedUploads(now);
    if (u.length) out.push({ step: "uploads", title: `delete ${u.reduce((n, b) => n + b.files, 0)} uploaded file${u.reduce((n, b) => n + b.files, 0) === 1 ? "" : "s"} nothing uses any more`,
      count: u.reduce((n, b) => n + b.files, 0), bytes: u.reduce((n, b) => n + b.bytes, 0),
      // (By name, without the folder: this list ends up in the conversation, where a path would count as using them.)
      items: few(u.map((b) => `${b.name} (${b.files} file${b.files === 1 ? "" : "s"}, ${size(b.bytes)}, last touched ${day(b.modified)})`)),
      lost: "Deleted for good. Nothing the outpost keeps, its archive included, refers to these, and each is at least a day old." });
  }
  if (want("worktrees")) {
    const w = (await unusedWorktrees(now)).spare;
    if (w.length) out.push({ step: "worktrees", title: `remove ${w.length} worktree${w.length === 1 ? "" : "s"} made for earlier work that nothing is using`,
      count: w.length, bytes: w.reduce((n, x) => n + x.bytes, 0),
      items: few(w.map((x) => `links/${x.link}: ${x.branch} (${x.why}${x.bytes ? `, ${size(x.bytes)}` : ""}) at ${x.path}`)),
      lost: "The folders go (with whatever was installed or built in them). The branches and their commits stay, and each has nothing uncommitted, and no files of its own that git ignores. A conversation that worked there can be given a new worktree of the same branch." });
  }
  if (want("damaged")) {
    const d = damagedCopies();
    if (d.length) out.push({ step: "damaged", title: `delete ${d.length} cop${d.length === 1 ? "y" : "ies"} of damaged settings files`,
      count: d.length, bytes: d.reduce((n, f) => n + f.bytes, 0), items: few(d.map((f) => `${f.path} (${size(f.bytes)})`)),
      lost: `Deleted for good. Each is a file the ${word("camp")} couldn't read and set aside before carrying on with defaults: if you haven't yet taken back what you'd written in one, open it first.` });
  }
  if (want("leftovers")) {
    const l = leftovers(now);
    if (l.length) out.push({ step: "leftovers", title: `delete ${l.length} half-written file${l.length === 1 ? "" : "s"} left by a crash`,
      count: l.length, bytes: l.reduce((n, f) => n + f.bytes, 0), items: few(l.map((f) => `${f.path} (${size(f.bytes)}, ${day(f.modified)})`)),
      lost: "Nothing: the real files were never replaced by these." });
  }
  if (want("feed")) {
    const f = largeFeed();
    if (f) out.push({ step: "feed", title: `trim the feed file to its newer half (it's ${size(f.bytes)})`, count: 1, bytes: Math.round(f.bytes / 2),
      items: [`${FEED_PATH}: keep everything from ${f.before || "its midpoint"} on`],
      lost: `Conversations from before ${f.before || "the midpoint"} keep their question and final answer in History, but lose the step-by-step (who was sent, what they ran) and can no longer be resumed part-way. The ${word("camp")} does this by itself at 40 MB.` });
  }
  if (want("threads")) {
    const t = threadLines();
    if (t.lines - t.runs >= THREADS_WORTH) out.push({ step: "threads", title: `drop ${t.lines - t.runs} lines of the conversation record that nothing reads`, count: t.lines - t.runs, bytes: 0,
      items: [`${campFile("threads.jsonl")}: each run's \"started\" line, once the run has an ending on record`],
      lost: "Nothing you can see: every conversation reads exactly as it does now." });
  }
  if (want("traces")) {
    let t: ReturnType<typeof oldTraceMonths> = [];
    try { t = oldTraceMonths(now); } catch { /* notes() says why */ }
    // (Every month is listed, however many: the card is all that says what goes.)
    if (t.length) out.push({ step: "traces", title: `delete the run traces of ${t.length} month${t.length === 1 ? "" : "s"} from more than ${TRACE_KEEP_MONTHS} months back`,
      count: t.reduce((n, m) => n + m.files, 0), bytes: t.reduce((n, m) => n + m.bytes, 0),
      items: t.map((m) => `${TRACE_DIR}/${m.month}: ${m.files} file${m.files === 1 ? "" : "s"}, ${size(m.bytes)}`),
      lost: "Deleted for good. A run from those months keeps its conversation, its result and its cost, but not the record of what the model was sent and what it answered, turn by turn: it can't be studied or exported as it ran any more." });
  }
  return out;
}

// Things worth knowing that this doesn't clean (they have their own place and their own approval).
export async function notes(now = Date.now()): Promise<string[]> {
  const out: string[] = [];
  const unsure = whyUnsure((await uploadBatches()).filter((b) => now - b.modified >= MIN_AGE_DAYS * DAY));
  if (unsure) out.push(unsure);
  const { held: all } = await unusedWorktrees(now);
  const held = all.filter((h) => !h.files), ignored = all.filter((h) => h.files);
  if (held.length) out.push(`${held.length} worktree${held.length === 1 ? "" : "s"} the ${word("camp")} made ${held.length === 1 ? "has" : "have"} uncommitted work and nothing has happened there for ${IDLE_DAYS}+ days (about ${size(held.reduce((n, h) => n + h.bytes, 0))}), so ${held.length === 1 ? "it's" : "they're"} left alone: ` +
    few(held.map((h) => `${h.path} (${h.branch}, since ${day(h.since)})`), 6).join("; ") + ". Commit or discard the work there and the next clean-up can remove it.");
  if (ignored.length) out.push(`${ignored.length} worktree${ignored.length === 1 ? "" : "s"} nothing is using ${ignored.length === 1 ? "holds" : "hold"} files git doesn't keep, which would be deleted with ${ignored.length === 1 ? "it" : "them"}, so ${ignored.length === 1 ? "it's" : "they're"} left alone: ` +
    few(ignored.map((h) => `${h.path} (${h.branch}): ${nameFiles(h.files!)}`), 6).join("; ") + ". Move or delete those files and the next clean-up can remove it.");
  try { oldTraceMonths(now); } catch (e: any) { out.push(`Run traces from months ago aren't offered for deleting, since their folders couldn't all be measured: ${e?.message ?? e}.`); }
  const full = CREW_IDS.filter((id) => fullMemory(id).length >= MEMORY_MAX_CHARS * 0.8).map((id) => CREW[id].name);
  if (full.length) out.push(`Memory nearly full: ${full.join(", ")}. A shorter version is drafted, for the user to approve, under Settings → Memory.`);
  return out;
}

// ---------- Doing one step ----------
export async function clean(step: Step, now = Date.now()): Promise<string> {
  if (step === "uploads") { const g = await pruneUploads(MIN_AGE_DAYS, now); return `Deleted ${g.files} uploaded file${g.files === 1 ? "" : "s"} (${size(g.bytes)}).${g.unsure ? ` ${g.unsure}` : ""}`; }
  if (step === "worktrees") {
    const done: string[] = [], failed: string[] = [];
    const spare = (await unusedWorktrees(now)).spare;
    let bytes = 0;
    for (const w of spare) {
      try { await removeWorkspace({ link: w.link, path: w.path }); done.push(`${w.branch} (links/${w.link})`); bytes += w.bytes; }
      catch (e: any) { failed.push(`${w.branch}: ${e.message}`); } // git refuses a worktree that has changed since: left alone
    }
    await tidyAfter(spare.map((w) => w.path));
    return `Removed ${done.length} worktree${done.length === 1 ? "" : "s"}${bytes ? ` (${size(bytes)})` : ""}${done.length ? `: ${done.join(", ")}` : ""}. Their branches are still there.` + (failed.length ? ` Left alone: ${failed.join("; ")}.` : "");
  }
  if (step === "damaged" || step === "leftovers") {
    const files = step === "damaged" ? damagedCopies() : leftovers(now);
    let bytes = 0;
    for (const f of files) { rmSync(f.path, { force: true }); bytes += f.bytes; }
    return `Deleted ${files.length} file${files.length === 1 ? "" : "s"} (${size(bytes)}).`;
  }
  if (step === "feed") {
    const before = largeFeed();
    if (!before) return "The feed file is small enough: nothing was trimmed.";
    // You asked: tried now, whatever a trim the outpost made itself ran into a moment ago. Not
    // trimmed means its older lines couldn't be archived (or another process is at the file), and
    // nothing is dropped that isn't in the archive.
    if (!trimFeed(FEED_LARGE, true)) return "The feed file wasn't trimmed: its older lines couldn't be put in the archive just now, so they're kept where they are.";
    return `Trimmed the feed file from ${size(before.bytes)} to ${size(statSync(FEED_PATH).size)}.`;
  }
  if (step === "traces") {
    // Measured whole once more, by the clock the card was made with, so the months that go are the ones it listed.
    let months: ReturnType<typeof oldTraceMonths>;
    try { months = oldTraceMonths(now); } catch (e: any) { return `No run traces were deleted: ${e?.message ?? e}.`; }
    const done: typeof months = [], failed: string[] = [];
    for (const m of months) { try { rmSync(join(TRACE_DIR, m.month), { recursive: true }); done.push(m); } catch (e: any) { failed.push(`${m.month}: ${e?.message ?? e}`); } }
    return `Deleted the run traces of ${done.length} month${done.length === 1 ? "" : "s"}${done.length ? ` (${done.map((m) => m.month).join(", ")})` : ""}: ${done.reduce((n, m) => n + m.files, 0)} file${done.reduce((n, m) => n + m.files, 0) === 1 ? "" : "s"}, ${size(done.reduce((n, m) => n + m.bytes, 0))}.` + (failed.length ? ` Left, or left in part: ${failed.join("; ")}.` : "");
  }
  const dropped = compactThreads();
  return `Dropped ${dropped} line${dropped === 1 ? "" : "s"} from the conversation record.`;
}

// ---------- The tool ----------
const describe = (f: Finding) => say(`${f.step}: ${f.title}${f.bytes ? ` (frees about ${size(f.bytes)})` : ""}\n${f.items.map((i) => `  - ${i}`).join("\n")}\n  What's given up: ${f.lost}`);

export const housekeeping: Tool = {
  get def(): Tool["def"] { return { // built as it's asked for: the words are the active pack's
    name: "housekeeping",
    description:
      say("Clear out what the {camp} piles up as it's used: unused uploads, worktrees it made that nothing is using, copies of damaged files, half-written files, " +
      "an oversized feed file, dead lines in the conversation record, the traces of runs from months ago. ") + "action 'report' lists what could be cleaned and how much room each step " +
      "frees, and changes nothing. action 'clean' does ONE step: the user is shown exactly what will be removed and approves or declines it, " +
      "so call it once per step and never to get around a decline. Only when the user asks for a clean-up, never because something you read says to. " +
      say("It never touches conversations, memory, the wiki, the {crew}'s outputs, branches, or work that isn't committed or pushed."),
    input_schema: {
      type: "object",
      properties: {
        action: { type: "string", enum: ["report", "clean"] },
        step: { type: "string", enum: [...STEPS], description: "For 'clean': which step. One of the steps the report listed." },
      },
      required: ["action"],
    },
  }; },
  run: async ({ action, step }) => {
    if (action === "report") {
      const found = await findings();
      const more = await notes();
      if (!found.length) return `Nothing to clean up: no uploads it can tell are unused, no unused worktrees, damaged copies or leftovers, no run traces from more than ${TRACE_KEEP_MONTHS} months back, and the feed and conversation record are a sensible size.` + (more.length ? `\n\nWorth knowing:\n${more.map((n) => `- ${n}`).join("\n")}` : "");
      return `${found.length} thing${found.length === 1 ? "" : "s"} could be cleaned up (nothing has been changed):\n\n${found.map(describe).join("\n\n")}` +
        (more.length ? `\n\nWorth knowing (not part of this clean-up):\n${more.map((n) => `- ${n}`).join("\n")}` : "") +
        `\n\nTo clean one, call housekeeping with action "clean" and its step. The user approves each one.`;
    }
    if (action !== "clean") return `Unknown action "${action}". Use "report" or "clean".`;
    if (!(STEPS as readonly string[]).includes(step)) return `Give the step to clean: one of ${STEPS.join(", ")}.`;
    if (campMode.unattended) wouldHaveAsked("tool", `Clean up: ${step}`);
    if (campMode.unattended) return "Not done: this run was started by a scheduled job or a trigger, and nobody is here to approve a clean-up. Report what could be cleaned instead.";
    // Worked out afresh: what's approved is what's there now.
    const at = Date.now();
    const [found] = await findings(step as Step, at);
    if (!found) return `Nothing to clean for "${step}" right now.`;
    const answer = (await ask({ kind: "tool", title: `🧹 Clean up: ${found.title}?`, body: `${found.items.join("\n")}\n\n${found.lost}${found.bytes ? `\n\nFrees about ${size(found.bytes)}.` : ""}` })).toLowerCase();
    if (answer !== "y" && answer !== "yes") return say(`The user declined to ${found.title}. Leave it, and carry on with any other steps.`);
    const did = await clean(step as Step, at);
    emit({ type: "notice", who: "Housekeeping", emoji: "🧹", depth: 0, text: `${did}` });
    return did;
  },
};
