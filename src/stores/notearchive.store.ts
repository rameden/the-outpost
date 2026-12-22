// The note archive: notes that went unused, moved out of the prompt but kept, and still searched by
// recall (recall.service.ts, through the search index). One file beside each place's notes:
//
//   camp/agents/<id>/memory.archive.md    a crew member's
//   camp/projects/<id>/notes.archive.md   a project's
//   camp/about-you.archive.md             the note about you
//
// Each archived note is its line as it was, date and all, with one indented line under it saying
// when it was archived and why:
//
//   - 2026-08-01 The staging host is eu-west
//     archived 2026-12-05: not used in 45 days
//
// So the file reads like the notes it came from, and the note line parses as one (memfit.service.ts).
//
//   camp/notes-restored.json   when a note last came back out (restored, or its archiving undone),
//                              or you kept it when it was put to you for the archive, by place and
//                              words: the clock on its age starts again from then, so it isn't
//                              archived (or asked about) again the next night. The newest RESTORED_MAX.
//
// Which notes go, and when, is notearchive.service.ts; this is only the files.

import { existsSync, readFileSync } from "node:fs";
import { posix } from "node:path";
import { changingFile, readJsonFile, writeAtomic, writeJsonAtomic } from "../utils/atomic.js";
import { parseEntry } from "../services/memory/memfit.service.js";
import { noteWritten } from "../services/memory/searchindex.service.js";
import { norm, type Where } from "./memlog.store.js";
import { agentDir, campFile, projectsDir } from "../config/paths.js";

const join = posix.join;
const SAFE_ID = /^[\w-]+$/;
export const RESTORED_PATH = campFile("notes-restored.json");
const RESTORED_MAX = 500;
const HEAD = "# Archived notes\n\nNotes that went unused, moved here so they no longer take room in a prompt. Recall still searches them, and each can be restored from the Memory panel.\n";
const STAMP = /^\s+archived (\d{4}-\d{2}-\d{2}):\s*(.*)$/;

// An archived note. archived: the day it was archived; why: why, in a few words.
export type ArchivedNote = { text: string; date?: string; archived: string; why: string };

// The archive file of a place, or null for one that can't have one.
export function archiveFile(where: Where): string | null {
  if (where === "about") return campFile("about-you.archive.md");
  const [kind, id = ""] = where.split(":");
  if (!SAFE_ID.test(id)) return null;
  if (kind === "agent") return join(agentDir(id), "memory.archive.md");
  if (kind === "project") return join(projectsDir(id), "notes.archive.md");
  return null;
}

// The note line an archived note came from, as it read in its place.
export const rowOf = (n: Pick<ArchivedNote, "text" | "date">) => `- ${n.date ? `${n.date} ` : ""}${n.text}`;

// What a file says, note by note, in its order (the oldest archived first).
export function parseArchive(text: string): ArchivedNote[] {
  const out: ArchivedNote[] = [];
  for (const raw of text.split("\n")) {
    const stamp = raw.match(STAMP);
    if (stamp && out.length && !out[out.length - 1].archived) { Object.assign(out[out.length - 1], { archived: stamp[1], why: stamp[2].trim() }); continue; }
    if (!raw.trim().startsWith("- ")) continue;
    const e = parseEntry(raw);
    if (e) out.push({ text: e.text, ...(e.date ? { date: e.date } : {}), archived: "", why: "" });
  }
  return out;
}
export const formatArchive = (notes: ArchivedNote[]) =>
  `${HEAD}${notes.map((n) => `\n${rowOf(n)}\n  archived ${n.archived || "unknown"}: ${n.why.replace(/\s+/g, " ").trim() || "no reason kept"}`).join("")}\n`;

// One place's archived notes, oldest archived first. Empty when there's no file (or no such place).
export function readArchive(where: Where): ArchivedNote[] {
  const file = archiveFile(where);
  if (!file || !existsSync(file)) return [];
  try { return parseArchive(readFileSync(file, "utf8")); } catch { return []; }
}
// The same, to write it back with a change: a file that's there and can't be read throws, so adding
// or taking one note never writes the archive again from nothing.
function archiveToChange(where: Where): ArchivedNote[] {
  const file = archiveFile(where);
  if (!file || !existsSync(file)) return [];
  return parseArchive(readFileSync(file, "utf8"));
}
function writeArchive(where: Where, notes: ArchivedNote[]) {
  const file = archiveFile(where);
  if (!file) throw new Error("There's no such memory.");
  writeAtomic(file, formatArchive(notes));
  noteWritten();
}

// A place's archive is read, changed and written back under its file's lock: two processes each
// archiving a note there would otherwise each write back the list they read, less the other's note.
const changingArchive = <T>(where: Where, fn: () => T): T => { const file = archiveFile(where); return file ? changingFile(file, fn) : fn(); };

// Add a note to the end of its place's archive.
export function appendArchive(where: Where, note: ArchivedNote) {
  return changingArchive(where, () => {
    writeArchive(where, [...archiveToChange(where), { text: note.text.replace(/\s+/g, " ").trim(), ...(note.date ? { date: note.date } : {}), archived: note.archived, why: note.why }]);
  });
}

// Take a note out of its place's archive: the newest archived that says this (text: its words, or
// its line as written). Returns it, or null when it isn't there.
export function takeFromArchive(where: Where, text: string): ArchivedNote | null {
  return changingArchive(where, () => {
    const list = archiveToChange(where), want = norm(text);
    if (!want) return null;
    let at = -1;
    for (let i = list.length - 1; i >= 0 && at < 0; i--) if (norm(list[i].text) === want) at = i;
    if (at < 0) return null;
    const [note] = list.splice(at, 1);
    writeArchive(where, list);
    return note;
  });
}

// ---------- When a note last came back ----------
type Restored = { where: Where; key: string; time: string };
const restoredList = (): Restored[] => { const l = readJsonFile(RESTORED_PATH, []); return Array.isArray(l) ? l.filter((r: any) => r && typeof r.key === "string" && typeof r.where === "string" && typeof r.time === "string") : []; };
// A note came back out of the archive now (or at time).
export function markRestored(where: Where, text: string, time = new Date().toISOString()) {
  return changingFile(RESTORED_PATH, () => {
    const key = norm(text);
    if (!key) return;
    writeJsonAtomic(RESTORED_PATH, [...restoredList().filter((r) => !(r.where === where && r.key === key)), { where, key, time }].slice(-RESTORED_MAX));
  });
}
// When each note came back, by "<where>\n<words>": the latest time.
export function restoredTimes(): Map<string, number> {
  const out = new Map<string, number>();
  for (const r of restoredList()) { const t = Date.parse(r.time); if (Number.isFinite(t)) out.set(`${r.where}\n${r.key}`, Math.max(t, out.get(`${r.where}\n${r.key}`) ?? 0)); }
  return out;
}
