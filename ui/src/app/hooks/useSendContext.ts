// What you send follows the conversation you're in; on a new page it starts one (in that project).

import { useMemo } from "react";
import type { SendContext } from "../../components/Composer.tsx";
import type { View } from "../../feed/conversation.ts";
import type { Conversation, Project } from "../../types/camp.ts";
import { w } from "../../utils/words.ts";

export function useSendContext(view: View, liveRun: string | undefined, conversation: Conversation | undefined, project: Project | undefined) {
  return useMemo<SendContext | undefined>(() => {
    if (view.kind === "conversation") return { replyTo: liveRun ?? conversation?.expeditions.at(-1), live: liveRun, placeholder: "Reply in this conversation…", // In a project: its folders, and any others this conversation was given along the way.
      ...(project && project.id !== "general" ? { folders: [...new Set([...(project.links ?? []), ...(conversation?.links ?? []), ...Object.keys(conversation?.workspaces ?? {}).filter((l) => !conversation?.without?.includes(l))])] } : {}),
      ...(conversation?.workspaces ? { working: Object.fromEntries(Object.entries(conversation.workspaces).map(([l, w]) => [l, w.branch])) } : {}),
      ...(conversation?.without?.length ? { without: conversation.without } : {}) };
    if (view.kind === "all") return undefined;
    // A new page: what you send starts a conversation (in that project, if it's a project's).
    const inProject = project && project.id !== "general" && (view.kind === "home" || (view.kind === "new" && !!view.project));
    return {
      project: inProject ? project.id : undefined,
      placeholder: inProject ? `Start a conversation in ${project.name}…` : `Ask a model anything, or start with @ to bring in the ${w("crew")}…`,
      // In a project, the "work in" picker offers that project's folders only.
      ...(inProject ? { folders: project.links ?? [], newWorktree: project.settings?.workIn === "worktree" } : {}),
    };
  }, [view, liveRun, conversation, project]);
}
