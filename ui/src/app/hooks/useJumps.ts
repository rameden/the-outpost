// Going to one thing on the page and bringing it into view: the next decision waiting on you,
// something else that needs you, or a quest that's out.

import { tell } from "../../components/StatusLine.tsx";
import type { View } from "../../feed/conversation.ts";
import type { OpenAsk } from "../../feed/reducer.ts";
import type { FeedStore } from "../../feed/store.ts";
import type { CampState } from "../../types/camp.ts";
import type { Need } from "../../utils/needs.ts";

export function useJumps({ S, store, view, setView, asks }: { S: CampState | null; store: FeedStore; view: View; setView: (v: View) => void; asks: OpenAsk[] }) {
  const goToNeed = (n: Need) => {
    if (n.kind === "decision") return nextDecision(n.conversation);
    setView({ kind: "conversation", id: n.conversation });
  };

  // The next decision waiting on you (in that conversation, if one is named): go to its
  // conversation, bring it into view, and leave its first button focused, so Enter approves.
  const nextDecision = (inConversation?: string) => {
    const of = (a: (typeof asks)[number]) => S?.history.conversations.find((c) => !!a.expId && c.expeditions.includes(a.expId));
    const ask = (inConversation ? asks.find((a) => of(a)?.id === inConversation) : undefined) ?? asks[0];
    if (!ask) return tell(store, "Nothing is waiting on you.");
    const conv = of(ask) ?? (inConversation ? S?.history.conversations.find((c) => c.id === inConversation) : undefined);
    if (conv && view.kind !== "all" && !(view.kind === "conversation" && view.id === conv.id)) setView({ kind: "conversation", id: conv.id });
    let tries = 0;
    const asked = document.activeElement; // if you've moved the keyboard on by the time it's drawn, it stays where you put it
    const look = () => {
      const card = document.getElementById(`ask-${ask.id}`);
      if (!card) { if (tries++ < 30) setTimeout(look, 50); return; }
      if (tries && document.activeElement !== asked && document.activeElement !== document.body) return;
      card.scrollIntoView({ block: "center" });
      card.querySelector<HTMLElement>("button.primary, button, input")?.focus();
    };
    look();
  };

  // A quest that's out, picked in the crew bar: open its conversation and bring its own block into view.
  const openQuest = (q: { expId: string; node: string }) => {
    const run = store.getState().items.find((n) => n.kind === "exp" && n.expId === q.expId);
    const thread = run?.kind === "exp" ? run.thread : undefined;
    if (thread && view.kind !== "all" && !(view.kind === "conversation" && view.id === thread)) setView({ kind: "conversation", id: thread });
    let tries = 0;
    const look = () => {
      const block = document.getElementById(`quest-${q.node}`);
      if (!block) { if (tries++ < 30) setTimeout(look, 50); return; }
      block.scrollIntoView({ block: "center", behavior: "smooth" });
    };
    look();
  };

  return { goToNeed, nextDecision, openQuest };
}
