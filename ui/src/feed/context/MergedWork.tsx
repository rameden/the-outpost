import { createContext } from "react";

// Worktrees whose pull request has been merged (by path), and whether the strip under the
// conversation's title (NextStep) is there to offer what's left to do. Once merged there's no
// pull request to open, and removing the worktree is offered there, once, not in the workspace box as well.
export const MergedWork = createContext<{ paths: ReadonlySet<string>; strip: boolean }>({ paths: new Set(), strip: false });
