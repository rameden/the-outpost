// A line added to a log that's trimmed now and then, under the lock its trims take, so a trim in
// another process can't put back the file as it was before the line. The line matters more than the
// lock: when it can't be had (a holder that's stuck, a folder that takes no lock) the line goes in
// without it, only the trim is left for another time, and for ten seconds after nothing waits for
// that lock again, since the wait is synchronous. It's the wait, the rest and the one word about it
// that every change to a shared file has (atomic.ts, underLockIfHad): a second and a half, on the
// server's event loop. Throws only what `append` and `trim` throw.
import { underLockIfHad } from "./atomic.js";

export function appendLocked(lock: string, append: () => void, trim: () => void): void {
  underLockIfHad(lock, (had) => { append(); if (had) trim(); }, ". What's written goes in without it, and the file isn't trimmed until the lock can be had.");
}
