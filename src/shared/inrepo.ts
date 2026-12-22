// Whether a conversation could have a pull request to post on: one of its runs had a linked git
// repository with a remote to work in (for runs recorded before that was noted: a worktree), or
// read a pull request. One that built something in a plain folder, or in a new project that has
// nowhere to push to yet, has none.
//
// One rule in two hands. The page asks it of the runs it has drawn (worksInRepo in
// ui/src/feed/reducer.ts); the camp asks it of the runs it hasn't sent, since a long conversation
// is read a part at a time (conversationPart in services/projects/conversations.service.ts).

// A run's end: what it says of a repository, or of worktrees where it says nothing.
export const endedInRepo = (end: { repo?: boolean; workspaces?: readonly unknown[] }): boolean => end.repo ?? (end.workspaces?.length ?? 0) > 0;
// A tool call that reads a pull request.
export const readsPullRequest = (tool: string): boolean => tool === "pull_request";

// The same of one run, from its events in order: its end as it last stood, and its tool calls.
type Told = { type: string; tool?: string; repo?: boolean; workspaces?: readonly unknown[] };
export function ranInRepo(events: Iterable<Told>): boolean {
  let end: Told | undefined;
  for (const e of events) {
    if (e.type === "tool" && readsPullRequest(e.tool ?? "")) return true;
    if (e.type === "expedition_start") end = undefined; // it went on from there
    else if (e.type === "expedition_end") end = e;
  }
  return !!end && endedInRepo(end);
}
