// A connector's secrets that come as a set (Slack's two tokens; Google's client secret and refresh
// token), kept in the secret store (src/services/outposts/secrets.service.ts) in this outpost's own
// item, while the rest of the connector's settings stay in its file under camp/.
//
// A file written before that still has its secrets in it. They're moved the first time the file is
// read, as Jira's token is (jira.service.ts): each is written to the store and read back from
// there, and only then is the file rewritten without them. If any of that fails the file is left
// exactly as it was, the secrets in it are used as before, and the move is tried again every few
// minutes. (Where the machine has no keychain or keyring, as on a server run by systemd, the
// store is a file of its own under camp/ that only you can read: secrets.service.ts says which.)
//
// Every value read, kept or found in an old file is told to the redactor (src/utils/redact.ts),
// so it's replaced in the camp's records wherever it turns up. No value is ever put in a message.

import { writeJsonAtomic } from "../../utils/atomic.js";
import { registerSecret } from "../../utils/redact.js";
import { deleteSecret, readSecret, secretPlace, setSecret } from "../outposts/secrets.service.js";

// One secret: the field it had in the connector's file, its name in the store, and what it's called.
export type SecretField = { field: string; secret: string; says: string };
// What a read found: the values there are (by field), the fields with none, and what's wrong.
export type GroupRead = { values: Record<string, string>; missing: string[]; problem?: string };

const TRY_AGAIN_MS = 10 * 60_000;
type Failed = { at: number; why: string };
const recent = (f: Failed | undefined, now: number) => !!f && now >= f.at && now - f.at < TRY_AGAIN_MS;

export function secretGroup(label: string, path: string, fields: SecretField[]) {
  // Kept per folder, as everything about a link is.
  const moveFailed = new Map<string, Failed>(); // secrets that wouldn't move out of the file
  const leftBehind = new Map<string, Failed>(); // secrets that wouldn't leave the store when unlinked

  // The secrets still in the file (one written before they went to the store).
  function inFile(record: Record<string, unknown>): Record<string, string> {
    const found: Record<string, string> = {};
    for (const f of fields) {
      const v = record[f.field];
      if (typeof v === "string" && v) { found[f.field] = v; registerSecret(v, f.secret); }
    }
    return found;
  }

  // Write each to the store, read it back, and only then rewrite the file without them.
  function move(record: Record<string, unknown>, found: Record<string, string>, now: number): string | null {
    const here = process.cwd(), failed = moveFailed.get(here);
    if (recent(failed, now)) return failed!.why;
    const fail = (why: string) => { moveFailed.set(here, { at: now, why }); return why; };
    for (const f of fields) {
      const value = found[f.field];
      if (value === undefined) continue;
      const kept = setSecret(f.secret, value); // (it's read back before this says ok)
      if (!kept.ok) return fail(`the ${f.says} couldn't be kept there: ${kept.why}`);
      const back = readSecret(f.secret, { fresh: true });
      if (back.value !== value) return fail(back.state === "unreachable" ? `the ${f.says} couldn't be read back: ${back.why}` : `the ${f.says} didn't read back as it was written`);
    }
    const rest = { ...record };
    for (const f of fields) delete rest[f.field];
    try { writeJsonAtomic(path, rest, { mode: 0o600 }); } // a new file each time, so the mode always holds
    catch (e) { return fail(`${path} couldn't be rewritten (${(e as NodeJS.ErrnoException)?.code ?? "write error"})`); }
    moveFailed.delete(here);
    return null;
  }

  // The secrets, given the connector's file as it was read: from the file while they're still in
  // it (moving them out on the way), otherwise from the store.
  function read(record: Record<string, unknown> | null, now = Date.now()): GroupRead {
    if (!record) return { values: {}, missing: fields.map((f) => f.field) };
    const found = inFile(record);
    const problems: string[] = [];
    if (Object.keys(found).length) {
      const why = move(record, found, now);
      if (why !== null) problems.push(`${label}'s secrets are still in ${path}: they couldn't be moved to ${secretPlace()} (${why}). ${label} works as before, and the move is tried again every few minutes.`);
    }
    const values: Record<string, string> = { ...found }, missing: string[] = [];
    for (const f of fields) {
      if (f.field in found) continue;
      const r = readSecret(f.secret, { now });
      if (r.state === "found") { values[f.field] = r.value; registerSecret(r.value, f.secret); }
      else {
        missing.push(f.field);
        if (r.state === "unreachable") problems.push(`${label}'s ${f.says} can't be read from ${secretPlace()}: ${r.why}. Once that's put right ${label} works again by itself, within a few minutes.`);
      }
    }
    return { values, missing, ...(problems.length ? { problem: problems.join(" ") } : {}) };
  }

  // Keep new values, all of them or none: when one can't be kept, the ones before it are put back
  // as they were. ok comes with undo(), which puts all of them back (for a file that then can't be
  // written).
  function keep(values: Record<string, string>): { ok: true; undo: () => void } | { ok: false; why: string } {
    const before = new Map<string, string | undefined>(); // secret → its value before (undefined: none)
    const restore = () => {
      for (const [secret, value] of before) {
        if (value === undefined) deleteSecret(secret); else setSecret(secret, value);
      }
    };
    for (const f of fields) {
      const value = values[f.field];
      if (value === undefined) continue;
      registerSecret(value, f.secret);
      const was = readSecret(f.secret, { fresh: true });
      const kept = setSecret(f.secret, value);
      if (!kept.ok) { restore(); return { ok: false, why: `${label}'s ${f.says} couldn't be kept in ${secretPlace()}: ${kept.why}` }; }
      if (!before.has(f.secret)) before.set(f.secret, was.state === "found" ? was.value : undefined);
    }
    leftBehind.delete(process.cwd());
    return { ok: true, undo: restore };
  }

  // Forget them all. What can't be removed is said, and tried again by leftover() now and then.
  function forget(now = Date.now()): string | undefined {
    const here = process.cwd();
    moveFailed.delete(here);
    const bad = fields.map((f) => deleteSecret(f.secret)).find((r): r is { ok: false; why: string } => !r.ok);
    if (!bad) { leftBehind.delete(here); return undefined; }
    leftBehind.set(here, { at: now, why: bad.why });
    return said(bad.why);
  }
  const said = (why: string) => `${label} is unlinked, but its secrets couldn't all be removed from ${secretPlace()}: ${why}. It's tried again every few minutes.`;
  // After an unlink that couldn't remove them all: tried again once in a while, and said until done.
  function leftover(now = Date.now()): string | undefined {
    const here = process.cwd(), left = leftBehind.get(here);
    if (!left) return undefined;
    if (recent(left, now)) return said(left.why);
    return forget(now);
  }

  const forgetTriesForTests = () => { moveFailed.clear(); leftBehind.clear(); };
  return { read, keep, forget, leftover, forgetTriesForTests };
}
