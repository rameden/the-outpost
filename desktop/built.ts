// What the app's shell was built from, and whether the checkout has moved on since.
//
// The shell is built files (desktop/dist/main.cjs and the rest, scripts/desktop-build.ts), and
// Outpost.app runs them from the checkout as they are. The page and the server come from the
// checkout's sources, so a checkout moved forward any way but the chart's own Updates (a `git pull`
// in a terminal) left the app on an old shell with a new page: the page asked for the microphone,
// say, and a shell built before it was allowed refused.
//
// So the build writes down every file it read and what was in it (BUILT_FROM, beside what it
// built), and the app looks as it starts: if any of those files reads differently now, it builds
// the shell again and starts again on the new one (main.ts). What was in a file is what counts,
// not when it was written: git writes a file again on every switch of branch, changed or not.
//
// Nothing here imports Electron, so `node --test` runs it (desktop/built.test.ts).

import { createHash } from "node:crypto";

// The record's file, in desktop/dist.
export const BUILT_FROM = "built-from.json";

// What the app adds to its own command line when it starts again on a shell it has just built,
// so that start doesn't look again: a build that somehow leaves the shell reading as behind is
// run once, not over and over.
export const REBUILT_FLAG = "--rebuilt";

// How long the build gets. It takes a second or two.
export const BUILD_WAIT = 2 * 60_000;

// A file as it is now, or null when it can't be read. Paths are relative to the checkout.
export type Read = (path: string) => Uint8Array | null;

const mark = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");

// The record for a build that read `inputs`. A path that can't be read is left out (esbuild names
// a few things that aren't files).
export function recordOf(inputs: readonly string[], read: Read): string {
  const files: Record<string, string> = {};
  for (const path of [...new Set(inputs)].sort()) {
    const bytes = read(path);
    if (bytes) files[path] = mark(bytes);
  }
  return `${JSON.stringify({ files }, null, 2)}\n`;
}

// The files a record names, or null when it isn't a record (missing, cut short, or naming none).
function filesIn(record: string | null): Record<string, string> | null {
  if (record === null) return null;
  try {
    const files = (JSON.parse(record) as { files?: unknown } | null)?.files;
    if (!files || typeof files !== "object" || Array.isArray(files)) return null;
    const named = Object.entries(files);
    return named.length && named.every(([, m]) => typeof m === "string") ? files as Record<string, string> : null;
  } catch { return null; }
}

// Whether the shell is behind the checkout, and by which files: the ones that read differently
// now, or are gone. A shell with no record (built before there was one, or its record lost) is
// behind too, by nothing that can be named.
export type Behind = { behind: false } | { behind: true; changed: string[] };

export function behindOf(record: string | null, read: Read): Behind {
  const files = filesIn(record);
  if (!files) return { behind: true, changed: [] };
  const changed = Object.entries(files).filter(([path, was]) => {
    const bytes = read(path);
    return !bytes || mark(bytes) !== was;
  }).map(([path]) => path);
  return changed.length ? { behind: true, changed } : { behind: false };
}

// The line for the log: what the app found, before it builds.
export function behindLine(changed: readonly string[], shown = 3): string {
  if (!changed.length) return "The app's shell has no record of what it was built from, so it's being built again.";
  const more = changed.length - shown;
  const named = changed.slice(0, shown).join(", ") + (more > 0 ? ` and ${more} more` : "");
  return `The app's shell is behind the checkout (${named} changed since it was built), so it's being built again.`;
}

// The app's own arguments for starting itself again: what it was started with, without the flags
// it adds itself (`own`), and with the ones this start wants (`add`).
export function argsAgain(args: readonly string[], own: readonly string[], add: readonly string[] = []): string[] {
  return [...args.filter((a) => !own.includes(a)), ...add];
}
