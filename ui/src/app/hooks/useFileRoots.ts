// The folders attached to where you are (the project's own, the conversation's, and any sitting in
// the message box): what the Files panel and the palette show. With none there's nothing to show.

import { useMemo, useState } from "react";
import type { FileRoot } from "../../components/Files.tsx";
import type { CampState, Conversation, Project } from "../../types/camp.ts";

export function useFileRoots(S: CampState | null, project: Project | undefined, conversation: Conversation | undefined) {
  const [attached, setAttached] = useState<string[]>([]);
  const fileRoots = useMemo<FileRoot[]>(() => {
    const names = new Set([...(project && project.id !== "general" ? project.links ?? [] : []), ...(conversation?.links ?? []), ...Object.keys(conversation?.workspaces ?? {}), ...attached]);
    // A folder this conversation was started without isn't shown for it either.
    return [...names].filter((n) => S?.links.some((l) => l.name === n) && !conversation?.without?.includes(n)).map((n) => {
      const w = conversation?.workspaces?.[n]; // it worked in its own worktree: show that
      return w ? { link: n, path: w.path, branch: w.branch } : { link: n };
    });
  }, [S?.links, project, conversation, attached]); // eslint-disable-line react-hooks/exhaustive-deps
  const hasFiles = fileRoots.length > 0;
  return { fileRoots, hasFiles, setAttached };
}
