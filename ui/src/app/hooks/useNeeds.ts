// Everything that needs you, wherever it is (needs.ts). Having a conversation open marks what's in it as seen.

import { useCallback, useEffect, useMemo, useState } from "react";
import type { Activity } from "../../feed/conversation.ts";
import type { CampState, Conversation } from "../../types/camp.ts";
import { inboxCount } from "../../utils/inbox.ts";
import { loadSeen, markSeen, needsOf, seenAll } from "../../utils/needs.ts";

// conversation: the one that's open (thread: its id, or the id of one still waiting its turn).
// asks: how many decisions are open in the feed.
export function useNeeds(S: CampState | null, conversation: Conversation | undefined, thread: string | null, activity: Activity, asks: number) {
  const [seen, setSeen] = useState(loadSeen);
  useEffect(() => {
    if (!conversation) return;
    setSeen((was) => markSeen(was, conversation, new Set(S?.history.conversations.map((c) => c.id))));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [conversation?.id, conversation?.updated]);
  const needs = useMemo(() => needsOf({ conversations: S?.history.conversations ?? [], prs: S?.prs, queued: S?.queued, activity, seen, viewing: thread }),
    [S?.history.conversations, S?.prs, S?.queued, activity, seen, thread]);
  // The inbox's one count (inbox.ts): the header, the sidebar, Today and the Inbox all show this.
  const inbox = useMemo(() => inboxCount(S, needs, asks), [S, needs, asks]);
  const onSeenAll = useCallback(() => setSeen(seenAll()), []);
  return { needs, inbox, onSeenAll };
}
