// A conversation's worktrees, and where each stands: one strip under its title (WorkStrip) and,
// with more than one repository, each one's own on its row in Files. A click in either looks again at both.

import { useCallback, useMemo, useState } from "react";
import type { FileRoot } from "../../components/Files.tsx";
import { NextStep, type Place } from "../../feed/NextStep.tsx";
import type { CampState, Conversation } from "../../types/camp.ts";

// convRunning: whether the conversation has a run out right now.
export function useWorktrees(S: CampState | null, conversation: Conversation | undefined, convRunning: boolean) {
  const worktrees = useMemo<Place[]>(() => Object.entries(conversation?.workspaces ?? {}).map(([link, w]) => ({ link, ...w })), [conversation?.workspaces]);
  const mergedPaths = useMemo(() => new Set((S?.prs ?? []).filter((p) => p.state === "MERGED").map((p) => p.path)), [S?.prs]);
  const [stepLooks, setStepLooks] = useState(0);
  const stepChanged = useCallback(() => setStepLooks((n) => n + 1), []);
  const worktreeStep = useMemo(() => {
    if (!conversation || worktrees.length < 2) return undefined;
    return (root: FileRoot) => {
      const w = worktrees.find((x) => x.link === root.link && x.path === root.path);
      return w ? <NextStep key={w.path} compact ws={w} pr={(S?.prs ?? []).find((p) => p.path === w.path)} running={convRunning} status={conversation.status}
        title={conversation.title} ticket={conversation.jira ?? conversation.linear} lastRun={conversation.expeditions.at(-1)} refresh={stepLooks} onChanged={stepChanged} /> : null;
    };
  }, [conversation, worktrees, S?.prs, convRunning, stepLooks, stepChanged]);
  return { worktrees, mergedPaths, stepLooks, stepChanged, worktreeStep };
}
