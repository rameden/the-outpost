// What a module loads when it's needed rather than when the process starts.
//
// An update moves the checkout under processes that are running (outposts/update.service.ts). What
// a process has loaded stays as it was, but an import() reached for the first time after the move
// brings the new file in beside the old ones, or finds none where it was. So a file under src/
// never calls import() where it's needed: it declares it at the top with later(), and every
// process that stays up calls holdLater() once it's up, which loads each of them while the checkout
// is still the one it started from. The module is kept here, too: asking for it again with import()
// looks for its file again, and fails if the update took that away, loaded or not.
//
//   const keeping = later(() => import("./keeping.service.js"));
//   …
//   const { proposeKeeps } = await keeping();
//
// tests/integration/later-imports.test.ts holds src/ to it.

const all = new Set<() => Promise<unknown>>();

export function later<T>(load: () => Promise<T>): () => Promise<T> {
  let kept: Promise<T> | undefined;
  const get = () => (kept ??= load().catch((e) => { kept = undefined; throw e; })); // one that failed is tried again
  all.add(get);
  return get;
}

// Load every one of them now, one after another. Never throws: one that can't be loaded says so
// where it's used. (One declared by a module this brings in is reached too: a Set is walked as it grows.)
export async function loadLater(): Promise<void> {
  for (const get of all) await get().catch(() => {});
}

// The same a moment from now, off the way of starting up. It never keeps a process alive.
export function holdLater(afterMs = 3_000): void {
  setTimeout(() => void loadLater(), afterMs).unref();
}
