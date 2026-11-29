// Small path helpers several parts of the camp had each written out for themselves. (A path as the
// system itself names it, symlinks followed, is canon in platform.ts.)
import { isAbsolute, relative, sep } from "node:path";

// Whether child is parent itself or somewhere under it. Purely by name: symlinks aren't followed,
// so pass real paths when that matters.
export const inside = (child: string, parent: string) => {
  const rel = relative(parent, child);
  return rel === "" || (!rel.startsWith(".." + sep) && rel !== ".." && !isAbsolute(rel));
};

// A name made safe for a file name: each run of anything but letters, digits, _ and - becomes one _,
// cut to max characters, and the fallback when nothing is left.
export const safeName = (s: string, max: number, fallback: string) => s.replace(/[^\w-]+/g, "_").slice(0, max) || fallback;
