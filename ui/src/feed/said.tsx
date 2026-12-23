// What a crew member said, as the catalog's Message: their ring with the pack's drawing, their
// name in their colour, and their words. It is built here as the Message element itself, not a
// component that draws one, so an open step's row (log/LogRow.tsx) can see it's a Message and run
// its rail down into the ring, as the PlanList card does.

import type { ReactNode } from "react";
import { ItemBoundary } from "../components/ErrorBoundary.tsx";
import { Markdown } from "../components/Markdown.tsx";
import { CrewPicture } from "../components/CrewPicture.tsx";
import { Message, type Crew } from "../parts/parts.tsx";
import { cClass, crewId, emojiNow, nameNow } from "../utils/format.ts";
import type { FeedNode } from "./reducer.ts";

type Msg = Extract<FeedNode, { kind: "msg" }>;

// Whose colour a part draws in: one of the seven by name, someone you added by their own colour class.
export function crewOf(who: string): { crew?: Crew; crewClass?: string } {
  const crew = crewId(who) as Crew | undefined;
  return crew ? { crew } : { crewClass: cClass(who) || undefined };
}

// text: another version to show in place of what was said (MsgView's ADHD one). aside: beside the name.
export function said(node: Msg, o: { text?: string | null; aside?: ReactNode } = {}) {
  return (
    <Message key={node.id} {...crewOf(node.who)} who={nameNow(node.who)} mark={<CrewPicture id={crewId(node.who)} emoji={emojiNow(node.who, node.emoji)} />}
      aside={o.aside} streaming={node.streaming}>
      {/* Text arriving as it's written is shown plain, then formatted once it's whole. */}
      {node.streaming ? node.text : <ItemBoundary><Markdown text={o.text ?? node.text} /></ItemBoundary>}
    </Message>
  );
}
