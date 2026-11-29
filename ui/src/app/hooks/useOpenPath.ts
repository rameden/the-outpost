// A file opened over the page: from the palette, or from a path in an answer.

import { useCallback, useState } from "react";
import { CAMP_FILES, type FileRoot } from "../../components/Files.tsx";
import { tell } from "../../components/StatusLine.tsx";
import type { FeedStore } from "../../feed/store.ts";
import { api, treeQuery } from "../../services/api.service.ts";
import type { CampState } from "../../types/camp.ts";
import { w } from "../../utils/words.ts";

export function useOpenPath(S: CampState | null, store: FeedStore, fileRoots: FileRoot[]) {
  const [opened, setOpened] = useState<{ root: FileRoot; rel: string; line?: number } | null>(null);
  const closeOpened = useCallback(() => setOpened(null), []);
  const openFile = useCallback((root: FileRoot, rel: string, line?: number) => setOpened({ root, rel, line }), []);

  // A path as the crew wrote it: links/<name>/…, a full path inside a linked folder, or a path
  // inside one of the folders attached here. The first place it's found is opened.
  const openPath = async (raw: string, line?: number) => {
    const path = raw.replace(/^\.\//, "");
    const tries: { root: FileRoot; rel: string }[] = [];
    const named = path.match(/^links\/([A-Za-z0-9_-]+)\/(.+)$/);
    const own = path.match(/^(?:.*\/)?camp\/((?:agents\/[^/]+\/outputs|wiki|uploads|reviews)\/.+)$/); // what the camp keeps: an output, a wiki page, an upload, a weekly review
    if (named && S?.links.some((l) => l.name === named[1])) {
      tries.push({ root: fileRoots.find((r) => r.link === named[1]) ?? { link: named[1] }, rel: named[2] });
    } else if (own) {
      tries.push({ root: { link: CAMP_FILES }, rel: own[1] });
    } else {
      for (const r of fileRoots) if (r.path && path.startsWith(`${r.path}/`)) tries.push({ root: r, rel: path.slice(r.path.length + 1) });
      for (const l of S?.links ?? []) if (path.startsWith(`${l.path}/`)) tries.push({ root: { link: l.name }, rel: path.slice(l.path.length + 1) });
      if (!path.startsWith("/")) for (const r of fileRoots) tries.push({ root: r, rel: path });
    }
    for (const t of tries) {
      try { await api(`/api/tree/file?${treeQuery(t.root.link, t.root.path, t.rel)}`); return openFile(t.root, t.rel, line); } catch { /* not there: try the next */ }
    }
    tell(store, own ? `Couldn't find ${raw} in the ${w("camp")} folder.` : `Couldn't find ${raw} in the folders attached here.`, true);
  };

  return { opened, setOpened, closeOpened, openFile, openPath };
}
