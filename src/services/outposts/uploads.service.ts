// Clearing out uploads nothing uses any more.
//
// Every file you attach is kept in camp/uploads/<batch>/, and nothing ever deleted them: fine for
// a week, a few gigabytes after a year of screenshots and PDFs. This removes a batch only when
// both of these are true:
//
//   - nothing still refers to it, in anything the outpost keeps, its archive included
//     (uploadrefs.service.ts, which says what that takes in);
//   - it's at least a day old (and at least as old as you say), so a file you've attached to a
//     message you haven't sent yet is never taken from under you (a page left open with one says
//     so now and then: holdUploads).
//
// When it can't be told whether something refers to it (an archive that can't be read, a
// conversation whose older record is gone), it's kept, and the page says why.
//
// It only happens when you ask: the button in Settings, which says what will go before it does,
// or a number of days you set there ("uploads": {"keepDays": 30} in camp/settings.json), after
// which the camp tidies once a day. With neither, nothing is ever deleted. A deleted upload is
// gone for good: there's no bin.

import { existsSync, readdirSync, rmSync, statSync, utimesSync } from "node:fs";
import { join } from "node:path";
import { UPLOADS_DIR } from "../run/attachments.service.js";
import { scanUploadRefs, uploadRefs, type UploadRefs } from "./uploadrefs.service.js";
import { DAY_MS as DAY } from "../../utils/time.js";

export const MIN_AGE_DAYS = 1;
const BATCH = /^[\w-]{6,40}$/; // what saveUpload names a batch

// inUse: something refers to it, or it can't be told that nothing does (unsure says why).
export type Batch = { name: string; bytes: number; files: number; modified: number; inUse: boolean; unsure?: string };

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
  try { walk(dir); newest = Math.max(newest, statSync(dir).mtimeMs); } catch { newest = Date.now(); /* it went away meanwhile, or can't be looked at: not old, then */ }
  return { bytes, files, newest };
}

// The batches on disk, oldest name first.
const batchNames = (dir = UPLOADS_DIR) => (existsSync(dir) ? readdirSync(dir, { withFileTypes: true }).filter((e) => e.isDirectory() && BATCH.test(e.name)).map((e) => e.name) : []);
// When it was put there: a copy brought back from a backup may be dated the day it was brought back, but its name says the day it was made.
const madeAt = (b: { name: string; modified: number }) => Math.min(b.modified, Date.parse(b.name.slice(0, 10)) || Infinity);

// How each batch stands, given what refers to it.
function standing(names: string[], refs: UploadRefs, dir = UPLOADS_DIR): Batch[] {
  return names.map((name) => {
    const m = measure(join(dir, name)), used = refs.used.has(name);
    const b: Batch = { name, bytes: m.bytes, files: m.files, modified: m.newest, inUse: used };
    if (used) return b;
    if (refs.unsure) return { ...b, inUse: true, unsure: refs.unsure };
    if (refs.before && madeAt(b) <= refs.before.until) return { ...b, inUse: true, unsure: refs.before.why };
    return b;
  });
}

// The batches a conversation was sent that nothing else uses: what deleting it may take with it.
// What can't be told is left out, and unsure says why.
export async function uploadsOnlyIn(thread: string): Promise<{ uploads: Batch[]; unsure?: string }> {
  if (!batchNames().length) return { uploads: [] };
  await scanUploadRefs();
  const refs = uploadRefs({ thread }), names = batchNames();
  const sent = standing(names.filter((b) => refs.gone.has(b)), refs);
  // (A file that can't be read may be the one that says what it was sent.)
  return { uploads: sent.filter((b) => !b.inUse), unsure: whyUnsure(sent) ?? (refs.unsure && names.length ? sayUnsure(refs.unsure) : undefined) };
}

export async function uploadBatches(): Promise<Batch[]> {
  if (!batchNames().length) return [];
  await scanUploadRefs();
  return batchesNow();
}
const batchesNow = () => { const names = batchNames(); return names.length ? standing(names, uploadRefs()) : []; };

// Why some of these can't be told to be unused, as a sentence, or nothing if they all can.
export function whyUnsure(batches: Batch[]): string | undefined {
  const b = batches.find((x) => x.unsure);
  return b && sayUnsure(b.unsure!);
}
export const sayUnsure = (why: string) => `Outpost can't tell whether some uploads are unused, so it keeps them: ${why}.`;

// What's there, and what a clear-out would take (given how old a batch must be, in days).
// unsure: why some that look unused are kept all the same, and how many files that is.
type Sum = { batches: number; files: number; bytes: number };
export type UploadsUsage = Sum & { clearable: Sum; olderThanDays: number; unsure?: { why: string } & Sum };
const old = (b: Batch, days: number, now: number) => now - b.modified >= Math.max(MIN_AGE_DAYS, days) * DAY;
const clearable = (b: Batch, days: number, now: number) => !b.inUse && old(b, days, now);
export async function uploadsUsage(olderThanDays = MIN_AGE_DAYS, now = Date.now()): Promise<UploadsUsage> {
  const all = await uploadBatches();
  const sum = (list: Batch[]) => ({ batches: list.length, files: list.reduce((n, b) => n + b.files, 0), bytes: list.reduce((n, b) => n + b.bytes, 0) });
  const kept = all.filter((b) => b.unsure && old(b, olderThanDays, now));
  return { ...sum(all), clearable: sum(all.filter((b) => clearable(b, olderThanDays, now))), olderThanDays: Math.max(MIN_AGE_DAYS, olderThanDays),
    ...(kept.length ? { unsure: { why: whyUnsure(kept)!, ...sum(kept) } } : {}) };
}

// Delete the batches nothing uses that are at least this old. Returns what went, and why the ones
// it couldn't tell about stayed. What's deleted is decided from the files as they are at that
// moment, with nothing in between: what a run or a page came to refer to meanwhile stays.
export type Pruned = Sum & { unsure?: string };
export async function pruneUploads(olderThanDays = MIN_AGE_DAYS, now = Date.now()): Promise<Pruned> {
  const gone: Pruned = { batches: 0, files: 0, bytes: 0 };
  if (!batchNames().length) return gone;
  await scanUploadRefs();
  const all = batchesNow();
  for (const b of all) if (clearable(b, olderThanDays, now) && drop(b)) { gone.batches++; gone.files += b.files; gone.bytes += b.bytes; }
  const unsure = whyUnsure(all.filter((b) => old(b, olderThanDays, now)));
  return unsure ? { ...gone, unsure } : gone;
}
function drop(b: Batch): boolean {
  try { rmSync(join(UPLOADS_DIR, b.name), { recursive: true, force: true }); return true; } catch { return false; /* in use by something else right now: next time */ }
}

// Delete, of these, the ones nothing but this conversation uses (it's deleted, or has been moved to
// another outpost and they went with it).
export async function dropUploadsOf(thread: string, only: Iterable<string>, runs: string[] = []): Promise<{ dropped: number; unsure?: string }> {
  const asked = new Set(only);
  if (!asked.size) return { dropped: 0 };
  await scanUploadRefs();
  const theirs = standing(batchNames().filter((b) => asked.has(b)), uploadRefs({ thread, runs }));
  return { dropped: theirs.filter((b) => !b.inUse && drop(b)).length, unsure: whyUnsure(theirs) };
}

// Files attached to a message that isn't sent yet are known only to the page, which says so every
// so often while they wait there: they count from now, so they're never a day old and unused.
export function holdUploads(names: string[], now = Date.now()): number {
  const here = new Set(batchNames());
  let n = 0;
  for (const name of new Set(names)) if (here.has(name)) try { utimesSync(join(UPLOADS_DIR, name), now / 1000, now / 1000); n++; } catch { /* gone meanwhile */ }
  return n;
}
