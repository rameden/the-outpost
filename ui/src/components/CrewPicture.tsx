// A crew member's picture: the mark drawn for them under the theme pack that's on (config/marks.tsx),
// as a line in their colour: the six's, and Velocity's crew member's. Someone with no mark of their own
// (a member you added, or one of the seven under a pack of yours) is drawn the same way if their emoji is one there is a drawing for, and
// otherwise shows their emoji. The same mark is on their planet in Orbit, the camp at rest and the
// memory map, which draw it into their own pictures with markFor.

import type { ReactNode } from "react";
import { EMOJI_MARKS, PACK_MARKS } from "../config/marks.tsx";
import type { Crew as PartCrew } from "../parts/parts.tsx";
import { packNow } from "../stores/themes.store.ts";
import { OUTRIDER } from "../utils/format.ts";

// The drawing for one of the camp's own (the six, or Velocity's crew member), in a 24-unit box: under the pack that's on, or the one
// named. Nothing for anyone without one.
export const markOf = (id: string | null | undefined, pack: string = packNow()): ReactNode => (id && PACK_MARKS[pack]?.[id]) || null;

// The drawing to show for a member: their own mark, or else the one for their emoji, if there is one.
// (An emoji may be written with or without its variation selector: "🛡️" is "🛡" and one more code.)
export const markFor = (id: string | null | undefined, emoji: unknown, pack?: string): ReactNode =>
  markOf(id, pack) ?? ((typeof emoji === "string" && EMOJI_MARKS[emoji.replace(/\uFE0F/g, "")]) || null);

// The picture where a member is shown: in the ring of an avatar, which sizes and colours it
// (styles/crew.css), or in a line of text beside their name. `id` is theirs if they are one of the
// six; `emoji` is what to show when there's no drawing for them.
export function CrewPicture({ id, emoji, pack }: { id: string | null | undefined; emoji: ReactNode; pack?: string }) {
  const mark = markFor(id, emoji, pack);
  return mark ? <svg className="avatar-mark" viewBox="0 0 24 24" aria-hidden="true" focusable="false">{mark}</svg> : <>{emoji}</>;
}

// What a catalog Avatar or Drawer takes to draw them: their mark under the pack that's on; with none, one
// of the camp's own shows their emoji as a picture (the part would draw the Guild's mark otherwise) and
// anyone else their own emoji.
const SIX = new Set(["quartermaster", "scout", "scribe", "artificer", "warden", "wizard"]);
export const isSix = (id: string | null | undefined): boolean => !!id && SIX.has(id);
// Who a catalog part draws them as: one of the camp's own, in the colour and with the Guild's drawing the
// part has for them (the six, and Velocity's crew member), or "other" for anyone you added.
export const partCrew = (id: string | null | undefined): PartCrew => (isSix(id) || id === OUTRIDER ? id as PartCrew : "other");
export function ringOf(id: string | null | undefined, emoji: string | undefined): { mark: ReactNode } | { picture: ReactNode } | { emoji: string | undefined } {
  const mark = markFor(id, emoji);
  return mark ? { mark } : partCrew(id) !== "other" ? { picture: <span className="pc-avatar__emoji">{emoji}</span> } : { emoji };
}
