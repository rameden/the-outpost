// Which uploads anything still refers to, for the clean-ups that delete the ones nothing does
// (uploads.service.ts). An upload's path is written wherever a run, a page or a person put it: the
// feed, a transcript, a journal, a wiki page, a member's memory, a report, a ticket, a job's or a
// trigger's words, a skill, and the archive each of those is moved to as it grows old. So this
// doesn't keep a list of places to look, which would miss the next one added: it reads every file
// in camp/ and skills/, less the few in SKIP, which says why for each.
//
// Files are read as streams, a piece at a time, so an archive of any size can be read without
// holding up the server; what each one said is kept in memory by its size and time, so only what
// has changed is read again. scanUploadRefs does that reading; uploadRefs then answers at once,
// from the files as they are at that moment, so a caller can delete on its answer straight away.
//
// It fails closed. A mention counts unless the run or conversation it belongs to is known to be
// deleted. A file that can't be read, an archive that's cut short or in a form this version doesn't
// know, is "can't tell" (unsure), and then every upload counts as in use. A conversation in your
// history whose older record isn't there at all can't say what it was sent, so uploads no newer
// than it are kept too (before).
//
// The feed is read here for one more clean-up while it's open: which bug reports a conversation in
// it, or in its archive, names (feedReports, for reportkeeping.service.ts).

import { createReadStream, openSync, readFileSync, readSync, closeSync, readdirSync, realpathSync, statSync, type Stats } from "node:fs";
import { join, posix } from "node:path";
import { pipeline } from "node:stream/promises";
import { createGunzip, gunzipSync } from "node:zlib";
import { history } from "../projects/conversations.service.js";
import { allTurns } from "../../stores/threads.store.js";
import { campDir, skillsDir } from "../../config/paths.js";

// What isn't read, by its place in camp/. None of it is a record that could be the only one to name an upload.
const SKIP = new Set([
  "uploads",       // the uploads themselves
  "cache",         // made again from the linked folders' code
  "browser",       // Chrome's own profile
  "voice-cache",   // sound
  "blobs",         // copies of the instructions each run was given (trace.store.ts), never let go: what named an upload in them is read at its source
  "vectors.bin",   // numbers, made from the memory that's read here
  ".token", ".env.secrets.json", "mcp-auth.json", // keys
]);
const SKIP_NAME = /^(index\.db(-\w+)?|.*\.lock|\.DS_Store|\._.*|.*\.tmp-\d+-[a-z0-9]{1,8})$/; // the search index (made from what's read here), locks, a write that never finished (its log still has those lines)
const PICTURE = /\.(png|jpe?g|gif|webp|avif|heic|bmp|ico|tiff?|mp[34]|m4[av]|mov|webm|wav|ogg|opus|flac|woff2?|ttf|otf|zip|wasm)$/i; // nothing in one is a path

// An upload's path, as it's written in text, in JSON (a backslash doubled) and in an address.
const MENTION = /uploads(?:[\\/]|%(?:25)?(?:2[fF]|5[cC])|\\u00(?:2[fF]|5[cC])){1,16}([\w-]{6,40})(?![\w-])/g;
const REPORT = /\bbr-[a-z0-9]{8}\b/g; // a bug report's id
const OVERLAP = 256;               // more than the longest thing looked for, kept from one piece to the next
const LONG_LINE = 32 * 1024 * 1024; // past this a line isn't put together: what it names counts, whoever it belongs to
const AT_ONCE = 64 * 1024 * 1024;  // the most read in one go by the last look (uploadRefs)

type Owner = { thread?: string; run?: string; named?: string }; // named: a file named after its run or conversation (<id>_…)
type Mention = { batch: string; owner?: Owner }; // batch: an upload's batch, or a report's id
type Found = { mentions: Mention[]; reports?: Mention[]; runs: string[]; problem?: string }; // runs: the ones whose start (or transcript) is in here
type Kind = "feed" | "lines" | "whole" | "plain";
type File = { abs: string; rel: string; st: Stats; kind: Kind; archived: boolean; owner?: Owner };

// How a file says whose it is, by its place in camp/. One that doesn't is nobody's: what it names counts.
const LINES = /^(threads\.jsonl|sides\.jsonl|feedback\.jsonl|quest-log\.jsonl|agents\/[^/]+\/sessions\/index\.jsonl|archive\/session-index\/.*|(archive\/)?ops\/.*\.jsonl(\.gz)?)$/;
const WHOLE = /^(agents\/[^/]+\/sessions\/[^/]+\.json|archive\/sessions\/.*|traces\/.*)$/; // says whose it is near its start
function about(rel: string): { kind: Kind; owner?: Owner } {
  if (rel === "feed.jsonl" || rel.startsWith("archive/feed/")) return { kind: "feed" };
  if (LINES.test(rel)) return { kind: "lines", ...(/(^|\/)ops\//.test(rel) ? { owner: { named: posix.basename(rel) } } : {}) };
  if (WHOLE.test(rel)) return { kind: "whole" };
  const checkpoint = /^(?:archive\/)?checkpoints\/([^/]+)\//.exec(rel);
  if (checkpoint) return { kind: "plain", owner: { run: checkpoint[1] } };
  const run = /^runs\/([^/]+)$/.exec(rel);
  if (run) return { kind: "plain", owner: { named: run[1] } };
  return { kind: "plain" };
}

const text = (v: unknown) => (typeof v === "string" && v ? v : undefined);
const mentions = (s: string) => [...s.matchAll(MENTION)].map((m) => m[1]);

// Reads one file's text a piece at a time (as latin1: what's looked for is plain ASCII, and a piece may end inside a letter).
function reader(f: File) {
  const seen = new Map<string, Mention>(), reports = new Map<string, Mention>();
  const runs = new Set<string>();
  const add = (batch: string, owner?: Owner, to = seen) => to.set(`${batch} ${owner?.thread ?? ""} ${owner?.run ?? ""} ${owner?.named ?? ""}`, { batch, owner });
  const byLine = f.kind === "feed" || f.kind === "lines";
  let carry = "", head = "", first = true, owner = f.owner, problem: string | undefined;

  const lineOwner = (o: any): Owner | undefined => {
    const thread = text(o?.thread), run = text(o?.expeditionId) ?? text(o?.expedition) ?? text(o?.exp) ?? (f.kind === "feed" ? text(o?.id) : undefined);
    return thread || run ? { thread, run } : f.owner;
  };
  // Whole lines, one or many. A torn one, in a log that was being written as the outpost stopped, names what it names.
  const lines = (part: string) => {
    if (first && f.archived) {
      const line = part.split("\n").find((l) => l.trim());
      if (line !== undefined) {
        first = false;
        let o: any;
        try { o = JSON.parse(line); } catch { /* not a line of ours */ }
        if (!o || typeof o !== "object" || (f.kind === "feed" && typeof o.type !== "string")) problem = STRANGE;
      }
    }
    const starts = f.kind === "feed" && part.includes('"expedition_start"');
    const named = f.kind === "feed" && part.includes("br-");
    if (!starts && !named && !part.includes("uploads")) return;
    for (const line of part.split("\n")) {
      const start = starts && line.includes('"expedition_start"'), found = line.includes("uploads") ? mentions(line) : [];
      const said = named && line.includes("br-") ? [...line.matchAll(REPORT)].map((m) => m[0]) : [];
      if (!start && !found.length && !said.length) continue;
      let o: any;
      try { o = JSON.parse(line); } catch { /* torn */ }
      if (start && o?.type === "expedition_start") for (const id of [text(o.id), text(o.expeditionId)]) if (id) runs.add(id);
      for (const b of found) add(b, lineOwner(o));
      for (const id of said) add(id, lineOwner(o), reports);
    }
  };
  // Anything else: what it names, with the last few letters kept back in case a path runs on into the next piece.
  const anywhere = (s: string, end: boolean, whose?: Owner) => {
    if (s.includes("uploads")) for (const m of s.matchAll(MENTION)) if (end || m.index + m[0].length < s.length) add(m[1], whose);
  };
  return {
    push(piece: Buffer) {
      const s = piece.toString("latin1");
      if (byLine) {
        carry += s;
        const cut = carry.lastIndexOf("\n");
        if (cut >= 0) { lines(carry.slice(0, cut)); carry = carry.slice(cut + 1); }
        else if (carry.length > LONG_LINE) { anywhere(carry, false); carry = carry.slice(-OVERLAP); }
        return;
      }
      if (f.kind === "whole" && head.length < 65_536) {
        head += s.slice(0, 65_536 - head.length);
        // (Only from before the run's own words, which could say anything.)
        const said = /"expedition":"([^"\\]+)"/.exec(head.split(/"(?:task|messages)":/, 1)[0]);
        if (said) owner = { run: said[1] };
      }
      carry += s;
      anywhere(carry, false, owner);
      carry = carry.slice(-OVERLAP);
    },
    end(): Found {
      if (byLine) lines(carry); else anywhere(carry, true, owner);
      if (f.archived && f.kind === "whole" && head.trim()[0] !== "{") problem = STRANGE;
      if (f.kind === "whole" && owner?.run) runs.add(owner.run);
      return { mentions: [...seen.values()], ...(reports.size ? { reports: [...reports.values()] } : {}), runs: [...runs], problem };
    },
  };
}

// ---------- The files ----------

// Every file to read, the archive's last: a line is put there before it leaves its log, so one
// that moves while this goes on is met in one place or the other. unread: a folder that couldn't be listed.
function* files(unread: (rel: string, e: any) => void): Generator<File> {
  const been = new Set<string>();
  function* walk(dir: string, rel: string, top: string): Generator<File> {
    let entries;
    try {
      const real = realpathSync(dir);
      if (been.has(real)) return;
      been.add(real);
      entries = readdirSync(dir, { withFileTypes: true });
    } catch (e: any) { if (e?.code !== "ENOENT") unread(posix.join(top, rel), e); return; }
    for (const e of entries.sort((a, b) => Number(!rel && a.name === "archive") - Number(!rel && b.name === "archive"))) {
      const at = rel ? `${rel}/${e.name}` : e.name, abs = join(dir, e.name);
      if ((top === "camp" && SKIP.has(at)) || SKIP_NAME.test(e.name) || PICTURE.test(e.name)) continue;
      // A link is followed where the outpost keeps its own things: a wiki may live in a folder
      // somewhere else. One a run left among its outputs could lead anywhere, and isn't.
      if (e.isSymbolicLink() && rel && !/^wiki(\/|$)/.test(rel)) continue;
      let st: Stats;
      try { st = statSync(abs); } catch (err: any) { if (err?.code !== "ENOENT") unread(posix.join(top, at), err); continue; }
      if (st.isDirectory()) {
        if (e.isSymbolicLink() && `${realpathSync(campDir())}/`.startsWith(`${realpathSync(abs)}/`)) continue; // up to a folder this is in
        yield* walk(abs, at, top);
      } else if (st.isFile()) {
        yield { abs, rel: posix.join(top, at), st, archived: top === "camp" && /^archive\/(?!checkpoints\/)/.test(at), ...(top === "camp" ? about(at) : { kind: "plain" as const }) };
      }
    }
  }
  yield* walk(skillsDir(), "", "skills");
  yield* walk(campDir(), "", "camp");
}

const mark = (st: Stats) => `${st.size}:${st.mtimeMs}:${st.ino}`;
const known = new Map<string, { mark: string; found: Found }>(); // by path: what each file said, as it was then

const MEND = "Put a good copy of it back, or move it out of camp/ if you don't need it";
const DAMAGED = `it's damaged, or was only half written. ${MEND}`;
const STRANGE = `it isn't in a form this version of Outpost knows. Update Outpost if a newer one wrote it; otherwise ${MEND[0].toLowerCase()}${MEND.slice(1)}`;
const NOTHING: Found = { mentions: [], runs: [] };
const why = (e: any) =>
  e?.code === "EACCES" || e?.code === "EPERM" ? "Outpost isn't allowed to. Give it leave to read that file"
  : /^Z_|unexpected end|incorrect/i.test(`${e?.code ?? ""} ${e?.message ?? ""}`) ? DAMAGED
  : String(e?.message ?? e).slice(0, 120);

const isGzip = (start: Buffer) => start[0] === 0x1f && start[1] === 0x8b;
function startOf(path: string): Buffer {
  const fd = openSync(path, "r");
  try { const b = Buffer.alloc(8_000); return b.subarray(0, readSync(fd, b, 0, b.length, 0)); } finally { closeSync(fd); }
}
// Whether it's to be unzipped, or why an archive's file can't be gone by.
function form(f: File): { gzip: boolean; problem?: string } {
  const start = startOf(f.abs), gzip = isGzip(start);
  if (f.archived && !gzip) {
    if (!start.length || f.rel.endsWith(".gz")) return { gzip, problem: DAMAGED };
    if (start.includes(0)) return { gzip, problem: STRANGE };
  }
  return { gzip };
}
// A copy of a project's own file that says it's zipped and isn't sound is just that: read as it is.
const isCopy = (f: File) => /^camp\/(archive\/)?checkpoints\//.test(f.rel);
const failed = (e: any): Found => (e?.code === "ENOENT" ? NOTHING : { ...NOTHING, problem: why(e) }); // gone meanwhile: nothing in it

async function readStream(f: File, unzip = true): Promise<Found> {
  try {
    const { gzip, problem } = form(f);
    if (problem) return { ...NOTHING, problem };
    const r = reader(f);
    const take = async (from: AsyncIterable<Buffer>) => { for await (const piece of from) r.push(piece); };
    if (gzip && unzip) await pipeline(createReadStream(f.abs), createGunzip(), take);
    else await pipeline(createReadStream(f.abs), take);
    return r.end();
  } catch (e) { return unzip && isCopy(f) ? readStream(f, false) : failed(e); }
}
function readNow(f: File, unzip = true): Found {
  if (f.st.size > AT_ONCE) return { ...NOTHING, problem: "it's large and was being written just now. Try again in a minute" };
  try {
    const { gzip, problem } = form(f);
    if (problem) return { ...NOTHING, problem };
    const r = reader(f), raw = readFileSync(f.abs);
    r.push(gzip && unzip ? gunzipSync(raw, { maxOutputLength: 8 * AT_ONCE }) : raw);
    return r.end();
  } catch (e) { return unzip && isCopy(f) ? readNow(f, false) : failed(e); }
}

// Read whatever hasn't been read yet, or has changed since. Asked for twice at once, it's read once.
let reading: Promise<void> | null = null;
export function scanUploadRefs(): Promise<void> {
  return (reading ??= read().finally(() => { reading = null; }));
}
async function read() {
  const here = new Set<string>(), going = new Set<Promise<void>>();
  let n = 0;
  for (const f of files(() => {})) {
    here.add(f.abs);
    if (++n % 500 === 0) await new Promise((r) => setImmediate(r)); // let the server answer something else
    const k = known.get(f.abs);
    if (k?.mark === mark(f.st) && !k.found.problem) continue; // (one that couldn't be read is tried again)
    const one: Promise<void> = readStream(f).then((found) => { known.set(f.abs, { mark: mark(f.st), found }); }).finally(() => going.delete(one));
    going.add(one);
    if (going.size >= 6) await Promise.race(going);
  }
  await Promise.all(going);
  for (const path of known.keys()) if (!here.has(path)) known.delete(path);
}

// ---------- The answer ----------
export type UploadRefs = {
  // Why it can't be told what's in use, naming the file and what to do about it. Nothing may be deleted then.
  unsure?: string;
  // An upload last touched at or before `until` can't be told either: conversations from then have no record of what they were sent.
  before?: { until: number; why: string };
  // The uploads something refers to. `only`: those that a conversation counted as gone was sent, whatever else refers to them.
  used: Set<string>;
  gone: Set<string>;
};

// Whose a mention is, and whether they're deleted. gone: a conversation (and its runs) to count as deleted already.
type Gone = { thread: string; runs?: Iterable<string> };
function owners(gone?: Gone) {
  const removed = new Set(history().removed ?? []);
  const threads = new Map<string, Set<string>>(); // run → the conversations it's in
  const turns = allTurns();
  for (const t of turns) (threads.get(t.expedition) ?? threads.set(t.expedition, new Set()).get(t.expedition)!).add(t.thread);
  const theirs = new Set(gone?.runs ?? []);
  const isGone = (thread: string) => thread === gone?.thread || removed.has(thread);
  // A fork's runs are named after the ones they were copied from (forkConversation), and it shows what those were sent.
  const forks = [...new Set(turns.filter((t) => !isGone(t.thread) && t.expedition.includes("-f")).map((t) => t.expedition))];
  const forked = (run: string) => forks.some((f) => f.startsWith(`${run.slice(0, 60)}-f`));
  const runGone = (run: string) => !forked(run) && (theirs.has(run) || (threads.has(run) && [...threads.get(run)!].every(isGone)));
  const dead = (o?: Owner): boolean => {
    if (o?.named && !o.run) return [...goneIds].some((id) => o.named!.startsWith(`${id}_`));
    if (!o?.thread) return !!o?.run && runGone(o.run);
    return isGone(o.thread) && (!o.run || (!forked(o.run) && (!threads.has(o.run) || runGone(o.run))));
  };
  const goneIds = new Set([...threads.keys(), ...theirs].filter(runGone));
  for (const t of turns) if (isGone(t.thread) && turns.every((x) => x.thread !== t.thread || !forked(x.expedition))) goneIds.add(t.thread);
  if (gone) goneIds.add(gone.thread);
  const ownedByGone = (o?: Owner) => !!gone && (o?.thread === gone.thread || (!!o?.run && (theirs.has(o.run) || !!threads.get(o.run)?.has(gone.thread))) || !!o?.named?.startsWith(`${gone.thread}_`));
  return { turns, isGone, dead, ownedByGone };
}
// What a file says, read again now if it has changed since it was last read.
function foundIn(f: File): Found {
  let k = known.get(f.abs);
  if (k?.mark !== mark(f.st)) known.set(f.abs, (k = { mark: mark(f.st), found: readNow(f) }));
  return k.found;
}

export function uploadRefs(gone?: Gone): UploadRefs {
  const { turns, isGone, dead, ownedByGone } = owners(gone);
  const out: UploadRefs = { used: new Set(), gone: new Set() };
  const cant = (rel: string, reason: string) => { out.unsure ??= `${rel} can't be read right: ${reason}`; };
  const onRecord = new Set<string>();
  for (const f of files((rel, e) => cant(rel, why(e)))) {
    const found = foundIn(f);
    if (found.problem) cant(f.rel, found.problem);
    for (const run of found.runs) onRecord.add(run);
    for (const m of found.mentions) {
      if (!dead(m.owner)) out.used.add(m.batch);
      if (ownedByGone(m.owner)) out.gone.add(m.batch);
    }
  }

  // The conversations still in your history whose record is gone (an archive deleted or lost).
  const copies = [...onRecord].map((r) => `${r.slice(0, 60)}-f`);
  let until = 0;
  for (const t of turns) {
    if (isGone(t.thread) || onRecord.has(t.expedition) || (t.expedition.includes("-f") && copies.some((c) => t.expedition.startsWith(c)))) continue;
    until = Math.max(until, Date.parse(t.time) || 0);
  }
  if (until) out.before = { until, why: "conversations from then are still in your history, and the record of what they were sent isn't there any more" };
  return out;
}

// The bug reports a line of the feed names, live or archived, less those of a deleted conversation.
// Throws, saying why, when the feed or its archive can't be read right: that isn't "none".
export function feedReports(): Set<string> {
  const { dead } = owners();
  const ids = new Set<string>();
  for (const f of files((rel, e) => { if (/^camp(\/archive(\/feed)?)?$/.test(rel)) throw new Error(`${rel} can't be read right: ${why(e)}`); })) {
    if (f.kind !== "feed") continue;
    const found = foundIn(f);
    if (found.problem) throw new Error(`${f.rel} can't be read right: ${found.problem}`);
    for (const m of found.reports ?? []) if (!dead(m.owner)) ids.add(m.batch);
  }
  return ids;
}
