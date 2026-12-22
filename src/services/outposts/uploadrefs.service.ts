// Which uploads anything still refers to, for the clean-ups that delete the ones nothing does
// (uploads.service.ts). An upload's path is written wherever a run, a page or a person put it: the
// feed, a transcript, a journal, a wiki page, a member's memory, a report, a ticket, a job's or a
// trigger's words, a skill, and the archive each of those is moved to as it grows old. So this
// doesn't keep a list of places to look, which would miss the next one added: it reads every file
// in camp/ and skills/, less the few in SKIP, which says why for each.
//
// A reference is an upload's path in any of the ways one gets written (MENTION), or just the name
// of its batch where that's the outpost's own dated form (DATED), in any case.
//
// It fails closed. A mention counts unless the run or conversation it belongs to is known to be
// deleted. A file that can't be read, an archive that's cut short or in a form this version doesn't
// know, is "can't tell" (unsure), and then every upload counts as in use. A conversation in your
// history whose older record isn't there at all can't say what it was sent, so uploads no newer
// than it are kept too (before).
//
// Which folders get which rule:
//   - camp/, its archive included: as above. What's there is the outpost's own, or was put there by
//     you, and a file that says it's zipped and won't unzip is damaged.
//   - A crew member's workspace (camp/agents/<member>/outputs/), the copies a checkpoint keeps
//     (camp/checkpoints/ and its archive) and skills/: other people's files, cloned repositories
//     among them, where a broken .gz is a test's fixture. One that won't unzip is read as it is.
//     And a file in a workspace that can't be read at all only keeps the uploads that were there
//     when it was last changed: it can't name a later one.
//   - A link: where it leads is itself read as a mention. A link to somewhere in camp/ or skills/
//     isn't followed, since that's read in its own place. One that leads out of them is followed,
//     except from inside a workspace, where it could lead anywhere and isn't the outpost's, and
//     except to a folder that camp/ itself is in.
//
// Files are read as streams, a piece at a time, so an archive of any size can be read without
// holding up the server; what each one said is kept in memory by its size and time, so only what
// has changed is read again. scanUploadRefs does that reading, letting the server answer as it
// goes. What's shown is worked out from that (refsNow). What's deleted needs an answer that's true
// at that moment: whenSure looks once more at what may have changed since, and calls back with
// nothing in between, so the caller can delete straight away.
//
// The feed is read here for one more clean-up while it's open: which bug reports a conversation in
// it, or in its archive, names (scanFeed, then feedReports, for reportkeeping.service.ts).

import { createReadStream, openSync, readFileSync, readlinkSync, readSync, closeSync, lstatSync, readdirSync, realpathSync, statSync, type Stats } from "node:fs";
import { join, posix, sep } from "node:path";
import { pipeline } from "node:stream/promises";
import { createGunzip, gunzipSync } from "node:zlib";
import { history } from "../projects/conversations.service.js";
import { allTurns } from "../../stores/threads.store.js";
import { campDir, skillsDir } from "../../config/paths.js";
import { breather } from "../../utils/breathe.js";
import { onEvent } from "../run/events.service.js";
import { listProcs } from "../run/procs.service.js";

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

// The names below are a file's, not a folder's: what's in a folder called shots.png is read.
// An upload's path, as it's written in text, in JSON (a backslash doubled, or \u002f), in an address
// (%2F, and that encoded again), in a page (&#x2F;, &#47;, &sol;), or with a "." on the way.
const SLASH = String.raw`(?:\\{1,16}u00(?:2f|5c)|%(?:25){0,4}(?:2f|5c)|&(?:#x0{0,6}(?:2f|5c)|#0{0,6}(?:47|92)|sol|bsol);|[\\/]|\.(?=[\\/%&]))`;
const MENTION = new RegExp(String.raw`uploads${SLASH}{1,16}([\w-]{6,40})(?![\w-])`, "gi");
// A batch's name on its own, as the outpost makes them (newBatch), and what's joined on to it: `cd uploads && open <batch>/x`.
const DATED = /(\d{4}-\d\d-\d\d-[0-9a-f]{6})([\w-]{0,23})/gi;
const MAY = /uploads|\d{4}-\d\d-\d\d-[0-9a-f]{6}|\0/i; // worth a closer look
const REPORT = /\bbr-[a-z0-9]{8}\b/g; // a bug report's id
const OVERLAP = 1024;              // more than the longest thing looked for, kept from one piece to the next
const LONG_LINE = 32 * 1024 * 1024; // past this a line isn't put together: what it names counts, whoever it belongs to
const AT_ONCE = 64 * 1024 * 1024;  // the most read in one go by the last look (uploadRefs)

type Owner = { thread?: string; run?: string; named?: string }; // named: a file named after its run or conversation (<id>_…)
type Mention = { batch: string; owner?: Owner; bare?: boolean }; // batch: an upload's batch in lower case, or a report's id; bare: named with no path to it (a listing, say), so it isn't something that was sent
type Found = { mentions: Mention[]; reports?: Mention[]; runs: string[]; problem?: string; passing?: boolean }; // runs: the ones whose start (or transcript) is in here; passing: the problem is only that it was being written
type Kind = "feed" | "lines" | "whole" | "plain";
type File = { abs: string; rel: string; st: Stats; kind: Kind; archived: boolean; owner?: Owner; link?: string }; // link: this is a link, and where it leads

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
// What a stretch of text names. more: it goes on after this, so what runs up to its end is left for the next piece.
function mentions(s: string, more = false): { batch: string; bare?: boolean }[] {
  const out: { batch: string; bare?: boolean }[] = [];
  const whole = (m: RegExpMatchArray, t: string) => !more || m.index! + m[0].length < t.length;
  // (Text of two bytes a letter, UTF-16, is every other byte once the empty ones are out.)
  for (const t of s.includes("\0") ? [s, s.replaceAll("\0", "")] : [s]) {
    for (const m of t.matchAll(MENTION)) if (whole(m, t)) out.push({ batch: m[1].toLowerCase() });
    for (const m of t.matchAll(DATED)) if (whole(m, t)) for (const batch of new Set([m[1], m[0]])) out.push({ batch: batch.toLowerCase(), bare: true });
  }
  return out;
}

// Reads one file's text a piece at a time (as latin1: what's looked for is plain ASCII, and a piece may end inside a letter).
function reader(f: File) {
  const seen = new Map<string, Mention>(), reports = new Map<string, Mention>();
  const runs = new Set<string>();
  const add = ({ batch, bare }: { batch: string; bare?: boolean }, owner?: Owner, to = seen) => {
    const key = `${batch} ${owner?.thread ?? ""} ${owner?.run ?? ""} ${owner?.named ?? ""}`;
    if (!bare || !to.has(key)) to.set(key, { batch, owner, ...(bare ? { bare } : {}) });
  };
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
    if (!starts && !named && !MAY.test(part)) return;
    for (const line of part.split("\n")) {
      const start = starts && line.includes('"expedition_start"'), found = mentions(line);
      const said = named && line.includes("br-") ? [...line.matchAll(REPORT)].map((m) => m[0]) : [];
      if (!start && !found.length && !said.length) continue;
      let o: any;
      try { o = JSON.parse(line); } catch { /* torn */ }
      if (start && o?.type === "expedition_start") for (const id of [text(o.id), text(o.expeditionId)]) if (id) runs.add(id);
      for (const b of found) add(b, lineOwner(o));
      for (const id of said) add({ batch: id }, lineOwner(o), reports);
    }
  };
  // Anything else: what it names, with the last few letters kept back in case a path runs on into the next piece.
  const anywhere = (s: string, end: boolean, whose?: Owner) => {
    if (MAY.test(s)) for (const m of mentions(s, !end)) add(m, whose);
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

// Other people's files, by their place: a member's workspace, and what a checkpoint copied out of a project.
const WORKSPACE = /^camp\/agents\/[^/]+\/outputs(\/|$)/, COPIES = /^camp\/(archive\/)?checkpoints(\/|$)/;
const FEED = /^camp(\/(feed\.jsonl|archive(\/feed(\/.*)?)?))?$/;
const nowhere = (e: any) => e?.code === "ENOENT" || e?.code === "ELOOP" || e?.code === "ENOTDIR"; // it isn't there (any more), so there's nothing in it

// Every file to read, the archive's last: a line is put there before it leaves its log, so one
// that moves while this goes on is met in one place or the other. unread: a folder that couldn't
// be listed. want: only the places it says yes to, by their path (camp/…).
function* files(unread: (rel: string, e: any) => void, want: (rel: string) => boolean = () => true): Generator<File> {
  const been = new Set<string>();
  const ours = [campDir(), skillsDir()].flatMap((d) => { try { return [realpathSync(d)]; } catch { return []; } });
  const within = (real: string, folder: string) => real === folder || real.startsWith(folder + sep);
  function* walk(dir: string, rel: string, top: string): Generator<File> {
    let entries;
    try {
      const real = realpathSync(dir);
      if (been.has(real)) return;
      been.add(real);
      entries = readdirSync(dir, { withFileTypes: true });
    } catch (e: any) { if (!nowhere(e)) unread(posix.join(top, rel), e); return; }
    for (const e of entries.sort((a, b) => Number(!rel && a.name === "archive") - Number(!rel && b.name === "archive"))) {
      const at = rel ? `${rel}/${e.name}` : e.name, full = `${top}/${at}`, abs = join(dir, e.name);
      if ((top === "camp" && SKIP.has(at)) || !want(full)) continue;
      let st: Stats;
      try {
        if (e.isSymbolicLink()) {
          const link = readlinkSync(abs);
          if (MAY.test(link)) yield { abs, rel: full, st: lstatSync(abs), kind: "plain", archived: false, link };
          if (rel && WORKSPACE.test(posix.dirname(full))) continue;
          const real = realpathSync(abs);
          if (rel && ours.some((o) => within(real, o))) continue; // read in its own place
          if (ours.some((o) => within(o, real))) continue;        // a folder this is in
        }
        st = statSync(abs);
      } catch (err: any) { if (!nowhere(err)) unread(full, err); continue; }
      if (st.isDirectory()) yield* walk(abs, at, top);
      else if (st.isFile() && !SKIP_NAME.test(e.name) && !PICTURE.test(e.name)) {
        yield { abs, rel: full, st, archived: top === "camp" && /^archive\/(?!checkpoints\/)/.test(at), ...(top === "camp" ? about(at) : { kind: "plain" as const }) };
      }
    }
  }
  if (want("skills")) yield* walk(skillsDir(), "", "skills");
  if (want("camp")) yield* walk(campDir(), "", "camp");
}

const mark = (st: Stats) => `${st.size}:${st.mtimeMs}:${st.ino}`;
const known = new Map<string, { mark: string; found: Found }>(); // by path: what each file said, as it was then

const MEND = "Put a good copy of it back, or move it out of camp/ if you don't need it";
const DAMAGED = `it's damaged, or was only half written. ${MEND}`;
const STRANGE = `it isn't in a form this version of Outpost knows. Update Outpost if a newer one wrote it; otherwise ${MEND[0].toLowerCase()}${MEND.slice(1)}`;
const NOTHING: Found = { mentions: [], runs: [] };
const unsound = (e: any) => /^Z_|unexpected end|incorrect/i.test(`${e?.code ?? ""} ${e?.message ?? ""}`); // it says it's zipped, and it isn't, or not all of it
const why = (e: any) =>
  e?.code === "EACCES" || e?.code === "EPERM" ? "Outpost isn't allowed to. Give it leave to read it, or move it out of camp/ if you don't need it"
  : unsound(e) ? DAMAGED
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
// Somebody else's file that says it's zipped and isn't sound is just that: read as it is.
const asItIs = (f: File) => WORKSPACE.test(f.rel) || COPIES.test(f.rel) || f.rel.startsWith("skills/");
const failed = (e: any): Found => (nowhere(e) ? NOTHING : { ...NOTHING, problem: why(e) }); // gone meanwhile: nothing in it
export const BUSY = "it was being written just now. Try again in a minute";

async function readStream(f: File, unzip = true): Promise<Found> {
  let r: ReturnType<typeof reader> | undefined;
  try {
    const { gzip, problem } = form(f);
    if (problem) return { ...NOTHING, problem };
    const into = (r = reader(f));
    const take = async (from: AsyncIterable<Buffer>) => { for await (const piece of from) into.push(piece); };
    if (gzip && unzip) await pipeline(createReadStream(f.abs), createGunzip(), take);
    else await pipeline(createReadStream(f.abs), take);
    return into.end();
  } catch (e) {
    if (!unzip || !asItIs(f) || !unsound(e)) return failed(e);
    const some = r!.end(), raw = await readStream(f, false); // (with what it said up to where it broke)
    return { ...raw, mentions: [...some.mentions, ...raw.mentions], runs: [...some.runs, ...raw.runs] };
  }
}
function readNow(f: File): Found {
  if (f.st.size > AT_ONCE) return { ...NOTHING, problem: BUSY, passing: true };
  try {
    const { gzip, problem } = form(f);
    if (problem) return { ...NOTHING, problem };
    const r = reader(f), raw = readFileSync(f.abs);
    r.push(gzip ? gunzipSync(raw, { maxOutputLength: 8 * AT_ONCE }) : raw);
    return r.end();
  } catch (e: any) {
    // (The next scan reads it as a stream, which takes any size, and one that's broken as far as it goes.)
    return e?.code === "ERR_BUFFER_TOO_LARGE" || (asItIs(f) && unsound(e)) ? { ...NOTHING, problem: BUSY, passing: true } : failed(e);
  }
}

// What there was when it was read: every file, and the folders that couldn't be listed.
type Scan = { files: File[]; unread: { rel: string; e: any }[]; stirs: number };

// Read whatever hasn't been read yet, or has changed since. Asked for twice at once, it's read once.
let reading: Promise<Scan> | null = null;
export function scanUploadRefs(): Promise<Scan> {
  return (reading ??= read().then((scan) => {
    const here = new Set(scan.files.map((f) => f.abs));
    for (const path of known.keys()) if (!here.has(path)) known.delete(path);
    return scan;
  }).finally(() => { reading = null; }));
}
// The same for the feed and its archive alone.
export async function scanFeed(): Promise<void> { await read((rel) => FEED.test(rel)); }

async function read(want?: (rel: string) => boolean): Promise<Scan> {
  const scan: Scan = { files: [], unread: [], stirs }, going = new Set<Promise<void>>(), breathe = breather();
  for (const f of files((rel, e) => scan.unread.push({ rel, e }), want)) {
    scan.files.push(f);
    await breathe();
    const k = known.get(f.abs);
    if (f.link !== undefined || (k?.mark === mark(f.st) && !k.found.problem)) continue; // (one that couldn't be read is tried again)
    const one: Promise<void> = readStream(f).then((found) => { known.set(f.abs, { mark: mark(f.st), found }); }).finally(() => going.delete(one));
    going.add(one);
    if (going.size >= 6) await Promise.race(going);
  }
  await Promise.all(going);
  return scan;
}

// ---------- The answer ----------
export type UploadRefs = {
  // Why it can't be told what's in use, naming the file and what to do about it. Nothing may be deleted then.
  unsure?: string;
  passing?: boolean; // and that's only because it was being written just then
  // An upload made at or before `until` can't be told either: conversations from then have no record
  // of what they were sent, or a file in a workspace that was last changed then can't be read.
  before?: { until: number; why: string };
  // The uploads something refers to, and those that a conversation counted as gone was sent, whatever
  // else refers to them. In lower case.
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
  if (f.link !== undefined) { const r = reader(f); r.push(Buffer.from(f.link)); return r.end(); }
  let k = known.get(f.abs);
  if (k?.mark !== mark(f.st)) known.set(f.abs, (k = { mark: mark(f.st), found: readNow(f) }));
  return k.found;
}

// The answer, put together from the files one at a time.
function answer(gone?: Gone) {
  const { turns, isGone, dead, ownedByGone } = owners(gone);
  const out: UploadRefs = { used: new Set(), gone: new Set() };
  const onRecord = new Set<string>();
  const unread = (rel: string, reason: string) => `${rel} can't be read right: ${reason}`;
  const before = (until: number, why: string) => { if (until > (out.before?.until ?? 0)) out.before = { until, why }; };
  return {
    cant(rel: string, e: any) { if (!out.unsure || out.passing) { out.unsure = unread(rel, why(e)); delete out.passing; } },
    take(f: File) {
      const found = foundIn(f);
      if (found.problem && !found.passing && WORKSPACE.test(f.rel)) before(Math.max(f.st.mtimeMs, f.st.ctimeMs), unread(f.rel, found.problem));
      else if (found.problem && (!out.unsure || (out.passing && !found.passing))) {
        out.unsure = unread(f.rel, found.problem);
        if (found.passing) out.passing = true; else delete out.passing;
      }
      for (const run of found.runs) onRecord.add(run);
      for (const m of found.mentions) {
        if (!dead(m.owner)) out.used.add(m.batch);
        if (!m.bare && ownedByGone(m.owner)) out.gone.add(m.batch);
      }
    },
    done(): UploadRefs {
      // The conversations still in your history whose record is gone (an archive deleted or lost).
      const copies = [...onRecord].map((r) => `${r.slice(0, 60)}-f`);
      let until = 0;
      for (const t of turns) {
        if (isGone(t.thread) || onRecord.has(t.expedition) || (t.expedition.includes("-f") && copies.some((c) => t.expedition.startsWith(c)))) continue;
        until = Math.max(until, Date.parse(t.time) || 0);
      }
      before(until, "conversations from then are still in your history, and the record of what they were sent isn't there any more");
      return out;
    },
  };
}

// As things are at this moment, every file looked at in one go. In an outpost with tens of
// thousands of files that holds up the server for a good part of a second: whenSure does without
// it where it can.
export function uploadRefs(gone?: Gone): UploadRefs {
  const a = answer(gone);
  for (const f of files((rel, e) => a.cant(rel, e))) a.take(f);
  return a.done();
}

// As things were a moment ago: to show, not to delete by.
export async function refsNow(gone?: Gone): Promise<UploadRefs> {
  const scan = await scanUploadRefs(), a = answer(gone), breathe = breather();
  for (const u of scan.unread) a.cant(u.rel, u.e);
  for (const f of scan.files) { a.take(f); await breathe(); }
  return a.done();
}

// ---------- The last look ----------

// Anything a run did, or that happened here at all, since the outpost started; and the runs going now.
let stirs = 0;
const runs = new Set<string>();
onEvent((e) => {
  if (e.type === "text_delta") return;
  stirs++;
  if (e.type === "expedition_start") runs.add(e.id);
  if (e.type === "expedition_end") runs.delete(e.id);
});
// The crew's files are most of what's in camp/, and only the crew and its commands write them: with
// nobody at work since they were read, they're as they were. Everything else is looked at again.
const CREWS = (rel: string) => WORKSPACE.test(rel) || COPIES.test(rel);
const working = () => runs.size > 0 || listProcs((p) => p.state === "running").length > 0;
function lastLook(scan: Scan, gone?: Gone): UploadRefs {
  const a = answer(gone);
  for (const u of scan.unread) if (CREWS(u.rel)) a.cant(u.rel, u.e);
  for (const f of scan.files) if (CREWS(f.rel)) a.take(f);
  for (const f of files((rel, e) => a.cant(rel, e), (rel) => !CREWS(rel))) a.take(f);
  return a.done();
}

// Calls act with an answer that's true as it's called, for it to delete by there and then, with no
// await. It's to stop at `until` (performance.now()) and return whether it has more to do: then the
// server gets to answer something else, and act is called again with a new answer.
const TRIES = 3, AT_LEAST_MS = 40;
export async function whenSure(gone: Gone | undefined, act: (refs: UploadRefs, until: number) => boolean): Promise<void> {
  for (let tries = 1; ; tries++) {
    const scan = await scanUploadRefs(), from = performance.now(), busy = working(), calm = !busy && scan.stirs === stirs;
    if (!calm && !busy && tries < TRIES) continue; // (with a run going, another try would find the same)
    const refs = calm ? lastLook(scan, gone) : uploadRefs(gone);
    if (refs.passing && tries < TRIES) continue;
    if (!act(refs, performance.now() + Math.max(AT_LEAST_MS, performance.now() - from))) return;
    tries = 0;
    await new Promise((r) => setImmediate(r));
  }
}

// The bug reports a line of the feed names, live or archived, less those of a deleted conversation.
// Throws, saying why, when the feed or its archive can't be read right: that isn't "none".
export function feedReports(): Set<string> {
  const { dead } = owners();
  const ids = new Set<string>();
  for (const f of files((rel, e) => { throw new Error(`${rel} can't be read right: ${why(e)}`); }, (rel) => FEED.test(rel))) {
    if (f.kind !== "feed" || f.link !== undefined) continue;
    const found = foundIn(f);
    if (found.problem) throw new Error(`${f.rel} can't be read right: ${found.problem}`);
    for (const m of found.reports ?? []) if (!dead(m.owner)) ids.add(m.batch);
  }
  return ids;
}
