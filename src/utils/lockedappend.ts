// A line added to a log that's trimmed now and then, under the lock its trims take, so a trim in
// another process can't put back the file as it was before the line. The line matters more than the
// lock: when it can't be had (a holder that's stuck, a folder that takes no lock) the line goes in
// without it, only the trim is left for another time, and for REST_MS after nothing waits for that
// lock again, since the wait is synchronous. Throws only what `append` throws.
import { withFileLock } from "./filelock.js";

const REST_MS = 10_000;
const resting = new Map<string, number>();

export function appendLocked(lock: string, append: () => void, trim: () => void): void {
  if (performance.now() < (resting.get(lock) ?? 0)) return append();
  let had = false;
  try {
    withFileLock(lock, () => { had = true; append(); trim(); });
    resting.delete(lock);
  } catch (err) {
    if (had) throw err;
    if (!resting.has(lock)) console.error(`⚠️  ${String((err as Error)?.message ?? err).replace(/: a change to the file was not saved\..*$/s, "")}. What's written goes in without it, and the file isn't trimmed until the lock can be had.`);
    resting.set(lock, performance.now() + REST_MS);
    append();
  }
}
