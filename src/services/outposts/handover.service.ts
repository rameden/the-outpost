// Moving a conversation to another outpost on this machine (History's "Move to another outpost…").
//
// Each outpost is its own folder and its own server (outpost.ts), and only an outpost's own server
// writes its records. So a move never writes another outpost's state files: it leaves a hand-over
// in that outpost's camp/incoming/ and the outpost takes it in itself, when it starts and on a slow
// poll after that (startHandOvers). That works the same whether the other outpost is running or not.
//
// The order is what keeps a move from losing anything:
//   1. Everything that belongs to the conversation is copied into camp/incoming/.part-…: its runs
//      (threads.jsonl), its events (feed.jsonl), its ratings, its attachments (camp/uploads), the
//      pictures it showed and the transcripts a reply resumes from (camp/runs). A dot-folder is
//      never taken in, so a half-written copy is invisible.
//   2. Every file of the copy is read back and checked against what it should hold. Only then is
//      the folder renamed to the conversation's id, which hands it over in one step.
//   3. Only then is the conversation taken off here: first hidden (one atomic write of
//      conversations.json, with where it went), then its lines dropped from this outpost's files.
//      If that last part fails, it's already gone from view and is finished on the next poll.
// A failure before step 3 leaves this outpost exactly as it was and no hand-over behind.
// The receiving side is as careful: it checks the copy again, never overwrites a file it already
// has, skips any run it already holds (so taking the same hand-over in twice changes nothing), and
// removes the hand-over only once all of it is in.
//
// What doesn't move: usage and cost (camp/quest-log.jsonl) stay with the outpost that spent them;
// the crew's own outputs folders keep their files (pictures are copied, not taken); checkpoints
// and the folders the conversation worked in belong to this outpost's own setup.

import { randomBytes } from "node:crypto";
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync } from "node:fs";
import { connect } from "node:net";
import { dirname, join } from "node:path";
import { appendLine, rewriteLog, writeAtomic } from "../../utils/atomic.js";
import { UPLOADS_DIR } from "../run/attachments.service.js";
import { CODE_ROOT, campDir, campOf } from "../../config/paths.js";
import { hasTitle, history, markArrived, markMoved, movedAway, projectOf } from "../projects/conversations.service.js";
import { isConfidential, webAccessOf } from "../run/webaccess.service.js";
import { emit } from "../run/events.service.js";
import { FEED_PATH, feedEventsOf } from "../../stores/feed.store.js";
import { allFeedback, FEEDBACK_PATH } from "../memory/feedback.service.js";
import { goalFor } from "../run/goals.service.js";
import { outpostsHome, readOutpost, OUTPOST_FILE } from "../../config/outpost.js";
import { canon as real } from "../../utils/platform.js";
import { conversationOf, prStates, pulls } from "../projects/pulls.service.js";
import { RUNS_DIR, flushRuns } from "../../stores/runstore.store.js";
import { noteWritten } from "../memory/searchindex.service.js";
import { allTurns, copyTurns, THREADS_PATH, type Turn, turnsOf } from "../../stores/threads.store.js";
import { dropUploadsOf } from "./uploads.service.js";
import { sha256 } from "../../utils/hash.js";

export const INCOMING_DIR = campDir("incoming");
const MANIFEST = "manifest.json";
export const CHECKOUT_ID = "_checkout"; // the outpost that is the code's own folder (Tosche Station, unless renamed)
const THREAD_ID = /^[A-Za-z0-9_-]{1,100}$/;
const BATCH = /^[\w-]{6,40}$/;

// ---------- The outposts on this machine ----------
export type Known = { id: string; name: string; port: number; dir: string };


// Every other outpost on this machine: the code's own folder and each one in ~/Outposts, by the
// name and port in its camp/outpost.json. The page only ever sends back one of these ids.
export function outpostsOnMachine(o: { root?: string; home?: string; here?: string } = {}): Known[] {
  const here = real(o.here ?? process.cwd());
  const root = o.root ?? CODE_ROOT, home = o.home ?? outpostsHome();
  const found: Known[] = [];
  if (existsSync(campOf(root))) found.push({ id: CHECKOUT_ID, ...readOutpost(root), dir: root });
  let names: string[] = [];
  try { names = readdirSync(home, { withFileTypes: true }).filter((e) => e.isDirectory() && !e.name.startsWith(".")).map((e) => e.name).sort(); } catch { /* none made yet */ }
  for (const name of names) {
    const dir = join(home, name);
    if (existsSync(join(dir, OUTPOST_FILE))) found.push({ id: name, ...readOutpost(dir), dir });
  }
  return found.filter((k) => real(k.dir) !== here).map(({ id, name, port, dir }) => ({ id, name, port, dir }));
}

// Whether something is answering on this machine at that port (the outpost is running).
export function listening(port: number, timeoutMs = 400): Promise<boolean> {
  return new Promise((done) => {
    const s = connect({ port, host: "127.0.0.1" });
    const end = (up: boolean) => { s.destroy(); done(up); };
    s.setTimeout(timeoutMs, () => end(false));
    s.once("connect", () => end(true));
    s.once("error", () => end(false));
  });
}

// ---------- Whether a conversation may go ----------
// Why it can't be moved now, in plain words; null when it can. busy: whether this outpost still has
// work of the conversation running or waiting (mission control's queue, which only it knows).
export function whyNotMove(thread: string, o: { busy?: (thread: string, expeditions: string[]) => boolean } = {}): string | null {
  const turns = turnsOf(thread);
  if (!THREAD_ID.test(thread) || !turns.length || !history().conversations.some((c) => c.id === thread)) return "There's no such conversation here.";
  const runs = turns.map((t) => t.expedition);
  if (o.busy?.(thread, runs)) return "It has work in progress. Wait for it to finish, or stop it, then move it.";
  const held = turns.find((t) => t.parked && !t.parked.aside && !turns.some((u) => u.started === t.parked!.ask));
  if (held) return "It has a plan waiting to be started. Start it or set it aside first.";
  if (goalFor(thread)?.status === "active") return "It has a goal it's still working toward. Clear the goal first.";
  if (turns.some((t) => Object.values(t.workspaces ?? {}).some((w) => w?.path && existsSync(w.path)))) return "It has a worktree here. A worktree belongs to this outpost's folders, so remove it (or finish the work) first.";
  const open = prStates().some((p) => p.conversation === thread && p.state === "OPEN")
    || pulls().pulls.some((p) => p.state === "OPEN" && conversationOf(p, turns)?.thread === thread);
  if (open) return "It has an open pull request. Its checks and comments are followed here, so merge or close it first.";
  if (isConfidential(webAccessOf(projectOf(thread).id))) return `It's in a confidential project ("${projectOf(thread).name}"), so it stays in this outpost.`;
  return null;
}

// ---------- What belongs to a conversation ----------
const sha = (b: Buffer | string) => sha256(b);
const lines = (path: string) => { try { return readFileSync(path, "utf8").split("\n").filter(Boolean); } catch { return []; } };

// The lines of a JSONL file that belong to these runs, by which run each names as its own.
function ownLines(path: string, ids: Set<string>, of: (row: any) => string | undefined, rows = lines(path)): { mine: string[]; rest: string[] } {
  const mine: string[] = [], rest: string[] = [];
  const all = [...ids];
  for (const line of rows) {
    let ours = false;
    if (all.some((id) => line.includes(id))) { try { const id = of(JSON.parse(line)); ours = !!id && ids.has(id); } catch { /* a damaged line stays */ } }
    (ours ? mine : rest).push(line);
  }
  return { mine, rest };
}
const feedRun = (e: any) => e?.expeditionId ?? (e?.type === "expedition_start" || e?.type === "expedition_end" ? e.id : undefined);
const feedbackRun = (f: any) => f?.expedition;

// Every file under a folder, as paths from the outpost's folder ("camp/uploads/…").
function filesUnder(rel: string): string[] {
  const out: string[] = [];
  const walk = (r: string) => {
    let entries;
    try { entries = readdirSync(r, { withFileTypes: true }); } catch { return; }
    for (const e of entries) { const p = `${r}/${e.name}`; if (e.isDirectory()) walk(p); else if (e.isFile()) out.push(p); }
  };
  walk(rel);
  return out;
}
const isFile = (p: string) => { try { return statSync(p).isFile(); } catch { return false; } };
const slashed = (p: string) => p.replace(/[\\/]+/g, "/");

type Gathered = { turns: Turn[]; feed: string[]; feedback: string[]; files: string[]; batches: Set<string> };

function gather(thread: string): Gathered {
  const turns = turnsOf(thread);
  const ids = new Set(turns.map((t) => t.expedition));
  const feed = ownLines(FEED_PATH, ids, feedRun).mine;
  const feedback = ownLines(FEEDBACK_PATH, ids, feedbackRun).mine;
  const batches = new Set<string>(), pictures = new Set<string>();
  const uploads = slashed(UPLOADS_DIR);
  for (const text of [...feed, ...turns.map((t) => t.task)]) {
    for (const m of slashed(text).matchAll(/uploads\/([\w-]{6,40})\//g)) if (BATCH.test(m[1]) && existsSync(`${uploads}/${m[1]}`)) batches.add(m[1]);
  }
  for (const line of feed) {
    try {
      const e = JSON.parse(line);
      const p = e?.type === "file" ? safeRel(e.path) : null;
      if (p && /^camp\/agents\/[\w-]+\/outputs\//.test(p) && isFile(p)) pictures.add(p);
    } catch { /* not one we can read */ }
  }
  let runs: string[] = [];
  flushRuns(); // a transcript still on its way to disk goes with it
  try { runs = readdirSync(RUNS_DIR).filter((n) => n.startsWith(`${thread}_`) && n.endsWith(".json")).map((n) => `${slashed(RUNS_DIR)}/${n}`); } catch { /* none */ }
  const files = [...[...batches].flatMap((b) => filesUnder(`${uploads}/${b}`)), ...pictures, ...runs];
  // Folders that belong to this outpost (a worktree, a linked folder by its name here, an Outpost
  // ticket kept here) don't mean anything in another one, so they're left off what goes.
  const portable = turns.map(({ workspaces: _w, links: _l, without: _o, ticket: _t, ...rest }) => rest as Turn);
  return { turns: portable, feed, feedback, files, batches };
}

type Manifest = { v: 1; thread: string; from: string; sent: string; title?: string; parts: Record<string, string>; files: Record<string, string>; counts: { turns: number; events: number; ratings: number; files: number } };
const PARTS = ["turns.jsonl", "feed.jsonl", "feedback.jsonl"] as const;
const joined = (rows: string[]) => (rows.length ? rows.join("\n") + "\n" : "");

// A path from the outpost's folder that stays inside its camp folder.
function safeRel(rel: unknown): string | null {
  if (typeof rel !== "string") return null;
  const r = slashed(rel);
  return r.startsWith(campDir() + "/") && !r.includes(":") && !r.split("/").some((s) => s === ".." || s === "." || s === "") ? r : null;
}

// Read a hand-over back and check every part is there and holds what the manifest says.
function check(dir: string): Manifest {
  const m = JSON.parse(readFileSync(join(dir, MANIFEST), "utf8")) as Manifest;
  if (m?.v !== 1 || typeof m.thread !== "string" || !THREAD_ID.test(m.thread) || !m.parts || !m.files) throw new Error("its manifest can't be read");
  for (const part of PARTS) if (sha(readFileSync(join(dir, part))) !== m.parts[part]) throw new Error(`${part} isn't what was sent`);
  for (const [rel, want] of Object.entries(m.files)) {
    if (!safeRel(rel)) throw new Error(`it names a file outside its own folder (${rel})`);
    if (sha(readFileSync(join(dir, "files", rel))) !== want) throw new Error(`${rel} isn't what was sent`);
  }
  const count = (part: string) => lines(join(dir, part)).length;
  if (count("turns.jsonl") !== m.counts.turns || count("feed.jsonl") !== m.counts.events || count("feedback.jsonl") !== m.counts.ratings || Object.keys(m.files).length !== m.counts.files) throw new Error("it's missing something");
  return m;
}

// ---------- Moving one out ----------
export type MoveOut = { ok: true; to: Known; finished: boolean } | { ok: false; error: string };
type MoveOpts = { root?: string; home?: string; busy?: (thread: string, expeditions: string[]) => boolean; from?: string; fail?: (step: "copy" | "hand-over" | "purge") => void };

export async function moveOut(thread: string, toId: unknown, o: MoveOpts = {}): Promise<MoveOut> {
  const why = whyNotMove(thread, o);
  if (why) return { ok: false, error: why };
  const to = outpostsOnMachine(o).find((k) => k.id === toId);
  if (!to) return { ok: false, error: "That outpost isn't one on this machine." };
  const inbox = join(to.dir, INCOMING_DIR);
  if (!existsSync(campOf(to.dir))) return { ok: false, error: `${to.name} hasn't been set up yet. Start it once, then move the conversation.` };
  const ready = join(inbox, thread);
  if (existsSync(ready)) return { ok: false, error: `This conversation is already on its way to ${to.name}, waiting for it to start.` };

  const g = gather(thread);
  const part = join(inbox, `.part-${thread}-${randomBytes(4).toString("hex")}`);
  try {
    const sent: Manifest = {
      v: 1, thread, from: o.from ?? readOutpost().name, sent: new Date().toISOString(), ...(hasTitle(thread) ? { title: history().conversations.find((c) => c.id === thread)?.title } : {}),
      parts: {}, files: {}, counts: { turns: g.turns.length, events: g.feed.length, ratings: g.feedback.length, files: g.files.length },
    };
    const write = (rel: string, body: string | Buffer) => { writeAtomic(join(part, rel), body); return sha(body); };
    sent.parts["turns.jsonl"] = write("turns.jsonl", joined(g.turns.map((t) => JSON.stringify(t))));
    sent.parts["feed.jsonl"] = write("feed.jsonl", joined(g.feed));
    sent.parts["feedback.jsonl"] = write("feedback.jsonl", joined(g.feedback));
    for (const rel of g.files) {
      const dest = join(part, "files", rel);
      mkdirSync(dirname(dest), { recursive: true });
      copyFileSync(rel, dest);
      sent.files[rel] = sha(readFileSync(rel));
      o.fail?.("copy");
    }
    writeAtomic(join(part, MANIFEST), JSON.stringify(sent, null, 1));
    check(part); // every part, read back from where it was written
    o.fail?.("hand-over");
    renameSync(part, ready);
  } catch (e: any) {
    try { rmSync(part, { recursive: true, force: true }); } catch { /* nothing to tidy */ }
    return { ok: false, error: `Nothing was moved: the copy for ${to.name} couldn't be made (${String(e?.message ?? e).slice(0, 160)}).` };
  }

  // It's handed over: now take it off here.
  markMoved(thread, to.name);
  let finished = true;
  const runs = [...new Set(g.turns.map((t) => t.expedition))]; // (nothing here says which were its own, once it's cleared)
  try { o.fail?.("purge"); purge(thread); } catch (e: any) {
    finished = false; // hidden already; settleHandOvers finishes it
    console.error(`⚠️ moved a conversation to ${to.name}, but couldn't clear it from here yet: ${e?.message ?? e}`);
  }
  // Its attachments went with it: the ones nothing else here uses go too. Any it can't tell about
  // stay, as unused uploads (Settings → General says why).
  if (finished) try { await dropUploadsOf(thread, g.batches, runs); } catch (e: any) { console.error(`⚠️ couldn't clear the attachments of a conversation moved to ${to.name}: ${e?.message ?? e}`); }
  return { ok: true, to, finished };
}

// Drop a moved conversation's lines from this outpost's files. Its runs go last: while any is left,
// the move counts as unfinished (and is finished at the next settle).
function purge(thread: string) {
  const ids = new Set(turnsOf(thread).map((t) => t.expedition));
  if (!ids.size) return;
  for (const [path, of] of [[FEED_PATH, feedRun], [FEEDBACK_PATH, feedbackRun]] as const) {
    // Under the log's lock, from the file as it is then: a line another process adds meanwhile stays.
    rewriteLog(path, (text) => {
      const { mine, rest } = ownLines(path, ids, of, text.split("\n").filter(Boolean));
      return mine.length ? joined(rest) : null;
    });
  }
  flushRuns(); // (nothing still on its way is written back after these go)
  try { for (const n of readdirSync(RUNS_DIR)) if (n.startsWith(`${thread}_`) && n.endsWith(".json")) rmSync(join(RUNS_DIR, n), { force: true }); } catch { /* none */ }
  const cleared = rewriteLog(THREADS_PATH, (text) => {
    const raw = text.split("\n").filter(Boolean);
    const kept = raw.filter((l) => { try { return JSON.parse(l).thread !== thread; } catch { return true; } });
    return kept.length !== raw.length ? joined(kept) : null;
  });
  if (cleared) noteWritten();
}

// ---------- Taking hand-overs in ----------
export type Settled = { arrived: string[]; waiting: string[]; finished: string[] };

// Take in whatever has been handed to this outpost, and finish any move out of it that didn't get
// as far as clearing up. Run by this outpost's own server: at start and on a slow poll.
export function settleHandOvers(): Settled {
  const done: Settled = { arrived: [], waiting: [], finished: [] };
  const left = new Set(allTurns().map((t) => t.thread));
  for (const thread of movedAway()) {
    if (!left.has(thread)) continue;
    // One that can't be cleared just now (another process is at one of its logs, or a file can't
    // be written) is left for the next look: it mustn't keep the others, or what has arrived, waiting.
    try { purge(thread); done.finished.push(thread); }
    catch (e: any) { console.error(`⚠️ a conversation that was moved away couldn't be cleared from here yet: ${e?.message ?? e}`); }
  }

  let names: string[] = [];
  try { names = readdirSync(INCOMING_DIR).filter((n) => !n.startsWith(".")); } catch { return done; }
  for (const name of names) {
    const dir = join(INCOMING_DIR, name);
    let m: Manifest;
    try {
      if (!existsSync(join(dir, MANIFEST))) continue;
      m = check(dir);
      if (m.thread !== name) throw new Error("it's under the wrong name");
    } catch (e: any) {
      if (!warned.has(name)) { warned.add(name); console.error(`⚠️ a conversation handed to this outpost (${name}) couldn't be taken in: ${e?.message ?? e}. It's kept in ${INCOMING_DIR}.`); }
      done.waiting.push(name);
      continue;
    }
    takeIn(dir, m);
    rmSync(dir, { recursive: true, force: true });
    done.arrived.push(m.thread);
  }
  if (done.arrived.length) emit({ type: "changed", what: "history" });
  return done;
}
const warned = new Set<string>();

function takeIn(dir: string, m: Manifest) {
  // Files first: a file already here is never written over.
  for (const rel of Object.keys(m.files)) {
    const dest = safeRel(rel)!;
    if (existsSync(dest)) continue;
    mkdirSync(dirname(dest), { recursive: true });
    copyFileSync(join(dir, "files", rel), dest);
  }
  const turns = lines(join(dir, "turns.jsonl")).map((l) => JSON.parse(l) as Turn).filter((t) => t.thread === m.thread);
  const ids = turns.map((t) => t.expedition);
  // A run already here (taken in before, part-way) isn't added twice.
  const have = new Set(allTurns().map((t) => t.expedition));
  const haveEvents = new Set(feedEventsOf(ids).map((e) => e.expeditionId!));
  const haveRatings = new Set(allFeedback().map((f) => f.expedition));
  const events = lines(join(dir, "feed.jsonl")).filter((l) => { try { const id = feedRun(JSON.parse(l)); return id && ids.includes(id) && !haveEvents.has(id); } catch { return false; } });
  const ratings = lines(join(dir, "feedback.jsonl")).filter((l) => { try { const id = feedbackRun(JSON.parse(l)); return id && ids.includes(id) && !haveRatings.has(id); } catch { return false; } });
  if (events.length) appendLine(FEED_PATH, events.join("\n"));
  if (ratings.length) appendLine(FEEDBACK_PATH, ratings.join("\n"));
  // The runs last: they're what puts it in the history.
  copyTurns(turns.filter((t) => !have.has(t.expedition)));
  markArrived(m.thread, m.title);
}

// At start, then every so often (unref'd: it never keeps the process up).
export function startHandOvers(everyMs = 20_000): NodeJS.Timeout {
  const run = () => {
    try {
      const s = settleHandOvers();
      if (s.arrived.length) console.log(`📬 ${s.arrived.length} conversation${s.arrived.length === 1 ? "" : "s"} moved here from another outpost`);
    } catch (e: any) { console.error(`💥 hand-overs: ${e?.message ?? e}`); }
  };
  run();
  return setInterval(run, everyMs).unref();
}

// For the page: the other outposts, whether each is running, and (when it can't go) why not.
export async function moveChoices(thread: string, o: { root?: string; home?: string; busy?: MoveOpts["busy"]; probe?: (port: number) => Promise<boolean> } = {}) {
  const probe = o.probe ?? listening;
  const outposts = await Promise.all(outpostsOnMachine(o).map(async (k) => ({ id: k.id, name: k.name, running: await probe(k.port) })));
  const refusal = whyNotMove(thread, o);
  return { outposts, ...(refusal ? { refusal } : {}) };
}
