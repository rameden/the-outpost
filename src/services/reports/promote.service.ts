// Making an eval case out of a real run: what was asked, the files as they were before it ran,
// and what you said should have happened. The case is written under camp/evals/<id>/, which stays
// on this machine (camp/ is never committed): a case made from real work must not end up in the
// repo's own evals/ folder.
//
// What a case is made from, all of it already on record for the run:
//   the request        the conversation's own record of it (camp/threads.jsonl: the whole text),
//                      else the feed's expedition_start, else the quest log's first 200 characters
//   how it ended       the quest log: status, turns, seconds, cost and model, per crew member
//   what you thought   your rating and note (feedback.service.ts), and what you did next (camp/signals.jsonl)
//   the files          the run's checkpoint: each file its file tools changed, as it was before
//
// Nothing is read from the folders the run worked in: only from the checkpoint's own copies. A
// path that points outside the working folder is never followed, a file that looks like a secret
// is never copied, and every piece of text kept is put through redact() first.
//
// evals/replay.ts runs a case again on today's code. Its results go beside the case, in
// camp/evals/<id>/replays/.

import { lstatSync, mkdirSync, readdirSync, readFileSync, realpathSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { dirname, isAbsolute, join } from "node:path";
import { readJsonl, writeJsonAtomic } from "../../utils/atomic.js";
import { ARCHIVE_DIR } from "../../stores/archive.store.js";
import { CHECKPOINTS_DIR } from "../run/checkpoints.service.js";
import { projectOf } from "../projects/conversations.service.js";
import type { CampEvent } from "../run/events.service.js";
import { feedEventsOf } from "../../stores/feed.store.js";
import { feedbackFor } from "../memory/feedback.service.js";
import { secretPath } from "../../utils/secretnames.js";
import { allQuests, isSmall, questCost, spendOf, type QuestEntry } from "../../stores/questlog.store.js";
import { redact, redactDeep } from "../../utils/redact.js";
import { SIGNALS_PATH } from "../../stores/signals.store.js";
import { allTurns } from "../../stores/threads.store.js";
import { appCommit } from "../outposts/version.service.js";
import { w } from "../crew/words.service.js";
import { usd } from "../run/costs.service.js";
import { guessNote } from "../../shared/guess.js";
import { plural } from "../../utils/text.js";
import { campDir } from "../../config/paths.js";
import { askEnd } from "../../shared/askend.js";

export type Promoted = {
  id: string;          // the case's id (and its folder's name under camp/evals/)
  dir: string;         // camp/evals/<id>
  files: number;       // how many files were saved as the run found them
  warnings: string[];  // what couldn't be captured, in plain words (a file too big to keep, a run with no checkpoint…)
};

export const CAPTURED_DIR = campDir("evals");

// One file the run changed with its file tools.
export type CapturedFile = {
  path: string;        // as the crew saw it: notes.md, camp/agents/scribe/outputs/a.md, links/web/src/app.ts
  existed: boolean;    // false: the run made it, so a replay starts without it
  saved: boolean;      // its contents before the run are in files/<path>
  bytes?: number;
  binary?: boolean;    // saved byte for byte (text is saved with credentials replaced)
  redacted?: boolean;  // a credential in it was replaced before it was saved
  why?: string;        // it existed but wasn't saved, and why
};

// One crew member's part of the run, as the quest log has it.
export type CapturedRun = {
  who: string;
  kind: QuestEntry["kind"];   // "expedition": whoever led it; "quest": someone it sent, or who you asked directly
  status: string;
  model: string;
  effort?: string;
  turns: number;
  seconds: number;
  costUsd: number;
  // What it ran on, when the log says (trace.store.ts's RunStamp): the build, and hashes of its prompt, tools and skills.
  quest?: string; run?: string; commit?: string; prompt?: string; tools?: string; skills?: string;
  trace?: string;             // everything it was sent and sent back (camp/traces/…)
  session?: string;           // its transcript (camp/agents/<id>/sessions/…)
};

export type CapturedCase = {
  id: string;                 // <date>-<the request, shortened>-<a few characters of the run's id>
  expedition: string;         // the run it was made from
  thread: string;             // the conversation that run was part of
  project: string;
  request: string;            // what you asked, as you wrote it (credentials replaced)
  requestedAt: string;
  agent: string;              // who you asked: "quartermaster", a crew member's id, or "chat"
  direct: boolean;            // asked of one crew member, not the Quartermaster
  source?: string;            // "user", "direct" or "job"
  job?: string;
  pickedModel?: string;       // the model you had picked for the conversation, if you had
  // The conversation before this run, when it was a reply: a replay is given it to read, as the run was.
  earlier?: { time: string; agent: string; direct: boolean; task: string; reply: string; status: string; aside?: boolean }[];
  // What else the run had to hand that a case can't hold: folders, tickets, attachments. By name only.
  context?: { links?: string[]; workspaces?: { link: string; branch: string; base?: string }[]; jira?: string; linear?: string; ticket?: string; attachments?: string[] };
  expect?: string;            // what should have happened: the judge marks a replay against it
  expectFrom?: "you" | "rating"; // you wrote it for the case, or it's the note on your thumbs-down
  rating?: { rating: "up" | "down"; note?: string; time: string };
  // What you did next (signals.store.ts). conversation: it was noted against the conversation, not this run alone.
  signals: { time: string; kind: string; detail?: unknown; conversation?: true }[];
  // What the run asked you along the way, and what you said. A replay answers a plan and a question the same way.
  asks: { kind: string; title: string; body: string; answer?: string }[];
  original: {
    status: string;
    turns: number;            // everyone's, added up
    seconds: number;          // start to finish
    costUsd: number;
    models: string[];
    commit?: string;          // the build of the app it ran on
    prompt?: string; tools?: string; skills?: string; // the lead's hashes (each crew member's are in runs)
    traces: string[];
    changed?: number;         // how many files it said it changed
    reply: string;            // its answer (credentials replaced, cut when very long)
    runs: CapturedRun[];
  };
  files: CapturedFile[];
  warnings: string[];
  capturedAt: string;
  capturedOn?: string;        // the build of the app that made the case
};

const RUN_ID = /^[\w.:@-]{1,120}$/;
const CHECKPOINT_ID = /^[a-zA-Z0-9-]{1,80}$/; // as checkpoints.service.ts has it: a run with any other id has no checkpoint
const CASE_ID = /^[a-z0-9]+(-[a-z0-9]+)*$/;
const MAX_CASE_BYTES = 50_000_000; // the files of one case, together
const MAX_REPLY = 8_000;
const MAX_EARLIER = 8;             // turns of the conversation before the run
const MAX_EARLIER_REPLY = 6_000;
const MAX_ASK = 2_000;
const MAX_EXPECT = 4_000;

const clip = (text: string, max: number) => (text.length > max ? `${text.slice(0, max)}\n[…cut: ${text.length - max} more characters]` : text);
const named = (paths: string[]) => `${paths.slice(0, 5).join(", ")}${paths.length > 5 ? `, and ${paths.length - 5} more` : ""}`;

// ---------- Reading the cases back ----------

export const capturedDir = (id: string) => join(CAPTURED_DIR, id);

export function capturedCase(id: string): CapturedCase | null {
  if (!CASE_ID.test(id)) return null;
  try {
    const c = JSON.parse(readFileSync(join(CAPTURED_DIR, id, "case.json"), "utf8")) as CapturedCase;
    return c && c.id === id && typeof c.request === "string" && typeof c.expedition === "string" ? c : null;
  } catch { return null; } // no case there, or one that was cut off mid-write
}

// Every case made from a run on this machine, oldest first. For the replay runner, and for a
// review that counts them.
export function capturedCases(): CapturedCase[] {
  let names: string[];
  try { names = readdirSync(CAPTURED_DIR); } catch { return []; }
  const out: CapturedCase[] = [];
  for (const name of names) {
    const c = capturedCase(name);
    if (c) out.push(c);
  }
  return out.sort((a, b) => String(a.capturedAt).localeCompare(String(b.capturedAt)) || a.id.localeCompare(b.id));
}

// ---------- The checkpoint: the files as they were before the run ----------

type CheckpointEntry = { path: string; existed: boolean; blob?: string; tooBig?: boolean; gone?: boolean };
type Checkpoint = { dir: string; files: CheckpointEntry[]; shells: string[] };

// The newest runs' checkpoints are in camp/checkpoints; older ones are moved to the archive with
// the same layout. The manifest is read as a file (checkpoints.service.ts keeps its reader to itself, and
// only knows the first of the two places).
function checkpointOf(expedition: string): Checkpoint | null {
  if (!CHECKPOINT_ID.test(expedition)) return null;
  for (const dir of [join(CHECKPOINTS_DIR, expedition), join(ARCHIVE_DIR, "checkpoints", expedition)]) {
    try {
      const m = JSON.parse(readFileSync(join(dir, "manifest.json"), "utf8"));
      if (!m || !Array.isArray(m.files)) continue;
      const shells = Array.isArray(m.snapshots) ? m.snapshots.map((s: any) => String(s?.shown ?? "")).filter(Boolean) : [];
      return { dir, files: m.files.filter((f: any) => f && typeof f.path === "string"), shells: [...new Set<string>(shells)] };
    } catch { /* not there, or damaged: try the other place */ }
  }
  return null;
}

// Where a checkpointed file goes inside the case, or why it isn't taken. The path is the one the
// crew saw. One that is absolute or climbs out with ".." is a file outside the working folder:
// it is never followed. A secret by its name (.env, a key file) is never copied.
export function placeIn(shown: string): { parts: string[] } | { why: "outside" | "secret" | "git" } {
  const parts = shown.split(/[\\/]+/).filter((p) => p && p !== ".");
  if (!parts.length || isAbsolute(shown) || /^[a-zA-Z]:/.test(shown) || shown.startsWith("~") || parts.includes("..")) return { why: "outside" };
  if (secretPath(parts.join("/"))) return { why: "secret" };
  if (parts.includes(".git")) return { why: "git" }; // git's own records: a remote's address can carry a token
  return { parts };
}

// The bytes as text, when that's what they are (so credentials in it can be replaced).
function asText(bytes: Buffer): string | null {
  if (bytes.includes(0)) return null;
  const text = bytes.toString("utf8");
  return Buffer.from(text, "utf8").equals(bytes) ? text : null;
}

// Copy the before-files into `into` (a fresh folder). Returns the list for the case and what to tell you.
function saveFiles(cp: Checkpoint, into: string): { files: CapturedFile[]; warnings: string[] } {
  const files: CapturedFile[] = [];
  const left: Record<"outside" | "secret" | "git" | "big" | "gone" | "missing" | "full" | "redacted", string[]> =
    { outside: [], secret: [], git: [], big: [], gone: [], missing: [], full: [], redacted: [] };
  const seen = new Set<string>();
  let total = 0;
  for (const e of cp.files) {
    if (seen.has(e.path)) continue;
    seen.add(e.path);
    const skip = (list: string[], why: string) => { list.push(e.path); files.push({ path: e.path, existed: true, saved: false, why }); };
    // Its worktree has been taken down: the checkpoint no longer counts it as something the run changed.
    if (e.gone) { left.gone.push(e.path); continue; }
    const place = placeIn(e.path);
    // The run made it: there is nothing from before to copy, whatever it is.
    if (!e.existed) { files.push({ path: "parts" in place ? place.parts.join("/") : e.path, existed: false, saved: false }); continue; }
    if ("why" in place) {
      if (place.why === "outside") skip(left.outside, "it is outside the working folder");
      else if (place.why === "secret") skip(left.secret, "it looks like a secret");
      else skip(left.git, "it is part of git's own records");
      continue;
    }
    const path = place.parts.join("/");
    if (e.tooBig) { skip(left.big, "it was too big to keep"); continue; }
    // The checkpoint's own copy, by the name checkpoints.service.ts gives it, and only if it is a plain
    // file in the checkpoint's folder (never a link to somewhere else).
    const blob = /^\d+\.orig$/.test(e.blob ?? "") ? join(cp.dir, e.blob!) : "";
    let size = -1;
    try { const st = blob ? lstatSync(blob) : null; if (st?.isFile()) size = st.size; } catch { /* gone */ }
    if (size < 0) { skip(left.missing, "its copy from before the run is missing"); continue; }
    if (total + size > MAX_CASE_BYTES) { skip(left.full, "the case was full"); continue; }
    try {
      const bytes = readFileSync(blob);
      const text = asText(bytes);
      const clean = text === null ? null : redact(text);
      const to = join(into, ...place.parts);
      mkdirSync(dirname(to), { recursive: true });
      writeFileSync(to, clean ?? bytes);
      total += size;
      const redacted = clean !== null && clean !== text;
      if (redacted) left.redacted.push(path);
      files.push({ path, existed: true, saved: true, bytes: clean === null ? size : Buffer.byteLength(clean), ...(text === null ? { binary: true } : {}), ...(redacted ? { redacted: true } : {}) });
    } catch { skip(left.missing, "its copy from before the run couldn't be read"); }
  }
  const warnings: string[] = [];
  const say = (list: string[], one: string, many: string) => { if (list.length) warnings.push(`${list.length === 1 ? one : many.replace("{n}", String(list.length))}: ${named(list)}.`); };
  say(left.secret, "1 file looks like a secret (a key, .env, credentials) and was not copied", "{n} files look like secrets (keys, .env, credentials) and were not copied");
  say(left.outside, "1 file is outside the working folder and was not copied", "{n} files are outside the working folder and were not copied");
  say(left.git, "1 file is part of git's own records and was not copied", "{n} files are part of git's own records and were not copied");
  say(left.big, "1 file was too big to keep (over 5 MB)", "{n} files were too big to keep (over 5 MB each)");
  say(left.gone, "1 file was changed in a worktree that has since been taken down, so it isn't in the case", "{n} files were changed in a worktree that has since been taken down, so they aren't in the case");
  say(left.missing, "The copy of 1 file from before the run couldn't be read", "The copies of {n} files from before the run couldn't be read");
  say(left.full, "1 file was left out because the case had reached 50 MB", "{n} files were left out because the case had reached 50 MB");
  say(left.redacted, "A credential was replaced in 1 file", "Credentials were replaced in {n} files");
  if (cp.shells.length) warnings.push(`The run also ran shell commands in ${named(cp.shells)}: what those changed is not in the case, only the files its file tools changed.`);
  return { files, warnings };
}

// ---------- The rest of the record ----------

type Signal = { time?: string; kind?: string; expedition?: string; thread?: string; detail?: unknown };

// What you did after the run (copied the answer, asked again, undid it…). The file is another
// part of the camp's; a camp that has none yet simply has no signals.
function signalsFor(expedition: string, thread: string): CapturedCase["signals"] {
  let all: Signal[];
  try { all = readJsonl<Signal>(SIGNALS_PATH); } catch { return []; }
  return all
    .filter((s) => s && typeof s.kind === "string" && (s.expedition === expedition || (!s.expedition && !!s.thread && s.thread === thread)))
    .slice(-200)
    .map((s) => ({ time: String(s.time ?? ""), kind: s.kind!, ...(s.detail !== undefined ? { detail: redactDeep(s.detail) } : {}), ...(s.expedition ? {} : { conversation: true as const }) }));
}

const eventsOf = <T extends CampEvent["type"]>(events: CampEvent[], type: T) =>
  events.filter((e): e is Extract<CampEvent, { type: T }> => e.type === type);

function runOf(q: QuestEntry): CapturedRun {
  return {
    who: q.character, kind: q.kind, status: q.status, model: q.model, ...(q.effort ? { effort: q.effort } : {}),
    turns: q.turns ?? 0, seconds: q.seconds ?? 0, costUsd: money(questCost(q)),
    ...(q.quest ? { quest: q.quest } : {}), ...(q.run ? { run: q.run } : {}), ...(q.commit ? { commit: q.commit } : {}),
    ...(q.prompt ? { prompt: q.prompt } : {}), ...(q.tools ? { tools: q.tools } : {}), ...(q.skills ? { skills: q.skills } : {}),
    ...(q.trace ? { trace: q.trace } : {}), ...(q.session ? { session: q.session } : {}),
  };
}
const money = (n: number) => Math.round((Number.isFinite(n) ? n : 0) * 1e6) / 1e6;

// A name you can read in a folder listing: the day, the start of the request, and a few
// characters that are the run's own (so two runs of the same request on one day stay apart).
function caseId(requestedAt: string, request: string, expedition: string, long = false): string {
  const day = /^\d{4}-\d{2}-\d{2}/.exec(requestedAt)?.[0] ?? new Date().toISOString().slice(0, 10);
  const words = request.toLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").split("-").filter(Boolean);
  let slug = "";
  for (const w of words) {
    if (slug.length + w.length + 1 > 40) break;
    slug += (slug ? "-" : "") + w;
  }
  const tail = createHash("sha256").update(expedition).digest("hex").slice(0, long ? 12 : 6);
  return `${day}-${slug || "run"}-${tail}`;
}

// The hard rule, checked where the writing happens: a case made from real work goes in camp/,
// which is never committed. (camp/evals standing in for a folder somewhere else would break it.)
function casesFolder(): string {
  mkdirSync(CAPTURED_DIR, { recursive: true });
  if (realpathSync(CAPTURED_DIR) !== join(realpathSync(campDir()), "evals")) throw new Error(`${CAPTURED_DIR} points somewhere outside ${campDir()}/, so nothing was written there. Cases made from real runs must stay in ${campDir()}/.`);
  return CAPTURED_DIR;
}

// expedition: the run's id. expect: what should have happened, in your words (the judge marks a
// replay against it); without it the case is kept and replayed, and nothing is required of it.
// Making a case from the same run again updates the one it has (its replays are kept).
export async function promoteRun(expedition: string, opts: { expect?: string } = {}): Promise<Promoted> {
  if (typeof expedition !== "string" || !RUN_ID.test(expedition)) throw new Error("That isn't a run's id, so there is nothing to make an eval from.");
  const turns = allTurns();
  const turn = turns.find((t) => t.expedition === expedition);
  const events = feedEventsOf([expedition]);
  const start = eventsOf(events, "expedition_start")[0];
  const end = eventsOf(events, "expedition_end").at(-1);
  const onLog = allQuests().filter((q) => q.expedition === expedition);
  const log = onLog.filter((q) => !isSmall(q)); // (the camp's small jobs for it add to its cost, and aren't part of the run)
  if (!turn && !start && !log.length) {
    throw new Error(`No run with the id ${expedition} is on record here (it isn't in the conversations, the feed or the ${w("log")}), so there is nothing to make an eval from.`);
  }
  const warnings: string[] = [];
  const lead = log.find((q) => q.kind !== "quest"); // the Quartermaster's own line (or the job's); a direct run has none

  // The request, from the fullest record there is of it.
  let asked = turn?.task?.trim() ?? "";
  if (!asked && start?.task) asked = (start.source === "direct" ? start.task.replace(/^@\S+\s+/, "") : start.task).trim();
  if (!asked) {
    asked = (lead ?? log[0])?.task?.trim() ?? "";
    if (asked) warnings.push("Only the first 200 characters of the request are still on record (the conversation and the feed no longer have it): the case may have it cut short.");
  }
  if (!asked) throw new Error(`The run ${expedition} is on record, but what was asked isn't, so there is nothing to make an eval from.`);
  const request = redact(asked);
  if (request !== asked) warnings.push("A credential in the request was replaced with [redacted].");

  const requestedAt = turn?.time ?? start?.time ?? [...log].sort((a, b) => a.time.localeCompare(b.time))[0]?.time ?? new Date().toISOString();
  const thread = turn?.thread ?? start?.thread ?? expedition;
  const directTo = start?.source === "direct" ? /^@(\S+)/.exec(start.task)?.[1] : undefined;
  const agent = turn?.agent ?? directTo ?? (start?.chat ? "chat" : "quartermaster");
  const direct = turn?.direct ?? !!directTo;
  let project = (lead ?? log.find((q) => q.project))?.project ?? "";
  if (!project) { try { project = projectOf(thread).id; } catch { project = "general"; } }

  // How it ended. The lead's line covers the whole run from start to finish; a run with no lead
  // (you asked one crew member) is the sum of its parts.
  const status = turn?.status ?? lead?.status ?? end?.status ?? (log.length === 1 ? log[0].status : "unknown");
  if (status === "running") warnings.push("The run hadn't finished (it is still going, or was cut off), so how it ended is only what was on record so far.");
  const spent = spendOf(onLog);
  if (spent.guessed > 0) warnings.push(`Its cost ${guessNote(usd(spent.guessed))}.`);
  if (!log.length) warnings.push("No record of this run's work was found, so its turns, time and cost aren't known.");
  const seconds = lead?.seconds
    ?? (start && end ? Math.max(0, Math.round((Date.parse(end.time) - Date.parse(start.time)) / 1000)) : log.reduce((s, q) => s + (q.seconds ?? 0), 0));
  const stamped = lead ?? log[0];
  const traces = [...new Set(log.map((q) => q.trace).filter((t): t is string => !!t))];
  const commit = start?.commit ?? stamped?.commit ?? log.find((q) => q.commit)?.commit;
  const original: CapturedCase["original"] = {
    status,
    turns: log.reduce((s, q) => s + (q.turns ?? 0), 0),
    seconds,
    costUsd: money(spent.usd),
    models: [...new Set(log.map((q) => q.model).filter(Boolean))],
    ...(commit ? { commit } : {}),
    ...(stamped?.prompt ? { prompt: stamped.prompt } : {}), ...(stamped?.tools ? { tools: stamped.tools } : {}), ...(stamped?.skills ? { skills: stamped.skills } : {}),
    traces,
    ...(typeof end?.changed === "number" ? { changed: end.changed } : {}),
    reply: clip(redact(turn?.reply || end?.text || lead?.result || (log.length === 1 ? log[0].result : "") || ""), MAX_REPLY),
    runs: log.map(runOf),
  };

  // The conversation before it, when the run was a reply: without it "make that shorter" means nothing.
  let earlier: CapturedCase["earlier"];
  if (turn && turn.thread !== expedition) {
    const before = turns.filter((t) => t.thread === turn.thread);
    const mine = before.slice(0, Math.max(0, before.indexOf(turn)));
    earlier = mine.slice(-MAX_EARLIER).map((t) => ({
      time: t.time, agent: t.agent, direct: !!t.direct, task: redact(t.task ?? ""), reply: clip(redact(t.reply ?? ""), MAX_EARLIER_REPLY), status: t.status, ...(t.aside ? { aside: true } : {}),
    }));
    if (mine.length > MAX_EARLIER) warnings.push(`The run was a reply in a long conversation: the ${MAX_EARLIER} turns before it are kept with the case, the ${plural(mine.length - MAX_EARLIER, "turn")} before those are not.`);
  } else if (!turn && start?.replyTo) {
    warnings.push("The run was a reply in a conversation that is no longer on record, so the case has the request without what came before it.");
  }

  const attachments = (start?.attachments ?? []).map((a) => redact(String(a?.name ?? ""))).filter(Boolean);
  if (attachments.length) warnings.push(`The run was given ${plural(attachments.length, "attachment")} (${named(attachments)}): attachments are not part of the case.`);
  const workspaces = Object.values(turn?.workspaces ?? {}).map((w) => ({ link: w.link, branch: w.branch, ...(w.base ? { base: w.base } : {}) }));
  const context: NonNullable<CapturedCase["context"]> = {
    ...(turn?.links?.length ? { links: turn.links } : {}), ...(workspaces.length ? { workspaces } : {}),
    ...(turn?.jira ? { jira: turn.jira } : {}), ...(turn?.linear ? { linear: turn.linear } : {}), ...(turn?.ticket ? { ticket: turn.ticket } : {}), ...(attachments.length ? { attachments } : {}),
  };

  // What it asked you along the way, each with your answer.
  const answers = new Map(eventsOf(events, "answered").map((a) => [a.id, a] as const));
  const asks = eventsOf(events, "ask").slice(0, 40).map((q) => {
    const a = answers.get(q.id);
    return { kind: q.kind, title: redact(q.title ?? ""), body: clip(redact(q.body ?? ""), MAX_ASK), ...(a && askEnd(a) === "you" ? { answer: clip(redact(a.answer ?? ""), MAX_ASK) } : {}) };
  });

  const given = feedbackFor(expedition);
  const rating = given ? { rating: given.rating, ...(given.note ? { note: redact(given.note) } : {}), time: given.time } : undefined;

  // The same run again is the same case: its id and folder, and what you said should have
  // happened if you aren't saying it again now.
  casesFolder();
  const prior = capturedCases().find((c) => c.expedition === expedition);
  let id = prior?.id ?? caseId(requestedAt, request, expedition);
  if (!prior && capturedCase(id)) id = caseId(requestedAt, request, expedition, true); // another run's case has the name (next to impossible)
  const dir = join(CAPTURED_DIR, id);

  const wanted = typeof opts.expect === "string" ? opts.expect.trim().slice(0, MAX_EXPECT) : "";
  const note = rating?.rating === "down" ? (rating.note ?? "").trim() : "";
  const expect = wanted ? redact(wanted) : prior?.expectFrom === "you" && prior.expect ? prior.expect : note || undefined;
  const expectFrom: CapturedCase["expectFrom"] = wanted || (prior?.expectFrom === "you" && prior.expect) ? "you" : note ? "rating" : undefined;

  // The files as they were. They are written to one side and swapped in, so a case is never left
  // with half its files.
  mkdirSync(dir, { recursive: true });
  const filesDir = join(dir, "files"), fresh = join(dir, "files.new");
  rmSync(fresh, { recursive: true, force: true });
  const cp = checkpointOf(expedition);
  let files: CapturedFile[] = [];
  if (cp) {
    mkdirSync(fresh, { recursive: true });
    const saved = saveFiles(cp, fresh);
    files = saved.files;
    warnings.push(...saved.warnings);
    rmSync(filesDir, { recursive: true, force: true });
    renameSync(fresh, filesDir);
  } else if (prior?.files?.some((f) => f.saved)) {
    files = prior.files; // the checkpoint has gone since: what was saved the first time is still the case's
    warnings.push("The run's checkpoint is no longer on disk: the files saved when the case was first made were kept as they are.");
  } else {
    rmSync(filesDir, { recursive: true, force: true });
    warnings.push("The run has no checkpoint (it changed no files with its file tools, or its checkpoint is gone), so the case has the request and how it ended, and no files.");
  }

  const made: CapturedCase = {
    id, expedition, thread, project, request, requestedAt, agent, direct,
    ...(start?.source ? { source: start.source } : {}),
    ...(start?.job ?? lead?.job ? { job: start?.job ?? lead?.job } : {}),
    ...(turn?.model ? { pickedModel: turn.model } : {}),
    ...(earlier?.length ? { earlier } : {}),
    ...(Object.keys(context).length ? { context } : {}),
    ...(expect ? { expect, expectFrom } : {}),
    ...(rating ? { rating } : {}),
    signals: signalsFor(expedition, thread),
    asks,
    original,
    files,
    warnings,
    capturedAt: new Date().toISOString(),
    ...(appCommit() ? { capturedOn: appCommit() } : {}),
  };
  writeJsonAtomic(join(dir, "case.json"), made);
  return { id, dir: `${CAPTURED_DIR}/${id}`, files: files.filter((f) => f.saved).length, warnings };
}
