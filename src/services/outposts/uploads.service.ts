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
import { refsNow, whenSure, type UploadRefs } from "./uploadrefs.service.js";
import { breather } from "../../utils/breathe.js";
import { DAY_MS as DAY } from "../../utils/time.js";

export const MIN_AGE_DAYS = 1;
const BATCH = /^[\w-]{6,40}$/; // what saveUpload names a batch

// inUse: something refers to it, or it can't be told that nothing does (unsure says why).
export type Batch = { name: string; bytes: number; files: number; modified: number; inUse: boolean; unsure?: string };

function measure(dir: string): { bytes: number; files: number; newest: number; oldest: number } {
  let bytes = 0, files = 0, newest = 0, oldest = Infinity;
  const walk = (d: string) => {
    for (const e of readdirSync(d, { withFileTypes: true })) {
      const abs = join(d, e.name);
      if (e.isSymbolicLink()) continue; // never followed
      if (e.isDirectory()) { walk(abs); continue; }
      const st = statSync(abs);
      bytes += st.size; files++; newest = Math.max(newest, st.mtimeMs); oldest = Math.min(oldest, st.mtimeMs);
    }
  };
  try {
    walk(dir);
    const st = statSync(dir);
    newest = Math.max(newest, st.mtimeMs); oldest = Math.min(oldest, st.mtimeMs, st.birthtimeMs || Infinity);
  } catch { newest = Date.now(); oldest = 0; /* it went away meanwhile, or can't be looked at: not old, and there for as long as anything */ }
  return { bytes, files, newest, oldest };
}

// The batches on disk, oldest name first.
const batchNames = (dir = UPLOADS_DIR) => (existsSync(dir) ? readdirSync(dir, { withFileTypes: true }).filter((e) => e.isDirectory() && BATCH.test(e.name)).map((e) => e.name) : []);
// When it was put there, or before: its files may be dated the day they were brought back from a
// backup, or held (holdUploads), but the outpost's own names say the day they were made.
const madeAt = (name: string, oldest: number) => Math.min(oldest, Date.parse(name.slice(0, 10)) || Infinity);

// How a batch stands, given what refers to it.
function standing(name: string, refs: UploadRefs): Batch {
  const m = measure(join(UPLOADS_DIR, name)), used = refs.used.has(name.toLowerCase());
  const b: Batch = { name, bytes: m.bytes, files: m.files, modified: m.newest, inUse: used };
  if (used) return b;
  if (refs.unsure) return { ...b, inUse: true, unsure: refs.unsure };
  if (refs.before && madeAt(name, m.oldest) <= refs.before.until) return { ...b, inUse: true, unsure: refs.before.why };
  return b;
}
async function survey(names: string[], refs: UploadRefs): Promise<Batch[]> {
  const out: Batch[] = [], breathe = breather();
  for (const name of names) { out.push(standing(name, refs)); await breathe(); }
  return out;
}

// The batches a conversation was sent that nothing else uses: what deleting it may take with it.
// What can't be told is left out, and unsure says why.
export async function uploadsOnlyIn(thread: string): Promise<{ uploads: Batch[]; unsure?: string }> {
  if (!batchNames().length) return { uploads: [] };
  const refs = await refsNow({ thread }), names = batchNames();
  const sent = await survey(names.filter((b) => refs.gone.has(b.toLowerCase())), refs);
  // (A file that can't be read may be the one that says what it was sent.)
  return { uploads: sent.filter((b) => !b.inUse), unsure: whyUnsure(sent) ?? (refs.unsure && names.length ? sayUnsure(refs.unsure) : undefined) };
}

export async function uploadBatches(): Promise<Batch[]> {
  if (!batchNames().length) return [];
  const refs = await refsNow();
  return survey(batchNames(), refs);
}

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

// Delete, of these, the ones that still may go, each decided from things as they are at that
// moment with nothing in between: what a run or a page came to refer to meanwhile stays. Returns
// how each stood, and which went.
async function clear(names: string[], may: (b: Batch) => boolean, gone?: { thread: string; runs?: string[] }): Promise<{ stood: Batch[]; went: Batch[] }> {
  const stood: Batch[] = [], went: Batch[] = [], left = [...names];
  if (left.length) await whenSure(gone, (refs, until) => {
    do {
      const b = standing(left.shift()!, refs);
      stood.push(b);
      if (may(b) && drop(b)) went.push(b);
    } while (left.length && performance.now() < until);
    return left.length > 0;
  });
  return { stood, went };
}
function drop(b: Batch): boolean {
  try { rmSync(join(UPLOADS_DIR, b.name), { recursive: true, force: true }); return true; } catch { return false; /* in use by something else right now: next time */ }
}

// Delete the batches nothing uses that are at least this old. Returns what went, and why the ones
// it couldn't tell about stayed.
export type Pruned = Sum & { unsure?: string };
export async function pruneUploads(olderThanDays = MIN_AGE_DAYS, now = Date.now()): Promise<Pruned> {
  const all = await uploadBatches(), may = (b: Batch) => clearable(b, olderThanDays, now);
  const { stood, went } = await clear(all.filter(may).map((b) => b.name), may);
  const unsure = whyUnsure([...all.filter((b) => !may(b)), ...stood].filter((b) => old(b, olderThanDays, now)));
  return { batches: went.length, files: went.reduce((n, b) => n + b.files, 0), bytes: went.reduce((n, b) => n + b.bytes, 0), ...(unsure ? { unsure } : {}) };
}

// Delete, of these, the ones nothing but this conversation uses (it's deleted, or has been moved to
// another outpost and they went with it).
export async function dropUploadsOf(thread: string, only: Iterable<string>, runs: string[] = []): Promise<{ dropped: number; unsure?: string }> {
  const asked = new Set(only);
  const { stood, went } = await clear(batchNames().filter((b) => asked.has(b)), (b) => !b.inUse, { thread, runs });
  return { dropped: went.length, unsure: whyUnsure(stood) };
}

// Files attached to a message that isn't sent yet are known only to the page, which says so every
// so often while they wait there: they count from now, so they're never a day old and unused.
export function holdUploads(names: string[], now = Date.now()): number {
  const here = new Set(batchNames());
  let n = 0;
  for (const name of new Set(names)) if (here.has(name)) try { utimesSync(join(UPLOADS_DIR, name), now / 1000, now / 1000); n++; } catch { /* gone meanwhile */ }
  return n;
}
