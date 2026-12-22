// The note archive's rules: which notes go, the night's step that moves them, and bringing one back.
//
// A note is used when it was loaded into a prompt because it bore on the request, or came back from
// the recall tool: both are written down in camp/recall-log.jsonl (recalllog.store.ts). One that
// hasn't been used within its place's age limit is due for the archive:
//
//   a crew member's note, or a line of the note about you   45 days
//   a project's note                                          90 days
//
// counted from the latest of: its own date, when the recall log begins (so a note isn't archived just
// because the log is new: nothing was written down before it), its last use, and when it last came
// back out of the archive (restored, or its archiving undone). A note is never archived while a
// waiting proposal holds it as evidence (or would merge, drop or update it), while a rule's evidence
// points to it, or while a tidy of its place waits (approving the tidy writes the place whole).
//
// The night shift (nightshift.service.ts) archives what's due after the rule engine, each note one
// note-archive change through the levels (levels.service.ts): level 1, undoable for 7 days, counted
// in the 20 automatic changes a day. Past those it stops, and the rest wait for another night. When
// the levels won't archive on their own (the setting, the breaker), the notes are put to you as one
// proposal per place (archiveDue); one you turn down starts its clock again.
// The files are notearchive.store.ts; recall still searches them, marked as archived.

import { CREW_IDS } from "../crew/crew.service.js";
import { GENERAL, history } from "../projects/conversations.service.js";
import { fixable } from "../../utils/errors.js";
import { dayOf } from "../../utils/helpers.js";
import { readRecalls, type Recall } from "../../stores/recalllog.store.js";
import { norm, type Where } from "../../stores/memlog.store.js";
import { loadRules, type Rule } from "../../stores/rules.store.js";
import { readArchive, restoredTimes, rowOf, type ArchivedNote } from "../../stores/notearchive.store.js";
import { parseEntry } from "./memfit.service.js";
import { missingPaths } from "./paths.service.js";
import { archiveLevel, archiveNote, nameOf, proposals, proposeArchive, textOf, unshelve, type Proposal } from "./keeping.service.js";

const DAY = 86_400_000;
// Days a note may go unused before it's archived, by the kind of place it's in (decided 12/05/2026).
export const ARCHIVE_AFTER = { agent: 45, about: 45, project: 90 } as const;
export const limitFor = (where: Where): number => ARCHIVE_AFTER[where === "about" ? "about" : where.startsWith("project:") ? "project" : "agent"];

// A note due for the archive. idle: days since it was last used (or since the clock on it started);
// why: what the archive keeps with it; gone: paths it names that aren't on disk any more.
export type DueNote = { where: Where; row: string; text: string; date?: string; idle: number; why: string; gone: string[] };

// When the clock on a note starts: the latest of its date, the recall log's start, its last use and its
// last return from the archive. Pure: everything it reads is given.
export function clockStart(o: { date?: string; began: number; used?: number; restored?: number }): number {
  const dated = o.date ? Date.parse(`${o.date}T00:00:00`) : NaN;
  return Math.max(o.began, Number.isFinite(dated) ? dated : 0, o.used ?? 0, o.restored ?? 0);
}
// Whether a note is due: unused for longer than its place's limit, counted from clockStart.
export const isDue = (start: number, limitDays: number, now: number) => now - start > limitDays * DAY;

// When the recall log begins: its first entry, which stays in the log when it's cut to its newest, as does
// the last use of each older line (recalllog.store.ts), so it can say what was used since then. Null while there's no log: then nothing is due.
export function logBegan(recalls: readonly Recall[]): number | null {
  for (const r of recalls) { const t = Date.parse(r.time); if (Number.isFinite(t)) return t; }
  return null;
}

// The notes nothing may archive: "<where>\n<words>". From the proposals waiting (their evidence, and
// the notes they'd merge, drop, update or replace) and the rules' evidence (in force, and retired in
// their week in the archive, which an undo may bring back). held: places a waiting tidy would rewrite.
export function protectedNotes(waiting: Proposal[] = proposals(), rules: Rule[] = (() => { const f = loadRules(); return [...f.rules, ...f.archive]; })()): { notes: Set<string>; held: Set<Where> } {
  const notes = new Set<string>(), held = new Set<Where>();
  const add = (where: string | undefined, text: string | undefined) => { if (where && text && norm(text)) notes.add(`${where}\n${norm(text)}`); };
  for (const p of waiting) {
    if (p.kind === "tidy") held.add(p.where);
    else if (p.kind === "merge") p.lines.forEach((l) => add(p.where, l));
    else if (p.kind === "drop") p.notes.forEach((n) => add(n.where, n.text));
    else if (p.kind === "keep") add(p.where, p.updates);
    else if (p.kind === "archive") p.notes.forEach((n) => add(p.where, n.row)); // already put to you: not put again
    else { p.replaces.forEach((n) => add(n.where, n.text)); p.evidence.forEach((e) => { if (e.kind === "note") add(e.ref, e.text); }); }
  }
  for (const r of rules) for (const e of r.evidence) if (e.kind === "note") add(e.ref, e.text);
  return { notes, held };
}

// Every place that keeps notes: the note about you, each crew member, each project.
function places(): Where[] {
  return ["about", ...CREW_IDS.map((id) => `agent:${id}`), ...history().projects.filter((p) => p.id !== GENERAL).map((p) => `project:${p.id}`)];
}

// The notes due for the archive now, the longest unused first (one that names a path that's gone
// ahead of others as long unused). Reads the recall log, the proposals and the rules; changes nothing.
export function dueNotes(now = Date.now(), o: { recalls?: readonly Recall[]; wheres?: Where[] } = {}): DueNote[] {
  const recalls = o.recalls ?? readRecalls();
  const began = logBegan(recalls);
  if (began === null) return [];
  const used = new Map<string, number>();
  for (const r of recalls) { const t = Date.parse(r.time); if (Number.isFinite(t) && t <= now) used.set(`${r.where}\n${r.key}`, Math.max(t, used.get(`${r.where}\n${r.key}`) ?? 0)); }
  const restored = restoredTimes();
  const { notes: kept, held } = protectedNotes();
  const out: DueNote[] = [];
  for (const where of o.wheres ?? places()) {
    if (held.has(where)) continue;
    let rows: string[];
    try { rows = textOf(where).split("\n"); } catch { continue; }
    const limit = limitFor(where);
    for (const raw of rows) {
      const e = parseEntry(raw);
      if (!e || e.pinned || !norm(raw)) continue;
      const key = `${where}\n${norm(raw)}`;
      if (kept.has(key)) continue;
      const start = clockStart({ date: e.date, began, used: used.get(key), restored: restored.get(key) });
      if (!isDue(start, limit, now)) continue;
      const gone = missingPaths(e.text);
      out.push({ where, row: raw.trim(), text: e.text, ...(e.date ? { date: e.date } : {}), idle: Math.floor((now - start) / DAY), gone,
        why: `not used in ${limit} days${gone.length ? `, and it names ${gone.length === 1 ? "a path" : "paths"} that ${gone.length === 1 ? "is" : "are"} gone (${gone.join(", ")})` : ""}` });
    }
  }
  return out.sort((a, b) => (b.gone.length ? 1 : 0) - (a.gone.length ? 1 : 0) || b.idle - a.idle);
}

// Notes one archive proposal puts to you at most; the rest of that place's are put another night.
export const ASK_MAX = 20;

// The night's step: archive what's due, one note-archive change each, while the levels let it happen on
// its own. Past the day's automatic changes (AUTO_MAX) the rest wait for another night. When the levels
// won't archive on their own at all (turned off in Settings, or the breaker took it down a level), the
// notes are put to you instead: one proposal per place, up to ASK_MAX notes, held 24 hours for your
// veto at level 2 or asking at level 3.
// archived: the notes moved; waiting: how many due were left for another night, and why;
// proposed: the proposals made, by place, with how many notes each and the level they got.
export type ArchiveNight = { archived: DueNote[]; waiting: number; why?: string; proposed: { where: Where; id: string; notes: number; level: number }[] };
export function archiveDue(now = Date.now(), o: { recalls?: readonly Recall[] } = {}): ArchiveNight {
  const due = dueNotes(now, o);
  const archived: DueNote[] = [];
  const ask = new Map<Where, DueNote[]>();
  let waiting = 0, why: string | undefined;
  // A place whose note couldn't be moved (its archive can't be written, or its own file can't) is left
  // for another night, notes where they were (keeping.service.ts's shelve); the other places go on.
  const stuck = new Map<Where, string>();
  for (const [i, n] of due.entries()) {
    if (stuck.has(n.where)) { waiting++; continue; }
    const lv = archiveLevel();
    if (lv.capped) { waiting += due.length - i; why = "automatic changes are at their limit for the day"; break; }
    if (lv.level !== 1) {
      const list = ask.get(n.where) ?? [];
      if (list.length < ASK_MAX) { list.push(n); ask.set(n.where, list); } else { waiting++; why = `no more than ${ASK_MAX} notes of a place are put to you in a night`; }
      continue;
    }
    let moved: ReturnType<typeof archiveNote>;
    try { moved = archiveNote(n.where, n.row, n.why, dayOf(new Date(now))); }
    catch (e) { stuck.set(n.where, String((e as Error)?.message ?? e)); waiting++; continue; }
    if (moved) { archived.push(n); continue; }
    // A line gone since it was read isn't a reason to stop; anything else holding it back is.
    if (textOf(n.where).split("\n").some((r) => r.trim() === n.row)) { waiting += due.length - i; why = "the levels held it back"; break; }
  }
  if (stuck.size) why = [...stuck].map(([where, said]) => `a note of ${nameOf(where)} couldn't be moved to its archive (${said})`).join("; ") + (why ? `; ${why}` : "");
  const proposed: ArchiveNight["proposed"] = [];
  for (const [where, notes] of ask) {
    const p = proposeArchive(where, notes.map((n) => ({ row: n.row, text: n.text, ...(n.date ? { date: n.date } : {}), idle: n.idle, why: n.why, gone: n.gone })));
    if (p) proposed.push({ where, id: p.id, notes: p.notes.length, level: p.level ?? 3 });
  }
  return { archived, waiting, ...(why ? { why } : {}), proposed };
}

// ---------- For the panel ----------
// The routes' answers, for the page's types (ui/src/types/camp.ts).
// GET /api/memory/archived: one place's archived notes, the newest archived first.
export type { ArchivedNote };
export type ArchivedNotes = { where: Where; lines: ArchivedNote[] };
// POST /api/memory/restore: restored, the words of the note that came back.
export type RestoredNote = { ok: true; restored: string };

export function archivedNotes(where: Where): ArchivedNotes {
  nameOf(where); // a place that isn't there is refused ("There's no such memory.")
  const lines = readArchive(where).map((n, i) => ({ n, i })).sort((a, b) => b.n.archived.localeCompare(a.n.archived) || b.i - a.i).map(({ n }) => n);
  return { where, lines };
}

// Put an archived note back among its place's notes, with its own date (in date order), and take it
// out of the archive. text: its words, or its line as written.
export function restoreNote(where: Where, text: string): RestoredNote {
  nameOf(where);
  const want = norm(String(text ?? ""));
  const note = [...readArchive(where)].reverse().find((n) => norm(n.text) === want);
  if (!want || !note) throw fixable("That note isn't in this place's archive, so there's nothing to restore.");
  unshelve(where, rowOf(note));
  return { ok: true, restored: note.text };
}
