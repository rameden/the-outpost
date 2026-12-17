// The worktrees a conversation's quests have of their own (questtrees.service.ts), on disk: the ones
// being worked in, and the ones a quest left unfinished on its branch (you stopped it, it failed,
// the outpost closed under it). The quest that is sent for the same work again finds its own here
// and starts from where that one left it, so its transcript, its journal and its folder agree
// (questtrees.service.ts, "Sent again").
//
// One file per conversation: camp/runs/quest-trees/<thread>.json, in a folder of its own beside the
// runs' transcripts (private to the camp as they are; nothing that sweeps or moves those reads a
// folder). A worktree is written in when it's
// cut, and stays while a quest works in it: if the outpost is killed there, this is how the worktree
// and what it holds are found again. When the quest is back, it goes (its changes are in the
// folder, or kept on a branch for you as they always were), unless the quest broke off: then it
// stays, with the commit its work was kept as, until the quest sent for that work takes it up. One
// nobody came back for is dropped after a month, the next time its conversation's file is written.
// Only the record goes then, never the branch. (The record names folders on this machine, so it
// doesn't go with a conversation handed to another outpost.)

import { rmSync } from "node:fs";
import { readJsonFile, writeJsonAtomic } from "../utils/atomic.js";
import { DAY_MS as DAY } from "../utils/time.js";
import { campDir } from "../config/paths.js";

export const QUEST_TREES_DIR = campDir("runs", "quest-trees");
export const TREE_KEEP_DAYS = 30;

export type LeftTree = {
  id: string;       // the quest that cut it
  agent: string;    // the crew member
  exp: string;      // the run it was part of
  work: string;     // what it was for (context.service.ts, Work), and its brief, hashed
  brief?: string;
  link: string;     // the linked folder's name
  branch: string;   // outpost/quest-<id>
  base: string;     // the commit it was cut from
  final?: string;   // its work as a commit, once it's back and kept; none while a quest works in it
  path: string;     // where the worktree is (or was)
  at: number;
};
type Saved = { v: 1; trees: LeftTree[] };

const pathOf = (thread: string) => `${QUEST_TREES_DIR}/${thread.replace(/[^\w.-]+/g, "_").slice(0, 140)}.json`;
const text = (v: unknown): v is string => typeof v === "string" && v.length > 0;
const valid = (t: any): t is LeftTree => !!t && [t.id, t.agent, t.exp, t.work, t.link, t.branch, t.base, t.path].every(text) && typeof t.at === "number"
  && (t.brief === undefined || text(t.brief)) && (t.final === undefined || text(t.final));

// A conversation's worktrees on record, oldest first.
export function treesLeft(thread: string): LeftTree[] {
  const saved = readJsonFile<Saved | null>(pathOf(thread), null) as Saved | null;
  if (!saved || saved.v !== 1 || !Array.isArray(saved.trees)) return [];
  return saved.trees.filter(valid).sort((a, b) => a.at - b.at);
}
function write(thread: string, trees: LeftTree[], now = Date.now()) {
  const kept = trees.filter((t) => now - t.at < TREE_KEEP_DAYS * DAY);
  if (!kept.length) { rmSync(pathOf(thread), { force: true }); return; }
  writeJsonAtomic(pathOf(thread), { v: 1, trees: kept } satisfies Saved);
}
const same = (a: { id: string; link: string }, b: { id: string; link: string }) => a.id === b.id && a.link === b.link;

// Written in, or over what was there for that quest's worktree. Never a reason for a quest to fail:
// without the record, the quest sent again is given a worktree the usual way.
export function noteTree(thread: string, tree: LeftTree) {
  try { write(thread, [...treesLeft(thread).filter((t) => !same(t, tree)), tree]); } catch { /* as before this was kept */ }
}
export function dropTree(thread: string, tree: { id: string; link: string }) {
  try {
    const all = treesLeft(thread);
    if (all.some((t) => same(t, tree))) write(thread, all.filter((t) => !same(t, tree)));
  } catch { /* dropped with the rest, a month on */ }
}
