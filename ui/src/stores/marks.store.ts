// The drawings of the crew members you added: the mark made for each (src/shared/crewmark.ts), by their
// handle, as the camp's state last gave them. The camp's own seven have theirs in config/marks.tsx;
// components/CrewPicture.tsx reads both, so anything that draws a member by their id draws these too.

import type { Mark } from "../../../src/shared/crewmark.ts";

let own = new Map<string, Mark>();

// Taken from the state as it arrives, before the page draws from it.
export function ownMarks(members: readonly { id: string; mark?: Mark | null }[]) {
  own = new Map(members.flatMap((m) => (m.mark?.length ? [[m.id, m.mark] as const] : [])));
}
export const ownMark = (id: string): Mark | undefined => own.get(id);
