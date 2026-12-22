// What memory's upkeep did on its own, and your record on it (the levels: services/memory/levels.service.ts).
//
//   camp/memory-auto.json
//     changes    every automatic change: what it was, where, its before and after (the note lines it took
//                out and put in, the rules as they were and became), and whether it was undone. Kept two
//                weeks; undoable for the first one.
//     decisions  your answers on changes that carry a kind or a source (approve, turn down), plus each
//                undo and veto: what earned trust and the breaker are worked out from. The last 500.
//     breakers   the kinds and sources that are down a level since you undid or vetoed two of theirs in
//                a week, until you raise them again; raised: when you last did, per key.
//     unseenSaid when the feed was told that held changes are piling up with nobody to see them; gone
//                once none is.

import { changingFile, readJsonFile, writeJsonAtomic } from "../utils/atomic.js";
import type { AutoKind, Decision, Level } from "../services/memory/levels.service.js";
import type { Proposal } from "../services/memory/keeping.service.js";
import type { RetiredRule, Rule } from "./rules.store.js";
import type { Where } from "./memlog.store.js";
import { campFile } from "../config/paths.js";

const PATH = campFile("memory-auto.json");
const KEEP_DAYS = 14, DECISIONS_MAX = 500;

// One place's notes before and after a change: the lines (as written, with their dates) it took out and put in.
export type NoteDiff = { where: Where; removed: string[]; added: string[] };
// how: "auto" for level 1; "unvetoed" for a level-2 change applied once its 24 hours were up.
// dropped: a suggestion that was never kept because it was already there (undoing keeps it).
// archived: retired rules it took out of the archive for good (undoing puts them back there).
// shelved: a note it moved to its place's archive (notearchive.store.ts), with the line as written and
// where it stood among the place's lines: undoing puts it back there and takes it out of the archive.
export type AutoChange = {
  id: string; time: string; kind: AutoKind; level: Level; how: "auto" | "unvetoed";
  where: Where; name: string; says: string; from?: string; why?: string;
  notes: NoteDiff[]; rules?: { before: Rule[]; after: Rule[] }; archived?: RetiredRule[]; shelved?: { where: Where; row: string; at: number }; dropped?: { where: Where; text: string; like: string };
  // waited: a suggestion that was waiting and was let go unanswered (it made way for newer ones, or a
  // newer one that corrects it took its place), as it was. Undoing puts it back to wait; nothing in
  // memory changed, so it isn't counted among the day's changes or against its kind or source.
  waited?: Proposal;
  // The skill the rule's change installed with it ("owner/name") and a hash of what it wrote: an undo
  // takes it out only while it's still that version. skillLeft: why an undo left it where it was.
  skill?: string; skillHash?: string; skillLeft?: string;
  undone?: string;
};
export type Breaker = { key: string; time: string };
export type AutoFile = { changes: AutoChange[]; decisions: Decision[]; breakers: Breaker[]; raised: Record<string, string>; unseenSaid?: string };

export function loadAuto(): AutoFile {
  const raw = readJsonFile(PATH, null) as any;
  const list = (x: unknown) => (Array.isArray(x) ? x : []);
  return {
    changes: list(raw?.changes).filter((c: any) => c && typeof c.id === "string" && Array.isArray(c.notes)),
    decisions: list(raw?.decisions).filter((d: any) => d && typeof d.kind === "string" && typeof d.time === "string"),
    breakers: list(raw?.breakers).filter((b: any) => b && typeof b.key === "string"),
    raised: raw?.raised && typeof raw.raised === "object" ? raw.raised : {},
    ...(typeof raw?.unseenSaid === "string" ? { unseenSaid: raw.unseenSaid } : {}),
  };
}
export function saveAuto(f: AutoFile, now = Date.now()) {
  const since = now - KEEP_DAYS * 86_400_000;
  writeJsonAtomic(PATH, { ...f, changes: f.changes.filter((c) => new Date(c.time).getTime() >= since), decisions: f.decisions.slice(-DECISIONS_MAX) });
}
// Read, changed and saved under the file's lock: a run in another process changes it too.
export function changeAuto(fn: (f: AutoFile) => void): AutoFile {
  return changingFile(PATH, () => {
    const f = loadAuto();
    fn(f);
    saveAuto(f);
    return f;
  });
}
