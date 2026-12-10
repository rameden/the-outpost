// A crew member's picture: the mark drawn for them under the theme pack that's on (config/marks.tsx),
// as a line in their colour, or their emoji when there is no drawing (a pack of your own, or someone
// you added). The same mark is on their planet in Orbit, the camp at rest and the memory map, which
// draw it into their own pictures with markOf.

import type { ReactNode } from "react";
import { PACK_MARKS } from "../config/marks.tsx";
import { packNow } from "../stores/themes.store.ts";

// The drawing for one of the camp's own six, in a 24-unit box: under the pack that's on, or the one
// named. Nothing for anyone without one.
export const markOf = (id: string | null | undefined, pack: string = packNow()): ReactNode => (id && PACK_MARKS[pack]?.[id]) || null;

// The picture where a member is shown: in the ring of an avatar, which sizes and colours it
// (styles/crew.css), or in a line of text beside their name. `id` is theirs if they are one of the
// six; `emoji` is what to show when there's no drawing for them.
export function CrewPicture({ id, emoji, pack }: { id: string | null | undefined; emoji: ReactNode; pack?: string }) {
  const mark = markOf(id, pack);
  return mark ? <svg className="avatar-mark" viewBox="0 0 24 24" aria-hidden="true" focusable="false">{mark}</svg> : <>{emoji}</>;
}
