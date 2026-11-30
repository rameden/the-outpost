// Clearing out uploads nothing uses any more.
//
// Every file you attach is kept in camp/uploads/<batch>/, and nothing ever deleted them: fine for
// a week, a few gigabytes after a year of screenshots and PDFs. This removes a batch only when
// both of these are true:
//
//   - nothing still refers to it: no conversation in your history was sent it, no project pins
//     a file from it, and no wiki page mentions it;
//   - it's at least a day old (and at least as old as you say), so a file you've attached to a
//     message you haven't sent yet is never taken from under you.
//
// It only happens when you ask: the button in Settings, which says what will go before it does,
// or a number of days you set there ("uploads": {"keepDays": 30} in camp/settings.json), after
// which the camp tidies once a day. With neither, nothing is ever deleted. A deleted upload is
// gone for good: there's no bin.

import { existsSync, readFileSync, readdirSync, rmSync, statSync } from "node:fs";
import { join } from "node:path";
import { UPLOADS_DIR } from "../run/attachments.service.js";
import { CONVERSATIONS_PATH, history } from "../projects/conversations.service.js";
import { FEED_PATH } from "../../stores/feed.store.js";
import { QUEUE_PATH } from "../../stores/queuefile.store.js";
import { allTurns } from "../../stores/threads.store.js";
import { WIKI_DIR } from "../memory/wiki.service.js";
import { DAY_MS as DAY } from "../../utils/time.js";

export const MIN_AGE_DAYS = 1;
const BATCH = /^[\w-]{6,40}$/; // what saveUpload names a batch

export type Batch = { name: string; bytes: number; files: number; modified: number; inUse: boolean };

function measure(dir: string): { bytes: number; files: number; newest: number } {
  let bytes = 0, files = 0, newest = 0;
  const walk = (d: string) => {
    for (const e of readdirSync(d, { withFileTypes: true })) {
      const abs = join(d, e.name);
      if (e.isSymbolicLink()) continue; // never followed
      if (e.isDirectory()) { walk(abs); continue; }
      const st = statSync(abs);
      bytes += st.size; files++; newest = Math.max(newest, st.mtimeMs);
    }
  };
  try { walk(dir); newest = Math.max(newest, statSync(dir).mtimeMs); } catch { /* it went away meanwhile */ }
  return { bytes, files, newest };
}

// Every batch the camp's own records still point at. without: a conversation to count as gone
// already (one about to be deleted), so what only it was sent shows as unused.
function referenced(batches: string[], without?: string): Set<string> {
  const used = new Set<string>();
  if (!batches.length) return used;
  // (A path may be written with either slash, and in a JSON file a backslash is doubled: any run of them counts as one.)
  const mark = (raw: string) => { const text = raw.replace(/[\\/]+/g, "/"); for (const b of batches) if (!used.has(b) && text.includes(`uploads/${b}/`)) used.add(b); };
  // Conversations still in your history: what each of their runs was sent is in the feed.
  const live = new Set(history().conversations.map((c) => c.id));
  if (without) live.delete(without);
  const threadOf = new Map(allTurns().map((t) => [t.expedition, t.thread]));
  try {
    for (const line of readFileSync(FEED_PATH, "utf8").split("\n")) {
      if (!/uploads[\\/]/.test(line)) continue;
      let e: any;
      try { e = JSON.parse(line); } catch { continue; }
      const run = e.expeditionId ?? e.id;
      const thread = e.thread ?? threadOf.get(run);
      // A run with no conversation on record (a job, or one from before records were kept) counts: when in doubt, keep.
      if (!thread || live.has(thread)) mark(line);
    }
  } catch { /* no feed yet */ }
  // What a request still waiting in the queue was sent with (queuefile.store.ts).
  try { mark(readFileSync(QUEUE_PATH, "utf8")); } catch { /* nothing waiting */ }
  // Files a project pins, and anything the wiki mentions.
  try { mark(readFileSync(CONVERSATIONS_PATH, "utf8")); } catch { /* none yet */ }
  const pages = (dir: string) => { try { for (const e of readdirSync(dir, { withFileTypes: true })) { const abs = join(dir, e.name); if (e.isDirectory()) pages(abs); else if (e.name.endsWith(".md")) mark(readFileSync(abs, "utf8")); } } catch { /* none yet */ } };
  pages(WIKI_DIR);
  return used;
}

// The batches a conversation was sent that nothing else uses: what deleting it may take with it.
export function uploadsOnlyIn(thread: string): Batch[] {
  if (!existsSync(UPLOADS_DIR)) return [];
  const names = readdirSync(UPLOADS_DIR, { withFileTypes: true }).filter((e) => e.isDirectory() && BATCH.test(e.name)).map((e) => e.name);
  const runs = new Set(allTurns().filter((t) => t.thread === thread).map((t) => t.expedition));
  const sent = new Set<string>();
  try {
    for (const line of readFileSync(FEED_PATH, "utf8").split("\n")) {
      if (!/uploads[\\/]/.test(line)) continue;
      let e: any;
      try { e = JSON.parse(line); } catch { continue; }
      if (e.thread !== thread && !runs.has(e.expeditionId ?? e.id)) continue;
      const text = line.replace(/[\\/]+/g, "/");
      for (const b of names) if (text.includes(`uploads/${b}/`)) sent.add(b);
    }
  } catch { /* no feed yet */ }
  if (!sent.size) return [];
  const used = referenced([...sent], thread);
  return [...sent].filter((b) => !used.has(b)).map((name) => {
    const m = measure(join(UPLOADS_DIR, name));
    return { name, bytes: m.bytes, files: m.files, modified: m.newest, inUse: false };
  });
}

export function uploadBatches(dir = UPLOADS_DIR): Batch[] {
  if (!existsSync(dir)) return [];
  const names = readdirSync(dir, { withFileTypes: true }).filter((e) => e.isDirectory() && BATCH.test(e.name)).map((e) => e.name);
  const used = referenced(names);
  return names.map((name) => {
    const m = measure(join(dir, name));
    return { name, bytes: m.bytes, files: m.files, modified: m.newest, inUse: used.has(name) };
  });
}

// What's there, and what a clear-out would take (given how old a batch must be, in days).
export type UploadsUsage = { batches: number; files: number; bytes: number; clearable: { batches: number; files: number; bytes: number }; olderThanDays: number };
const clearable = (b: Batch, days: number, now: number) => !b.inUse && now - b.modified >= Math.max(MIN_AGE_DAYS, days) * DAY;
export function uploadsUsage(olderThanDays = MIN_AGE_DAYS, now = Date.now()): UploadsUsage {
  const all = uploadBatches();
  const sum = (list: Batch[]) => ({ batches: list.length, files: list.reduce((n, b) => n + b.files, 0), bytes: list.reduce((n, b) => n + b.bytes, 0) });
  return { ...sum(all), clearable: sum(all.filter((b) => clearable(b, olderThanDays, now))), olderThanDays: Math.max(MIN_AGE_DAYS, olderThanDays) };
}

// Delete the batches nothing uses that are at least this old. Returns what went.
export function pruneUploads(olderThanDays = MIN_AGE_DAYS, now = Date.now()): { batches: number; files: number; bytes: number } {
  const gone = { batches: 0, files: 0, bytes: 0 };
  for (const b of uploadBatches()) {
    if (!clearable(b, olderThanDays, now)) continue;
    try {
      rmSync(join(UPLOADS_DIR, b.name), { recursive: true, force: true });
      gone.batches++; gone.files += b.files; gone.bytes += b.bytes;
    } catch { /* in use by something else right now: next time */ }
  }
  return gone;
}
