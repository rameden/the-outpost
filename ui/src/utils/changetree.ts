// The changed files as the files view (components/FilesView.tsx) lists them: by the folder they
// came from (when there's more than one on show), then by the folder they're in, a group per
// folder, files by name. A whole new folder git doesn't know yet ("notes/") sits with the files
// of the folder above it.

type Root = { link: string; path?: string; branch?: string };
export type Changed = { root: Root; path: string; mark: string };

export const rootKeyOf = (r: Root) => `${r.link}|${r.path ?? ""}`;
export const changeKey = (c: Changed) => `${rootKeyOf(c.root)}\n${c.path}`;

// A path split into the folder it's in and its own name ("src/a.ts" → "src", "a.ts"). A new
// folder keeps its trailing /.
export function splitPath(path: string): { dir: string; name: string } {
  const clean = path.replace(/\/$/, ""), cut = clean.lastIndexOf("/");
  return { dir: cut < 0 ? "" : clean.slice(0, cut), name: clean.slice(cut + 1) + (path.endsWith("/") ? "/" : "") };
}

// What the kind buttons narrow to: a file git doesn't know yet counts as new.
export type Kind = "all" | "M" | "A" | "D";
export const kindOf = (mark: string): Exclude<Kind, "all"> => (mark === "D" ? "D" : mark === "A" || mark === "U" ? "A" : "M");

// Every word typed is somewhere in the path (any case), and it's of the kind asked for.
export function matches(c: Changed, filter: string, kind: Kind = "all"): boolean {
  if (kind !== "all" && kindOf(c.mark) !== kind) return false;
  const path = c.path.toLowerCase();
  return filter.trim().toLowerCase().split(/\s+/).filter(Boolean).every((w) => path.includes(w));
}

export type Group<T extends Changed> = { key: string; dir: string; files: T[] };
export type RootGroup<T extends Changed> = { key: string; root: Root; groups: Group<T>[] };

export function changeTree<T extends Changed>(changes: readonly T[]): RootGroup<T>[] {
  const roots = new Map<string, RootGroup<T>>();
  for (const c of changes) {
    const rk = rootKeyOf(c.root);
    let r = roots.get(rk);
    if (!r) roots.set(rk, (r = { key: rk, root: c.root, groups: [] }));
    const { dir } = splitPath(c.path);
    let g = r.groups.find((x) => x.dir === dir);
    if (!g) r.groups.push((g = { key: `${rk}\n${dir}/`, dir, files: [] }));
    g.files.push(c);
  }
  const byName = (a: T, b: T) => splitPath(a.path).name.localeCompare(splitPath(b.path).name);
  return [...roots.values()]
    .toSorted((a, b) => a.root.link.localeCompare(b.root.link) || a.key.localeCompare(b.key))
    .map((r) => ({ ...r, groups: r.groups.toSorted((a, b) => (a.dir === "" ? -1 : b.dir === "" ? 1 : a.dir.localeCompare(b.dir))).map((g) => ({ ...g, files: g.files.toSorted(byName) })) }));
}

// The files in the order the tree shows them, top to bottom (what j and k step through).
export const treeOrder = <T extends Changed>(tree: RootGroup<T>[]): T[] => tree.flatMap((r) => r.groups.flatMap((g) => g.files));
