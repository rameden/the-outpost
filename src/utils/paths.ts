// Small path helpers several parts of the camp had each written out for themselves. (A path as the
// system itself names it, symlinks followed, is canon in platform.ts.)
import { realpathSync } from "node:fs";
import { isAbsolute, relative, sep } from "node:path";

// Whether child is parent itself or somewhere under it. Purely by name: symlinks aren't followed,
// so pass real paths when that matters.
export const inside = (child: string, parent: string) => {
  const rel = relative(parent, child);
  return rel === "" || (!rel.startsWith(".." + sep) && rel !== ".." && !isAbsolute(rel));
};

// Where a file really is, if it's there and (symlinks followed, on both sides) somewhere under
// root; null otherwise. For serving a file out of one folder: checking the name alone would follow
// a symlink planted in the folder to wherever it points. Read the path this gives, not the one asked for.
export const realUnder = (file: string, root: string): string | null => {
  try {
    const real = realpathSync(file), realRoot = realpathSync(root);
    return real !== realRoot && inside(real, realRoot) ? real : null;
  } catch { return null; } // one of them isn't there
};

// A name made safe for a file name: each run of anything but letters, digits, _ and - becomes one _,
// cut to max characters, and the fallback when nothing is left.
export const safeName = (s: string, max: number, fallback: string) => s.replace(/[^\w-]+/g, "_").slice(0, max) || fallback;
