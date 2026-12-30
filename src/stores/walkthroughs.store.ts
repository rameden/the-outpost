// The walkthroughs as kept: camp/walkthroughs/<place>-<head>.json, one file for each commit of a
// branch that was explained. <place> is a hash of the folder and the branch, so every head of one
// branch in one folder sorts together and is found without opening a file.
//
// A file holds the whole walkthrough: the facts it was built from (the change's edits included),
// the stops, whether they passed the check and what the build took. Opening one again reads this
// and asks no model. Nothing here decides when one is behind or let go of:
// services/walkthrough/walkthrough.service.ts does.

import { createHash } from "node:crypto";
import { readFileSync, readdirSync, rmSync } from "node:fs";
import { campDir } from "../config/paths.js";
import { makeStateDir, writeJsonAtomic } from "../utils/atomic.js";
import { canon } from "../utils/platform.js";
import type { Walkthrough } from "../shared/walkthrough.js";

export const WALKTHROUGHS_DIR = campDir("walkthroughs");
const VERSION = 1;
const NAME = /^([0-9a-f]{16})-([0-9a-f]{12})\.json$/;

/** One folder's one branch, as the files are named for it. */
export const placeKey = (folder: string, branch: string): string => createHash("sha256").update(`${canon(folder)}\0${branch}`).digest("hex").slice(0, 16);
const nameOf = (folder: string, branch: string, head: string) => `${placeKey(folder, branch)}-${head.slice(0, 12)}.json`;
const pathOf = (name: string) => `${WALKTHROUGHS_DIR}/${name}`;

const isText = (v: unknown): v is string => typeof v === "string" && v.length > 0;
// One as it was written, or null for a file that isn't one (cut short, written by hand, from a later
// version). Such a file is left where it is and read as nothing: a walkthrough can be built again.
function read(name: string): Walkthrough | null {
  let raw: ({ v?: unknown } & Partial<Walkthrough>) | null = null;
  try { raw = JSON.parse(readFileSync(pathOf(name), "utf8")); } catch { return null; }
  if (!raw || typeof raw !== "object" || raw.v !== VERSION) return null;
  const ok = isText(raw.id) && isText(raw.link) && isText(raw.folder) && isText(raw.branch) && isText(raw.base) && isText(raw.head) && isText(raw.built)
    && Array.isArray(raw.stops) && Array.isArray(raw.notInStop) && Array.isArray(raw.failed) && !!raw.facts && Array.isArray(raw.facts.pieces) && !!raw.took && !!raw.estimate;
  if (!ok) return null;
  const { v: _v, ...w } = raw;
  return w as Walkthrough;
}
const names = (): string[] => { try { return readdirSync(WALKTHROUGHS_DIR).filter((n) => NAME.test(n)); } catch { return []; } };

export function keepWalkthrough(w: Walkthrough): void {
  makeStateDir(WALKTHROUGHS_DIR);
  writeJsonAtomic(pathOf(nameOf(w.folder, w.branch, w.head)), { v: VERSION, ...w });
}

/** The one kept for this commit of the branch, or null. */
export const keptAt = (folder: string, branch: string, head: string): Walkthrough | null => read(nameOf(folder, branch, head));

/** Every one kept for the branch in this folder, the newest built first. */
export function keptFor(folder: string, branch: string): Walkthrough[] {
  const key = placeKey(folder, branch);
  return names().filter((n) => n.startsWith(`${key}-`)).map(read).filter((w): w is Walkthrough => w !== null).sort((a, b) => b.built.localeCompare(a.built));
}

/** Every one kept, by where it's from: enough to tell whether its branch or folder has gone.
 *  `file` is its file's name and `place` its folder and branch as the name has them (placeKey). */
export type KeptAt = Pick<Walkthrough, "link" | "folder" | "branch" | "head"> & { file: string; place: string };
export const allKept = (): KeptAt[] => names().flatMap((file) => {
  const w = read(file);
  return w ? [{ link: w.link, folder: w.folder, branch: w.branch, head: w.head, file, place: file.slice(0, 16) }] : [];
});

/** Lets go of one, by its file's name (not worked out again from its folder, which may be gone). */
export function dropKept(file: string): void {
  if (NAME.test(file)) rmSync(pathOf(file), { force: true });
}

/** Lets go of the branch's others once this commit's is kept: those built before `before` (an ISO
 *  time), so one built since for a later commit is never taken by a build that ended late. How many went. */
export function dropOthers(folder: string, branch: string, head: string, before: string): number {
  const keep = nameOf(folder, branch, head), key = placeKey(folder, branch);
  const gone = names().filter((n) => n.startsWith(`${key}-`) && n !== keep && (read(n)?.built ?? "") < before);
  for (const n of gone) rmSync(pathOf(n), { force: true });
  return gone.length;
}
