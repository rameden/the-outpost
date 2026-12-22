// What a rewrite of a whole set of notes keeps of the old one: a crew member's memory (remember's
// 'rewrite', memory.service.ts) and a project's notes (project_remember's, projects.service.ts).
// The old text is backed up beside the file, and lines whose specifics (paths, ports, flags, numbers:
// lossless.service.ts) the new text leaves out go to that place's archive (notearchive.store.ts),
// where the user can restore them and recall still finds them. Neither copy keeps a credential.

import { readdirSync, rmSync } from "node:fs";
import { posix } from "node:path";
import { lossless, specificsOf } from "./lossless.service.js";
import { parseEntry } from "./memfit.service.js";
import { appendArchive } from "../../stores/notearchive.store.js";
import type { Where } from "../../stores/memlog.store.js";
import { writeAtomic } from "../../utils/atomic.js";
import { redact } from "../../utils/redact.js";
import { today } from "../../utils/helpers.js";

// A copy of a file before a rewrite: <file>.<time>.bak, the newest BACKUPS kept.
const BACKUPS = 5;
const backupName = (base: string) => new RegExp(`^${base.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\.(\\d{4}-\\d{2}-\\d{2})T(\\d{2})-(\\d{2})-(\\d{2})-(\\d{3})Z\\.bak$`);
// The copies kept of a file, oldest first.
export function backupsOf(path: string): string[] {
  const dir = posix.dirname(path), named = backupName(posix.basename(path));
  try { return readdirSync(dir).filter((f) => named.test(f)).sort().map((f) => posix.join(dir, f)); } catch { return []; }
}
export function backUp(path: string, text: string) {
  const dir = posix.dirname(path), base = posix.basename(path);
  const named = backupName(base);
  const have = readdirSync(dir).filter((f) => named.test(f)).sort();
  // Names sort by time. The new one is stamped after the newest there, even one stamped ahead of the
  // clock (it was set back since), so the order holds and the oldest is the one let go.
  const m = have.length ? named.exec(have[have.length - 1]) : null;
  const last = m ? Date.parse(`${m[1]}T${m[2]}:${m[3]}:${m[4]}.${m[5]}Z`) : NaN;
  const name = `${base}.${new Date(Number.isFinite(last) ? Math.max(Date.now(), last + 1) : Date.now()).toISOString().replace(/[:.]/g, "-")}.bak`;
  writeAtomic(posix.join(dir, name), redact(text));
  for (const f of [...have, name].slice(0, -BACKUPS)) rmSync(posix.join(dir, f), { force: true });
}

// The lines of `prior` (the old notes, no title) whose specifics `next` leaves out, moved to where's
// archive. Returns them (their words, redacted) and the specifics that went missing.
export function setAsideLost(where: Where, prior: string, next: string): { lost: string[]; missing: string[] } {
  const before = prior.split("\n").flatMap((r) => {
    if (!r.trim() || /^#/.test(r.trim())) return [];
    const e = parseEntry(r);
    return [{ row: redact(r), text: redact(e?.text ?? r.trim()), ...(e?.date ? { date: e.date } : {}) }]; // as lossless reads them, and never a credential copied out
  });
  const { missing } = lossless(before.map((b) => b.row), next);
  const lost = missing.length ? before.filter((b) => specificsOf(b.row).some((x) => missing.includes(x))) : [];
  for (const b of lost) appendArchive(where, { text: b.text, ...(b.date ? { date: b.date } : {}), archived: today(), why: "left out of a rewrite" });
  return { lost: lost.map((b) => b.text), missing };
}
