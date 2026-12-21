// One writer at a time in a linked folder.
//
// Quests sent in one turn run side by side, and in one conversation they work in the same folder
// (the conversation's worktree, or the linked folder itself): one working tree, one git index, one
// set of checks. Two of them changing files there at once step on each other: a shell command of
// one rewrites what the other just edited, a `git add` picks up half of the other's change, and
// the checks run against a mix of both. So a quest that changes files in a linked folder holds
// that folder, until it is back (its checks and fixes included). Quests that only read (the Scout,
// the Warden) take nothing and stay side by side.
//
// A quest takes a folder when it first changes something there (folderclaims.service.ts), so it
// holds only the folders it changed. Taken that way, one at a time as a quest goes, a folder could
// be waited for while the quest holds another, and two quests could each wait for the other's for
// ever. So nobody ever waits for a folder while holding one:
// - A quest that comes to change a folder someone else holds doesn't wait (tryLockFolder): it moves
//   into a worktree of its own of that folder, cut from it as it is, and works there from then on
//   (sendQuest in quartermaster.service.ts, questtrees.service.ts). A folder that isn't a git
//   repository can't have one: then it waits only if it holds no folder at all, and otherwise the
//   call is refused, with why.
// - A quest lets go of the folders it holds before it lands what it did in its worktrees, which
//   waits for those folders.
// - A run that takes folders before it starts (you talking to a crew member yourself; a quest's
//   helpers among themselves) takes them all at once, when all are free (lockFolders), holding none
//   while it waits.
// Waiting only ever happens holding nothing, so no ring of quests each waiting on the next can form.
// Nothing includes a quest slot (questslots.service.ts): a quest gives its slot back before its
// changes wait for a folder to land in, since whoever holds that folder may be waiting for a slot.

import type { AgentSpec } from "../run/agent.service.js";
import { inScope } from "../run/context.service.js";
import { linkRoot, loadLinks } from "./links.service.js";
import { resolve } from "node:path";

const held = new Map<string, string>();            // folder → who is working in it
const waiting = new Map<string, (() => void)[]>(); // folder → those waiting for it, first come first

// Takes every folder asked for, all at once, when all of them are free (nobody holds one while
// waiting for another, so two quests can never wait on each other). Gives back the call that
// frees them, or null when the run was stopped while it waited.
// onWait: called once, the first time it has to wait, with who holds the folder it waits for.
export async function lockFolders(folders: string[], who: string, signal?: AbortSignal, onWait?: (holder: string, folder: string) => void): Promise<(() => void) | null> {
  const want = [...new Set(folders)];
  let told = false;
  for (;;) {
    if (signal?.aborted) return null;
    const busy = want.find((f) => held.has(f));
    if (!busy) break;
    if (!told) { told = true; onWait?.(held.get(busy)!, busy); }
    await new Promise<void>((ok) => {
      const line = waiting.get(busy) ?? waiting.set(busy, []).get(busy)!;
      // Woken when the folder is freed or by Stop; either way it leaves the line and looks again.
      const wake = () => {
        signal?.removeEventListener("abort", wake);
        const at = line.indexOf(wake);
        if (at >= 0) line.splice(at, 1);
        if (!line.length && waiting.get(busy) === line) waiting.delete(busy);
        ok();
      };
      line.push(wake);
      signal?.addEventListener("abort", wake, { once: true });
    });
  }
  for (const f of want) held.set(f, who);
  let freed = false;
  return () => {
    if (freed) return;
    freed = true;
    for (const f of want) held.delete(f);
    // Everyone waiting on one of them looks again, in the order they came: the first takes it,
    // the rest see it taken and get back in line in the same order.
    for (const f of want) for (const wake of [...(waiting.get(f) ?? [])]) wake();
  };
}

// The folder, taken at once if it's free, without waiting: the call that frees it, or null when
// someone else holds it (folderHolder says who).
export function tryLockFolder(folder: string, who: string): (() => void) | null {
  if (held.has(folder)) return null;
  held.set(folder, who);
  let freed = false;
  return () => {
    if (freed) return;
    freed = true;
    held.delete(folder);
    for (const wake of [...(waiting.get(folder) ?? [])]) wake();
  };
}
export const folderHolder = (folder: string): string | undefined => held.get(folder);

// Whether this crew member can change files in a linked folder: it edits files, runs shell
// commands, or has the write_file that isn't kept to its own outputs folder.
export function canChangeFolders(spec: Pick<AgentSpec, "tools">): boolean {
  return spec.tools.some((t) => {
    const name = (t.def as { name?: string }).name;
    return name === "edit_file" || name === "bash" || (name === "write_file" && !t.outputsOnly);
  });
}

// The folders a quest by this crew member could change, in the run it is called from: the linked
// folders of this conversation that were linked with edit access, each where this run works in it.
// (A quest takes only those of them it changes, as it changes them: folderclaims.service.ts.)
export function foldersToLock(spec: Pick<AgentSpec, "tools">): { name: string; root: string }[] {
  if (!canChangeFolders(spec)) return [];
  return loadLinks().filter((l) => l.access === "write" && inScope(l.name)).map((l) => ({ name: l.name, root: resolve(linkRoot(l)) }));
}

// For the tests: who holds which folder, and how many wait for one.
export const folderLocksForTests = { now: () => ({ held: Object.fromEntries(held), waiting: [...waiting.values()].reduce((n, l) => n + l.length, 0) }) };
